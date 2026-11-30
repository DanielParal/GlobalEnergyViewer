#!/usr/bin/env python3
"""One-off: potential of solar and wind power by country -> data/raw/world/potential.json.

    python tools/make_potential.py            # downloads two spreadsheets (~0.5 MB) into .cache/potential/

Both sources are finished studies that are not updated, so this is not part of the
daily pipeline. Run it again only if a source publishes a new version.

- Solar: World Bank / ESMAP & Solargis, "Global Photovoltaic Power Potential by Country"
  (2020, Global Solar Atlas), CC BY 4.0. Average practical potential PVOUT Level 1 =
  long-term yield of a utility-scale PV plant in kWh per kWp per day.
- Wind: NREL, "Global CFDDA-based Onshore and Offshore Wind Potential Supply Curves by
  Country, Class, and Depth" (2013; method in Eurek et al. 2017), CC BY 4.0. Technical
  potential in PWh per year by country and net capacity factor class; we keep classes
  c2-c9 (capacity factor >= 18 %), all distances (onshore to 5000 miles from load,
  offshore 5-100 nautical miles from shore) and all water depths.

Needs no third-party packages: the .xlsx files are read with zipfile + xml.
"""
from __future__ import annotations

import json
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))
import config  # noqa: E402
from common import clean_number, write_if_changed  # noqa: E402

CACHE = config.CACHE_DIR / "potential"
OUT = config.WORLD_RAW_DIR / "potential.json"
SOLAR_URL = ("https://datacatalogfiles.worldbank.org/ddh-published/0038379/1/DR0046831/"
             "solargis_pvpotential_countryranking_2020_data.xlsx")
WIND_URL = "https://data.openei.org/files/273/nrelcfddawindsc20130603.xlsx"
WIND_CLASSES = [f"c{i}" for i in range(2, 10)]  # c1 = capacity factor below 18 %: left out

# NREL country names that differ from Ember's English names -> ISO alpha-3
NAME_ALIASES = {
    "Bosnia and Herzegovina": "BIH", "Brunei": "BRN", "Cape Verde": "CPV", "Congo": "COG",
    "Congo, Democratic Republic of the": "COD", "Democratic Republic of the Congo": "COD",
    "Czech Republic": "CZE", "Cote dIvoire": "CIV", "Ivory Coast": "CIV", "Gambia, The": "GMB",
    "Iran, Islamic Republic of": "IRN", "Korea, Democratic People's Republic of": "PRK",
    "Korea, Republic of": "KOR", "Laos": "LAO", "Lao People's Democratic Republic": "LAO",
    "Libyan Arab Jamahiriya": "LBY", "Macedonia": "MKD", "Moldova, Republic of": "MDA",
    "Philippines": "PHL", "Russian Federation": "RUS", "Swaziland": "SWZ", "Syrian Arab Republic": "SYR",
    "Taiwan": "TWN", "Tanzania": "TZA", "Tanzania, United Republic of": "TZA", "Turkey": "TUR",
    "United States of America": "USA", "Vietnam": "VNM", "Viet Nam": "VNM", "Burma": "MMR",
    "West Bank": "PSE", "Palestine": "PSE", "Timor-Leste": "TLS", "East Timor": "TLS",
    "Falkland Islands": "FLK", "Western Sahara": "ESH", "Puerto Rico": "PRI", "Kosovo": "XKX",
    "Bahamas, The": "BHS", "Micronesia, Federated States of": "FSM", "Solomon Is.": "SLB",
    "Trinidad & Tobago": "TTO", "Guinea Bissau": "GNB", "Sao Tome & Principe": "STP",
    "Antigua & Barbuda": "ATG", "St. Lucia": "LCA", "St. Vincent and the Grenadines": "VCT",
    "Democratic People's Republic of Korea": "PRK", "Republic of Korea": "KOR", "Iran (Islamic Republic of)": "IRN",
    "Republic of Moldova": "MDA", "TFYR Macedonia": "MKD", "United Republic of Tanzania": "TZA",
    "Occupied Palestinian Territory": "PSE", "China Hong Kong SAR": "HKG", "China Macao SAR": "MAC",
}
# NREL rows that are totals or no single country today (Yugoslavia = Serbia + Montenegro + Kosovo,
# 'Unassigned Resource' is mostly Alaska): left out
NAME_SKIP = {"Global", "Global Total", "Grand", "IAM-country Total", "Guadeloupe and Martinique",
             "Netherlands Antilles", "Yugoslavia", "Unassigned Resource (~3/4 is Alaska)"}


# ------------------------------------------------------------------ xlsx
NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
      "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships"}


def read_xlsx(path: Path) -> dict[str, list[list]]:
    """{sheet name: rows of cell values} - strings, floats or None."""
    z = zipfile.ZipFile(path)
    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", NS):
            shared.append("".join(t.text or "" for t in si.iter(f"{{{NS['m']}}}t")))
    target = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))}
    out = {}
    for sh in ET.fromstring(z.read("xl/workbook.xml")).find("m:sheets", NS):
        t = target[sh.get(f"{{{NS['r']}}}id")].lstrip("/")
        rows = []
        for row in ET.fromstring(z.read(t if t.startswith("xl/") else "xl/" + t)).iter(f"{{{NS['m']}}}row"):
            vals: list = []
            for c in row.findall("m:c", NS):
                col = 0
                for ch in re.match(r"[A-Z]+", c.get("r")).group(0):
                    col = col * 26 + ord(ch) - 64
                v, typ = c.find("m:v", NS), c.get("t")
                if typ == "inlineStr":
                    val = "".join(x.text or "" for x in c.iter(f"{{{NS['m']}}}t"))
                elif v is None:
                    val = None
                elif typ == "s":
                    val = shared[int(v.text)]
                elif typ in ("str", "b", "e"):
                    val = v.text
                else:
                    val = float(v.text)
                vals += [None] * (col - 1 - len(vals)) + [val]
            rows.append(vals)
        out[sh.get("name")] = rows
    return out


