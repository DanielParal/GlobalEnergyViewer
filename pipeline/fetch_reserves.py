#!/usr/bin/env python3
"""Download reserves of oil, gas, coal and battery minerals by country into
data/raw/world/reserves.json.

    python pipeline/fetch_reserves.py              # eight small CSVs, ~3 s
    python pipeline/fetch_reserves.py --dry-run    # show what would be requested
    python pipeline/fetch_reserves.py --no-cache   # ignore .cache/reserves/

Sources, both republished by Our World in Data (one CSV per chart, no key,
CC BY 4.0): oil, gas and coal from the U.S. Energy Information Administration
(International Energy Data); lithium, cobalt, nickel, graphite and manganese from
the USGS Mineral Commodity Summaries. Values are stored as published: m3 (oil,
gas) and tonnes (the rest), from 2000 on; the world row is kept as WLD. The
chart metadata is checked, so a changed unit or column stops the run instead
of writing wrong numbers. Merging is idempotent like the other raw files: a
new non-null value overwrites, a null never erases a value.

Not downloaded here: data/raw/world/uranium.json is a hand-maintained table from
the OECD-NEA/IAEA Red Book (updated every two years); data/raw/world/potential.json
(solar and wind) comes from finished studies via tools/make_potential.py.
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import logging
import os
import sys
import time
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
import config  # noqa: E402
from common import clean_number, merge_rows, write_if_changed  # noqa: E402

log = logging.getLogger("fetch_reserves")
CACHE = config.CACHE_DIR / "reserves"
RETRY_BACKOFF_S = (10, 30)


def url_for(slug: str, params: dict, what: str) -> str:
    q = "".join(f"&{k}={v}" for k, v in params.items())
    return f"{config.OWID_GRAPHER}/{slug}.{what}?v=1&csvType=full&useColumnShortNames=true{q}"


def get(session: requests.Session, slug: str, params: dict, what: str, use_cache: bool) -> str:
    """One file (csv or metadata.json), cached for RECENT_CACHE_TTL_H hours."""
    CACHE.mkdir(parents=True, exist_ok=True)
    name = "-".join([slug, *params.values()]) if params else slug
    cache = CACHE / f"{name}.{what}"
    if use_cache and cache.exists() and time.time() - cache.stat().st_mtime < config.RECENT_CACHE_TTL_H * 3600:
        log.debug("%s.%s: from cache", slug, what)
        return cache.read_text(encoding="utf-8")
    for attempt in range(len(RETRY_BACKOFF_S) + 1):
        try:
            r = session.get(url_for(slug, params, what), timeout=config.RESERVES_HTTP_TIMEOUT)
        except requests.RequestException as e:
            err = f"network error: {e.__class__.__name__}"
        else:
            if r.status_code == 200:
                r.encoding = "utf-8"
                tmp = cache.with_suffix(cache.suffix + ".tmp")
                tmp.write_text(r.text, encoding="utf-8")
                tmp.replace(cache)
                return r.text
            if r.status_code < 500:
                raise RuntimeError(f"{slug}.{what}: HTTP {r.status_code}")
            err = f"HTTP {r.status_code}"
        if attempt == len(RETRY_BACKOFF_S):
            raise RuntimeError(f"{slug}.{what}: {err}")
        log.warning("%s.%s: %s, retry in %d s", slug, what, err, RETRY_BACKOFF_S[attempt])
        time.sleep(RETRY_BACKOFF_S[attempt])
    raise AssertionError("unreachable")


def check_meta(meta: dict, column: str, unit: str) -> dict:
    """The column must exist with the expected unit; returns what we keep in the raw file."""
    col = meta.get("columns", {}).get(column)
    if col is None:
        raise RuntimeError(f"column {column!r} missing in the chart metadata - check config.RESERVES_SERIES")
    if col.get("unit") != unit:
        raise RuntimeError(f"{column}: unit is {col.get('unit')!r}, expected {unit!r}")
    return {"citation": col.get("citationLong") or col.get("citationShort"), "timespan": col.get("timespan"),
            "last_updated": col.get("lastUpdated")}


def parse(text: str, column: str) -> dict[str, float]:
    """CSV -> {'CODE:YEAR': value} for countries, from RESERVES_START_YEAR on."""
    out = {}
    for row in csv.DictReader(io.StringIO(text)):
        code = row.get("code") or ""
        code = config.OWID_CODES.get(code, code)
        if len(code) != 3 or not code.isalpha() or not code.isupper():
            continue  # other OWID_* aggregates, former states (USSR, ...), USGS's "Other" (no code)
        year = int(row["year"])
        if year < config.RESERVES_START_YEAR or row.get(column, "") == "":
            continue
        out[f"{code}:{year}"] = float(row[column])
    return out


# --------------------------------------------------------------------------
# Raw file: one line per country and year
# --------------------------------------------------------------------------
def read_reserves_raw(path: Path) -> dict[str, dict]:
    if not path.exists():
        return {}
    doc = json.loads(path.read_text(encoding="utf-8"))
    return {f"{r['c']}:{r['y']}": dict(zip(doc["series"], r["v"])) for r in doc["rows"]}


def render_reserves_raw(rows: dict[str, dict], sources: dict[str, dict]) -> str:
    keys = [k for k, *_ in config.RESERVES_SERIES]
    header = {
        "units": {k: "m3" if unit == "cubic meters" else "t" for k, *_, unit in config.RESERVES_SERIES},
        "note": "reserves by country and year (WLD = world); oil includes lease condensate, coal = recoverable "
                "reserves of all ranks (anthracite to lignite); minerals: metal content, graphite: natural graphite",
        "source": "oil, gas, coal: U.S. Energy Information Administration, International Energy Data; minerals: "
                  "USGS Mineral Commodity Summaries; both via Our World in Data (grapher charts "
                  + ", ".join(sorted({s for _, s, *_ in config.RESERVES_SERIES})) + ")",
        "license": "CC BY 4.0 (Our World in Data); EIA and USGS data are in the public domain",
        "citations": sources,
    }
    lines = ["{"]
    for k, v in header.items():
        lines.append(f"  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)},")
    lines.append(f'  "series": {json.dumps(keys)},')
    lines.append('  "rows": [')
    ids = sorted(rows, key=lambda s: (s[:3], int(s[4:])))
    for i, cy in enumerate(ids):
        vals = [clean_number(rows[cy].get(k), 0) for k in keys]
        lines.append(f'    {{"c": "{cy[:3]}", "y": {int(cy[4:])}, "v": {json.dumps(vals)}}}'
                     + ("," if i < len(ids) - 1 else ""))
    lines.append("  ]")
    lines.append("}")
    return "\n".join(lines) + "\n"


def write_github_summary(text: str):
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as f:
            f.write(f"### Reserves (EIA, USGS via OWID)\n{text}\n\n")


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--dry-run", action="store_true", help="only print the requests")
    p.add_argument("--no-cache", action="store_true", help="ignore cached files in .cache/reserves/")
    p.add_argument("--verbose", "-v", action="store_true")
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)-7s %(message)s", datefmt="%H:%M:%S")
    if args.dry_run:
        for _, slug, params, *_ in config.RESERVES_SERIES:
            print(f"GET {url_for(slug, params, 'csv')}\nGET {url_for(slug, params, 'metadata.json')}")
        return 0

    session = requests.Session()
    session.headers["User-Agent"] = config.USER_AGENT
    new: dict[str, dict] = {}
    sources: dict[str, dict] = {}
    try:
        for key, slug, params, column, unit in config.RESERVES_SERIES:
            meta = get(session, slug, params, "metadata.json", not args.no_cache)
            sources[key] = check_meta(json.loads(meta), column, unit)
            values = parse(get(session, slug, params, "csv", not args.no_cache), column)
            for cy, v in values.items():
                new.setdefault(cy, {})[key] = v
            n = len({cy[:3] for cy in values if not cy.startswith("WLD")})
            log.info("%s: %d countries, %d values (%s)", key, n, len(values), sources[key]["timespan"])
    except RuntimeError as e:
        log.error("download failed: %s", e)
        write_github_summary(f"❌ download failed: {e}")
        return 1

    path = config.RESERVES_RAW_PATH
    merged = merge_rows(read_reserves_raw(path), new)
    changed = write_if_changed(path, render_reserves_raw(merged, sources))
    log.info("%s: %d rows, %s", path.relative_to(config.ROOT), len(merged), "changed" if changed else "unchanged")
    write_github_summary("Updated." if changed else "No change.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
