"""Day-ahead electricity prices for the web (Evropa -> Ceny), called by build.py.

Reads data/raw/price/<yyyy-mm>.json (all bidding zones, native market time units:
60 min until 30 Sep 2025, 15 min since 1 Oct 2025; t = interval start in UTC) and writes

  prices/daily/<year>.json     per zone and market day (Europe/Brussels): mean (= base price,
                               time-weighted), min and max of the native intervals, hours with a
                               negative price, hours with data
  prices/monthly.json          the same per month
  prices/hourly/<yyyy-mm>.json hourly means per UTC month (for the hourly step; generated on
                               every build and not committed, it duplicates data/raw)
  prices/day/<date>.json       native resolution of the last PRICE_NATIVE_DAYS days + tomorrow
                               (Dnes / zítra), always as 15-minute slots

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
from common import UTC, clean_number, fmt_hour, parse_hour

log = logging.getLogger("build")
FIELDS = ["avg", "min", "max", "neg", "h"]
SLOT = timedelta(minutes=15)


def render(doc: dict, nested: str) -> str:
    """One line per top-level key and per zone (small files, readable diffs)."""
    return render_lines(doc, (nested,))


def load() -> dict[str, list[tuple[datetime, float, float]]]:
    """{zone: [(interval start UTC, EUR/MWh, duration in hours)]} sorted by time."""
    raw: dict[str, dict[str, float]] = defaultdict(dict)
    for f in sorted(config.PRICE_RAW_DIR.glob("*.json")):
        doc = json.loads(f.read_text(encoding="utf-8"))
        zones = doc["series"]
        for h in doc["hours"]:
            for z, v in zip(zones, h["v"]):
                if v is not None:
                    raw[z][h["t"]] = v
    out = {}
    for z, rows in raw.items():
        ts = sorted(rows)
        # the zone's switch to 15-minute intervals: the first start that is not on a full hour;
        # every interval from that hour on is 15 minutes long (even if a quarter is missing)
        switch = next((t[:13] for t in ts if not t.endswith(":00Z")), None)
        out[z] = [(parse_hour(t), rows[t], 0.25 if switch is not None and t[:13] >= switch else 1.0) for t in ts]
    return out


class Acc:
    """Time-weighted mean, extremes and negative hours of a set of intervals."""
    __slots__ = ("sum", "h", "min", "max", "neg")

    def __init__(self):
        self.sum = self.h = self.neg = 0.0
        self.min = self.max = None

    def add(self, v: float, dur: float):
        self.sum += v * dur
        self.h += dur
        self.min = v if self.min is None else min(self.min, v)
        self.max = v if self.max is None else max(self.max, v)
        if v < 0:
            self.neg += dur

    def row(self) -> list:
        return [clean_number(self.sum / self.h, 2), clean_number(self.min, 2), clean_number(self.max, 2),
                clean_number(self.neg, 2), clean_number(self.h, 2)]


def hours_in_day(day: str, tz: ZoneInfo) -> float:
    """23, 24 or 25 depending on DST."""
    d = datetime.strptime(day, "%Y-%m-%d")
    a = d.replace(tzinfo=tz).astimezone(UTC)
    b = (d + timedelta(days=1)).replace(tzinfo=tz).astimezone(UTC)
    return (b - a) / timedelta(hours=1)


def columns(rows: list[list | None]) -> dict[str, list]:
    return {f: [r[i] if r else None for r in rows] for i, f in enumerate(FIELDS)}


def build(out) -> dict | None:
    data = load()
    zones = [z for z in config.PRICE_ZONE_ORDER if z in data] + sorted(set(data) - set(config.PRICE_ZONE_ORDER))
    if not zones:
        log.warning("no price data in %s - run fetch.py --endpoints price", config.PRICE_RAW_DIR)
        return None
    tz = ZoneInfo(config.PRICE_TZ)
    names = {z: (n, s, cc) for z, _, n, s, cc in config.PRICE_ZONES}

    daily: dict[str, dict[str, Acc]] = {z: defaultdict(Acc) for z in zones}
    hourly: dict[str, dict[str, list]] = {z: defaultdict(lambda: [0.0, 0.0]) for z in zones}  # UTC hour -> [sum, h]
    local_day: dict[datetime, str] = {}

    def day_of(t: datetime) -> str:
        hour = t.replace(minute=0)
        d = local_day.get(hour)
        if d is None:
            d = local_day[hour] = hour.astimezone(tz).strftime("%Y-%m-%d")
        return d

    for z in zones:
        for t, v, dur in data[z]:
            daily[z][day_of(t)].add(v, dur)
            acc = hourly[z][fmt_hour(t.replace(minute=0))]
            acc[0] += v * dur
            acc[1] += dur

    # drop a zone's first market day when the download covers only its end (the 4 h lead of the
    # first request window); later gaps are real and stay
    for z in zones:
        zd = sorted(daily[z])
        if len(zd) > 1 and daily[z][zd[0]].h < hours_in_day(zd[0], tz):
            del daily[z][zd[0]]
    monthly: dict[str, dict[str, Acc]] = {z: defaultdict(Acc) for z in zones}
    for z in zones:
        for t, v, dur in data[z]:
            d = day_of(t)
            if d in daily[z]:
                monthly[z][d[:7]].add(v, dur)
    days = sorted({d for z in zones for d in daily[z]})
    zone_meta = []
    for z in zones:
        zd = sorted(daily[z])
        n, s, cc = names.get(z, (z.upper(), z.upper(), None))
        zone_meta.append({"code": z, "bzn": config.PRICE_BZN.get(z, z.upper()), "name": n, "short": s,
                          "country": cc, "from": zd[0], "to": zd[-1]})

    # daily files per year
    years = sorted({d[:4] for d in days})
    for y in years:
        ds = [d for d in days if d.startswith(y)]
        doc = {"year": int(y), "tz": config.PRICE_TZ, "unit": "EUR/MWh",
               "note": "per market day: avg = time-weighted mean (base), min/max of the market time units, "
                       "neg = hours with a negative price, h = hours with data",
               "days": ds,
               "zones": {z: columns([daily[z][d].row() if d in daily[z] else None for d in ds]) for z in zones}}
        out.put(f"prices/daily/{y}.json", render(doc, "zones"))

    months = sorted({m for z in zones for m in monthly[z]})
    doc = {"tz": config.PRICE_TZ, "unit": "EUR/MWh", "note": "per month, fields as in prices/daily",
           "months": months,
           "zones": {z: columns([monthly[z][m].row() if m in monthly[z] else None for m in months]) for z in zones}}
    out.put("prices/monthly.json", render(doc, "zones"))

    # hourly means per UTC month
    all_hours = sorted({h for z in zones for h in hourly[z]})
    hourly_months = sorted({h[:7] for h in all_hours})
    for m in hourly_months:
        start = datetime(int(m[:4]), int(m[5:7]), 1, tzinfo=UTC)
        end = datetime(start.year + (start.month == 12), start.month % 12 + 1, 1, tzinfo=UTC)
        n = int((end - start) / timedelta(hours=1))
        keys = [fmt_hour(start + timedelta(hours=i)) for i in range(n)]
        zdoc = {}
        for z in zones:
            vals = [clean_number(hourly[z][k][0] / hourly[z][k][1], 2) if k in hourly[z] else None for k in keys]
            if any(v is not None for v in vals):
                zdoc[z] = vals
        out.put(f"prices/hourly/{m}.json", render(
            {"month": m, "unit": "EUR/MWh", "note": "hourly mean, UTC", "start": keys[0], "hours": n, "zones": zdoc},
            "zones"))

    # native resolution (15-minute slots) of the last days, for Dnes / zítra
    native_days = days[-(config.PRICE_NATIVE_DAYS + 1):]
    by_slot = {z: {t: v for t, v, _ in data[z]} for z in zones}
    step = {z: {t: dur for t, _, dur in data[z]} for z in zones}
    for d in native_days:
        a = datetime.strptime(d, "%Y-%m-%d").replace(tzinfo=tz).astimezone(UTC)
        b = (datetime.strptime(d, "%Y-%m-%d") + timedelta(days=1)).replace(tzinfo=tz).astimezone(UTC)
        n = int((b - a) / SLOT)
        zdoc = {}
        for z in zones:
            vals = []
            for i in range(n):
                t = a + i * SLOT
                v = by_slot[z].get(t)
                if v is None:  # hourly market time unit: the value of the hour's start
                    h = t.replace(minute=0)
                    v = by_slot[z].get(h) if step[z].get(h) == 1.0 else None
                vals.append(clean_number(v, 2))
            if any(v is not None for v in vals):
                zdoc[z] = vals
        out.put(f"prices/day/{d}.json", render(
            {"date": d, "tz": config.PRICE_TZ, "unit": "EUR/MWh", "start": fmt_hour(a), "step": 15, "n": n,
             "zones": zdoc}, "zones"))

    last = max(data[z][-1][0] for z in zones)
    log.info("prices: %d zones, %s .. %s, %d native days", len(zones), days[0], days[-1], len(native_days))
    return {
        "tz": config.PRICE_TZ, "unit": "EUR/MWh", "attribution": config.PRICE_ATTRIBUTION,
        "from": days[0], "to": days[-1], "last": fmt_hour(last),
        "years": [int(y) for y in years], "months": months, "hourly_months": hourly_months,
        "days": native_days, "zones": zone_meta,
        "_data": data,
    }


SCHEMA = """
-- day-ahead price per market time unit (15 min since 2025-10-01, 60 min before), ts = UTC start
CREATE TABLE price_zones(code TEXT PRIMARY KEY, bzn TEXT, name TEXT, country TEXT);
CREATE TABLE prices(zone TEXT NOT NULL, ts TEXT NOT NULL, minutes INTEGER NOT NULL, eur_mwh REAL NOT NULL,
                    PRIMARY KEY(zone, ts)) WITHOUT ROWID;
"""


def to_sqlite(con, meta: dict):
    con.executescript(SCHEMA)
    con.execute("INSERT INTO meta VALUES (?, ?)", ("prices_attribution", config.PRICE_ATTRIBUTION))
    con.executemany("INSERT INTO price_zones VALUES (?, ?, ?, ?)",
                    [(z["code"], z["bzn"], z["name"], z["country"]) for z in meta["zones"]])
    con.executemany("INSERT INTO prices VALUES (?, ?, ?, ?)",
                    ((z, fmt_hour(t), int(dur * 60), v) for z, rows in sorted(meta["_data"].items())
                     for t, v, dur in rows))
