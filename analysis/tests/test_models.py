"""Tests for chessflow_analysis models and CLI pipeline."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from chessflow_analysis.blunder_model import fit_blunder_models
from chessflow_analysis.choice_model import (
    fit_conditional_logit,
    summarize_choice_percentiles,
)
from chessflow_analysis.cli import run_analysis
from chessflow_analysis.loader import load_dataset
from chessflow_analysis.outcome_model import evaluate_outcome_calibration
from chessflow_analysis.validation import run_validation


def _build_synthetic_dataset(tmp_dir: Path, n_games: int = 12, plies_per_game: int = 12) -> Path:
    tmp_dir.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(42)
    games_rows = []
    plies_rows = []
    cand_rows = []

    for g in range(n_games):
        game_id = f"g_{g:04d}"
        white_win = float(g % 2 == 0)
        base_eval = 180.0 if white_win == 1.0 else -180.0
        white_elo = 1600 + (g % 5) * 150
        black_elo = 1600 + ((g + 2) % 5) * 150

        games_rows.append(
            {
                "game_id": game_id,
                "white_elo": white_elo,
                "black_elo": black_elo,
                "elo_diff": white_elo - black_elo,
                "result": "1-0" if white_win == 1.0 else "0-1",
                "result_score_white": white_win,
                "total_plies": plies_per_game,
            }
        )

        for p in range(1, plies_per_game + 1):
            mover = "w" if p % 2 == 1 else "b"
            sign = 1.0 if mover == "w" else -1.0
            phase = "opening" if p <= 4 else ("middlegame" if p <= 9 else "endgame")

            # Generate 5 candidate moves per ply with planted preference for eval & threat_created
            cands = []
            logits = []
            for m in range(5):
                threat_c = float(rng.normal(0.0, 2.0))
                tension_d = float(rng.normal(0.0, 1.5))
                king_d = float(rng.normal(0.0, 1.0))
                eval_cp = float(base_eval * sign + rng.normal(0.0, 40.0))
                logit = 0.02 * eval_cp + 0.6 * threat_c + 0.1 * tension_d
                cands.append(
                    {
                        "uci": f"a{m+1}a{m+2}",
                        "san": f"M{m+1}",
                        "is_capture": int(m == 0),
                        "is_check": int(m == 1 and p > 4),
                        "threat_created": threat_c,
                        "attack_value_delta": threat_c * 0.6,
                        "hanging_value_delta": threat_c * 0.4,
                        "tension_delta": tension_d,
                        "king_zone_delta": king_d,
                        "center_control_delta": float(rng.normal(0.0, 1.0)),
                        "net_control_delta": float(rng.normal(0.0, 1.0)),
                        "after_tension": float(max(0.0, 4.0 + tension_d)),
                        "after_pressure_on_opp_king": float(king_d),
                        "engine_mover_cp": eval_cp,
                        "engine_rank": m + 1,
                    }
                )
                logits.append(logit)

            probs = np.exp(np.array(logits) - np.max(logits))
            probs /= probs.sum()
            chosen_idx = int(rng.choice(len(cands), p=probs))
            chosen = cands[chosen_idx]

            for idx_c, c in enumerate(cands):
                cand_rows.append(
                    {
                        "game_id": game_id,
                        "ply": p,
                        "mover_color": mover,
                        "mover_elo": white_elo if mover == "w" else black_elo,
                        "clock_sec": max(10.0, 300.0 - p * 15.0),
                        "phase": phase,
                        "is_chosen": int(idx_c == chosen_idx),
                        **c,
                    }
                )

            board_tension = float(max(0.0, 5.0 + chosen["tension_delta"] + rng.normal(0, 1.5)))
            unresolved = int(max(0, round(chosen["threat_created"] > 1.2)))
            cpl_val = float(max(0.0, rng.exponential(25.0)))
            next_cpl = float(
                max(
                    0.0,
                    20.0
                    + 25.0 * max(0.0, chosen["threat_created"])
                    + 12.0 * board_tension
                    + rng.exponential(45.0),
                )
            )
            if p == plies_per_game:
                next_cpl = np.nan

            plies_rows.append(
                {
                    "game_id": game_id,
                    "ply": p,
                    "move_number": (p + 1) // 2,
                    "mover_color": mover,
                    "mover_elo": white_elo if mover == "w" else black_elo,
                    "opp_elo": black_elo if mover == "w" else white_elo,
                    "san": chosen["san"],
                    "uci": chosen["uci"],
                    "clock_sec": max(10.0, 300.0 - p * 15.0),
                    "phase": phase,
                    "non_pawn_material": max(10, 60 - p * 3),
                    "is_capture": chosen["is_capture"],
                    "is_check": chosen["is_check"],
                    "is_checkmate": 0,
                    "result_score_white": white_win,
                    "result_score_mover": white_win if mover == "w" else 1.0 - white_win,
                    "eval_before_white_cp": base_eval + rng.normal(0, 25),
                    "eval_after_white_cp": base_eval + rng.normal(0, 25),
                    "eval_before_mover_cp": base_eval * sign + rng.normal(0, 25),
                    "cpl": cpl_val,
                    "next_ply_cpl": next_cpl,
                    "white_control": 42 + (2 if white_win == 1.0 else -2),
                    "black_control": 40,
                    "net_control_white": 4.0 if white_win == 1.0 else -4.0,
                    "net_control_mover": (4.0 if white_win == 1.0 else -4.0) * sign,
                    "board_tension": board_tension,
                    "contested_squares": 6,
                    "center_net_mover": 1.0,
                    "center_tension": 2.0,
                    "mover_control_entropy": 4.5,
                    "opp_control_entropy": 4.4,
                    "pressure_on_opp_king": chosen["after_pressure_on_opp_king"],
                    "net_king_pressure_mover": (2.0 if white_win == 1.0 else -2.0) * sign,
                    "attack_value_by_mover": 4.0,
                    "hanging_value_of_opp": 1.0,
                    "hanging_value_of_mover": 0.0,
                    "unresolved_threats_ignored": unresolved,
                    "cum_net_control_white": (8.0 if white_win == 1.0 else -8.0) * p,
                    "cum_tension": board_tension * p,
                    "threat_created": chosen["threat_created"],
                    "attack_value_delta": chosen["attack_value_delta"],
                    "hanging_value_delta": chosen["hanging_value_delta"],
                    "tension_delta": chosen["tension_delta"],
                    "king_zone_delta": chosen["king_zone_delta"],
                    "legal_move_count": 5,
                    "chosen_threat_pct_rank": 0.72 if chosen["threat_created"] > 0 else 0.35,
                    "chosen_tension_pct_rank": float(np.clip(0.52 + 0.1 * chosen["tension_delta"], 0.0, 1.0)),
                    "chosen_king_zone_pct_rank": float(np.clip(0.51 + 0.1 * chosen["king_zone_delta"], 0.0, 1.0)),
                    "cand_mean_threat_created": 0.0,
                    "cand_max_threat_created": 3.0,
                    "cand_std_threat_created": 1.5,
                }
            )

    pd.DataFrame(games_rows).to_json(tmp_dir / "games.jsonl", orient="records", lines=True)
    pd.DataFrame(plies_rows).to_json(tmp_dir / "plies.jsonl", orient="records", lines=True)
    pd.DataFrame(cand_rows).to_json(tmp_dir / "candidates.jsonl", orient="records", lines=True)
    return tmp_dir


def test_statistical_models_and_cli_report(tmp_path: Path) -> None:
    data_dir = _build_synthetic_dataset(tmp_path / "data")
    bundle = load_dataset(data_dir)
    assert len(bundle.games) == 12
    assert len(bundle.plies) == 144
    assert bundle.candidates is not None

    pct = summarize_choice_percentiles(bundle.plies)
    assert pct.n_plies == 144

    choice_res = fit_conditional_logit(bundle.candidates)
    threat_row = choice_res.coefficients.set_index("feature").loc["threat_created_z"]
    assert threat_row["odds_ratio"] > 1.0

    blunder_res = fit_blunder_models(bundle.plies)
    assert blunder_res.n_obs > 100
    assert not blunder_res.ols_coefficients.empty

    cal_res = evaluate_outcome_calibration(bundle.plies)
    assert cal_res.threat_auc > 0.75

    report_dir = tmp_path / "reports"
    report_path = run_analysis(data_dir, report_dir)
    assert report_path.exists()
    assert (report_dir / "choice_odds_ratios.png").exists()
    assert (report_dir / "blunder_rate_by_tension.png").exists()
    assert (report_dir / "outcome_calibration.png").exists()

    val_path = run_validation(data_dir, report_dir / "validation_report.md")
    assert val_path.exists()
    assert (report_dir / "feature_correlations.csv").exists()
