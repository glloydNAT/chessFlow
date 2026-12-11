"""Win-probability calibration comparing eval-only vs. eval + threat features."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler


@dataclass
class OutcomeCalibrationResult:
    n_obs: int
    n_games: int
    baseline_auc: float
    threat_auc: float
    baseline_log_loss: float
    threat_log_loss: float
    baseline_brier: float
    threat_brier: float
    calibration_bins: pd.DataFrame


def evaluate_outcome_calibration(
    plies: pd.DataFrame,
    n_splits: int = 5,
) -> OutcomeCalibrationResult:
    """Evaluates out-of-fold game outcome calibration grouped by game_id."""
    df = plies[plies["result_score_white"].isin([0.0, 1.0])].copy()
    required = [
        "eval_before_white_cp",
        "net_control_white",
        "board_tension",
        "cum_net_control_white",
    ]
    df = df.dropna(subset=required).reset_index(drop=True)

    n_games = int(df["game_id"].nunique())
    game_outcomes = df.groupby("game_id")["result_score_white"].first()
    class_counts = game_outcomes.value_counts()
    min_class_games = int(class_counts.min()) if len(class_counts) == 2 else 0
    if n_games < 4 or min_class_games < 2:
        raise ValueError(
            "Outcome calibration requires at least 2 decisive games in each outcome class (1-0 and 0-1)."
        )

    y = df["result_score_white"].astype(int).to_numpy()
    groups = df["game_id"].astype(str).to_numpy()

    df["eval_clipped_cp"] = df["eval_before_white_cp"].clip(lower=-1500.0, upper=1500.0)
    df["mean_cum_net_control"] = df["cum_net_control_white"] / df["ply"].clip(lower=1)

    x_base = df[["eval_clipped_cp"]].astype(float).to_numpy()
    threat_cols = [
        "eval_clipped_cp",
        "net_control_white",
        "board_tension",
        "mean_cum_net_control",
    ]
    if "net_king_pressure_mover" in df.columns and "mover_color" in df.columns:
        sign = np.where(df["mover_color"] == "w", 1.0, -1.0)
        df["net_king_pressure_white"] = df["net_king_pressure_mover"] * sign
        threat_cols.append("net_king_pressure_white")

    x_threat = df[threat_cols].astype(float).to_numpy()

    k = min(n_splits, min_class_games)
    splitter = StratifiedGroupKFold(n_splits=k)

    oof_base = np.zeros(len(df), dtype=float)
    oof_threat = np.zeros(len(df), dtype=float)

    for train_idx, test_idx in splitter.split(x_base, y, groups=groups):
        if len(np.unique(y[train_idx])) < 2:
            oof_base[test_idx] = float(np.mean(y[train_idx]))
            oof_threat[test_idx] = float(np.mean(y[train_idx]))
            continue

        base_pipe = make_pipeline(StandardScaler(), LogisticRegression(max_iter=1000))
        base_pipe.fit(x_base[train_idx], y[train_idx])
        oof_base[test_idx] = base_pipe.predict_proba(x_base[test_idx])[:, 1]

        threat_pipe = make_pipeline(StandardScaler(), LogisticRegression(max_iter=1000))
        threat_pipe.fit(x_threat[train_idx], y[train_idx])
        oof_threat[test_idx] = threat_pipe.predict_proba(x_threat[test_idx])[:, 1]

    oof_base = np.clip(oof_base, 1e-6, 1 - 1e-6)
    oof_threat = np.clip(oof_threat, 1e-6, 1 - 1e-6)

    cal_df = pd.DataFrame(
        {"y": y, "pred_base": oof_base, "pred_threat": oof_threat}
    )
    cal_df["prob_bin"] = pd.cut(
        cal_df["pred_threat"], bins=np.linspace(0, 1, 6), include_lowest=True
    ).astype(str)
    cal_bins = (
        cal_df.groupby("prob_bin", observed=False)
        .agg(
            n=("y", "count"),
            empirical_win_rate=("y", "mean"),
            mean_pred_base=("pred_base", "mean"),
            mean_pred_threat=("pred_threat", "mean"),
        )
        .reset_index()
    )

    return OutcomeCalibrationResult(
        n_obs=len(df),
        n_games=n_games,
        baseline_auc=float(roc_auc_score(y, oof_base)),
        threat_auc=float(roc_auc_score(y, oof_threat)),
        baseline_log_loss=float(log_loss(y, oof_base)),
        threat_log_loss=float(log_loss(y, oof_threat)),
        baseline_brier=float(brier_score_loss(y, oof_base)),
        threat_brier=float(brier_score_loss(y, oof_threat)),
        calibration_bins=cal_bins,
    )
