"""Weather layer for the charts of Výroba and Ceny, called by build.py.

Reads data/raw/weather/<yyyy-mm>.json (hourly, UTC, series 'area.var') and writes
  weather/daily/<area>.json          per local day of the area: mean temperature (°C), mean wind speed
                                     at 100 m (m/s), irradiation (kWh/m² per day)
  weather/hourly/<area>/<yyyy-mm>.json  hourly values per UTC month (generated, not committed)
  weather/meta.json                  areas with their points and the covered period
No network, deterministic.
"""
from __future__ import annotations

import json
import logging
from collections import defaultdict
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import config
from build_world import render_lines
from common import UTC, clean_number, fmt_hour, parse_hour, read_raw

log = logging.getLogger("build")
KEYS = ("t", "w", "r")


def area_tz(area: str) -> str:
    return config.COUNTRY_INFO.get(area, {}).get("tz") or config.PRICE_TZ


def build(out) -> dict | None:
    files = sorted(config.WEATHER_RAW_DIR.glob("*.json"))
    if not files:
        log.warning("no weather data in %s - run fetch_weather.py", config.WEATHER_RAW_DIR)
        return None
    data: dict[str, dict[str, dict[str, float]]] = defaultdict(lambda: defaultdict(dict))  # area -> var -> t -> v
    for f in files:
        for t, vals in read_raw(f)[1].items():
            for k, v in vals.items():
                if v is not None:
                    area, var = k.rsplit(".", 1)
                    data[area][var][t] = v
    points = json.loads(config.WEATHER_POINTS_PATH.read_text(encoding="utf-8"))["areas"]
    meta = {}
    for area in sorted(data):
        series = data[area]
        hours = sorted({t for s in series.values() for t in s})
        tz = ZoneInfo(area_tz(area))
        # daily: mean temperature and wind, sum of irradiance (Wh/m² -> kWh/m²); whole days only
        acc: dict[str, dict[str, list]] = defaultdict(lambda: {k: [0.0, 0] for k in KEYS})
        for t in hours:
            d = parse_hour(t).astimezone(tz).strftime("%Y-%m-%d")
            for k in KEYS:
                v = series[k].get(t)
                if v is not None:
                    acc[d][k][0] += v
                    acc[d][k][1] += 1
        days = sorted(acc)

        def full(d: str) -> int:
            a = datetime.strptime(d, "%Y-%m-%d").replace(tzinfo=tz).astimezone(UTC)
            b = (datetime.strptime(d, "%Y-%m-%d") + timedelta(days=1)).replace(tzinfo=tz).astimezone(UTC)
            return int((b - a) / timedelta(hours=1))

        days = [d for d in days if all(acc[d][k][1] == full(d) for k in KEYS)]
        if not days:
            continue
        doc = {"area": area, "tz": area_tz(area), "units": {"t": "°C", "w": "m/s", "r": "kWh/m² per day"},
               "note": "per local day: t, w = mean of the hours, r = irradiation (sum of the hourly irradiance)",
               "days": days,
               "t": [clean_number(acc[d]["t"][0] / acc[d]["t"][1], 1) for d in days],
               "w": [clean_number(acc[d]["w"][0] / acc[d]["w"][1], 1) for d in days],
               "r": [clean_number(acc[d]["r"][0] / 1000, 2) for d in days]}
        out.put(f"weather/daily/{area}.json", render_lines(doc, ()))

        # hourly per UTC month
        months = sorted({t[:7] for t in hours})
        for m in months:
            start = datetime(int(m[:4]), int(m[5:7]), 1, tzinfo=UTC)
            end = datetime(start.year + (start.month == 12), start.month % 12 + 1, 1, tzinfo=UTC)
            n = int((end - start) / timedelta(hours=1))
            ts = [fmt_hour(start + timedelta(hours=i)) for i in range(n)]
            out.put(f"weather/hourly/{area}/{m}.json", render_lines(
                {"area": area, "month": m, "start": ts[0], "hours": n,
                 **{k: [clean_number(series[k].get(t), 1) for t in ts] for k in KEYS}}, ()))
        meta[area] = {"points": points.get(area, []), "from": days[0], "to": days[-1],
                      "last_hour": hours[-1], "months": months}
    out.put("weather/meta.json", render_lines({
        "attribution": config.WEATHER_ATTRIBUTION,
        "units": {"t": "°C", "w": "m/s", "r": "W/m² (hourly), kWh/m² per day (daily)"},
        "areas": meta}, ("areas",)))
    log.info("weather: %d areas, %s .. %s", len(meta), min(m["from"] for m in meta.values()), max(m["last_hour"] for m in meta.values()))
    return {"areas": sorted(meta)}
