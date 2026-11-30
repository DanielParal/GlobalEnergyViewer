#!/usr/bin/env python3
"""Download the weather layer from Open-Meteo (no key, CC BY 4.0) into
data/raw/weather/<yyyy-mm>.json: hourly air temperature (2 m), wind speed (100 m, hub height of
wind turbines) and global horizontal irradiance for the representative points of
pipeline/weather_points.json, averaged per area (a country of the Europe part or a price zone).

The daily run uses the forecast API: the last 7 days, today and tomorrow (forecast, so that
tomorrow's prices can be read next to tomorrow's wind and sun). History comes from the archive
API (ERA5 reanalysis, about 5 days behind); days that the daily run has covered keep the
forecast API's values.

    python pipeline/fetch_weather.py                    # last 7 days + today + tomorrow
    python pipeline/fetch_weather.py --from 2025-01-01  # archive since then, then the recent days
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import sys
import time
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
import config  # noqa: E402
from common import UTC, fmt_hour, merge_rows, read_raw, render_raw, write_if_changed  # noqa: E402
from fetch_gas import FetchError, http_get  # noqa: E402

log = logging.getLogger("fetch_weather")
# Open-Meteo variable -> our series suffix
VARS = {"temperature_2m": "t", "wind_speed_100m": "w", "shortwave_radiation": "r"}


def load_points() -> dict[str, list]:
    return json.loads(config.WEATHER_POINTS_PATH.read_text(encoding="utf-8"))["areas"]


def request(session: requests.Session, url: str, pts: list[tuple[str, float, float]], extra: dict, use_cache: bool,
            ttl_h: float) -> list[dict]:
    params = {
        "latitude": ",".join(f"{p[1]:.2f}" for p in pts),
        "longitude": ",".join(f"{p[2]:.2f}" for p in pts),
        "hourly": ",".join(VARS), "timezone": "GMT", "wind_speed_unit": "ms", **extra,
    }
    doc = http_get(session, url, params, cache_dir=config.CACHE_DIR / "weather" if use_cache else None, cache_ttl_h=ttl_h)
    if isinstance(doc, dict) and doc.get("error"):
        raise FetchError(f"Open-Meteo: {doc.get('reason')}")
    docs = doc if isinstance(doc, list) else [doc]
    if len(docs) != len(pts):
        raise FetchError(f"Open-Meteo returned {len(docs)} locations for {len(pts)}")
    return docs


def collect(docs: list[dict], pts: list[tuple[str, float, float]], acc: dict):
    """Add each point's hourly values to acc[(area, var)][hour] = [sum, n]."""
    for (area, _, _), d in zip(pts, docs):
        h = d.get("hourly") or {}
        units = d.get("hourly_units") or {}
        if units.get("wind_speed_100m") not in (None, "m/s") or units.get("shortwave_radiation") not in (None, "W/m²"):
            raise FetchError(f"unexpected units {units}")
        times = h.get("time") or []
        for var, key in VARS.items():
            vals = h.get(var) or []
            for t, v in zip(times, vals):
                if v is None:
                    continue
                dt = datetime.strptime(t, "%Y-%m-%dT%H:%M").replace(tzinfo=UTC)
                if key == "r":  # radiation is the mean of the *preceding* hour -> key it by that hour's start
                    dt -= timedelta(hours=1)
                s = acc[(area, key)].setdefault(fmt_hour(dt), [0.0, 0])
                s[0] += v
                s[1] += 1


