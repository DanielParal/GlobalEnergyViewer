"""What each country has (site/data/world/reserves.json) from
- data/raw/world/reserves.json: oil, gas, coal (EIA) and battery minerals (USGS), both via
  Our World in Data (fetch_reserves.py)
- data/raw/world/uranium.json: uranium resources (Red Book, hand-maintained)
- data/raw/world/potential.json: potential of solar and wind (tools/make_potential.py)
Called by build.py; no network, deterministic.

    world/reserves.json   groups of resources; per resource: Czech name, unit, year, world total,
                          definition, source; per country: the latest value in the resource's unit
                          (0 = none), years that differ from the resource's year, the latest yearly
                          electricity demand (Ember, to compare with the potential of wind), EU members
"""
from __future__ import annotations

import json
import logging
import math

import config
from build_world import render_lines

log = logging.getLogger("build")
OWID_SOURCE = {"oil": "EIA", "gas": "EIA", "coal": "EIA"}  # the rest of RESERVES_SERIES: USGS


def sig(x: float, digits: int = 4):
    """Round to significant digits -> stable JSON (ints stay ints)."""
    if x == 0:
        return 0
    r = round(x, digits - 1 - int(math.floor(math.log10(abs(x)))))
    return int(r) if r == int(r) and abs(r) >= 1 else r


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def load() -> dict | None:
    """Raw inputs in their own units, or None without any of them."""
    owid: dict[str, dict[str, dict[int, float]]] = {}
    doc = read_json(config.RESERVES_RAW_PATH)
    if doc:
        for r in doc["rows"]:
            for k, v in zip(doc["series"], r["v"]):
                if v is not None:
                    owid.setdefault(r["c"], {}).setdefault(k, {})[r["y"]] = v
    raw = {"owid": owid, "uranium": read_json(config.URANIUM_RAW_PATH),
           "potential": read_json(config.POTENTIAL_RAW_PATH)}
    return raw if owid or raw["uranium"] or raw["potential"] else None


def latest_demand(world: dict | None) -> tuple[dict, int | None]:
    """{code: TWh} of each country's newest year with demand (Ember), and the most common year."""
    out, years = {}, {}
    for code, rows in ((world or {}).get("yearly") or {}).items():
        ys = [y for y, r in rows.items() if r.get("demand")]
        if ys and len(code) == 3 and code.isupper():
            y = max(ys)
            out[code] = sig(rows[y]["demand"], 3)
            years[y] = years.get(y, 0) + 1
    return dict(sorted(out.items())), (int(max(years, key=years.get)) if years else None)