def download(url: str) -> Path:
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / url.rsplit("/", 1)[1]
    if not path.exists():
        r = requests.get(url, timeout=120, headers={"User-Agent": config.USER_AGENT})
        r.raise_for_status()
        path.write_bytes(r.content)
    return path


def ember_names() -> dict[str, str]:
    """English name (as Ember writes it) -> ISO alpha-3, from the raw world files."""
    out = {}
    for p in sorted((config.WORLD_RAW_DIR / "yearly").glob("*.json")):
        code = p.stem
        if len(code) == 3 and code.isupper():
            out[json.loads(p.read_text(encoding="utf-8"))["entity"]] = code
    return out


# ------------------------------------------------------------------ sources
def solar() -> dict[str, float]:
    rows = read_xlsx(download(SOLAR_URL))["Country indicators"]
    head = rows[1]
    i_code = head.index("ISO_A3")
    i_pv = next(i for i, h in enumerate(head) if h and h.startswith("Average practical potential"))
    out = {}
    for r in rows[2:]:
        if len(r) > i_pv and isinstance(r[i_code], str) and isinstance(r[i_pv], float):
            out[{"XKO": "XKX"}.get(r[i_code], r[i_code])] = clean_number(r[i_pv], 4)  # Kosovo: Ember's code
    return out


def wind(sheet_rows: list[list], offshore: bool, names: dict[str, str], unmatched: set) -> dict[str, float]:
    """Sum of classes c2-c9 over all distance bands (and depths) per country, PWh/yr."""
    head_row = next(r for r in sheet_rows if r and r[0] in ("IAM Country Name", "IAM country"))
    head = head_row
    cols = [i for i, h in enumerate(head) if h in WIND_CLASSES]
    out: dict[str, float] = {}
    for r in sheet_rows[sheet_rows.index(head_row) + 1:]:
        if not r or not isinstance(r[0], str):
            continue
        name = r[0].strip()
        if offshore:
            if not name.endswith(" Total"):
                continue  # depth rows; the country total row sums them
            name = name[:-6]
        code = names.get(name) or NAME_ALIASES.get(name)
        if name in NAME_SKIP:
            continue
        if code is None:
            unmatched.add(name)
            continue
        v = sum(r[i] for i in cols if i < len(r) and isinstance(r[i], float))
        out[code] = out.get(code, 0) + v
    return {c: clean_number(v, 6) for c, v in sorted(out.items())}


def main() -> int:
    names = ember_names()
    if not names:
        print("no Ember files in data/raw/world/yearly - run pipeline/fetch_world.py first", file=sys.stderr)
        return 1
    sheets = read_xlsx(download(WIND_URL))
    unmatched: set[str] = set()
    on = wind(sheets["Onshore Energy"], False, names, unmatched)
    off = wind(sheets["Offshore Energy"], True, names, unmatched)
    pv = solar()
    if unmatched:
        print("NREL names without a code (add to NAME_ALIASES if they matter):", sorted(unmatched))
    doc = {
        "solar": {
            "source": "World Bank / ESMAP and Solargis, Global Photovoltaic Power Potential by Country (2020), "
                      "Global Solar Atlas", "url": SOLAR_URL, "license": "CC BY 4.0", "year": 2020,
            "unit": "kWh/kWp/day",
            "definition": "average practical potential PVOUT Level 1: long-term daily yield of a utility-scale "
                          "PV plant (fixed, optimum tilt) per kWp, on land without physical obstacles",
            "values": dict(sorted(pv.items())),
        },
        "wind_onshore": {
            "source": "NREL, Global CFDDA-based Onshore and Offshore Wind Potential Supply Curves (2013)",
            "url": WIND_URL, "license": "CC BY 4.0", "year": 2013, "unit": "PWh/yr",
            "definition": "technical potential, net capacity factor classes c2-c9 (>= 18 %), all distances",
            "values": on,
        },
        "wind_offshore": {
            "source": "NREL, Global CFDDA-based Onshore and Offshore Wind Potential Supply Curves (2013)",
            "url": WIND_URL, "license": "CC BY 4.0", "year": 2013, "unit": "PWh/yr",
            "definition": "technical potential 5-100 nautical miles from shore, all depths, "
                          "net capacity factor classes c2-c9 (>= 18 %)",
            "values": off,
        },
    }
    lines = ["{"]
    for n, (k, v) in enumerate(doc.items()):
        lines.append(f'  "{k}": {{')
        for m, (a, b) in enumerate(v.items()):
            sep = "," if m < len(v) - 1 else ""
            if a == "values":
                items = list(b.items())
                lines.append('    "values": {')
                lines += [f'      "{c}": {json.dumps(x)}' + ("," if i < len(items) - 1 else "") for i, (c, x) in enumerate(items)]
                lines.append("    }" + sep)
            else:
                lines.append(f"    {json.dumps(a)}: {json.dumps(b, ensure_ascii=False)}{sep}")
        lines.append("  }" + ("," if n < len(doc) - 1 else ""))
    lines.append("}")
    changed = write_if_changed(OUT, "\n".join(lines) + "\n")
    print(f"{OUT.relative_to(ROOT)}: solar {len(pv)}, wind onshore {len(on)}, offshore {len(off)} countries"
          + (" (changed)" if changed else " (unchanged)"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