def store(acc: dict, npts: dict[str, int]) -> list[str]:
    rows: dict[str, dict[str, float]] = defaultdict(dict)
    for (area, key), hours in acc.items():
        for t, (s, n) in hours.items():
            if n == npts[area]:  # only hours where every point of the area has a value
                rows[t][f"{area}.{key}"] = s / n
    by_month: dict[str, dict] = defaultdict(dict)
    for t, vals in rows.items():
        by_month[t[:7]][t] = vals
    changed = []
    for month, new in sorted(by_month.items()):
        path = config.WEATHER_RAW_DIR / f"{month}.json"
        _, old = read_raw(path)
        header = {"month": month, "units": {"t": "°C", "w": "m/s", "r": "W/m²"},
                  "note": "hourly, UTC, t = hour start; series = area.var: t = air temperature 2 m, w = wind speed 100 m, "
                          "r = global horizontal irradiance (mean of the hour); area = mean of its points in pipeline/weather_points.json",
                  "source": "Open-Meteo forecast API (recent days and tomorrow) and archive API (ERA5, history)",
                  "license": "CC BY 4.0, Weather data by Open-Meteo.com; archive: contains modified Copernicus Climate Change Service information"}
        if write_if_changed(path, render_raw(header, merge_rows(old, new), "weather")):
            changed.append(str(path.relative_to(config.ROOT)))
    return changed


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--from", dest="date_from", type=date.fromisoformat, help="history from the archive API since this day")
    p.add_argument("--to", dest="date_to", type=date.fromisoformat, help="end of the history (default: as far as the archive goes)")
    p.add_argument("--areas", help="comma separated area codes (default: all)")
    p.add_argument("--no-cache", action="store_true")
    p.add_argument("--verbose", "-v", action="store_true")
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)-7s %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("urllib3").setLevel(logging.WARNING)
    areas = load_points()
    if args.areas:
        pick = {a.strip() for a in args.areas.split(",")}
        areas = {k: v for k, v in areas.items() if k in pick}
    pts = [(a, lat, lon) for a, plist in areas.items() for _, lat, lon in plist]
    npts = {a: len(v) for a, v in areas.items()}
    session = requests.Session()
    session.headers["User-Agent"] = config.USER_AGENT
    use_cache = not args.no_cache
    acc: dict = defaultdict(dict)
    errors = []
    today = datetime.now(UTC).date()

    if args.date_from:
        end = min(args.date_to or today, today - timedelta(days=config.WEATHER_ARCHIVE_LAG_DAYS))
        # Open-Meteo counts long ranges as several calls: long ranges go in small, paced chunks
        short = (end - args.date_from).days <= 31
        n = config.WEATHER_FORECAST_CHUNK if short else config.WEATHER_ARCHIVE_CHUNK
        pause = 1 if short else config.WEATHER_ARCHIVE_PAUSE_S
        for i in range(0, len(pts), n):
            chunk = pts[i:i + n]
            try:
                docs = request(session, config.OPEN_METEO_ARCHIVE, chunk,
                               {"start_date": args.date_from.isoformat(), "end_date": end.isoformat()}, use_cache, 24 * 30)
                collect(docs, chunk, acc)
                log.info("archive %s..%s: points %d-%d of %d", args.date_from, end, i + 1, i + len(chunk), len(pts))
            except FetchError as e:
                log.error("archive points %d-%d: FAILED %s", i + 1, i + len(chunk), e)
                errors.append(f"archive: {e}")
            if i + n < len(pts):
                time.sleep(pause)  # stay under 600 calls / minute

    # forecast API: recent days (the archive lags), today and tomorrow
    recent: dict = defaultdict(dict)
    n = config.WEATHER_FORECAST_CHUNK
    for i in range(0, len(pts), n):
        chunk = pts[i:i + n]
        try:
            docs = request(session, config.OPEN_METEO_FORECAST, chunk,
                           {"past_days": config.WEATHER_PAST_DAYS, "forecast_days": 2}, use_cache, 1)
            collect(docs, chunk, recent)
        except FetchError as e:
            log.error("forecast points %d-%d: FAILED %s", i + 1, i + len(chunk), e)
            errors.append(f"forecast: {e}")
        time.sleep(1)
    # forecast values replace archive values for the same hours (they are the newer source here)
    for k, hours in recent.items():
        acc[k].update(hours)
    changed = store(acc, npts) if acc else []
    hours = len({t for h in acc.values() for t in h})
    print(f"\nSummary\n  {len(areas)} areas, {len(pts)} points, {hours} hours, {len(changed)} file(s) changed")
    for e in errors:
        print("  ! " + e)
    gh = os.environ.get("GITHUB_STEP_SUMMARY")
    if gh:
        with open(gh, "a", encoding="utf-8") as fh:
            fh.write(f"### Weather\n- {len(areas)} areas, {hours} hours, {len(changed)} file(s) changed\n"
                     + "".join(f"- **failed:** {e}\n" for e in errors) + "\n")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
