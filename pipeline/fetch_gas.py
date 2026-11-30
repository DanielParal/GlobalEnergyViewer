#!/usr/bin/env python3
"""Download natural gas data into data/raw/:

  flows    physical flows per gas day at the cross-border interconnection points and LNG terminals,
           from the ENTSOG Transparency Platform (no key) -> data/raw/gas_flows/<yyyy-mm>.json
           + the point list data/raw/gas_flows/points.json
  storage  filling of the gas storages per country and the EU, from GIE AGSI+ (free key in
           AGSI_API_KEY, environment or .env; skipped with a warning without it)
           -> data/raw/gas_storage/<cc>/<yyyy>.json

Examples
    python pipeline/fetch_gas.py                         # both, last 10 days
    python pipeline/fetch_gas.py --only flows --from 2025-01-01
    python pipeline/fetch_gas.py --only storage --from 2020-01-01
"""
from __future__ import annotations

import argparse
import hashlib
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
from common import merge_rows, read_key, read_raw, render_raw, write_if_changed  # noqa: E402

log = logging.getLogger("fetch_gas")


class FetchError(Exception):
    pass


def http_get(session: requests.Session, url: str, params: dict, headers: dict | None = None,
             cache_dir: Path | None = None, cache_ttl_h: float = 6, timeout: int = 120) -> dict:
    """GET JSON with a small file cache and 3 retries on network errors / 5xx / 429."""
    cache = None
    if cache_dir is not None:
        key = url + "?" + "&".join(f"{k}={params[k]}" for k in sorted(params))
        cache = cache_dir / (hashlib.sha1(key.encode()).hexdigest()[:16] + ".json")
        if cache.exists() and (time.time() - cache.stat().st_mtime) / 3600 < cache_ttl_h:
            return json.loads(cache.read_text(encoding="utf-8"))
    for attempt in range(4):
        try:
            resp = session.get(url, params=params, headers=headers or {}, timeout=timeout)
        except requests.RequestException as e:
            err = str(e)
        else:
            if resp.status_code == 200:
                try:
                    data = resp.json()
                except ValueError as e:
                    raise FetchError(f"not JSON: {resp.text[:120]!r}") from e
                if cache is not None:
                    cache.parent.mkdir(parents=True, exist_ok=True)
                    cache.write_text(json.dumps(data), encoding="utf-8")
                return data
            if resp.status_code == 404:
                return {}
            err = f"HTTP {resp.status_code}: {resp.text[:160]!r}"
            if resp.status_code < 500 and resp.status_code != 429:
                raise FetchError(err)
        if attempt == 3:
            raise FetchError(f"{err} (after 3 retries)")
        wait = (20, 60, 120)[attempt]
        log.warning("%s, retry in %d s", err, wait)
        time.sleep(wait)
    raise AssertionError("unreachable")


def store_rows(kind: str, path: Path, header: dict, new_rows: dict) -> bool:
    _, old = read_raw(path)
    merged = merge_rows(old, new_rows)
    if not merged:
        return False
    return write_if_changed(path, render_raw(header, merged, kind))


# --------------------------------------------------------------------------
# ENTSOG: physical flows
# --------------------------------------------------------------------------
def entsog_points(session: requests.Session, use_cache: bool) -> dict[str, dict]:
    """Interconnections that cross a border (transmission <-> transmission) or bring LNG into a
    transmission system. Key = 'from_op|point|to_op'. Merged into points.json (old ones are kept,
    their history stays meaningful)."""
    doc = http_get(session, config.ENTSOG_API + "/interconnections", {"limit": -1},
                   cache_dir=config.CACHE_DIR / "gas" if use_cache else None, cache_ttl_h=24)
    rows = doc.get("interconnections")
    if not rows:
        raise FetchError("ENTSOG interconnections: empty answer")
    pts = {}
    for r in rows:
        ft, tt = r.get("fromInfrastructureTypeLabel"), r.get("toInfrastructureTypeLabel")
        fc, tc = r.get("fromCountryKey"), r.get("toCountryKey")
        cross = ft == "Transmission" and tt == "Transmission" and fc and tc and fc != tc
        lng = ft == "LNG Terminals" and tt == "Transmission" and tc
        if not (cross or lng) or r.get("isInvalid"):
            continue
        key = f"{r.get('fromOperatorKey') or '-'}|{r['pointKey']}|{r.get('toOperatorKey') or '-'}"
        pts[key] = {
            "point": r["pointKey"], "label": r.get("pointLabel") or "", "kind": "lng" if lng else "ip",
            "from": (fc or "").lower() or None, "to": tc.lower(),
            "from_op": r.get("fromOperatorKey"), "to_op": r.get("toOperatorKey"),
        }
    path = config.GAS_FLOWS_RAW_DIR / "points.json"
    old = json.loads(path.read_text(encoding="utf-8"))["points"] if path.exists() else {}
    merged = {**old, **pts}
    text = "{\n" + f'  "note": {json.dumps("ENTSOG interconnection points used for the gas flows (key = from operator|point|to operator); kind ip = cross-border, lng = LNG terminal -> transmission")},\n'
    text += f'  "source": "ENTSOG Transparency Platform /api/v1/interconnections",\n  "points": {{\n'
    items = sorted(merged.items())
    text += ",\n".join(f"    {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}" for k, v in items)
    text += "\n  }\n}\n"
    write_if_changed(path, text)
    log.info("ENTSOG: %d points (%d cross-border, %d LNG)", len(merged),
             sum(1 for p in merged.values() if p["kind"] == "ip"), sum(1 for p in merged.values() if p["kind"] == "lng"))
    return merged


