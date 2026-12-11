"""Dataset loading, validation, and feature preparation for ChessFlow outputs."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import numpy as np
import pandas as pd


@dataclass
class DatasetBundle:
    games: pd.DataFrame
    plies: pd.DataFrame
    candidates: Optional[pd.DataFrame] = None


def _read_table(data_dir: Path, stem: str) -> Optional[pd.DataFrame]:
    jsonl_path = data_dir / f"{stem}.jsonl"
    csv_path = data_dir / f"{stem}.csv"

    if jsonl_path.exists():
        return pd.read_json(jsonl_path, lines=True)
    if csv_path.exists():
        return pd.read_csv(csv_path)
    return None


def _coerce_numeric(df: pd.DataFrame, columns: list[str]) -> None:
    for col in columns:
        if col in df.columns:
            df[col] = pd.to_numeric(df[col], errors="coerce")


def load_dataset(data_dir: str | Path, blunder_threshold_cp: float = 150.0) -> DatasetBundle:
    """Loads games, plies, and optional candidates tables from JSONL or CSV."""
    root = Path(data_dir)
    if not root.exists():
        raise FileNotFoundError(f"Dataset directory does not exist: {root}")

    games = _read_table(root, "games")
    plies = _read_table(root, "plies")
    if games is None or plies is None:
        raise FileNotFoundError(
            f"Expected games.(jsonl|csv) and plies.(jsonl|csv) inside {root}"
        )

    candidates = _read_table(root, "candidates")

    _coerce_numeric(
        games,
        ["white_elo", "black_elo", "elo_diff", "result_score_white", "total_plies"],
    )

    ply_numeric = [
        "ply",
        "move_number",
        "mover_elo",
        "opp_elo",
        "clock_sec",
        "non_pawn_material",
        "is_capture",
        "is_check",
        "is_checkmate",
        "result_score_white",
        "result_score_mover",
        "eval_before_white_cp",
        "eval_after_white_cp",
        "eval_before_mover_cp",
        "is_best_move",
        "cpl",
        "next_ply_cpl",
        "white_control",
        "black_control",
        "net_control_white",
        "net_control_mover",
        "board_tension",
        "contested_squares",
        "center_net_mover",
        "center_tension",
        "mover_control_entropy",
        "opp_control_entropy",
        "pressure_on_opp_king",
        "net_king_pressure_mover",
        "attack_value_by_mover",
        "hanging_value_of_opp",
        "hanging_value_of_mover",
        "unresolved_threats_ignored",
        "cum_net_control_white",
        "cum_tension",
        "threat_created",
        "attack_value_delta",
        "hanging_value_delta",
        "tension_delta",
        "king_zone_delta",
        "legal_move_count",
        "chosen_threat_pct_rank",
        "chosen_tension_pct_rank",
        "chosen_king_zone_pct_rank",
        "cand_mean_threat_created",
        "cand_max_threat_created",
        "cand_std_threat_created",
    ]
    _coerce_numeric(plies, ply_numeric)

    plies = plies.sort_values(["game_id", "ply"]).reset_index(drop=True)

    # Derive opponent clock on next ply and binary blunder target
    plies["opp_clock_sec"] = plies.groupby("game_id")["clock_sec"].shift(-1)
    if "next_ply_cpl" in plies.columns:
        plies["next_ply_is_blunder"] = np.where(
            plies["next_ply_cpl"].notna(),
            (plies["next_ply_cpl"] >= blunder_threshold_cp).astype(float),
            np.nan,
        )
    if "eval_before_mover_cp" in plies.columns:
        plies["abs_eval_before_cp"] = plies["eval_before_mover_cp"].abs()

    if candidates is not None:
        _coerce_numeric(
            candidates,
            [
                "ply",
                "mover_elo",
                "clock_sec",
                "is_chosen",
                "is_capture",
                "is_check",
                "threat_created",
                "attack_value_delta",
                "hanging_value_delta",
                "tension_delta",
                "king_zone_delta",
                "center_control_delta",
                "net_control_delta",
                "after_tension",
                "after_pressure_on_opp_king",
                "engine_mover_cp",
                "engine_rank",
            ],
        )
        candidates = candidates.sort_values(["game_id", "ply"]).reset_index(drop=True)

    return DatasetBundle(games=games, plies=plies, candidates=candidates)


def zscore_series(series: pd.Series) -> pd.Series:
    std = float(series.std(ddof=0))
    if not np.isfinite(std) or std <= 1e-9:
        return pd.Series(0.0, index=series.index)
    return (series - float(series.mean())) / std
