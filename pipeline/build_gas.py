"""Natural gas for the web (area Plyn), called by build.py.

Flows (ENTSOG, data/raw/gas_flows/): the physical flow of every cross-border border per gas day,
in both directions, plus LNG send-out per country ->
  gas/flows_daily/<year>.json
Storage (GIE AGSI+, data/raw/gas_storage/<cc>/<year>.json) ->
  gas/storage/<cc>.json       per year and day of the year: % full and TWh in storage
  gas/storage_latest.json     every country's latest day with comparisons (week ago, year ago,
                              mean of the previous 5 years on the same day)
  gas/meta.json               countries, periods, map centres, attribution

How a border's flow is computed (one gas day, direction A -> B): ENTSOG lists each interconnection
point once per pair of operators, and the same gas is often reported twice: as exit by A's operator
and entry by B's operator, by two co-operators on one side, or at a physical point *and* at the
virtual interconnection point (VIP) that bundles it. So:
  1. per point: the sum of the entries of B's operators (each operator once); exits of A's operators
     only when no entry is reported;
  2. a VIP named after physical points (VIP Brandov, VIP Oberkappel) forms a group with them: the
     group counts max(VIP, sum of its points);
  3. hub VIPs (VIP TTF-THE-H: named after market areas) cover the whole border: the border counts
     max(sum of the remaining points, sum of the hub VIPs).
This matches the totals of the other side within a few per cent on the main routes; the result
is an estimate, see README.
"""
from __future__ import annotations

import json
import logging
import re
from collections import defaultdict
from datetime import date, timedelta

import config
from build_world import render_lines
from common import clean_number, read_raw

log = logging.getLogger("build")


# --------------------------------------------------------------------------
# Flows
# --------------------------------------------------------------------------
def vip_tokens(label: str) -> list[str]:
    """Place names in a VIP label ('VIP Kiefersfelden-Pfronten' -> ['kiefersfelden', 'pfronten']).
    Market-area names (TTF, THE, NCG, PEG...) are short or not places of a physical point."""
    words = re.split(r"[\s\-/()]+", label[3:].lower())
    return [w for w in words if len(w) >= 4]


class Border:
    """All points of one direction of one border, with the rules of the module docstring."""

    def __init__(self, pts: list[dict]):
        by_point: dict[str, dict] = {}
        for p in pts:
            e = by_point.setdefault(p["point"], {"label": p["label"], "entry": set(), "exit": set()})
            if p["to_op"]:
                e["entry"].add(f"{p['to_op']}|{p['point']}|entry")
            if p["from_op"]:
                e["exit"].add(f"{p['from_op']}|{p['point']}|exit")
        self.points = by_point
        ips = [k for k, v in by_point.items() if not v["label"].upper().startswith("VIP")]
        vips = [k for k, v in by_point.items() if v["label"].upper().startswith("VIP")]
        self.groups: list[tuple[str, list[str]]] = []
        self.hubs: list[str] = []
        used: set[str] = set()
        for v in sorted(vips):
            toks = vip_tokens(by_point[v]["label"])
            members = [ip for ip in sorted(ips) if ip not in used and any(t in by_point[ip]["label"].lower() for t in toks)]
            if members:
                self.groups.append((v, members))
                used.update(members)
            else:
                self.hubs.append(v)
        self.rest = [ip for ip in sorted(ips) if ip not in used]

    def point_value(self, point: str, vals: dict) -> float | None:
        p = self.points[point]
        ent = [vals[k] for k in p["entry"] if vals.get(k) is not None]
        if ent:
            return sum(ent)
        ex = [vals[k] for k in p["exit"] if vals.get(k) is not None]
        return sum(ex) if ex else None

    def value(self, vals: dict) -> float | None:
        def total(points):
            xs = [x for x in (self.point_value(pt, vals) for pt in points) if x is not None]
            return sum(xs) if xs else None

        parts = []
        for v, members in self.groups:
            a, b = self.point_value(v, vals), total(members)
            parts.append(None if a is None and b is None else max(a or 0, b or 0))
        a, b = total(self.rest), total(self.hubs)
        parts.append(None if a is None and b is None else max(a or 0, b or 0))
        known = [x for x in parts if x is not None]
        return sum(known) if known else None


def load_flows() -> tuple[dict, dict[str, dict[str, float]]]:
    path = config.GAS_FLOWS_RAW_DIR / "points.json"
    if not path.exists():
        return {}, {}
    points = json.loads(path.read_text(encoding="utf-8"))["points"]
    days: dict[str, dict[str, float]] = {}
    for f in sorted(config.GAS_FLOWS_RAW_DIR.glob("????-??.json")):
        _, rows = read_raw(f)
        for d, vals in rows.items():
            days[d] = {k: v for k, v in vals.items() if v is not None}
    return points, days


def code(cc: str | None) -> str | None:
    return config.GAS_CODE_MAP.get(cc, cc) if cc else None


