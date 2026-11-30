# Energy Flows

Osobní webová aplikace (primárně pro mobil), která ukazuje, kolik elektřiny se v evropských
zemích vyrábí, z jakých zdrojů, kam teče přes hranice a za kolik se obchoduje (část **Evropa**,
hodinová a čtvrthodinová data), a jak
vypadá výroba elektřiny ve zbytku světa (část **Svět**, měsíční a roční data) včetně toho, co
která země má: zásoby ropy, plynu, uhlí a uranu, potenciál slunce a větru a zásoby surovin pro
baterie. Část **Plyn** ukazuje naplnění zásobníků plynu a fyzické toky plynu přes hranice.
Běží bez serveru:
data se stahují skriptem do JSON souborů v repu, web je statická stránka.

Data:
- **Evropa:** [energy-charts.info](https://energy-charts.info) (Fraunhofer ISE), původně ENTSO-E,
  licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Data v repu jsou upravená:
  čtvrthodinové hodnoty jsou zprůměrované na hodiny, toky přepočtené na MW se znaménkem
  „kladná = export“ a pro web sečtené po dnech a měsících.
- **Ceny elektřiny (day-ahead):** Bundesnetzagentur | [SMARD.de](https://www.smard.de), stažené přes
  energy-charts.info, licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Jen 15 zón,
  které Energy-Charts pod touto licencí publikuje (CZ, DE-LU, AT, PL, HU, SI, CH, FR, BE, NL, DK1, DK2,
  IT-North, NO2, SE4). Ceny ostatních zón (mj. **Slovensko**) jsou „jen pro soukromé a interní použití“,
  proto se nestahují (viz Poznámky k API). Upraveno: hodinové, denní a měsíční průměry, minima a maxima.
- **Toky plynu:** [ENTSOG Transparency Platform](https://transparency.entsog.eu/), fyzické toky
  (Physical Flow) na propojovacích bodech, bez klíče. Podle podmínek ENTSOG TP (čl. 5.2) se citují
  jako „ENTSOG TP [DD-MM-RRRR] https://transparency.entsog.eu/“ s datem stažení (na webu v patičce).
  Není to otevřená licence, podmínky ale stahování přes API a další použití s uvedením zdroje
  dovolují. Upraveno: součty bodů po hranicích bez dvojího započtení (viz Poznámky k plynu), průměry.
- **Zásobníky plynu:** [GIE AGSI](https://agsi.gie.eu), bezplatný API klíč. Podle pravidel AGSI
  („Data Usage“) se data smí libovolně používat a upravovat s povinným uvedením „GIE AGSI“ jako zdroje.
- **Počasí (vrstva u výroby a cen):** [Open-Meteo](https://open-meteo.com) („Weather data by
  Open-Meteo.com“), licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), bez klíče,
  bezplatně pro nekomerční použití. Historie z archivu ERA5: obsahuje upravené informace Copernicus
  Climate Change Service; Evropská komise ani ECMWF neodpovídají za jejich použití. Upraveno: průměr
  1–3 míst v zemi, denní průměry a součty.
- **Svět:** [Ember](https://ember-energy.org) (roční a měsíční data o elektřině), licence
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Upraveno: součty za období,
  podíly a průměry dopočítané.
- **Zásoby surovin:** prokázané zásoby ropy, zemního plynu a uhlí od
  [U.S. EIA](https://www.eia.gov/international/data/world) (public domain), stažené z
  [Our World in Data](https://ourworldindata.org/fossil-fuels) (licence CC BY 4.0). Upraveno:
  převod jednotek (m³ → barely, t → mld. t), podíly na světě a součty regionů dopočítané.
  Uran: zjištěné zdroje do 130 USD/kg U z publikace OECD-NEA a IAEA *Uranium 2026: Resources,
  Production and Demand* (Red Book), převzaté z tabulky
  [World Nuclear Association](https://world-nuclear.org/information-library/nuclear-fuel-cycle/uranium-resources/supply-of-uranium).
- **Suroviny pro baterie:** zásoby lithia, kobaltu, niklu, grafitu a manganu z
  [USGS Mineral Commodity Summaries](https://www.usgs.gov/centers/national-minerals-information-center/mineral-commodity-summaries)
  (public domain), stažené z [Our World in Data](https://ourworldindata.org/metals-minerals)
  (CC BY 4.0). Upraveno: převod na miliony tun, podíly a součty dopočítané.
- **Potenciál slunce:** [Global Photovoltaic Power Potential by Country](https://globalsolaratlas.info/global-pv-potential-study)
  (Světová banka / ESMAP a Solargis, 2020, Global Solar Atlas), licence CC BY 4.0. Upraveno:
  kWh/kWp za den × 365.
- **Potenciál větru:** NREL, [Global CFDDA-based Onshore and Offshore Wind Potential Supply Curves](https://data.openei.org/submissions/273)
  (2013, metoda Eurek a kol. 2017), licence CC BY 4.0. Upraveno: součet tříd s kapacitním
  faktorem od 18 % přes všechny vzdálenosti a hloubky, PWh → TWh.
- Mapy: Natural Earth (public domain).

## Rychlý start (lokálně)

Potřeba: Python 3.12+ s modulem `venv`, `make`. Na Debianu/Ubuntu:
`sudo apt install make python3-venv`.

```bash
make setup      # .venv + requests
make fetch      # ČR, poslední 3 dny (~1 min)
make build      # data/raw -> site/data + build/energy.sqlite
make serve      # http://localhost:8000
```

Na mobilu v domácí síti otevři `http://<IP počítače>:8000` a přes menu prohlížeče
„Přidat na plochu“.

Data pro část **Svět** potřebují bezplatný API klíč od Emberu
([registrace](https://ember-energy.org/data/api/)). Ulož ho do souboru `.env` v kořeni repa
(je v `.gitignore`, do gitu se nedostane), nebo do proměnné prostředí:

```bash
echo 'EMBER_API_KEY=…tvůj klíč…' > .env
make fetch-world   # ~20 s, všechny země světa
make build
```

Část **Plyn**: toky (ENTSOG) klíč nepotřebují, zásobníky (GIE AGSI) ano. Bezplatný klíč získáš
registrací na [agsi.gie.eu/account](https://agsi.gie.eu/account) (po přihlášení je v profilu)
a přidáš ho do `.env` vedle klíče Emberu:

```bash
echo 'AGSI_API_KEY=…tvůj klíč…' >> .env
make fetch-gas                                              # posledních 10 dní, ~20 s
python3 pipeline/fetch_gas.py --only storage --from 2020-01-01  # jednou: historie zásobníků (~200 dotazů, ~4 min)
make build
```

Bez klíče se zásobníky přeskočí (jen varování) a v části Plyn je jen pohled Toky.

Vrstva **počasí** (Open-Meteo) klíč nepotřebuje:

```bash
make fetch-weather                                  # posledních 7 dní, dnešek a zítřek (~5 s)
python3 pipeline/fetch_weather.py --from 2025-12-01 # jednou: historie z archivu ERA5 (~10 min kvůli limitům)
make build
```

Pohled Svět → Zásoby klíč nepotřebuje:

```bash
make fetch-reserves   # ~3 s, osm malých CSV z Our World in Data (paliva, suroviny pro baterie)
make potential        # jen jednou: potenciál slunce a větru (už je v repu, data se nemění)
make build
```

Bez `make` stačí totéž přímo:

```bash
python3 pipeline/fetch.py --countries cz --days 3
python3 pipeline/build.py
python3 -m http.server -d site 8000
```

(Pokud venv nemáš, použije Makefile systémový `python3`; potřebuje jen balík `requests`.)

## Příkazy

| Příkaz | Co dělá |
| --- | --- |
| `make fetch` | rychlý debug: ČR, poslední 3 dny (výroba, toky i ceny) |
| `make fetch-all` | všechny země a cenové zóny z `pipeline/config.py`, posledních 5 dní + dnešek (ceny i zítřek; jako denní Action, ~19 min) |
| `make fetch-prices` | jen ceny všech zón: včera, dnes a zítra (jako odpolední Action, ~8 min) |
| `make fetch-gas` | plyn: toky (ENTSOG) a zásobníky (GIE AGSI, s klíčem), posledních 10 dní |
| `make fetch-weather` | počasí (Open-Meteo): posledních 7 dní, dnešek a předpověď na zítřek |
| `make backfill FROM=2024-01-01 [TO=2024-12-31]` | historie po 3měsíčních dotazech |
| `make fetch-world` | svět z Emberu: roční (od 2000) a měsíční data všech zemí a regionů |
| `make fetch-reserves` | zásoby ropy, plynu, uhlí (EIA) a surovin pro baterie (USGS) podle zemí přes Our World in Data, bez klíče |
| `make potential` | jednorázově: potenciál slunce (Světová banka) a větru (NREL) do `data/raw/world/potential.json` |
| `make build` | souhrny pro web + SQLite |
| `make build-fast` | jen souhrny pro web (bez SQLite) |
| `make serve` | lokální web na portu 8000 (`PORT=…` změní port) |
| `make db` | otevře `build/energy.sqlite` (`sqlite3`, jinak `python -m sqlite3`) |

### fetch.py

```
python pipeline/fetch.py [--countries cz,de] [--days 5] [--from 2026-01-01 [--to 2026-01-31]]
                         [--chunk-months 3] [--endpoints power,flows,price]
                         [--dry-run] [--no-cache] [--verbose]
```

- Mezi dvěma dotazy na **stejný endpoint** čeká 31 s (limit API je 2 dotazy/min na endpoint).
  Dotazy na výrobu, toky a ceny se střídají, takže běží souběžně a celkový čas určuje nejdelší z nich.
- Ceny: `--countries` vybírá cenové zóny podle země (`de` → DE-LU, `dk` → DK1 + DK2) nebo kódu zóny
  (`it-north`). Když stahování končí dneškem, bere se u cen i zítřek (aukce se zveřejňuje kolem 13:00).
  U každé odpovědi se kontroluje pole `license`: co není CC BY 4.0, se neuloží (chyba v souhrnu).
  Historie cen: `python pipeline/fetch.py --endpoints price --from 2025-01-01 --chunk-months 6`
  (15 zón × 4 dotazy, ~31 min).
- HTTP 429 → čeká podle `Retry-After`; chyba 5xx/síť → 3 pokusy s pauzou 30/60/120 s.
  Chyba jedné země nezastaví ostatní; na konci je souhrn a nenulový návratový kód.
- Odpovědi API se ukládají do `.cache/`. Okna starší než 10 dní se berou z cache vždy,
  novější jen 6 hodin (data se zpětně doplňují), ceny jen 1 hodinu. `--no-cache` cache obejde.
- Zápis je idempotentní: hodiny se slučují podle času, nová ne-null hodnota přepíše starou,
  `null` nikdy nesmaže existující hodnotu.

**Doba běhu historie:** API unese i 3 měsíce v jednom dotazu (~5 MB), proto
`make backfill` používá `--chunk-months 3`. 22 zemí × 1 rok ≈ 4 okna × 22 zemí × 31 s ≈ 45 min.
Celá historie od 1. 1. 2024 ≈ 2–2,5 hodiny.

### fetch_world.py

```
python pipeline/fetch_world.py [--dry-run] [--no-cache] [--verbose]
```

- Šest hromadných dotazů na [Ember API](https://api.ember-energy.org/v1/docs) (výroba podle
  zdroje, spotřeba a emisní intenzita, každé ročně i měsíčně), každý vrátí všechny země najednou.
  Ember nemá rate limit, celý běh trvá ~20 s a stáhne ~30 MB.
- Klíč se čte z `EMBER_API_KEY` (prostředí nebo `.env`) a posílá se jen Emberu. Odpovědi se
  6 hodin drží v `.cache/world/`.
- Zápis je idempotentní, stejně jako u Evropy: nová ne-null hodnota přepíše starou (Ember zpětně
  reviduje), `null` nic nesmaže.

### fetch_reserves.py

```
python pipeline/fetch_reserves.py [--dry-run] [--no-cache] [--verbose]
```

- Stáhne osm CSV z Our World in Data a jejich metadata: zásoby ropy, plynu a uhlí (data EIA) a
  lithia, kobaltu, niklu, grafitu a manganu (data USGS, graf `minerals` s parametry). Když se
  v metadatech změní sloupec nebo jednotka, skončí chybou a nic nezapíše.
- Ukládá do `data/raw/world/reserves.json` hodnoty tak, jak jsou publikované (m³, t), od roku 2000,
  světový součet jako `WLD`. Zápis je idempotentní, stejně jako u ostatních dat. Odpovědi se
  6 hodin drží v `.cache/reserves/`.
- **Uran se nestahuje.** `data/raw/world/uranium.json` je ručně vedená tabulka z Red Booku (vychází
  jednou za dva roky): při nové edici přepiš čísla z odkazu v souboru a uprav `checked`.
- **Potenciál slunce a větru se nestahuje denně.** Jsou to hotové studie, které se neaktualizují;
  `tools/make_potential.py` (`make potential`) je jednou stáhne (dvě xlsx, čtou se bez dalších
  knihoven) a zapíše `data/raw/world/potential.json`.

### fetch_gas.py

```
python pipeline/fetch_gas.py [--only flows|storage] [--days 10] [--from 2025-01-01 [--to …]] [--no-cache] [--verbose]
```

- **Toky (ENTSOG):** nejdřív seznam propojovacích bodů (`/interconnections`), z něj body přes
  hranice (přepravní soustava ↔ přepravní soustava) a výstupy LNG terminálů do sítě; ukládá se do
  `data/raw/gas_flows/points.json` (staré body zůstávají kvůli historii). Pak denní fyzické toky
  (`/operationaldata`, `indicator=Physical Flow`) po týdnech (~5 MB, ~6 s na dotaz, mezi dotazy 2 s)
  a z nich jen výstupy a vstupy operátorů na těchto bodech (~300 hodnot za den, GWh/d).
  Denní běh bere posledních 10 dní (ENTSOG zpětně opravuje předběžné hodnoty). Historie od 1. 1. 2025:
  ~100 dotazů, ~13 min.
- **Zásobníky (GIE AGSI):** po zemích (`?country=cz`) a za EU (`?type=eu`), stránky po 300 dnech,
  klíč v hlavičce `x-key`, pauza 1,1 s (limit 60 dotazů/min). Neplatný klíč vrací HTTP 200 s chybovou
  zprávou místo dat; skript ji pozná a nic nezapíše. Ukládá % naplnění, TWh v zásobnících, pracovní
  objem, vtláčení a těžbu (GWh/d) a roční spotřebu země. Dny se stavem `N` (bez dat) se přeskočí.
- Selhání jedné části (nebo jedné země) ostatní nezastaví; souhrn na konci, nenulový návratový kód.

### fetch_weather.py

```
python pipeline/fetch_weather.py [--from 2025-12-01 [--to …]] [--areas cz,de] [--no-cache] [--verbose]
```

- **Body:** `pipeline/weather_points.json`, 40 oblastí (všechny země části Evropa s výrobou a cenové
  zóny, které pokrývají jen část země: DK1, DK2, IT-North, NO2, SE4), 1–3 body na oblast, celkem 92.
  Volba: největší centra spotřeby rozložená po zemi (sever / střed / jih), u zemí, kde se vítr nebo
  slunce soustředí v jednom regionu, i bod tam (Německo: Hamburk, Kassel, Mnichov; Rumunsko: Kostnice
  kvůli větru v Dobrudži). Hodnota oblasti = prostý průměr bodů. Je to orientační ukazatel počasí
  v zemi, ne vážený průměr podle instalovaného výkonu.
- **Veličiny (hodinově, UTC):** teplota ve 2 m (°C), rychlost větru ve 100 m (m/s, výška rotorů
  větrných elektráren), globální sluneční záření na vodorovnou plochu (W/m²). Open-Meteo udává záření
  jako průměr *předchozí* hodiny, proto se ukládá k začátku té hodiny (stejně jako výroba).
- **Denní běh:** forecast API, posledních 7 dní + dnešek + zítřek (předpověď), 5 dotazů po 20 bodech.
  Hodnoty se každý den přepíšou novějšími (u minulých dnů je to analýza modelu).
- **Historie:** archive API (reanalýza ERA5, ~5 dní zpoždění), po 5 bodech s pauzou 30 s: rok dat pro
  92 bodů je ~3 500 „volání“ podle počítání Open-Meteo (limit 5 000 za hodinu, 10 000 za den).
  Proto historie počasí začíná 1. 12. 2025 (začátek dat o výrobě); starší ceny (2025) vrstvu počasí
  nemají. Delší historii lze stáhnout po částech v různých dnech (`--from … --to …`).
- Uloženo v `data/raw/weather/<yyyy-mm>.json`, všechny oblasti v jednom souboru (řada = `oblast.veličina`,
  ~450 kB za měsíc).

### build.py

Bez sítě, deterministický (stejná vstupní data = byte po bytu stejný výstup, ověřeno).
Čte `data/raw/`, zapisuje `site/data/` a `build/energy.sqlite`, staré soubory v `site/data/` maže.
Světové souhrny dělá `pipeline/build_world.py`, zásoby surovin `pipeline/build_reserves.py`,
ceny `pipeline/build_prices.py`, plyn `pipeline/build_gas.py`, počasí `pipeline/build_weather.py`
(všechny volá `build.py`). Když stavba cen (a dalších nových
částí) spadne, zůstanou na webu jejich předchozí soubory a zbytek se postaví normálně
(v Action jen varování).
Nakonec doplní v `site/index.html` ke skriptům a stylům otisk obsahu (`app.js?v=…`), aby prohlížeč
po změně nesmíchal starý `app.js` z cache s novým `prices.js` (skripty volají své funkce navzájem).

## Struktura

```
pipeline/config.py     země, mapování názvů z API, barvy a pořadí zdrojů, rate limit
pipeline/common.py     čas a čtení/zápis raw souborů
pipeline/fetch.py      energy-charts API -> data/raw/power, data/raw/flows, data/raw/price
pipeline/build_prices.py  ceny pro pohled Ceny
pipeline/fetch_gas.py  ENTSOG (toky) a GIE AGSI (zásobníky) -> data/raw/gas_flows, data/raw/gas_storage
pipeline/build_gas.py  část Plyn
pipeline/fetch_weather.py  Open-Meteo -> data/raw/weather (body v pipeline/weather_points.json)
pipeline/build_weather.py  vrstva počasí
pipeline/fetch_world.py  Ember API -> data/raw/world
pipeline/fetch_reserves.py  Our World in Data (EIA, USGS) -> data/raw/world/reserves.json
pipeline/build.py      data/raw/ -> site/data/ + build/energy.sqlite
pipeline/build_world.py  světová část buildu
pipeline/build_reserves.py  zásoby a potenciál (pohled Zásoby)
pipeline/world_entities.json  české názvy, ISO kódy a regiony zemí světa (z tools/make_world.py)
data/raw/power/<cc>/<yyyy-mm>.json   hodinová výroba podle zdroje + zatížení (MW = MWh/h, UTC)
data/raw/flows/<cc>/<yyyy-mm>.json   hodinové toky se sousedy (MW, kladné = export z <cc>)
data/raw/price/<yyyy-mm>.json        ceny day-ahead všech zón v jednom souboru (EUR/MWh, řádek = začátek
                                     obchodního intervalu v UTC: 15 min od 1. 10. 2025, dříve 60 min)
data/raw/gas_flows/<yyyy-mm>.json    fyzické toky plynu po plynárenských dnech (GWh/d), řada =
                                     operátor|bod|směr (klíče ENTSOG); points.json = seznam bodů,
                                     downloaded.txt = datum posledního stažení (pro citaci ENTSOG)
data/raw/gas_storage/<cc>/<rok>.json zásobníky plynu po plynárenských dnech (% naplnění, TWh, GWh/d); eu = EU
data/raw/weather/<yyyy-mm>.json      počasí po hodinách (UTC), řada = oblast.t|w|r (°C, m/s ve 100 m, W/m²)
data/raw/world/yearly/<kód>.json     roční data Emberu (TWh podle zdroje, čistý dovoz, spotřeba,
                                     g CO₂/kWh, kWh/obyv.); kód = ISO 3166 alfa-3 nebo region (world, eu, asia…)
data/raw/world/monthly/<kód>.json    totéž po měsících (bez kWh/obyv.)
data/raw/world/reserves.json         zásoby ropy a plynu (m³), uhlí (t, EIA) a surovin pro baterie (t, USGS)
                                     podle zemí a let; WLD = svět
data/raw/world/uranium.json          zdroje uranu podle zemí (t U, Red Book), ručně vedená tabulka
data/raw/world/potential.json        potenciál slunce (kWh/kWp za den) a větru na pevnině a na moři (PWh/rok)
site/                  statický web (index.html, app.js, world.js, reserves.js, prices.js, gas.js,
                       flowmap.js = mapa toků pro elektřinu i plyn, weather.js = vrstva počasí,
                       style.css, europe.geojson, world.geojson, manifest)
site/data/             generované souhrny pro web (commitují se)
tools/                 jednorázové skripty: mapy (Natural Earth), názvy a regiony zemí, ikony,
                       potenciál slunce a větru (make_potential.py)
docs/samples/          vzorové odpovědi API
.github/workflows/daily.yml   denní Action (stažení, build, commit dat, nasazení na Pages)
```

### Souhrny pro web (`site/data/`)

| Soubor | Obsah |
| --- | --- |
| `countries.json` | země, názvy, středy pro mapu, dostupná období, metadata zdrojů (barvy), hranice |
| `power_daily/<cc>/<rok>.json` | denní GWh podle zdroje + zatížení + saldo toků (dny v místním čase země) |
| `power_monthly.json` | měsíční GWh pro všechny země |
| `power_hourly/<cc>/<yyyy-mm>.json` | hodinové MW (pro krok „hodina“); generuje se, **necommituje** (duplikuje raw) |
| `flows_daily/<rok>.json` | denní GWh pro každou hranici v obou směrech (dny v čase Europe/Brussels) |
| `flows_hourly/<yyyy-mm-dd>.json` | hodinový čistý tok na každé hranici, posledních 30 dní |
| `ranking.json` | pro pohled Žebříček: za každou zemi denně (posledních 31 dní) a měsíčně výroba celkem, OZE po skupinách (slunce, vítr, voda, biomasa), spotřeba, hrubý vývoz a dovoz |
| `prices/daily/<rok>.json` | ceny: za každou zónu a obchodní den (Europe/Brussels) průměr (base, vážený časem), nejnižší a nejvyšší cena, hodin se zápornou cenou, hodin s daty (~150 kB za rok) |
| `prices/monthly.json` | totéž po měsících |
| `prices/hourly/<yyyy-mm>.json` | hodinové průměry cen všech zón (krok „hodina“); generuje se, **necommituje** |
| `prices/day/<yyyy-mm-dd>.json` | ceny po 15 minutách za posledních 14 dní a zítřek (pohled Dnes, ~10 kB za den) |
| `gas/meta.json` | plyn: období toků, hranice, státy (názvy, středy pro mapu, LNG), datum stažení z ENTSOG; země se zásobníky |
| `gas/flows_daily/<rok>.json` | denní GWh/d pro každou hranici v obou směrech a LNG do sítě po státech (~150 kB za rok) |
| `gas/storage/<cc>.json` | zásobníky jedné země (nebo `eu`) po letech a dnech roku: % naplnění a TWh (načítá se až po výběru země) |
| `gas/storage_latest.json` | nejnovější den za každou zemi: %, TWh, pracovní objem, vtláčení/těžba, roční spotřeba, % před týdnem, loni a průměr 5 let |
| `weather/meta.json` | počasí: oblasti, jejich body a dostupné období |
| `weather/daily/<oblast>.json` | denní průměrná teplota, průměrná rychlost větru ve 100 m a sluneční záření (kWh/m² za den), dny v místním čase oblasti (~10 kB za rok) |
| `weather/hourly/<oblast>/<yyyy-mm>.json` | hodinové hodnoty; generuje se, **necommituje** |
| `world/meta.json` | svět: země a regiony (české názvy, region, dostupné roky a měsíce), zdroje a barvy |
| `world/yearly.json` | svět: všechny země a regiony × roky 2000–… (TWh podle zdroje, čistý dovoz, spotřeba, g CO₂/kWh, kWh/obyv.) + posledních 12 měsíců u zemí s měsíčními daty |
| `world/monthly/<kód>.json` | svět: měsíční data jedné země nebo regionu (načítá se až v pohledu Výroba) |
| `world/reserves.json` | pohled Zásoby: skupiny (paliva, slunce a vítr, baterie), za každou položku název, jednotka, rok, světový součet a zdroj; za každou zemi nejnovější hodnoty, poslední roční spotřeba elektřiny (Ember, pro srovnání s potenciálem větru), členové EU |

### Pohledy webu

- **Výroba:** skládaný graf výroby podle zdroje a čára spotřeby, souhrn (výroba, spotřeba, saldo, podíl OZE), porovnání více zemí.
- **Toky:** mapa Evropy se saldem států a šipkami toků, po dnech/obdobích nebo po hodinách s přehráváním.
- **Žebříček:** země seřazené podle podílu OZE na výrobě (nebo TWh z OZE) a podle salda toků
  (TWh nebo % spotřeby), nahoře největší vývozci, dole největší dovozci.
- **Ceny:** cena elektřiny na denním trhu (day-ahead) v EUR/MWh. **Dnes** = dnešek a zítřek
  po 15 minutách (zítřek od odpoledne), dál 7 a 30 dní, letos, loni nebo vlastní období po 15 minutách,
  hodinách, dnech nebo měsících. Záporné ceny červeně, u denního kroku rozpětí min–max a pod grafem
  počet hodin se zápornou cenou. Porovnání až šesti zón v jednom grafu a srovnání průměrů všech zón.
- **Počasí** u Výroby a Cen (jedna země nebo zóna): přepínač **Ne | Vítr | Slunce | Teplota** přidá pod
  graf úzký graf se stejnou časovou osou: rychlost větru ve 100 m, sluneční záření, nebo teplotu
  (spotřeba). Je to samostatný graf, ne druhá osa: dvě různé jednotky v jednom grafu se špatně čtou.
  Předpověď (od teď do konce zítřka) je čárkovaně, takže u zítřejších cen je vidět, jestli bude foukat
  a svítit. Parametr adresy `w=wind|sun|temp`.

Přepínač **Evropa | Svět | Plyn** v hlavičce. Část Plyn:

- **Zásobníky** (GIE AGSI): naplnění zásobníků v zemi nebo v celé EU (%, TWh z pracovního objemu,
  změna za týden, proti loňsku a proti průměru předchozích 5 let, poměr k roční spotřebě), průběh roku
  v % nebo TWh proti loňsku a rozpětí předchozích pěti let, srovnání všech zemí. Bez klíče AGSI se
  pohled skryje.
- **Toky** (ENTSOG): stejná mapa jako u elektřiny, šipky = čistý tok plynovody přes hranici
  (průměr GWh/d za den nebo období), barva státu = saldo plynovodů, detail státu a hranice;
  pod mapou LNG dodané z terminálů do sítě.

Část Svět (Ember):

- **Výroba:** mix zdrojů po měsících (~90 zemí a regionů) nebo po letech od roku 2000 (~210 zemí),
  v TWh nebo v %, se spotřebou. Souhrn: výroba, spotřeba, saldo, podíl OZE, bezemisní zdroje
  (OZE + jádro), emise g CO₂/kWh. Porovnání více zemí nebo regionů (Čína × USA × EU…).
  Karta **Co země má**: zásoby paliv, potenciál slunce a větru a suroviny pro baterie zvolené země
  (s podílem na světě a pořadím) a u světa, EU a kontinentů součty a země, která má nejvíc.
- **Mapa:** svět obarvený podle zvoleného ukazatele (podíl OZE, vítr + slunce, bezemisní zdroje,
  uhlí, g CO₂/kWh, dovoz/vývoz v % spotřeby, spotřeba na obyvatele, výroba celkem), za nejnovější
  rok, konkrétní rok nebo posledních 12 měsíců. Klepnutím na zemi detail s mixem zdrojů.
- **Žebříček:** stejné ukazatele jako mapa; 30 největších zemí, regiony (svět, kontinenty, EU,
  G7, G20, OECD…), jednotlivé kontinenty nebo všechny země.
- **Srovnání:** EU × USA × Čína × Rusko (volitelně i svět): souhrnná tabulka za poslední rok
  nebo 12 měsíců (výroba, podíl na světě, spotřeba na obyvatele, OZE, jádro, uhlí, plyn, emise),
  mix zdrojů a vývoj od roku 2000 po letech nebo posledních 5 let po měsících (výroba, OZE,
  vítr + slunce, uhlí, g CO₂/kWh, Mt CO₂, spotřeba na obyvatele).

- **Zásoby:** co která země má, ať už to využívá, nebo ne, ve třech skupinách: **Paliva** (ropa,
  plyn, uhlí, uran), **Slunce a vítr** (roční výroba 1 kWp fotovoltaiky, technický potenciál větru
  na pevnině a na moři v TWh za rok) a **Baterie** (lithium, kobalt, nikl, grafit, mangan). Mapa
  podle zvolené položky, tabulka „kdo má co“ (celá skupina vedle sebe, pořadí ve světě, součet a
  podíl na světě za svět, EU nebo kontinent) a detail země se vším, co má (u větru i kolikrát by
  pokryl spotřebu elektřiny země).

Toky po hranicích pro svět nejsou: nikdo je jednotně nepublikuje, Ember má jen roční/měsíční
čistý dovoz za celou zemi.

### SQLite (`build/energy.sqlite`)

- `power(country, ts, source, mw)`: hodinový průměr MW (= MWh), `ts` = začátek hodiny v UTC
  (`2026-11-01T00:00Z`). `source = 'load'` je spotřeba (zatížení).
- `flows(from_country, to_country, ts, mw)`: hodinový čistý fyzický tok na hranici, vždy ve směru
  toku (`mw >= 0`).
- pohledy `power_daily_utc` a `net_export_hourly`, tabulky `countries`, `sources`, `meta`.
- `prices(zone, ts, minutes, eur_mwh)`: cena day-ahead za obchodní interval (`minutes` = 15 nebo 60),
  `ts` = začátek v UTC; `price_zones(code, bzn, name, country)`.
- svět (Ember): `world_entities(code, name, ember_name, region, iso2, is_aggregate)`,
  `world_yearly(entity, year, field, value)` a `world_monthly(entity, month, field, value)`;
  `field` = zdroj (TWh), `net_imports` (TWh, kladné = dovoz), `demand` (TWh), `ci` (g CO₂/kWh),
  `kwh_pc` (kWh na obyvatele, jen ročně).
- zásoby a potenciál: `world_reserves(entity, resource, year, value, unit)`; `resource` = `oil`, `gas`
  (m³), `coal`, `lithium`, `cobalt`, `nickel`, `graphite`, `manganese` (t) po letech od 2000
  (`entity = 'WLD'` = svět), `uranium` (t U, jeden údaj; `entity = 'other'` = ostatní země dohromady),
  `solar` (kWh/kWp/day), `wind_onshore` a `wind_offshore` (PWh/yr).
- plyn: `gas_flows(day, from_country, to_country, gwh)` (odhad toku na hranici, viz Poznámky k plynu),
  `gas_lng(day, country, gwh)`, `gas_storage(country, day, full_pct, gas_twh, wgv_twh, injection_gwh, withdrawal_gwh)`.

```sql
-- denní výroba ČR podle zdroje
SELECT day, source, gwh FROM power_daily_utc WHERE country = 'cz' AND day >= '2026-11-01';
-- kolik ČR vyvezla do Německa za rok 2026 (GWh)
SELECT sum(mw) / 1000 FROM flows WHERE from_country = 'cz' AND to_country = 'de' AND ts LIKE '2026%';
-- hodiny se zápornou cenou v Česku po měsících
SELECT substr(ts, 1, 7) AS month, sum(minutes) / 60.0 FROM prices WHERE zone = 'cz' AND eur_mwh < 0 GROUP BY month;
-- plyn z Norska do Německa po měsících (TWh)
SELECT substr(day, 1, 7) AS month, round(sum(gwh) / 1000, 1) FROM gas_flows WHERE from_country = 'no' AND to_country = 'de' GROUP BY month;
-- výroba ze slunce v Číně po letech (TWh)
SELECT year, value FROM world_yearly WHERE entity = 'CHN' AND field = 'solar' ORDER BY year;
-- zásoby ropy Norska po letech (mld. barelů)
SELECT year, value / 0.158987 / 1e9 FROM world_reserves WHERE entity = 'NOR' AND resource = 'oil' ORDER BY year;
```

## Poznámky k API (ověřeno na živém API 26. 11. 2026)

- `/v2/public_power`: 15min data v MW, časy v místním čase s offsetem. Řady: viz `POWER_SERIES`
  v `config.py`. Obsahuje i `load` (zatížení). Neukládáme odvozené řady (`residual_load`,
  podíly OZE) ani `cross_border_electricity_trading` (obchodní toky).
- `/v2/cbpf`: jednotka **GW** a konvence **kladná = import**. Ukládáme MW a **kladná = export**
  (`fetch.py` převádí). Sousedé jsou pojmenovaní anglicky (`czech_republic`, `united_kingdom`),
  mapují se v `NEIGHBOUR_NAMES`. Řada `sum` se neukládá.
- Parametr `end` je **včetně**, `fetch.py` proto posílá `end = …T23:59Z`.
- Limit 2 dotazy/min je **na endpoint**. Tři měsíce v jednom dotazu projdou bez problému.
- `/v2/price` (ověřeno 30. 11. 2026): parametr `bzn` (zóna), EUR/MWh, pole `license` u každé
  odpovědi. Pod CC BY 4.0 (Bundesnetzagentur | SMARD.de) je jen 15 zón uvedených v `PRICE_ZONES`
  v `config.py`; ostatní (SK, ES, PT, IT-South, pobaltské státy…) mají licenci „for private and internal use
  only“. Slovenský operátor trhu OKTE má veřejné API bez klíče, ale jeho data se podle
  [FAQ OKTE](https://www.okte.sk/sk/kratkodoby-trh/faq/) smí dál šířit jen s licencí B nebo C,
  proto SK chybí (pro zveřejnění by bylo potřeba svolení OKTE, info@okte.sk).
  Jedna odpověď může míchat hodinové a 15minutové intervaly (trh přešel 1. 10. 2025), `interval_minutes`
  je pak `null`; délka intervalu se proto odvozuje z časů. Obchodní den je ve všech zónách CET/CEST.
- Francie hlásí i `battery` / `battery_consumption`. Neznámá řada se uloží pod svým id a
  `fetch.py` vypíše varování, ať ji doplníš do `config.py`.
- Kontrola: denní součty výroby ČR z `power_daily` sedí s daty grafu energy-charts.info
  (`energy-charts.info/charts/energy/data/cz/day_2026.json`) s odchylkou < 0,01 %.
- **Podíl OZE** = OZE / výroba bez přečerpávacích elektráren a baterií; odpad se počítá z 50 %
  jako obnovitelný. Je to stejná definice jako řada `renewable_share_of_generation` v API:
  za 27. 10.–25. 11. 2026 se naše čísla od ní liší průměrně o 0,16 p. b. (max. 1,4 p. b., Litva).
  Výjimky jsou na straně API: u Norska vrací 17 % (ve skutečnosti ~97 %, vodní + vítr) a u Černé Hory 46 %.
  Roční čísla pro kontrolu: Eurostat 2024 (čistá výroba) Dánsko 88,4 %, Portugalsko 87,5 %,
  Chorvatsko 73,7 %, Česko 15,9 %, EU 46,9 %.
- **Neúplná nebo vynechaná data ze zdroje:** výroba Velké Británie (`uk`) má v API jen ~0,4 GW
  z ~30 GW (bez jádra a spotřeby), proto se nestahuje; toky UK jsou v pořádku. Ukrajina nemá výrobu
  (404), Kypr nemá toky (ostrov). Irsko má výrobu jen ~60 % spotřeby (část zdrojů v datech chybí),
  Kosovo nemá OZE. Velká Británie v datech toků = Velká Británie bez Severního Irska; Severní Irsko
  je samostatný soused (`ni`).

## Poznámky k Ember API (ověřeno 26. 11. 2026)

- Roční data: 209 zemí + 15 regionů/skupin od roku 1985 (stahujeme od 2000), poslední rok 2025
  (u 99 zemí zatím jen 2024 nebo starší; web pak ukazuje nejnovější rok dané země s hvězdičkou).
  Měsíční data: 88 zemí + 11 regionů, nejčerstvější měsíc je obvykle 1–2 měsíce zpátky.
- Ukládáme jen základní řady (uhlí, plyn, ostatní fosilní, jádro, voda, biomasa, ostatní OZE,
  vítr, slunce, čistý dovoz); součty (OZE, fosilní, celkem) se dopočítají. Kontrola: podíly OZE,
  bezemisních zdrojů, uhlí a větru+slunce spočítané webem se od podílů publikovaných Emberem liší
  nejvýš o 0,05 p. b. u zemí nad 10 TWh (zaokrouhlení TWh na 2 desetinná místa).
- Regiony v pohledu Žebříček odpovídají agregacím Emberu (Arménie, Ázerbájdžán a Gruzie patří do
  Asie, Turecko a Kypr do Evropy, Írán na Blízký východ); součty zemí sedí s regionálními součty
  Emberu. Výjimka: Ukrajina od roku 2023 nemá vlastní data (válka) a Ember ji v součtu Evropy odhaduje.
- Na mapě chybí šest malých ostrovních států (např. Maledivy, Nauru), které Natural Earth 1:50m
  nemá; v žebříčku a ve výrobě jsou.

## Poznámky k zásobám surovin (ověřeno 30. 11. 2026)

- **Co znamenají čísla:** *prokázané zásoby* = známá ložiska, která jdou vytěžit za dnešních cen
  a technologií, bez ohledu na to, jestli se těží. Ložiska, která se nevyplatí, ani odhady
  neobjevených zdrojů se nepočítají.
- **Proč EIA přes Our World in Data:** EIA ve svém API a hromadném souboru (`INTL.zip`) dnes má jen
  zásoby uhlí. Zásoby ropy a plynu drží OWID z archivních dat EIA do roku 2021.
  Novější zdroje (OPEC Annual Statistical Bulletin, Energy Institute) automatické stahování
  blokují (HTTP 402/403) a Energy Institute má zásoby jen do roku 2020.
- **Stáří dat:** ropa a plyn stav 2021 (USA 2020, ve světovém součtu se proto sčítá nejnovější
  hodnota každé země, ne řádek OWID „World“ za 2021, kterému USA chybí). Novější objevy chybí:
  Guyana má v datech u ropy 0, přestože se tam od konce roku 2019 těží z nově objevených velkých ložisek.
  Uhlí: EIA 2023 (2024 a 2025 jsou v EIA beze změny); jsou to staré odhady, které EIA přebírá.
  Uhlí je černé i hnědé dohromady v tunách, energeticky se proto země nedají přesně porovnat.
- **Uran:** Red Book (stav k 1. 1. 2025) uvádí v tabulce WNA zvlášť jen 12 zemí (Austrálie 29 %
  světa, Kazachstán, Kanada, Rusko…), ostatní mají dohromady 390 tis. t U. USA, Uzbekistán nebo
  Česko proto v pohledu mají „neuvedeno“.
- Hodnoty starší než 5 let před nejnovějším rokem se na webu nezobrazují (např. Bahamy, plyn 1983).
- **Suroviny pro baterie:** USGS (Mineral Commodity Summaries 2026, stav 2025) uvádí každý rok
  zvlášť jen hlavní země, ostatní sčítá. Web proto bere jen nejnovější rok (země, která letos
  v seznamu není, je v „ostatních“) a světový součet podle USGS. Hodnoty jsou obsah kovu
  (u grafitu přírodní grafit). USGS sám data publikuje na ScienceBase, která skripty blokuje
  (kontrola prohlížeče Cloudflare), proto přes Our World in Data.
- **Slunce** je kvalita, ne množství: kolik kWh vyrobí za rok 1 kWp fotovoltaiky v průměru
  země (Namibie a Chile ~1 960, Česko ~1 110, Velká Británie ~950). Nesčítá se ani nemá podíl
  na světě. Island ve studii chybí.
- **Vítr:** technický potenciál NREL (2013) je horní mez (kolik by daly turbíny na všech vhodných
  místech), ne realistický plán. Bez tříd s kapacitním faktorem pod 18 %. U Srbska, Černé Hory a
  Kosova chybí (NREL je má jako Jugoslávii) a část potenciálu USA je v řádku „Unassigned (Aljaška)“,
  který se nezapočítává.
- **Voda chybí:** otevřená data o technickém potenciálu vodních elektráren po zemích nejsou
  (studie mají buď jen regiony, nebo body jednotlivých lokalit).

## Poznámky k plynu (ověřeno 30. 11. 2026)

- **ENTSOG** (`https://transparency.entsog.eu/api/v1`, bez klíče): endpoint `aggregateddata`
  (agregace po zónách) dnes vrací „No result found“, proto se toky skládají z jednotlivých bodů
  (`operationaldata`). Hodnoty jsou v kWh/d, často jako text, prázdný text = bez hodnoty; jeden
  dotaz smí běžet nejvýš 60 s, proto po týdnech. Plynárenský den začíná v 6:00 SEČ (`periodFrom`).
- **Tok na hranici je odhad.** ENTSOG uvádí každý bod jednou za každou dvojici operátorů a týž plyn
  často hlásí víckrát: výstup na jedné straně a vstup na druhé, dva operátoři na jedné straně, nebo
  fyzický bod i virtuální bod (VIP), který ho zahrnuje. `build_gas.py` proto: (1) na bodu bere vstupy
  přijímajících operátorů (každý jednou), výstupy jen když vstup chybí; (2) VIP pojmenovaný po místě
  (VIP Brandov, VIP Oberkappel) tvoří s fyzickými body skupinu a počítá se větší z obou; (3) VIP
  pojmenovaný po trzích (VIP TTF-THE-H) pokrývá celou hranici: bere se větší ze součtu zbylých bodů a
  součtu takových VIP. Příklad 27. 11. 2026: NL → DE vychází 598 GWh/d (prostý součet všech hlášení
  by dal 1 571), CH → IT 270 (místo 541). Hranice, kde operátoři hlásí jen část bodů, mohou vycházet
  nižší, než je skutečnost (např. DE → CZ, kde většina bodů nemá data).
- **Chybějící body ve zdroji (ověřeno na datech 2025–2026):** z norských plynovodů do Německa hlásí
  fyzický tok jen Dornum, Emden (Europipe I, Norpipe) nehlásí žádný operátor, takže Norsko → Německo
  vychází ~600–700 GWh/d místo zhruba dvojnásobku. Britští operátoři (po brexitu mimo ENTSOG) hlásí
  jen občas (Norsko → Velká Británie je v datech jen za 8/2025 a 11/2026). Součet za období se proto
  počítá jako průměr jen přes dny s daty. LNG do EU za rok 2025 (1 562 TWh ≈ 145 mld. m³) odpovídá
  publikovaným číslům.
- Na mapě jsou i dodavatelé mimo EU (Norsko, Alžírsko, Libye, Turecko jako vstup TurkStreamu a TAP,
  Ukrajina, Bělorusko, Rusko), pokud mají bod v ENTSOG. LNG se do salda plynovodů nepočítá a je v kartě
  pod mapou (výstup terminálů do sítě, ne vykládka lodí).
- **GIE AGSI** (`https://agsi.gie.eu/api`): klíč v hlavičce `x-key`, bez něj nebo se špatným klíčem
  HTTP 200 a text chyby místo dat. Data se zveřejňují jednou denně (19:30 SEČ), ranní běh Action tak
  má předchozí plynárenský den. Velká Británie je od 31. 12. 2020 mezi zeměmi mimo EU (`gb`).
  Parser je otestovaný na odpovědích ve formátu z dokumentace API (v013); se skutečným klíčem ověř
  první stažení (`python pipeline/fetch_gas.py --only storage --days 3 -v`).

## Nasazení (později)

1. Vytvořit veřejné repo na GitHubu a pushnout.
2. Settings → Pages → Source: **GitHub Actions**.
3. Settings → Secrets and variables → Actions → **New repository secret**: `EMBER_API_KEY` = klíč
   od Emberu. Bez něj Action světová data přeskočí (jen varování) a Evropa se aktualizuje dál.
   Stejně tak `AGSI_API_KEY` = klíč GIE AGSI pro zásobníky plynu (bez něj se stahují jen toky plynu).
4. Action `daily` běží v 4:17 UTC (všechno) a ve 13:07 UTC (jen ceny: zítřejší aukce se zveřejňuje
   kolem 12:45 SEČ; build a nasazení proběhnou celé). Jde spustit i ručně (Actions → daily → Run
   workflow), s volitelnými vstupy `countries`, `endpoints`, `days`, `from`, `to`. Prvotní historii lze dotáhnout ručním spuštěním s `from`
   (job má limit ~6 h, celá historie se do něj vejde), nebo lokálně přes `make backfill` a commit.
5. Action stahuje i počasí z Open-Meteo (ráno i odpoledne), toky plynu z ENTSOG (bez klíče), zásobníky plynu (s klíčem) a zásoby paliv
   a surovin pro baterie (bez klíče; data se mění zhruba jednou ročně). Potenciál slunce a větru a tabulka uranu se nestahují (viz výše).
   Action commitne změny v `data/raw/` a `site/data/`, nahraje `energy.sqlite.gz` do Release `latest`
   a nasadí `site/` na Pages. Selhání stahování jedné země nasazení nezastaví (jen varování).
6. Na stránce běhu (Summary) je krátký přehled: buď „already up to date“, nebo které země dostaly
   nová data a kolik souborů se commitlo.

**Minuty Actions:** ranní běh trvá ~20 min (svět z toho ~20 s; většinu času čeká na rate limit API),
odpolední s cenami ~10 min, tj. ~900 min/měsíc.
U veřejného repa jsou standardní GitHub runnery zdarma; u soukromého se to vejde do 2 000 min
free plánu. Kdo chce aktualizovat jen ručně, smaže v `daily.yml` blok `schedule` a spouští
tlačítkem **Run workflow** (jde i z mobilní aplikace GitHub). GitHub ve veřejném repu vypne
plánované workflow po 60 dnech bez aktivity; denní commity dat se ale jako aktivita počítají.