def entsog_flows(session: requests.Session, start: date, end: date, use_cache: bool) -> tuple[int, list[str]]:
    points = entsog_points(session, use_cache)
    # the measurements that describe these points: exit on the sending side, entry on the receiving one
    wanted = set()
    for p in points.values():
        if p["to_op"]:
            wanted.add((p["to_op"], p["point"], "entry"))
        if p["kind"] == "ip" and p["from_op"]:
            wanted.add((p["from_op"], p["point"], "exit"))
    rows: dict[str, dict[str, float | None]] = defaultdict(dict)
    cur = start
    n_req = 0
    while cur <= end:
        to = min(cur + timedelta(days=config.ENTSOG_WINDOW_DAYS - 1), end)
        recent = to >= date.today() - timedelta(days=config.RECENT_DAYS)
        params = {"from": cur.isoformat(), "to": to.isoformat(), "indicator": "Physical Flow",
                  "periodType": "day", "timezone": "CET", "limit": -1}
        doc = http_get(session, config.ENTSOG_API + "/operationaldata", params,
                       cache_dir=config.CACHE_DIR / "gas" if use_cache else None,
                       cache_ttl_h=6 if recent else 24 * 365)
        n_req += 1
        data = doc.get("operationaldata") or []
        kept = 0
        for r in data:
            k = (r.get("operatorKey"), r.get("pointKey"), r.get("directionKey"))
            if k not in wanted:
                continue
            if r.get("unit") != "kWh/d":
                log.warning("ENTSOG %s: unexpected unit %r - skipped", "|".join(k), r.get("unit"))
                continue
            v = r.get("value")
            day = (r.get("periodFrom") or "")[:10]
            if not day:
                continue
            rows[day]["|".join(k)] = float(v) / 1e6 if v not in (None, "") else None  # kWh/d -> GWh/d
            kept += 1
        log.info("ENTSOG %s..%s: %d records, %d used", cur, to, len(data), kept)
        cur = to + timedelta(days=1)
        if cur <= end:
            time.sleep(config.ENTSOG_PAUSE_S)
    changed = []
    by_month: dict[str, dict] = defaultdict(dict)
    for day, vals in rows.items():
        by_month[day[:7]][day] = vals
    for month, new in sorted(by_month.items()):
        path = config.GAS_FLOWS_RAW_DIR / f"{month}.json"
        header = {"month": month, "unit": "GWh/d",
                  "note": "physical flow per gas day (CET); series = operator|point|direction (ENTSOG keys), see points.json",
                  "source": "ENTSOG Transparency Platform /api/v1/operationaldata, indicator Physical Flow",
                  "license": "ENTSOG TP Terms and Conditions of Use; cite as 'ENTSOG TP [DD-MM-YYYY] https://transparency.entsog.eu/'"}
        if store_rows("gas_flows", path, header, new):
            changed.append(str(path.relative_to(config.ROOT)))
    # the date of the last download is part of ENTSOG's required citation
    stamp = config.GAS_FLOWS_RAW_DIR / "downloaded.txt"
    write_if_changed(stamp, date.today().isoformat() + "\n")
    log.info("ENTSOG: %d requests, %d days, %d file(s) changed", n_req, len(rows), len(changed))
    return len(rows), changed


# --------------------------------------------------------------------------
# AGSI+: storage
# --------------------------------------------------------------------------
AGSI_FIELDS = {  # AGSI field -> our series (units: % / TWh / GWh/d)
    "full": "full", "gasInStorage": "gas", "workingGasVolume": "wgv",
    "injection": "inj", "withdrawal": "wd", "consumption": "cons",
}