def build_flows(out) -> dict | None:
    points, days = load_flows()
    if not days:
        log.warning("no gas flow data in %s - run fetch_gas.py", config.GAS_FLOWS_RAW_DIR)
        return None
    pairs: dict[tuple[str, str], list[dict]] = defaultdict(list)
    lng: dict[str, set[str]] = defaultdict(set)
    for p in points.values():
        a, b = code(p["from"]), code(p["to"])
        if p["kind"] == "lng":
            if p["to_op"]:
                lng[b].add(f"{p['to_op']}|{p['point']}|entry")
        elif a and b and a != b and a not in config.GAS_SKIP and b not in config.GAS_SKIP:
            pairs[(a, b)].append(p)
    borders = {k: Border(v) for k, v in pairs.items()}

    day_list = sorted(days)
    flows: dict[tuple[str, str], list] = {}
    for (a, b), br in borders.items():
        vals = [br.value(days[d]) for d in day_list]
        if any(v is not None for v in vals):
            flows[(a, b)] = vals
    lng_vals = {}
    for cc, keys in lng.items():
        vals = []
        for d in day_list:
            xs = [days[d][k] for k in keys if k in days[d]]
            vals.append(sum(xs) if xs else None)
        if any(v for v in vals):
            lng_vals[cc] = vals

    # one key per border (a < b), ab = a -> b
    keys = sorted({tuple(sorted(k)) for k in flows})
    countries = sorted({c for k in keys for c in k} | set(lng_vals))
    years = sorted({d[:4] for d in day_list})
    for y in years:
        idx = [i for i, d in enumerate(day_list) if d.startswith(y)]
        bdoc = {}
        for a, b in keys:
            ab, ba = flows.get((a, b)), flows.get((b, a))
            col = lambda arr: [clean_number(arr[i], 1) if arr else None for i in idx]  # noqa: E731
            if any((ab and ab[i] is not None) or (ba and ba[i] is not None) for i in idx):
                bdoc[f"{a}-{b}"] = {"ab": col(ab), "ba": col(ba)}
        ldoc = {cc: [clean_number(v[i], 1) for i in idx] for cc, v in sorted(lng_vals.items())
                if any(v[i] is not None for i in idx)}
        doc = {"year": int(y), "unit": "GWh/d", "note": "gas days (06:00-06:00 CET); ab = physical flow from the first to the "
               "second country of the key, ba = opposite direction; lng = send-out of LNG terminals into the grid",
               "days": [day_list[i] for i in idx], "borders": bdoc, "lng": ldoc}
        out.put(f"gas/flows_daily/{y}.json", render_lines(doc, ("borders", "lng")))

    names = {**{k: v["name"] for k, v in config.COUNTRY_INFO.items()}, **{k: v["name"] for k, v in config.GAS_EXTRA.items()}}
    centers = {**{k: v["center"] for k, v in config.COUNTRY_INFO.items()}, **{k: v["center"] for k, v in config.GAS_EXTRA.items()}}
    downloaded = (config.GAS_FLOWS_RAW_DIR / "downloaded.txt")
    log.info("gas flows: %d borders, %d LNG countries, %s .. %s", len(keys), len(lng_vals), day_list[0], day_list[-1])
    return {
        "from": day_list[0], "to": day_list[-1], "years": [int(y) for y in years],
        "downloaded": downloaded.read_text().strip() if downloaded.exists() else None,
        "borders": [[a, b] for a, b in keys],
        "countries": [{"code": c, "name": names.get(c, c.upper()), "center": centers.get(c), "lng": c in lng_vals}
                      for c in countries],
        "_days": day_list, "_flows": flows, "_lng": lng_vals,
    }


# --------------------------------------------------------------------------
# Storage
# --------------------------------------------------------------------------
def load_storage() -> dict[str, dict[str, dict]]:
    out: dict[str, dict[str, dict]] = {}
    base = config.GAS_STORAGE_RAW_DIR
    if not base.exists():
        return out
    for d in sorted(p for p in base.iterdir() if p.is_dir()):
        rows = {}
        for f in sorted(d.glob("*.json")):
            rows.update(read_raw(f)[1])
        if rows:
            out[d.name] = rows
    return out


