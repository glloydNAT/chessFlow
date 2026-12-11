"""Move selection models: counterfactual percentile tests and conditional logit."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

import numpy as np
import pandas as pd
from scipy import stats
from statsmodels.discrete.conditional_models import ConditionalLogit

from .loader import zscore_series


@dataclass
class PercentileSummary:
    n_plies: int
    mean_threat_pct_rank: float
    threat_t_stat: float
    threat_p_value: float
    mean_tension_pct_rank: float
    tension_t_stat: float
    tension_p_value: float
    mean_king_zone_pct_rank: float
    king_zone_t_stat: float
    king_zone_p_value: float
    by_phase: pd.DataFrame


@dataclass
class ChoiceModelResult:
    n_candidates: int
    n_choice_sets: int
    used_engine_eval: bool
    log_likelihood: float
    coefficients: pd.DataFrame


def _safe_ttest_1samp(series: pd.Series, popmean: float = 0.5) -> tuple[float, float]:
    clean = series.dropna()
    if len(clean) < 2 or float(clean.std(ddof=1)) <= 1e-12:
        return float("nan"), float("nan")
    res = stats.ttest_1samp(clean, popmean)
    return float(res.statistic), float(res.pvalue)


def summarize_choice_percentiles(plies: pd.DataFrame) -> PercentileSummary:
    """Tests whether chosen moves rank above the 0.50 random baseline in threat/tension."""
    valid = plies.dropna(
        subset=[
            "chosen_threat_pct_rank",
            "chosen_tension_pct_rank",
            "chosen_king_zone_pct_rank",
        ]
    )
    if len(valid) < 2:
        empty_df = pd.DataFrame(
            columns=["phase", "n_plies", "threat_pct", "tension_pct", "king_zone_pct"]
        )
        return PercentileSummary(
            n_plies=len(valid),
            mean_threat_pct_rank=float("nan"),
            threat_t_stat=float("nan"),
            threat_p_value=float("nan"),
            mean_tension_pct_rank=float("nan"),
            tension_t_stat=float("nan"),
            tension_p_value=float("nan"),
            mean_king_zone_pct_rank=float("nan"),
            king_zone_t_stat=float("nan"),
            king_zone_p_value=float("nan"),
            by_phase=empty_df,
        )

    t_threat, p_threat = _safe_ttest_1samp(valid["chosen_threat_pct_rank"], 0.5)
    t_tension, p_tension = _safe_ttest_1samp(valid["chosen_tension_pct_rank"], 0.5)
    t_king, p_king = _safe_ttest_1samp(valid["chosen_king_zone_pct_rank"], 0.5)

    by_phase = (
        valid.groupby("phase", dropna=False)
        .agg(
            n_plies=("ply", "count"),
            threat_pct=("chosen_threat_pct_rank", "mean"),
            tension_pct=("chosen_tension_pct_rank", "mean"),
            king_zone_pct=("chosen_king_zone_pct_rank", "mean"),
        )
        .reset_index()
    )

    return PercentileSummary(
        n_plies=len(valid),
        mean_threat_pct_rank=float(valid["chosen_threat_pct_rank"].mean()),
        threat_t_stat=t_threat,
        threat_p_value=p_threat,
        mean_tension_pct_rank=float(valid["chosen_tension_pct_rank"].mean()),
        tension_t_stat=t_tension,
        tension_p_value=p_tension,
        mean_king_zone_pct_rank=float(valid["chosen_king_zone_pct_rank"].mean()),
        king_zone_t_stat=t_king,
        king_zone_p_value=p_king,
        by_phase=by_phase,
    )


def fit_conditional_logit(
    candidates: pd.DataFrame,
    include_engine: bool = True,
    max_choice_sets: Optional[int] = None,
) -> ChoiceModelResult:
    """Fits a McFadden conditional logit model within each (game_id, ply) choice set."""
    df = candidates.copy()
    df["choice_set"] = df["game_id"].astype(str) + "_" + df["ply"].astype(str)

    # Filter out single-move choice sets or sets without exactly one chosen move
    grp_stats = df.groupby("choice_set")["is_chosen"].agg(["count", "sum"])
    valid_sets = grp_stats[(grp_stats["count"] >= 2) & (grp_stats["sum"] == 1)].index
    df = df[df["choice_set"].isin(valid_sets)].copy()

    if max_choice_sets is not None and len(valid_sets) > max_choice_sets:
        sampled_sets = valid_sets[:max_choice_sets]
        df = df[df["choice_set"].isin(sampled_sets)].copy()

    use_eval = (
        include_engine
        and "engine_mover_cp" in df.columns
        and df["engine_mover_cp"].notna().sum() >= 20
    )

    if use_eval:
        # Keep only choice sets where at least 2 candidates (including chosen) have engine eval
        eval_counts = df[df["engine_mover_cp"].notna()].groupby("choice_set")["is_chosen"].agg(
            ["count", "sum"]
        )
        eval_sets = eval_counts[(eval_counts["count"] >= 2) & (eval_counts["sum"] == 1)].index
        df = df[df["choice_set"].isin(eval_sets) & df["engine_mover_cp"].notna()].copy()

    df = df.sort_values(["choice_set", "uci"]).reset_index(drop=True)

    feature_cols: list[str] = []
    candidate_specs = [
        ("threat_created_z", "threat_created"),
        ("tension_delta_z", "tension_delta"),
        ("king_zone_delta_z", "king_zone_delta"),
    ]
    if use_eval:
        candidate_specs.insert(0, ("engine_mover_cp_z", "engine_mover_cp"))

    for out_col, src_col in candidate_specs:
        if src_col in df.columns and df[src_col].std(ddof=0) > 1e-9:
            series = (
                df[src_col].clip(lower=-1500.0, upper=1500.0)
                if src_col == "engine_mover_cp"
                else df[src_col]
            )
            df[out_col] = zscore_series(series)
            feature_cols.append(out_col)

    for bin_col in ["is_capture", "is_check"]:
        if bin_col in df.columns and df[bin_col].std(ddof=0) > 1e-9:
            feature_cols.append(bin_col)

    # Optional Elo interaction with threat_created (varies across candidates when threat varies)
    if (
        "threat_created_z" in feature_cols
        and "mover_elo" in df.columns
        and df["mover_elo"].notna().sum() >= 30
        and df["mover_elo"].std(ddof=0) > 1e-6
    ):
        elo_z = zscore_series(df["mover_elo"].fillna(df["mover_elo"].mean()))
        inter = df["threat_created_z"] * elo_z
        if inter.std(ddof=0) > 1e-9:
            df["threat_x_elo_z"] = inter
            feature_cols.append("threat_x_elo_z")

    if len(df) < 10 or len(feature_cols) == 0:
        raise ValueError("Insufficient choice-set variation to fit ConditionalLogit.")

    n_sets = int(df["choice_set"].nunique())
    model = ConditionalLogit(
        endog=df["is_chosen"].astype(float).to_numpy(),
        exog=df[feature_cols].astype(float).to_numpy(),
        groups=df["choice_set"].to_numpy(),
    )
    res = model.fit(disp=False, maxiter=200)

    params = np.asarray(res.params, dtype=float)
    bse = np.asarray(res.bse, dtype=float)
    pvals = np.asarray(res.pvalues, dtype=float)
    ci_low = params - 1.96 * bse
    ci_high = params + 1.96 * bse

    coef_df = pd.DataFrame(
        {
            "feature": feature_cols,
            "coef": params,
            "std_err": bse,
            "odds_ratio": np.exp(params),
            "ci95_low_or": np.exp(ci_low),
            "ci95_high_or": np.exp(ci_high),
            "p_value": pvals,
        }
    )

    return ChoiceModelResult(
        n_candidates=len(df),
        n_choice_sets=n_sets,
        used_engine_eval=use_eval,
        log_likelihood=float(res.llf),
        coefficients=coef_df,
    )
