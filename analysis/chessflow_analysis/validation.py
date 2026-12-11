"""Validation suite for ChessFlow feature definitions, positive controls, subgroups, and ablations."""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Optional

import numpy as np
import pandas as pd

from .blunder_model import fit_blunder_models
from .choice_model import fit_conditional_logit, summarize_choice_percentiles
from .cli import _df_to_markdown
from .loader import DatasetBundle, load_dataset
from .outcome_model import evaluate_outcome_calibration

THREAT_CORR_COLS = [
    "threat_created",
    "attack_value_delta",
    "hanging_value_delta",
    "tension_delta",
    "king_zone_delta",
    "board_tension",
    "contested_squares",
    "pressure_on_opp_king",
    "unresolved_threats_ignored",
]


def audit_dataset_quality(bundle: DatasetBundle) -> dict[str, object]:
    games = bundle.games
    plies = bundle.plies

    sources = (
        games["archive_source"].fillna("unknown").value_counts().to_dict()
        if "archive_source" in games.columns
        else {}
    )
    clock_cov = float(plies["clock_sec"].notna().mean()) if "clock_sec" in plies.columns else 0.0
    eval_cov = (
        float(plies["eval_before_white_cp"].notna().mean())
        if "eval_before_white_cp" in plies.columns
        else 0.0
    )
    cpl_cov = float(plies["cpl"].notna().mean()) if "cpl" in plies.columns else 0.0

    # Top threat spikes for manual UI spot-checking
    meta_cols = [c for c in ["game_id", "white", "black", "event"] if c in games.columns]
    merged_spikes = plies.merge(games[meta_cols], on="game_id", how="left")
    spike_cols = [
        c
        for c in [
            "game_id",
            "ply",
            "san",
            "white",
            "black",
            "threat_created",
            "hanging_value_of_opp",
            "pressure_on_opp_king",
            "cpl",
            "next_ply_cpl",
        ]
        if c in merged_spikes.columns
    ]
    top_spikes = merged_spikes.sort_values("threat_created", ascending=False).head(5)[
        spike_cols
    ]

    return {
        "n_games": int(len(games)),
        "n_plies": int(len(plies)),
        "n_candidates": int(len(bundle.candidates)) if bundle.candidates is not None else 0,
        "sources": sources,
        "clock_coverage": clock_cov,
        "eval_coverage": eval_cov,
        "cpl_coverage": cpl_cov,
        "elo_min": float(plies["mover_elo"].min()) if "mover_elo" in plies.columns else None,
        "elo_median": float(plies["mover_elo"].median()) if "mover_elo" in plies.columns else None,
        "elo_max": float(plies["mover_elo"].max()) if "mover_elo" in plies.columns else None,
        "top_threat_spikes": top_spikes,
    }


def check_collinearity(plies: pd.DataFrame, threshold: float = 0.85) -> tuple[pd.DataFrame, list[str]]:
    cols = [c for c in THREAT_CORR_COLS if c in plies.columns]
    corr = plies[cols].corr()
    high_pairs: list[str] = []
    for i in range(len(cols)):
        for j in range(i + 1, len(cols)):
            r = float(corr.iloc[i, j])
            if np.isfinite(r) and abs(r) >= threshold:
                high_pairs.append(f"`{cols[i]}` vs `{cols[j]}` (r={r:.3f})")
    return corr, high_pairs


def check_positive_controls(
    bundle: DatasetBundle,
) -> tuple[list[dict[str, object]], object, object, object]:
    controls: list[dict[str, object]] = []

    choice_res = None
    if bundle.candidates is not None and not bundle.candidates.empty:
        choice_res = fit_conditional_logit(bundle.candidates)
        coef_map = choice_res.coefficients.set_index("feature")
        for feat, expected in [
            ("engine_mover_cp_z", "> 0"),
            ("is_capture", "> 0"),
            ("is_check", "> 0"),
        ]:
            if feat in coef_map.index:
                val = float(coef_map.loc[feat, "coef"])
                pval = float(coef_map.loc[feat, "p_value"])
                controls.append(
                    {
                        "model": "ConditionalLogit",
                        "check": f"{feat} {expected}",
                        "observed": f"coef={val:.3f} (OR={np.exp(val):.2f}, p={pval:.2e})",
                        "passed": val > 0 and pval < 0.05,
                    }
                )

    blunder_res = fit_blunder_models(bundle.plies)
    ols_map = blunder_res.ols_coefficients.set_index("feature")
    if "opp_elo_z" in ols_map.index:
        val = float(ols_map.loc["opp_elo_z", "coef"])
        pval = float(ols_map.loc["opp_elo_z", "p_value"])
        controls.append(
            {
                "model": "BlunderOLS",
                "check": "opp_elo_z < 0 (stronger opponents blunder less)",
                "observed": f"coef={val:.4f} (p={pval:.2e})",
                "passed": val < 0,
            }
        )

    cal_res = evaluate_outcome_calibration(bundle.plies)
    controls.append(
        {
            "model": "OutcomeCalibration",
            "check": "Baseline eval_cp ROC-AUC > 0.70",
            "observed": f"AUC={cal_res.baseline_auc:.4f}",
            "passed": cal_res.baseline_auc > 0.70,
        }
    )

    return controls, choice_res, blunder_res, cal_res


