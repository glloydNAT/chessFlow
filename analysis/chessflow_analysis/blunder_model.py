"""Opponent error & blunder induction models (next-ply CPL)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

import numpy as np
import pandas as pd
import statsmodels.api as sm

from .loader import zscore_series


@dataclass
class BlunderModelResult:
    n_obs: int
    n_games: int
    blunder_rate: float
    logit_coefficients: Optional[pd.DataFrame]
    ols_coefficients: pd.DataFrame
    binned_by_tension: pd.DataFrame


def _build_design_matrix(df: pd.DataFrame) -> tuple[pd.DataFrame, list[str]]:
    x = pd.DataFrame(index=df.index)
    feature_names: list[str] = []

    numeric_specs = [
        ("threat_created_z", "threat_created"),
        ("unresolved_threats_z", "unresolved_threats_ignored"),
        ("board_tension_z", "board_tension"),
        ("king_pressure_z", "pressure_on_opp_king"),
        ("abs_eval_z", "abs_eval_before_cp"),
        ("opp_elo_z", "opp_elo"),
        ("opp_clock_z", "opp_clock_sec"),
    ]
    for out_col, src_col in numeric_specs:
        if src_col in df.columns and df[src_col].notna().sum() >= max(10, int(0.5 * len(df))):
            filled = df[src_col].fillna(df[src_col].median())
            if src_col == "abs_eval_before_cp":
                filled = filled.clip(lower=0.0, upper=1500.0)
            if filled.std(ddof=0) > 1e-9:
                x[out_col] = zscore_series(filled)
                feature_names.append(out_col)

    if "phase" in df.columns and df["phase"].nunique() > 1:
        dummies = pd.get_dummies(df["phase"], prefix="phase", drop_first=True, dtype=float)
        for col in dummies.columns:
            if dummies[col].std(ddof=0) > 1e-9:
                x[col] = dummies[col]
                feature_names.append(col)

    x = sm.add_constant(x, has_constant="add")
    return x, ["const", *feature_names]


def fit_blunder_models(
    plies: pd.DataFrame,
    blunder_threshold_cp: float = 150.0,
) -> BlunderModelResult:
    """Fits clustered logistic (blunder) and OLS (log1p CPL) error-induction models."""
    df = plies[plies["next_ply_cpl"].notna()].copy()
    if len(df) < 15:
        raise ValueError(
            f"Need at least 15 plies with non-null next_ply_cpl (found {len(df)})."
        )

    df["next_ply_is_blunder"] = (df["next_ply_cpl"] >= blunder_threshold_cp).astype(float)
    df["log_next_cpl"] = np.log1p(df["next_ply_cpl"].clip(lower=0))

    x_df, col_names = _build_design_matrix(df)
    groups = df["game_id"].astype(str).to_numpy()
    use_cluster = df["game_id"].nunique() >= 2

    # Continuous OLS model on log1p(next_ply_cpl)
    ols_model = sm.OLS(df["log_next_cpl"].to_numpy(), x_df.to_numpy())
    if use_cluster:
        ols_res = ols_model.fit(cov_type="cluster", cov_kwds={"groups": groups})
    else:
        ols_res = ols_model.fit(cov_type="HC3")

    ols_df = pd.DataFrame(
        {
            "feature": col_names,
            "coef": np.asarray(ols_res.params, dtype=float),
            "std_err": np.asarray(ols_res.bse, dtype=float),
            "t_stat": np.asarray(ols_res.tvalues, dtype=float),
            "p_value": np.asarray(ols_res.pvalues, dtype=float),
        }
    )

    # Logistic GLM if both classes exist
    logit_df: Optional[pd.DataFrame] = None
    blunder_rate = float(df["next_ply_is_blunder"].mean())
    if 0.0 < blunder_rate < 1.0 and df["next_ply_is_blunder"].sum() >= 3:
        glm = sm.GLM(
            df["next_ply_is_blunder"].to_numpy(),
            x_df.to_numpy(),
            family=sm.families.Binomial(),
        )
        if use_cluster:
            glm_res = glm.fit(cov_type="cluster", cov_kwds={"groups": groups})
        else:
            glm_res = glm.fit(cov_type="HC3")

        params = np.asarray(glm_res.params, dtype=float)
        bse = np.asarray(glm_res.bse, dtype=float)
        logit_df = pd.DataFrame(
            {
                "feature": col_names,
                "coef": params,
                "std_err": bse,
                "odds_ratio": np.exp(np.clip(params, -10, 10)),
                "p_value": np.asarray(glm_res.pvalues, dtype=float),
            }
        )

    # Binned empirical error summary by tension quartile
    try:
        df["tension_bin"] = pd.qcut(
            df["board_tension"], q=min(4, df["board_tension"].nunique()), duplicates="drop"
        ).astype(str)
    except ValueError:
        df["tension_bin"] = "all"

    binned = (
        df.groupby("tension_bin", observed=False)
        .agg(
            n_plies=("ply", "count"),
            mean_tension=("board_tension", "mean"),
            blunder_rate=("next_ply_is_blunder", "mean"),
            mean_next_cpl=("next_ply_cpl", "mean"),
        )
        .sort_values("mean_tension")
        .reset_index()
    )

    return BlunderModelResult(
        n_obs=len(df),
        n_games=int(df["game_id"].nunique()),
        blunder_rate=blunder_rate,
        logit_coefficients=logit_df,
        ols_coefficients=ols_df,
        binned_by_tension=binned,
    )
