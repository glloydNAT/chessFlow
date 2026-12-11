"""CLI entry point generating statistical reports and plots from extracted datasets."""

from __future__ import annotations

import argparse
from pathlib import Path

import pandas as pd

from .blunder_model import fit_blunder_models
from .choice_model import fit_conditional_logit, summarize_choice_percentiles
from .loader import load_dataset
from .outcome_model import evaluate_outcome_calibration
from .plots import (
    plot_blunder_by_tension,
    plot_choice_odds_ratios,
    plot_outcome_calibration,
    plot_threat_percentiles_by_phase,
)


def _df_to_markdown(df: pd.DataFrame) -> str:
    cols = [str(c) for c in df.columns]
    header = "| " + " | ".join(cols) + " |"
    sep = "| " + " | ".join(["---"] * len(cols)) + " |"
    rows = []
    for _, row in df.iterrows():
        cells = []
        for val in row:
            if isinstance(val, float):
                cells.append(f"{val:.4g}")
            else:
                cells.append(str(val))
        rows.append("| " + " | ".join(cells) + " |")
    return "\n".join([header, sep, *rows])


def run_analysis(
    data_dir: str | Path,
    report_dir: str | Path,
    blunder_threshold_cp: float = 150.0,
) -> Path:
    out_dir = Path(report_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    bundle = load_dataset(data_dir, blunder_threshold_cp=blunder_threshold_cp)
    lines: list[str] = [
        "# ChessFlow Statistical Analysis Report",
        "",
        f"- **Games**: {len(bundle.games)}",
        f"- **Plies**: {len(bundle.plies)}",
        f"- **Candidate rows**: {len(bundle.candidates) if bundle.candidates is not None else 0}",
        "",
    ]

    # 1. Counterfactual choice percentiles
    pct = summarize_choice_percentiles(bundle.plies)
    lines.extend(
        [
            "## 1. Counterfactual Move Selection (Percentile Ranks vs. 0.50 Baseline)",
            "",
            f"- Plies evaluated: **{pct.n_plies}**",
            f"- Mean `threat_created` percentile rank: **{pct.mean_threat_pct_rank:.4f}** (t={pct.threat_t_stat:.3f}, p={pct.threat_p_value:.4g})",
            f"- Mean `tension_delta` percentile rank: **{pct.mean_tension_pct_rank:.4f}** (t={pct.tension_t_stat:.3f}, p={pct.tension_p_value:.4g})",
            f"- Mean `king_zone_delta` percentile rank: **{pct.mean_king_zone_pct_rank:.4f}** (t={pct.king_zone_t_stat:.3f}, p={pct.king_zone_p_value:.4g})",
            "",
        ]
    )
    if not pct.by_phase.empty:
        pct.by_phase.to_csv(out_dir / "percentiles_by_phase.csv", index=False)
        plot_threat_percentiles_by_phase(pct, out_dir / "threat_percentiles_by_phase.png")

    # 2. Conditional logit discrete choice
    lines.append("## 2. Conditional Logit Move Choice Model")
    lines.append("")
    if bundle.candidates is not None and not bundle.candidates.empty:
        try:
            choice_res = fit_conditional_logit(bundle.candidates)
            choice_res.coefficients.to_csv(out_dir / "choice_coefficients.csv", index=False)
            plot_choice_odds_ratios(choice_res, out_dir / "choice_odds_ratios.png")
            lines.append(
                f"- Choice sets: **{choice_res.n_choice_sets}** ({choice_res.n_candidates} candidate moves), "
                f"engine eval included: **{choice_res.used_engine_eval}**, log-likelihood: **{choice_res.log_likelihood:.2f}**"
            )
            lines.append("")
            lines.append(_df_to_markdown(choice_res.coefficients))
        except Exception as exc:
            lines.append(f"- Skipped conditional logit: `{exc}`")
    else:
        lines.append("- Skipped (no `candidates` table found; run extractor with `--emit-candidates`).")
    lines.append("")

    # 3. Opponent blunder induction
    lines.append("## 3. Opponent Error & Blunder Induction (Next-Ply CPL)")
    lines.append("")
    try:
        blunder_res = fit_blunder_models(
            bundle.plies, blunder_threshold_cp=blunder_threshold_cp
        )
        blunder_res.ols_coefficients.to_csv(out_dir / "blunder_ols_coefficients.csv", index=False)
        blunder_res.binned_by_tension.to_csv(out_dir / "blunder_by_tension.csv", index=False)
        plot_blunder_by_tension(blunder_res, out_dir / "blunder_rate_by_tension.png")

        lines.append(
            f"- Observations: **{blunder_res.n_obs}** plies across **{blunder_res.n_games}** games; "
            f"blunder rate (CPL >= {blunder_threshold_cp:.0f}): **{blunder_res.blunder_rate:.2%}**"
        )
        lines.append("")
        lines.append("### OLS on `log1p(next_ply_cpl)` (Clustered SEs)")
        lines.append("")
        lines.append(_df_to_markdown(blunder_res.ols_coefficients))
        if blunder_res.logit_coefficients is not None:
            blunder_res.logit_coefficients.to_csv(
                out_dir / "blunder_logit_coefficients.csv", index=False
            )
            lines.append("")
            lines.append("### Logistic GLM on `next_ply_is_blunder`")
            lines.append("")
            lines.append(_df_to_markdown(blunder_res.logit_coefficients))
    except Exception as exc:
        lines.append(f"- Skipped blunder models: `{exc}`")
    lines.append("")

    # 4. Outcome calibration
    lines.append("## 4. Win-Probability Calibration (Eval Only vs. Eval + Threat)")
    lines.append("")
    try:
        cal_res = evaluate_outcome_calibration(bundle.plies)
        cal_res.calibration_bins.to_csv(out_dir / "outcome_calibration_bins.csv", index=False)
        plot_outcome_calibration(cal_res, out_dir / "outcome_calibration.png")
        lines.extend(
            [
                f"- Decisive plies: **{cal_res.n_obs}** across **{cal_res.n_games}** games",
                f"- Baseline (`eval_cp` only): ROC-AUC = **{cal_res.baseline_auc:.4f}**, Log-Loss = **{cal_res.baseline_log_loss:.4f}**, Brier = **{cal_res.baseline_brier:.4f}**",
                f"- Eval + Threat features: ROC-AUC = **{cal_res.threat_auc:.4f}**, Log-Loss = **{cal_res.threat_log_loss:.4f}**, Brier = **{cal_res.threat_brier:.4f}**",
            ]
        )
    except Exception as exc:
        lines.append(f"- Skipped outcome calibration: `{exc}`")

    report_path = out_dir / "report.md"
    report_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return report_path


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Run statistical analyses on a ChessFlow extracted dataset."
    )
    parser.add_argument("--data-dir", required=True, help="Directory with games/plies/candidates files")
    parser.add_argument("--report-dir", default="./reports", help="Output directory for report & plots")
    parser.add_argument(
        "--blunder-cp",
        type=float,
        default=150.0,
        help="Centipawn loss threshold defining a blunder (default: 150)",
    )
    args = parser.parse_args()
    report_path = run_analysis(args.data_dir, args.report_dir, blunder_threshold_cp=args.blunder_cp)
    print(f"[chessflow-analyze] Wrote report to {report_path}")


if __name__ == "__main__":
    main()