def run_subgroup_analyses(bundle: DatasetBundle) -> dict[str, pd.DataFrame]:
    plies = bundle.plies.merge(
        bundle.games[["game_id", "archive_source"]]
        if "archive_source" in bundle.games.columns
        else bundle.games[["game_id"]],
        on="game_id",
        how="left",
    )

    # 1. Elo bands
    elo_rows: list[dict[str, object]] = []
    if "mover_elo" in plies.columns and plies["mover_elo"].notna().any():
        bins = [0, 1600, 2100, 4000]
        labels = ["<1600", "1600-2100", ">2100"]
        plies["elo_band"] = pd.cut(plies["mover_elo"], bins=bins, labels=labels)
        for band in labels:
            sub = plies[plies["elo_band"] == band]
            if len(sub) < 30:
                continue
            pct = summarize_choice_percentiles(sub)
            threat_coef = float("nan")
            threat_p = float("nan")
            try:
                bres = fit_blunder_models(sub)
                om = bres.ols_coefficients.set_index("feature")
                if "threat_created_z" in om.index:
                    threat_coef = float(om.loc["threat_created_z", "coef"])
                    threat_p = float(om.loc["threat_created_z", "p_value"])
            except Exception:
                pass
            elo_rows.append(
                {
                    "elo_band": band,
                    "n_plies": len(sub),
                    "mean_cpl": float(sub["cpl"].mean()) if "cpl" in sub else float("nan"),
                    "threat_pct_rank": pct.mean_threat_pct_rank,
                    "tension_pct_rank": pct.mean_tension_pct_rank,
                    "king_zone_pct_rank": pct.mean_king_zone_pct_rank,
                    "blunder_ols_threat_coef": threat_coef,
                    "blunder_ols_threat_p": threat_p,
                }
            )

    # 2. Source stratification (lichess vs twic)
    source_rows: list[dict[str, object]] = []
    if "archive_source" in plies.columns:
        for src, sub in plies.groupby("archive_source", dropna=False):
            if len(sub) < 30:
                continue
            pct = summarize_choice_percentiles(sub)
            opp_clock_coef = float("nan")
            opp_clock_p = float("nan")
            threat_coef = float("nan")
            threat_p = float("nan")
            tension_coef = float("nan")
            tension_p = float("nan")
            try:
                bres = fit_blunder_models(sub)
                om = bres.ols_coefficients.set_index("feature")
                if "opp_clock_z" in om.index:
                    opp_clock_coef = float(om.loc["opp_clock_z", "coef"])
                    opp_clock_p = float(om.loc["opp_clock_z", "p_value"])
                if "threat_created_z" in om.index:
                    threat_coef = float(om.loc["threat_created_z", "coef"])
                    threat_p = float(om.loc["threat_created_z", "p_value"])
                if "board_tension_z" in om.index:
                    tension_coef = float(om.loc["board_tension_z", "coef"])
                    tension_p = float(om.loc["board_tension_z", "p_value"])
            except Exception:
                pass
            source_rows.append(
                {
                    "source": str(src),
                    "n_games": int(sub["game_id"].nunique()),
                    "n_plies": len(sub),
                    "mean_cpl": float(sub["cpl"].mean()),
                    "threat_pct_rank": pct.mean_threat_pct_rank,
                    "tension_pct_rank": pct.mean_tension_pct_rank,
                    "ols_threat_coef": threat_coef,
                    "ols_threat_p": threat_p,
                    "ols_tension_coef": tension_coef,
                    "ols_tension_p": tension_p,
                    "ols_opp_clock_coef": opp_clock_coef,
                    "ols_opp_clock_p": opp_clock_p,
                }
            )

    return {
        "elo_bands": pd.DataFrame(elo_rows),
        "sources": pd.DataFrame(source_rows),
    }


