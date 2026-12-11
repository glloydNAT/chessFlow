#!/usr/bin/env python3
"""Download, filter, normalize, and merge public PGN archives into one unified file."""

from __future__ import annotations

import argparse
import io
import json
import random
import re
import statistics
import subprocess
import urllib.request
import zipfile
from pathlib import Path
from typing import Iterator

DEFAULT_LICHESS_URL = (
    "https://database.lichess.org/standard/lichess_db_standard_rated_2026-11.pgn.zst"
)
DEFAULT_TWIC_URLS = [
    "https://theweekinchess.com/zips/twic1674g.zip",
    "https://theweekinchess.com/zips/twic1673g.zip",
    "https://theweekinchess.com/zips/twic1672g.zip",
]

TAG_RE = re.compile(r'^\[\s*([A-Za-z0-9_]+)\s+"(.*)"\s*\]\s*$')


def iter_pgn_blocks(lines: Iterator[str]) -> Iterator[str]:
    current: list[str] = []
    seen_movetext = False
    in_brace = False

    for raw in lines:
        line = raw.rstrip("\r\n")
        trimmed = line.strip()

        if not in_brace and seen_movetext and trimmed.startswith("[") and TAG_RE.match(trimmed):
            block = "\n".join(current).strip()
            if block:
                yield block
            current = [line]
            seen_movetext = False
        else:
            current.append(line)
            if trimmed and not trimmed.startswith("[") and not trimmed.startswith("%"):
                seen_movetext = True

        for ch in line:
            if ch == "{":
                in_brace = True
            elif ch == "}":
                in_brace = False

    tail = "\n".join(current).strip()
    if tail:
        yield tail


def parse_headers_and_movetext(pgn_block: str) -> tuple[dict[str, str], str]:
    headers: dict[str, str] = {}
    movetext_lines: list[str] = []
    in_moves = False

    for line in pgn_block.splitlines():
        s = line.strip()
        if not in_moves:
            m = TAG_RE.match(s)
            if m:
                headers[m.group(1)] = m.group(2)
                continue
            if s == "":
                continue
            in_moves = True
        movetext_lines.append(line)

    return headers, "\n".join(movetext_lines).strip()


def has_minimum_moves(movetext: str, min_fullmoves: int = 4) -> bool:
    if not movetext:
        return False
    # Check for at least e.g. "4." move indicator
    return f"{min_fullmoves}." in movetext


def normalize_pgn_game(
    headers: dict[str, str],
    movetext: str,
    source_tag: str,
) -> str:
    merged_headers = dict(headers)
    merged_headers["ArchiveSource"] = source_tag
    header_lines = [f'[{k} "{v}"]' for k, v in merged_headers.items()]
    return "\n".join(header_lines) + "\n\n" + movetext.strip() + "\n"