def build_storage(out) -> dict | None:
    data = load_storage()
    if not data:
        log.warning("no gas storage data in %s - run fetch_gas.py with AGSI_API_KEY", config.GAS_STORAGE_RAW_DIR)
        return None
    names = {**{k: v["name"] for k, v in config.COUNTRY_INFO.items()}, **config.AGSI_NAMES}
    latest, meta = {}, []
    for cc, rows in sorted(data.items()):
        ds = sorted(d for d, v in rows.items() if v.get("full") is not None)
        if not ds:
            continue
        years = sorted({d[:4] for d in ds})
        ydoc = {}
        for y in years:
            n = 366 if int(y) % 4 == 0 else 365
            start = date(int(y), 1, 1)
            full, gas = [None] * n, [None] * n
            for i in range(n):
                v = rows.get((start + timedelta(days=i)).isoformat())
                if v:
                    full[i] = clean_number(v.get("full"), 1)
                    gas[i] = clean_number(v.get("gas"), 2)
            ydoc[y] = {"full": full, "gas": gas}
        out.put(f"gas/storage/{cc}.json", render_lines(
            {"country": cc, "unit": {"full": "%", "gas": "TWh"}, "note": "per calendar year, index = day of the year (gas day start)",
             "years": ydoc}, ("years",)))

        last = ds[-1]
        v = rows[last]
        ld = date.fromisoformat(last)

        def full_on(d: date):
            x = rows.get(d.isoformat())
            return x.get("full") if x else None

        def years_back(k: int):  # the same day k years earlier (28 Feb for 29 Feb)
            return full_on(date(ld.year - k, ld.month, min(ld.day, 28) if ld.month == 2 else ld.day))

        prev = [years_back(k) for k in range(1, 6)]
        latest[cc] = {
            "date": last, "full": clean_number(v.get("full"), 2), "gas": clean_number(v.get("gas"), 2),
            "wgv": clean_number(v.get("wgv"), 2), "inj": clean_number(v.get("inj"), 1), "wd": clean_number(v.get("wd"), 1),
            "cons": clean_number(v.get("cons"), 1),
            "week": clean_number(full_on(ld - timedelta(days=7)), 2),
            "year": clean_number(prev[0], 2),
            "avg5": clean_number(sum(prev) / 5, 2) if all(x is not None for x in prev) else None,
        }
        meta.append({"code": cc, "name": names.get(cc, cc.upper()), "from": ds[0], "to": last, "years": [int(y) for y in years]})
    out.put("gas/storage_latest.json", render_lines(
        {"note": "latest gas day per country: full (%), gas and wgv (TWh), inj/wd (GWh/d), cons = annual consumption (TWh); "
                 "week / year = % full 7 days / 1 year earlier, avg5 = mean % full on the same day of the previous 5 years",
         "countries": latest}, ("countries",)))
    log.info("gas storage: %d countries, up to %s", len(meta), max(m["to"] for m in meta))
    return {"countries": meta, "updated": max(m["to"] for m in meta), "_data": data}


def public(d: dict | None) -> dict | None:
    return None if d is None else {k: v for k, v in d.items() if not k.startswith("_")}


def build(out) -> dict | None:
    flows = build_flows(out)
    storage = build_storage(out)
    if not flows and not storage:
        return None
    out.put("gas/meta.json", render_lines(
        {"flows": public(flows), "storage": public(storage), "attribution": config.GAS_ATTRIBUTION}, ()))
    return {"flows": flows, "storage": storage}


SCHEMA = """
-- physical gas flow per gas day and direction of a border (GWh/d, estimate from ENTSOG points, see build_gas.py)
CREATE TABLE gas_flows(day TEXT NOT NULL, from_country TEXT NOT NULL, to_country TEXT NOT NULL, gwh REAL NOT NULL,
                       PRIMARY KEY(day, from_country, to_country)) WITHOUT ROWID;
-- LNG send-out into the grid per country (GWh/d)
CREATE TABLE gas_lng(day TEXT NOT NULL, country TEXT NOT NULL, gwh REAL NOT NULL, PRIMARY KEY(day, country)) WITHOUT ROWID;
-- gas storage per country (eu = EU total) and gas day: % full, TWh in storage, working gas volume (TWh),
-- injection / withdrawal (GWh/d)
CREATE TABLE gas_storage(country TEXT NOT NULL, day TEXT NOT NULL, full_pct REAL, gas_twh REAL, wgv_twh REAL,
                         injection_gwh REAL, withdrawal_gwh REAL, PRIMARY KEY(country, day)) WITHOUT ROWID;
"""


def to_sqlite(con, gas: dict):
    con.executescript(SCHEMA)
    con.execute("INSERT INTO meta VALUES (?, ?)", ("gas_attribution", config.GAS_ATTRIBUTION))
    f = gas.get("flows")
    if f and "_flows" in f:
        days = f["_days"]
        con.executemany("INSERT INTO gas_flows VALUES (?, ?, ?, ?)",
                        ((days[i], a, b, round(v, 3)) for (a, b), vals in sorted(f["_flows"].items())
                         for i, v in enumerate(vals) if v is not None))
        con.executemany("INSERT INTO gas_lng VALUES (?, ?, ?)",
                        ((days[i], cc, round(v, 3)) for cc, vals in sorted(f["_lng"].items())
                         for i, v in enumerate(vals) if v is not None))
    s = gas.get("storage")
    if s and "_data" in s:
        con.executemany("INSERT INTO gas_storage VALUES (?, ?, ?, ?, ?, ?, ?)",
                        ((cc, d, v.get("full"), v.get("gas"), v.get("wgv"), v.get("inj"), v.get("wd"))
                         for cc, rows in sorted(s["_data"].items()) for d, v in sorted(rows.items())))
