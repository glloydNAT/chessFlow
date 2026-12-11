# ChessFlow Analysis (Python)

Statistical modeling package for datasets extracted by ChessFlow's headless PGN pipeline (`npm run extract`).

## Setup

```bash
python3 -m venv ../.venv
source ../.venv/bin/activate
pip install -e "./analysis[dev]"
```

## Usage

Run the automated analysis pipeline on an extracted dataset directory:

```bash
chessflow-analyze --data-dir ./out --report-dir ./reports
```

This generates:
- `reports/report.md`: Markdown summary of sample sizes, counterfactual move-choice percentiles, conditional logit odds ratios, blunder induction regressions, and win-probability calibration.
- `reports/*.csv`: Coefficient tables and binned summary statistics.
- `reports/*.png`: Diagnostic plots (`threat_percentiles_by_phase.png`, `choice_odds_ratios.png`, `blunder_rate_by_tension.png`, `outcome_calibration.png`).

## Tests

```bash
pytest analysis/tests
```