def compare_variants(variants: dict[str, Path]) -> pd.DataFrame:
    rows: list[dict[str, object]] = []
    for name, path in variants.items():
        if not path.exists():
            continue
        bundle = load_dataset(path)
        choice_ll = float("nan")
        choice_threat_or = float("nan")
        choice_threat_p = float("nan")
        choice_tension_or = float("nan")
        if bundle.candidates is not None and not bundle.candidates.empty:
            cres = fit_conditional_logit(bundle.candidates)
            choice_ll = cres.log_likelihood
            cmap = cres.coefficients.set_index("feature")
            if "threat_created_z" in cmap.index:
                choice_threat_or = float(cmap.loc["threat_created_z", "odds_ratio"])
                choice_threat_p = float(cmap.loc["threat_created_z", "p_value"])
            if "tension_delta_z" in cmap.index:
                choice_tension_or = float(cmap.loc["tension_delta_z", "odds_ratio"])

        bres = fit_blunder_models(bundle.plies)
        om = bres.ols_coefficients.set_index("feature")
        ols_threat_coef = (
            float(om.loc["threat_created_z", "coef"]) if "threat_created_z" in om.index else float("nan")
        )
        ols_tension_coef = (
            float(om.loc["board_tension_z", "coef"]) if "board_tension_z" in om.index else float("nan")
        )
        cal = evaluate_outcome_calibration(bundle.plies)

        rows.append(
            {
                "variant": name,
                "n_games": len(bundle.games),
                "n_plies": len(bundle.plies),
                "choice_ll": choice_ll,
                "choice_threat_OR": choice_threat_or,
                "choice_threat_p": choice_threat_p,
                "choice_tension_OR": choice_tension_or,
                "blunder_ols_threat": ols_threat_coef,
                "blunder_ols_tension": ols_tension_coef,
                "base_auc": cal.baseline_auc,
                "threat_auc": cal.threat_auc,
                "base_logloss": cal.baseline_log_loss,
                "threat_logloss": cal.threat_log_loss,
            }
        )
    return pd.DataFrame(rows)


def run_validation(
    pilot_dir: Path,
    report_path: Path,
    xray_dir: Optional[Path] = None,
    value_dir: Optional[Path] = None,
    depth10_dir: Optional[Path] = None,
) -> Path:
    bundle = load_dataset(pilot_dir)
    quality = audit_dataset_quality(bundle)
    corr, high_pairs = check_collinearity(bundle.plies)
    controls, _, _, _ = check_positive_controls(bundle)
    subgroups = run_subgroup_analyses(bundle)

    variant_map: dict[str, Path] = {"baseline (count, no-xray, d6)": pilot_dir}
    if xray_dir:
        variant_map["xray (count, xray, d6)"] = xray_dir
    if value_dir:
        variant_map["value (piece-value, no-xray, d6)"] = value_dir
    if depth10_dir:
        variant_map["depth10 (count, no-xray, d10)"] = depth10_dir
    variant_df = compare_variants(variant_map)

    lines: list[str] = [
        "# ChessFlow Pilot Validation Report",
        "",
        "## 1. Dataset Quality & Coverage",
        f"- Games: **{quality['n_games']}**, Plies: **{quality['n_plies']}**, Candidates: **{quality['n_candidates']}**",
        f"- Sources: `{quality['sources']}`",
        f"- Coverage: Clock `{quality['clock_coverage']:.1%}`, Eval `{quality['eval_coverage']:.1%}`, CPL `{quality['cpl_coverage']:.1%}`",
        f"- Elo range: `{quality['elo_min']}` – `{quality['elo_max']}` (median `{quality['elo_median']}`)",
        "",
        "### Top Threat Spikes (for Manual UI Spot-Check)",
        "",
        _df_to_markdown(quality["top_threat_spikes"]),
        "",
        "## 2. Feature Collinearity Check (|r| >= 0.85)",
        f"- High-correlation pairs: {', '.join(high_pairs) if high_pairs else 'None detected'}",
        "",
        "## 3. Positive Controls",
        "",
        _df_to_markdown(pd.DataFrame(controls)),
        "",
    ]

    if not subgroups["elo_bands"].empty:
        lines.extend(["## 4. Subgroup Stratification by Elo Band", "", _df_to_markdown(subgroups["elo_bands"]), ""])
    if not subgroups["sources"].empty:
        lines.extend(["## 5. Subgroup Stratification by Source (Lichess vs TWIC)", "", _df_to_markdown(subgroups["sources"]), ""])
    if not variant_df.empty:
        lines.extend(["## 6. Feature Ablation & Depth Sensitivity Comparison", "", _df_to_markdown(variant_df), ""])

    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    corr.to_csv(report_path.parent / "feature_correlations.csv")
    return report_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate ChessFlow features, controls, and ablations.")
    parser.add_argument("--pilot-dir", required=True)
    parser.add_argument("--out-report", default="./reports/validation_report.md")
    parser.add_argument("--xray-dir")
    parser.add_argument("--value-dir")
    parser.add_argument("--depth10-dir")
    args = parser.parse_args()

    out = run_validation(
        pilot_dir=Path(args.pilot_dir),
        report_path=Path(args.out_report),
        xray_dir=Path(args.xray_dir) if args.xray_dir else None,
        value_dir=Path(args.value_dir) if args.value_dir else None,
        depth10_dir=Path(args.depth10_dir) if args.depth10_dir else None,
    )
    print(f"[chessflow-validate] Wrote {out}")


if __name__ == "__main__":
    main()