def num(v) -> float | None:
    if v in (None, "", "-"):
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def agsi_storage(session: requests.Session, key: str, start: date, end: date, use_cache: bool) -> tuple[int, list[str], list[str]]:
    changed, failed = [], []
    days = 0
    for cc in config.AGSI_COUNTRIES:
        params = {"from": start.isoformat(), "to": end.isoformat(), "size": 300}
        params.update({"type": "eu"} if cc == "eu" else {"country": cc})
        rows: dict[str, dict] = {}
        page, last = 1, 1
        try:
            while page <= last:
                doc = http_get(session, config.AGSI_API, {**params, "page": page}, headers={"x-key": key},
                               cache_dir=config.CACHE_DIR / "gas" if use_cache else None, cache_ttl_h=6)
                if not isinstance(doc, dict) or "data" not in doc:
                    # a wrong or missing key gives HTTP 200 with a message instead of data
                    raise FetchError(f"no data in answer: {json.dumps(doc)[:160]}")
                last = int(doc.get("last_page") or 1)
                for r in doc["data"]:
                    d = r.get("gasDayStart")
                    if not d or r.get("status") == "N":
                        continue
                    rows[d] = {ours: num(r.get(theirs)) for theirs, ours in AGSI_FIELDS.items()}
                page += 1
                time.sleep(config.AGSI_PAUSE_S)
        except FetchError as e:
            log.error("AGSI %s: FAILED %s", cc, e)
            failed.append(f"{cc}: {e}")
            continue
        by_year: dict[str, dict] = defaultdict(dict)
        for d, vals in rows.items():
            by_year[d[:4]][d] = vals
        for y, new in sorted(by_year.items()):
            path = config.GAS_STORAGE_RAW_DIR / cc / f"{y}.json"
            header = {"country": cc, "year": int(y),
                      "units": {"full": "%", "gas": "TWh", "wgv": "TWh", "inj": "GWh/d", "wd": "GWh/d", "cons": "TWh/yr"},
                      "note": "per gas day (start date): full = gas in storage / working gas volume, wgv = working gas volume, "
                              "inj / wd = injection / withdrawal, cons = annual consumption of the country",
                      "source": "GIE AGSI+ https://agsi.gie.eu", "license": "free use with attribution 'GIE AGSI'"}
            if store_rows("gas_storage", path, header, new):
                changed.append(str(path.relative_to(config.ROOT)))
        days += len(rows)
        log.info("AGSI %-3s %d days", cc, len(rows))
    return days, changed, failed


# --------------------------------------------------------------------------
def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--only", choices=["flows", "storage"], help="download just one of the two")
    p.add_argument("--days", type=int, default=config.GAS_DEFAULT_DAYS, help="re-download the last N days (default %(default)s)")
    p.add_argument("--from", dest="date_from", type=date.fromisoformat)
    p.add_argument("--to", dest="date_to", type=date.fromisoformat)
    p.add_argument("--no-cache", action="store_true")
    p.add_argument("--verbose", "-v", action="store_true")
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)-7s %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("urllib3").setLevel(logging.WARNING)
    end = args.date_to or date.today()
    start = args.date_from or end - timedelta(days=args.days)
    session = requests.Session()
    session.headers["User-Agent"] = config.USER_AGENT
    use_cache = not args.no_cache
    errors, summary = [], []

    if args.only in (None, "flows"):
        try:
            n, changed = entsog_flows(session, start, end, use_cache)
            summary.append(f"ENTSOG flows: {n} days, {len(changed)} file(s) changed")
        except (FetchError, ValueError, KeyError) as e:
            log.error("ENTSOG: FAILED %s", e)
            errors.append(f"ENTSOG flows: {e}")

    if args.only in (None, "storage"):
        key = read_key(config.AGSI_KEY_ENV)
        if not key:
            msg = f"{config.AGSI_KEY_ENV} is not set (environment or .env) - gas storage not downloaded"
            log.warning(msg)
            summary.append("AGSI storage: skipped, no API key")
        else:
            n, changed, failed = agsi_storage(session, key, start, end, use_cache)
            summary.append(f"AGSI storage: {n} country-days, {len(changed)} file(s) changed")
            errors += [f"AGSI {f}" for f in failed]

    print("\nSummary")
    for s in summary:
        print("  " + s)
    for e in errors:
        print("  ! " + e)
    gh = os.environ.get("GITHUB_STEP_SUMMARY")
    if gh:
        with open(gh, "a", encoding="utf-8") as fh:
            fh.write("### Gas\n" + "\n".join(f"- {s}" for s in summary + [f"**failed:** {e}" for e in errors]) + "\n\n")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