def build(out, world: dict | None) -> dict | None:
    raw = load()
    if raw is None:
        log.info("reserves: no data in %s - run fetch_reserves.py", config.WORLD_RAW_DIR)
        return None
    known = {e["code"] for e in (world or {}).get("entities", []) if not e.get("agg")}
    spec = {k: (name, unit, factor, definition) for k, name, unit, factor, definition in config.RESERVES}
    data: dict[str, dict] = {}
    years: dict[str, dict] = {}
    res: dict[str, dict] = {}

    def put(code: str, key: str, v: float):
        if known and code not in known:
            return  # e.g. Liechtenstein in the solar study: no Czech name, no shape on the map
        data.setdefault(code, {})[key] = sig(v)

    # ------------------------------------------------ OWID: EIA fuels, USGS minerals
    for key, *_ in config.RESERVES_SERIES:
        name, unit, factor, definition = spec[key]
        series = {c: s[key] for c, s in raw["owid"].items() if key in s and c != "WLD"}
        newest = max((y for s in series.values() for y in s), default=None)
        if newest is None:
            continue
        src = OWID_SOURCE.get(key, "USGS")
        # USGS lists only the main countries each year and puts the rest under "other countries",
        # so a country missing in the newest year is part of that; EIA covers every country
        max_age = 0 if src == "USGS" else config.RESERVES_MAX_AGE_Y
        total = 0.0
        for code, s in sorted(series.items()):
            y = max(s)
            if y < newest - max_age:
                continue  # e.g. a value last reported in the 1980s
            total += s[y] * factor
            put(code, key, s[y] * factor)
            if y != newest:
                years.setdefault(code, {})[key] = y
        # world: the published world value, unless the countries add up to more (OWID's World row
        # for 2021 leaves out the USA, whose oil and gas end in 2020); minerals: USGS's world total
        # includes "other countries" that are not listed one by one
        wld = raw["owid"].get("WLD", {}).get(key, {}).get(newest)
        world_v = max(total, (wld or 0) * factor)
        res[key] = {"key": key, "name": name, "unit": unit, "year": newest, "world": sig(world_v), "def": definition,
                    "source": f"{src} (přes Our World in Data)"}
        if src == "USGS" and world_v - total > 0.01 * world_v:  # less is just USGS's rounding of the total
            res[key]["other"] = sig(world_v - total)

    # --------------------------------------------------------- uranium (Red Book)
    u = raw["uranium"]
    if u:
        name, unit, factor, definition = spec["uranium"]
        listed = sum(u["countries"].values())
        if listed + u["other"] != u["world"]:
            log.warning("reserves: uranium countries + other = %d, world = %d (check %s)",
                        listed + u["other"], u["world"], config.URANIUM_RAW_PATH.name)
        for code, v in sorted(u["countries"].items()):
            put(code, "uranium", v * factor)
        res["uranium"] = {"key": "uranium", "name": name, "unit": unit, "year": int(u["as_of"][:4]),
                          "as_of": u["as_of"], "world": sig(u["world"] * factor), "other": sig(u["other"] * factor),
                          "def": definition, "source": "OECD-NEA a IAEA, Red Book (přes World Nuclear Association)"}

    # ------------------------------------------------------ potential of solar and wind
    pot = raw["potential"]
    if pot:
        for key, src_key, source in (("solar", "solar", "Světová banka a Solargis, Global Solar Atlas"),
                                     ("wind_on", "wind_onshore", "NREL"), ("wind_off", "wind_offshore", "NREL")):
            p = pot.get(src_key)
            if not p:
                continue
            name, unit, factor, definition = spec[key]
            vals = {c: v * factor for c, v in p["values"].items() if v is not None}
            for code, v in sorted(vals.items()):
                put(code, key, v)
            r = {"key": key, "name": name, "unit": unit, "year": p["year"], "def": definition, "source": source}
            if key == "solar":
                r["kind"] = "quality"  # yield per kWp: no sums, no shares of the world
            else:
                r["world"] = sig(sum(vals.values()))
            res[key] = r

    # countries without anything are left out; a known 0 stays ('nemá' instead of 'bez údajů')
    data = {c: v for c, v in sorted(data.items()) if any(x > 0 for x in v.values())}
    years = {c: y for c, y in sorted(years.items()) if c in data}
    demand, demand_year = latest_demand(world)
    groups = [{"key": g, "name": n, "items": [k for k in items if k in res]} for g, n, items in config.RESERVE_GROUPS]
    doc = {
        "groups": [g for g in groups if g["items"]],
        "resources": [res[k] for k, *_ in config.RESERVES if k in res],
        "eu27": config.EU27,
        "years": years,
        "demand_year": demand_year,
        "demand": {c: v for c, v in demand.items() if c in data},
        "data": data,
    }
    out.put("world/reserves.json", render_lines(doc, ("groups", "resources", "data")))
    log.info("reserves: %d countries; %s", len(data), ", ".join(f"{k} {r['year']}" for k, r in res.items()))
    return raw


SQL = """
-- reserves as published: oil and gas (m3) and coal (t) from EIA, minerals (t, metal content) from USGS,
-- by year, entity 'WLD' = world; uranium resources (tU, Red Book, one date, entity 'other' = the rest);
-- potential: solar (kWh/kWp/day, average yield) and wind onshore / offshore (PWh/yr, technical)
CREATE TABLE world_reserves(entity TEXT NOT NULL, resource TEXT NOT NULL, year INTEGER NOT NULL,
                            value REAL NOT NULL, unit TEXT NOT NULL,
                            PRIMARY KEY(entity, resource, year)) WITHOUT ROWID;
"""


def to_sqlite(con, raw: dict):
    con.executescript(SQL)
    units = {k: "m3" if unit == "cubic meters" else "t" for k, *_, unit in config.RESERVES_SERIES}
    rows = [(code, k, y, v, units[k]) for code in sorted(raw["owid"])
            for k, series in sorted(raw["owid"][code].items()) for y, v in sorted(series.items())]
    u = raw["uranium"]
    if u:
        year = int(u["as_of"][:4])
        rows += [(code, "uranium", year, v, "tU") for code, v in sorted(u["countries"].items())]
        rows.append(("other", "uranium", year, u["other"], "tU"))
    for key, p in sorted((raw["potential"] or {}).items()):
        rows += [(code, key, p["year"], v, p["unit"]) for code, v in sorted(p["values"].items()) if v is not None]
    con.executemany("INSERT INTO world_reserves VALUES (?, ?, ?, ?, ?)", rows)
    con.execute("INSERT INTO meta VALUES ('reserves_attribution', ?)",
                ("Reserves: U.S. EIA and USGS via Our World in Data (CC BY 4.0); uranium: OECD-NEA & IAEA Red Book "
                 "via World Nuclear Association; solar: World Bank/ESMAP & Solargis (CC BY 4.0); wind: NREL (CC BY 4.0)",))
