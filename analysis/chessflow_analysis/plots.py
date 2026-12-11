"""Diagnostic plots for ChessFlow statistical analyses."""

from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd

from .blunder_model import BlunderModelResult
from .choice_model import ChoiceModelResult, PercentileSummary
from .outcome_model import OutcomeCalibrationResult


def plot_threat_percentiles_by_phase(summary: PercentileSummary, out_path: Path) -> None:
    if summary.by_phase.empty:
        return

    df = summary.by_phase
    fig, ax = plt.subplots(figsize=(7, 4.2))
    x = range(len(df))
    width = 0.25

    ax.bar([i - width for i in x], df["threat_pct"], width=width, label="Threat Created", color="#38bdf8")
    ax.bar(x, df["tension_pct"], width=width, label="Tension Delta", color="#f59e0b")
    ax.bar([i + width for i in x], df["king_zone_pct"], width=width, label="King Zone Delta", color="#f43f5e")
    ax.axhline(0.5, color="#94a3b8", linestyle="--", linewidth=1.2, label="Random Baseline (0.50)")

    ax.set_xticks(list(x))
    ax.set_xticklabels(df["phase"].astype(str))
    ax.set_ylim(0, 1)
    ax.set_ylabel("Mean Percentile Rank in Legal Moves")
    ax.set_title("Chosen Move Threat & Tension Percentiles by Game Phase")
    ax.legend(frameon=False, fontsize=8.5)
    fig.tight_layout()
    fig.savefig(out_path, dpi=150)
    plt.close(fig)


def plot_choice_odds_ratios(choice_res: ChoiceModelResult, out_path: Path) -> None:
    df = choice_res.coefficients.copy().sort_values("odds_ratio")
    if df.empty:
        return

    fig, ax = plt.subplots(figsize=(7.2, max(3.2, 0.5 * len(df) + 1.4)))
    y_pos = range(len(df))

    ax.errorbar(
        df["odds_ratio"],
        y_pos,
        xerr=[df["odds_ratio"] - df["ci95_low_or"], df["ci95_high_or"] - df["odds_ratio"]],
        fmt="o",
        color="#0284c7",
        ecolor="#64748b",
        capsize=4,
    )
    ax.axvline(1.0, color="#ef4444", linestyle="--", linewidth=1.2)
    ax.set_yticks(list(y_pos))
    ax.set_yticklabels(df["feature"])
    ax.set_xlabel("Odds Ratio (95% CI)")
    ax.set_title("Conditional Logit: Move Choice Drivers")
    fig.tight_layout()
    fig.savefig(out_path, dpi=150)
    plt.close(fig)


def plot_blunder_by_tension(blunder_res: BlunderModelResult, out_path: Path) -> None:
    df = blunder_res.binned_by_tension
    if df.empty:
        return

    fig, ax1 = plt.subplots(figsize=(7, 4.2))
    x = range(len(df))

    ax1.bar(x, df["blunder_rate"] * 100.0, color="#f43f5e", alpha=0.8, label="Blunder Rate (%)")
    ax1.set_ylabel("Next-Ply Blunder Rate (%)", color="#be123c")
    ax1.set_xticks(list(x))
    ax1.set_xticklabels(df["tension_bin"], rotation=15, ha="right", fontsize=8.5)

    ax2 = ax1.twinx()
    ax2.plot(list(x), df["mean_next_cpl"], color="#0284c7", marker="o", linewidth=2, label="Mean Next CPL")
    ax2.set_ylabel("Mean Next-Ply CPL", color="#0284c7")

    ax1.set_title("Opponent Error Rate & CPL by Board Tension Quartile")
    fig.tight_layout()
    fig.savefig(out_path, dpi=150)
    plt.close(fig)


def plot_outcome_calibration(cal_res: OutcomeCalibrationResult, out_path: Path) -> None:
    df = cal_res.calibration_bins.dropna()
    if df.empty:
        return

    fig, ax = plt.subplots(figsize=(5.6, 5.2))
    ax.plot([0, 1], [0, 1], "--", color="#94a3b8", label="Perfect Calibration")
    ax.plot(
        df["mean_pred_base"],
        df["empirical_win_rate"],
        marker="s",
        color="#64748b",
        label=f"Eval Only (AUC={cal_res.baseline_auc:.3f})",
    )
    ax.plot(
        df["mean_pred_threat"],
        df["empirical_win_rate"],
        marker="o",
        color="#0284c7",
        label=f"Eval + Threat (AUC={cal_res.threat_auc:.3f})",
    )
    ax.set_xlabel("Predicted White Win Probability")
    ax.set_ylabel("Empirical White Win Rate")
    ax.set_title("Game Outcome Calibration (GroupKFold by Game)")
    ax.legend(frameon=False, fontsize=8.5)
    fig.tight_layout()
    fig.savefig(out_path, dpi=150)
    plt.close(fig)