def stream_lichess_games(url: str, target_count: int) -> list[tuple[dict[str, str], str]]:
    print(f"[archive] Streaming up to {target_count} Lichess games from {url} ...")
    curl_proc = subprocess.Popen(
        ["curl", "-fsSL", url],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    zstd_proc = subprocess.Popen(
        ["zstd", "-dc"],
        stdin=curl_proc.stdout,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if curl_proc.stdout:
        curl_proc.stdout.close()

    collected: list[tuple[dict[str, str], str]] = []
    try:
        assert zstd_proc.stdout is not None
        for block in iter_pgn_blocks(zstd_proc.stdout):
            headers, movetext = parse_headers_and_movetext(block)
            variant = headers.get("Variant", "Standard")
            if variant != "Standard":
                continue
            if not headers.get("WhiteElo", "").isdigit() or not headers.get("BlackElo", "").isdigit():
                continue
            if "[%clk " not in movetext or not has_minimum_moves(movetext, 4):
                continue
            collected.append((headers, movetext))
            if len(collected) >= target_count:
                break
    finally:
        for proc in (zstd_proc, curl_proc):
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()

    print(f"[archive] Collected {len(collected)} Lichess games.")
    return collected


def fetch_twic_games(urls: list[str], target_count: int) -> list[tuple[dict[str, str], str]]:
    collected: list[tuple[dict[str, str], str]] = []
    for url in urls:
        if len(collected) >= target_count:
            break
        print(f"[archive] Downloading TWIC archive {url} ...")
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "ChessFlow-ArchiveBuilder/1.0"},
        )
        with urllib.request.urlopen(req, timeout=60) as resp:
            zip_bytes = resp.read()

        with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
            for name in zf.namelist():
                if not name.lower().endswith(".pgn"):
                    continue
                with zf.open(name) as raw_file:
                    text_stream = io.TextIOWrapper(raw_file, encoding="latin-1", errors="replace")
                    for block in iter_pgn_blocks(text_stream):
                        headers, movetext = parse_headers_and_movetext(block)
                        if not has_minimum_moves(movetext, 4):
                            continue
                        if not (
                            headers.get("WhiteElo", "").isdigit()
                            and headers.get("BlackElo", "").isdigit()
                        ):
                            continue
                        collected.append((headers, movetext))
                        if len(collected) >= target_count:
                            break
                if len(collected) >= target_count:
                    break

    print(f"[archive] Collected {len(collected)} TWIC master/tournament games.")
    return collected


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Download and structure Lichess + TWIC PGNs into a unified archive."
    )
    parser.add_argument("--out", default="data/chessflow_archive.pgn", help="Output PGN path")
    parser.add_argument("--manifest", default="data/manifest.json", help="Output manifest JSON path")
    parser.add_argument("--lichess-count", type=int, default=6000)
    parser.add_argument("--twic-count", type=int, default=4000)
    parser.add_argument("--lichess-url", default=DEFAULT_LICHESS_URL)
    parser.add_argument("--twic-urls", nargs="*", default=DEFAULT_TWIC_URLS)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    lichess_games = stream_lichess_games(args.lichess_url, args.lichess_count)
    twic_games = fetch_twic_games(args.twic_urls, args.twic_count)

    combined: list[tuple[str, dict[str, str], str]] = [
        ("lichess", h, m) for h, m in lichess_games
    ] + [("twic", h, m) for h, m in twic_games]

    rng = random.Random(args.seed)
    rng.shuffle(combined)

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    elos: list[int] = []
    clock_count = 0
    results: dict[str, int] = {}
    by_source: dict[str, int] = {}

    with out_path.open("w", encoding="utf-8", newline="\n") as fh:
        for idx, (src, headers, movetext) in enumerate(combined):
            if idx > 0:
                fh.write("\n")
            fh.write(normalize_pgn_game(headers, movetext, src))

            by_source[src] = by_source.get(src, 0) + 1
            if "[%clk " in movetext:
                clock_count += 1
            res = headers.get("Result", "*")
            results[res] = results.get(res, 0) + 1
            for key in ("WhiteElo", "BlackElo"):
                if headers.get(key, "").isdigit():
                    elos.append(int(headers[key]))

    size_bytes = out_path.stat().st_size
    manifest = {
        "archive_path": str(out_path),
        "total_games": len(combined),
        "size_bytes": size_bytes,
        "size_mb": round(size_bytes / (1024 * 1024), 2),
        "sources": {
            "lichess_url": args.lichess_url,
            "twic_urls": args.twic_urls,
        },
        "counts_by_source": by_source,
        "games_with_clock_pct": round(100.0 * clock_count / max(1, len(combined)), 2),
        "results": results,
        "elo_stats": {
            "min": min(elos) if elos else None,
            "median": statistics.median(elos) if elos else None,
            "max": max(elos) if elos else None,
        },
        "shuffled_seed": args.seed,
    }

    manifest_path = Path(args.manifest)
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"[archive] Wrote {len(combined)} games ({manifest['size_mb']} MB) to {out_path}")


if __name__ == "__main__":
    main()
