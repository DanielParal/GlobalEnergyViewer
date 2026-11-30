'use strict';
/* Energy Flows – world part, view Zásoby: what each country has, whether it uses it or not.
 * Three groups: fuels (proved reserves of oil, gas, coal – EIA; uranium – Red Book),
 * sun and wind (potential – Global Solar Atlas, NREL) and battery minerals (reserves – USGS),
 * pre-computed by build_reserves.py into data/world/reserves.json. Uses the helpers of
 * app.js and world.js (worldMeta, WE, RAMPS, colorFor, scaleT, mix, ensureWorldMap, …).
 *   #/svet/zasoby?r=<resource>&g=world|eu|<region>[&c=<country: open its detail>] */

VIEWS['svet/zasoby'] = { area: 'world', notice: '#wz-notice', render: (q) => renderReserves(q) };

// extra ramps: [light-mode low, light-mode high, dark-mode low, dark-mode high]
Object.assign(RAMPS, {
  orange: ['#fcefe2', '#8a4507', '#2e241b', '#ffb366'],
  amber: ['#fdf5d8', '#6e5200', '#2d2814', '#ffd75e'],
  olive: ['#eef0dc', '#4f5a14', '#262a17', '#c9d77a'],
  gray: ['#ececec', '#333333', '#242424', '#d4d4d4'],
  pink: ['#f8e6ef', '#7d1f4f', '#30202a', '#f59cc6'],
});
// per resource: label and unit for the table header, colour ramp, map scale (log or linear)
const RZ_STYLE = {
  oil: { label: 'Ropa', short: 'mld. bbl', ramp: 'slate', log: [0.03, 300] },
  gas: { label: 'Plyn', short: 'mld. m³', ramp: 'orange', log: [3, 30000] },
  coal: { label: 'Uhlí', short: 'mld. t', ramp: 'brown', log: [0.03, 300] },
  uranium: { label: 'Uran', short: 'tis. t', ramp: 'red', log: [30, 3000] },
  solar: { label: 'Slunce', short: 'kWh/kWp', ramp: 'amber', domain: [800, 2000] },
  wind_on: { label: 'Vítr', short: 'pevnina, TWh', ramp: 'blue', log: [10, 100000] },
  wind_off: { label: 'Vítr', short: 'moře, TWh', ramp: 'teal', log: [10, 100000] },
  // sym: chemical symbol, used as the column label on a narrow phone (five columns)
  lithium: { label: 'Lithium', sym: 'Li', short: 'mil. t', ramp: 'green', log: [0.1, 10] },
  cobalt: { label: 'Kobalt', sym: 'Co', short: 'mil. t', ramp: 'indigo', log: [0.03, 3] },
  nickel: { label: 'Nikl', sym: 'Ni', short: 'mil. t', ramp: 'olive', log: [0.3, 30] },
  graphite: { label: 'Grafit', sym: 'C', short: 'mil. t', ramp: 'gray', log: [1, 100] },
  manganese: { label: 'Mangan', sym: 'Mn', short: 'mil. t', ramp: 'pink', log: [10, 1000] },
};
// what a missing value means, per resource (legend and detail)
const RZ_NONE = {
  uranium: 'neuvedeno (Red Book uvádí zvlášť jen hlavní země)',
  wind_off: 'bez moře nebo bez údajů',
  usgs: 'neuvedeno (USGS uvádí zvlášť jen hlavní země)',
};
const RZ_TOP = 30;       // table rows before "Zobrazit všechny"
let RZ = null;           // world/reserves.json
const RZR = {};          // resource key -> resource meta + style (also a metric for colorFor)
const RZG = {};          // resource key -> its group
const rzRankCache = {};
let rzAll = false;

async function reservesData() {
  if (RZ) return RZ;
  const d = await getJSON('world/reserves.json');
  if (!d) throw new Error('chybí data o zásobách (spusťte pipeline/fetch_reserves.py a build.py)');
  RZ = d;
  for (const r of d.resources) RZR[r.key] = { kind: 'abs', ...r, ...RZ_STYLE[r.key], quality: r.kind === 'quality' };
  for (const g of d.groups) for (const k of g.items) RZG[k] = g;
  return RZ;
}
const isUsgs = (m) => m.source.startsWith('USGS');
const noneText = (m) => RZ_NONE[m.key] || (isUsgs(m) ? RZ_NONE.usgs : 'nemá nebo bez údajů');
const nfs2 = new Intl.NumberFormat('cs-CZ', { maximumSignificantDigits: 2 });
function fmtAmt(x) {
  if (x == null) return '–';
  const a = Math.abs(x);
  if (a >= 100) return nf0.format(x);
  if (a >= 10) return nf1.format(x);
  return nfs2.format(x);
}
function fmtShare(s) {
  if (s == null || !(s > 0)) return '–';
  const p = s * 100;
  if (p >= 1) return nf1.format(p) + '\u00a0%'; // no break between the number and %
  if (p >= 0.01) return nfs2.format(p) + '\u00a0%';
  return '<\u00a00,01\u00a0%';
}
const rzEnds = (m) => { const r = RAMPS[m.ramp]; return DARK ? [r[2], r[3]] : [r[0], r[1]]; };
const rzSwatch = (m) => mix(...rzEnds(m), 0.75);
/** World rank of every country with a value of `key` (1 = largest; equal values share a rank). */
function rzRanks(key) {
  if (!rzRankCache[key]) {
    const list = Object.entries(RZ.data).filter(([, v]) => v[key] > 0).sort((a, b) => b[1][key] - a[1][key]);
    const out = {};
    list.forEach(([c, v], i) => { out[c] = i > 0 && v[key] === list[i - 1][1][key] ? out[list[i - 1][0]] : i + 1; });
    rzRankCache[key] = out;
  }
  return rzRankCache[key];
}
function rzWhen(m) {
  if (m.as_of) return `stav k ${+m.as_of.slice(8, 10)}. ${+m.as_of.slice(5, 7)}. ${m.as_of.slice(0, 4)}`;
  const older = Object.entries(RZ.years).filter(([, y]) => y[m.key]).map(([c, y]) => `${wName(c)} ${y[m.key]}`);
  return `stav ${m.year}` + (older.length ? ` (${older.join(', ')})` : '');
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

async function renderReserves(q) {
  const seq = ++renderSeq;
  await worldMeta();
  await reservesData();
  const regions = [['world', 'Svět'], ['eu', 'EU'], ...W.regions.map((r) => [r.key, r.name])];
  const st = {
    r: RZR[q.get('r')] ? q.get('r') : 'oil',
    g: regions.some(([k]) => k === q.get('g')) ? q.get('g') : 'world',
  };
  const group = RZG[st.r];
  const params = (patch) => {
    const s = { ...st, ...patch };
    return { r: s.r !== 'oil' ? s.r : null, g: s.g !== 'world' ? s.g : null };
  };
  const segButtons = (box, items, on, click) => $(box).replaceChildren(...items.map(([k, n]) => {
    const b = document.createElement('button');
    b.textContent = n;
    b.classList.toggle('active', k === on);
    b.onclick = () => click(k);
    return b;
  }));
  segButtons('#wz-group', RZ.groups.map((g) => [g.key, g.name]), group.key,
    (k) => { rzAll = false; go('svet/zasoby', params({ r: RZ.groups.find((g) => g.key === k).items[0] })); });
  segButtons('#wz-res', group.items.map((k) => [k, RZR[k].name]), st.r, (k) => go('svet/zasoby', params({ r: k })));
  segButtons('#wz-region', regions, st.g, (k) => { rzAll = false; go('svet/zasoby', params({ g: k }), true); });
  await ensureWorldMap();
  if (seq !== renderSeq) return;
  showNotice('#wz-notice', '');
  rzMap(st);
  rzTable(st, group, regions, params);
  if (q.get('c') && WE[q.get('c')]) rzSheet(q.get('c'));
}

/* ------------------------------------------------------------------ map */
function rzLegend(m) {
  const [lo, hi] = rzEnds(m);
  const stops = [0, 0.25, 0.5, 0.75, 1].map((t) => mix(lo, hi, t));
  let ticks;
  if (m.log) { const [a, b] = m.log; ticks = [fmtAmt(a), fmtAmt(Math.sqrt(a * b)), `${fmtAmt(b)} a víc`]; } else {
    const [a, b] = m.domain;
    ticks = [`${fmtAmt(a)} a méně`, fmtAmt((a + b) / 2), `${fmtAmt(b)} a víc`];
  }
  return `<div class="bar" style="background:linear-gradient(to right,${stops.join(',')})"></div>
    <div class="ticks">${ticks.map((t) => `<span>${esc(t)}</span>`).join('')}</div>
    <div class="nodata"><i></i>${esc(m.quality ? 'bez údajů' : noneText(m))}</div>`;
}

function rzMap(st) {
  const m = RZR[st.r];
  const values = {};
  for (const [code, v] of Object.entries(RZ.data)) if (v[st.r] > 0) values[code] = v[st.r];
  $('#wz-caption').textContent = `${m.name} · ${m.unit}`;
  $('#wz-legend').innerHTML = rzLegend(m);
  $('#wz-hint').textContent = `${cap(m.def)}, ${rzWhen(m)}. `
    + (m.quality ? '' : `Svět celkem ${fmtAmt(m.world)} ${m.unit}, `)
    + `${Object.keys(values).length} zemí.`
    + (m.log ? ' Barva roste logaritmicky (každý krok = 10× víc).' : '') + ' Klepněte na zemi pro detail.';
  const c = chart('zmap');
  const regions = Object.entries(values).map(([code, x]) => {
    const col = colorFor(m, x);
    return { name: code, itemStyle: { areaColor: col }, emphasis: { itemStyle: { areaColor: col, borderColor: cssVar('--text'), borderWidth: 1.2 } } };
  });
  const prev = c.getOption && c.getOption();
  const keep = prev && prev.geo && prev.geo[0];
  const el = document.getElementById('zmap');
  const size = Math.min(el.clientWidth * 0.98, el.clientHeight * 2.0);
  c.setOption({
    backgroundColor: 'transparent',
    textStyle: baseText(),
    tooltip: HOVER ? {
      trigger: 'item', confine: true, ...tipCss(),
      formatter: (p) => {
        const x = values[p.name];
        const extra = x && !m.quality ? ` <span style="opacity:.7">(${esc(fmtShare(x / m.world))} světa)</span>` : '';
        return `<b>${esc(wName(p.name))}</b><br>` + (x ? `${esc(fmtAmt(x))} ${esc(m.unit)}${extra}` : `<span style="opacity:.7">${esc(m.quality ? 'bez údajů' : noneText(m))}</span>`);
      },
    } : { show: false },
    geo: {
      map: 'world', nameProperty: 'id', projection: EQUAL_EARTH, roam: true, triggerEvent: true,
      layoutCenter: ['50%', '50%'], layoutSize: size,
      center: keep ? keep.center : undefined, zoom: keep ? keep.zoom : 1,
      scaleLimit: { min: 1, max: 20 },
      itemStyle: { areaColor: cssVar('--land'), borderColor: cssVar('--border-map'), borderWidth: 0.5 },
      emphasis: { label: { show: false }, itemStyle: { areaColor: cssVar('--land-hover') } },
      select: { disabled: true }, selectedMode: false,
      tooltip: { show: HOVER },
      regions,
    },
    series: [],
  }, { replaceMerge: ['series', 'geo'] });
  if (!c.__wired) {
    c.__wired = true;
    let last = 0;
    c.on('click', (p) => { if (p.componentType === 'geo') { last = Date.now(); rzSheet(p.name); } });
    c.getZr().on('click', (e) => setTimeout(() => {
      if (Date.now() - last < 300) return;
      const pt = [e.offsetX, e.offsetY];
      if (!c.containPixel('geo', pt)) return;
      const [lon, lat] = c.convertFromPixel('geo', pt);
      const hit = worldGeo.find((g) => g.polys.some((poly) => inRing(lon, lat, poly[0])));
      if (hit) rzSheet(hit.code);
    }, 0));
  }
}

/* ---------------------------------------------------------------- table */
function rzCell(k, x) {
  if (!(x > 0)) return '<td class="z">–</td>';
  const m = RZR[k];
  // tint grows with the value (same scale as the map), kept light so the text stays readable
  const bg = mix(cssVar('--card'), rzEnds(m)[1], 0.08 + (DARK ? 0.34 : 0.4) * scaleT(m, x));
  return `<td style="background:${bg}">${fmtAmt(x)}</td>`;
}

const RZ_HINT = {
  fuels: () => 'Čísla jsou zásoby v zemi, ať už se těží, nebo ne. Počítají se ale jen známá ložiska, '
    + 'která jdou vytěžit za dnešních cen a technologií. '
    + `Ropa a plyn: EIA, ${rzWhen(RZR.oil)}, novější objevy (např. Guyana) v datech nejsou. Uhlí: EIA, ${rzWhen(RZR.coal)}. `
    + (RZR.uranium ? `Uran: Red Book (OECD-NEA a IAEA), ${rzWhen(RZR.uranium)}, zvlášť uvádí jen hlavní země, ostatní mají dohromady ${fmtAmt(RZR.uranium.other)} ${RZR.uranium.unit}. ` : ''),
  renewables: () => 'Potenciál = kolik elektřiny by šlo v zemi ze slunce a větru vyrábět, bez ohledu na to, kolik se jí vyrábí dnes. '
    + 'Slunce: kolik kWh vyrobí za rok 1 kWp fotovoltaiky, průměr země (Global Solar Atlas, Světová banka a Solargis 2020); ukazuje, jak je země slunečná, ne kolik panelů se do ní vejde. '
    + 'Vítr: technický potenciál v TWh za rok na pevnině a na moři do 185 km od břehu, jen místa, kde turbína v průměru dá aspoň 18 % svého výkonu (NREL 2013). '
    + `Pro srovnání: Česko spotřebuje asi ${nf0.format(RZ.demand?.CZE || 60)} TWh elektřiny za rok. Potenciál vodních elektráren chybí, otevřená data po zemích nejsou. `,
  battery: () => {
    const other = RZ.groups.find((g) => g.key === 'battery').items.filter((k) => RZR[k].other)
      .map((k) => `${RZR[k].name.toLowerCase()} ${fmtAmt(RZR[k].other)}`);
    return 'Lithium, nikl, kobalt a mangan jsou v katodách baterií, grafit v anodách. Čísla jsou zásoby, tedy ložiska, '
      + `která jdou vytěžit za dnešních cen a technologií (USGS, ${rzWhen(RZR.lithium)}), v milionech tun kovu (u grafitu přírodního grafitu). `
      + 'USGS uvádí zvlášť jen hlavní země' + (other.length ? `, ostatní mají dohromady: ${other.join(', ')} mil. t. ` : '. ');
  },
};

function rzTable(st, group, regions, params) {
  const keys = group.items;
  const inRegion = (code) => st.g === 'world' || (st.g === 'eu' ? RZ.eu27.includes(code) : WE[code]?.region === st.g);
  // order: the chosen resource, then the others by their share of the world (or rank of the quality)
  const weight = (v) => keys.reduce((a, k) => a + (v[k] > 0 ? (RZR[k].quality ? 1e-6 * v[k] : v[k] / RZR[k].world) : 0), 0);
  const rows = Object.entries(RZ.data).filter(([code, v]) => inRegion(code) && keys.some((k) => v[k] > 0)).map(([code, v]) => ({ code, v }))
    .sort((a, b) => (b.v[st.r] || 0) - (a.v[st.r] || 0) || weight(b.v) - weight(a.v) || wName(a.code).localeCompare(wName(b.code), 'cs'));
  const ranks = rzRanks(st.r);
  const regionName = regions.find(([k]) => k === st.g)[1];
  // first row: the world, or the region's total with its share of the world (no sums of a quality)
  let total;
  if (st.g === 'world') {
    total = `<tr class="total"><td>Svět celkem</td>${keys.map((k) => (RZR[k].quality ? '<td class="z">–</td>' : `<td>${fmtAmt(RZR[k].world)}</td>`)).join('')}</tr>`;
  } else {
    const sums = Object.fromEntries(keys.map((k) => [k, rows.reduce((a, r) => a + (r.v[k] || 0), 0)]));
    total = `<tr class="total"><td>${esc(regionName)} celkem<small>podíl na světě</small></td>${keys.map((k) => (sums[k] > 0 && !RZR[k].quality
      ? `<td>${fmtAmt(sums[k])}<small>${fmtShare(sums[k] / RZR[k].world)}</small></td>` : '<td class="z">–</td>')).join('')}</tr>`;
  }
  const shown = rzAll ? rows : rows.slice(0, RZ_TOP);
  const anyRank = rows.some((r) => r.v[st.r] > 0); // no rank column when nobody here has the resource
  const tbl = $('#wz-table');
  tbl.className = `rz-table n${keys.length}`;
  tbl.innerHTML = `<thead><tr><th>Země</th>${keys.map((k) => {
    const m = RZR[k];
    return `<th class="${k === st.r ? 'on' : ''}"><button data-k="${k}" aria-pressed="${k === st.r}" title="${esc(m.name)}"><span><i style="background:${rzSwatch(m)}"></i><b class="full">${esc(m.label)}</b>${m.sym ? `<b class="sym">${esc(m.sym)}</b>` : ''}</span><small>${esc(m.short)}</small></button></th>`;
  }).join('')}</tr></thead>
    <tbody>${total}${shown.map((r) => `<tr data-c="${r.code}"><td><div class="nm">${anyRank ? `<span class="rk">${r.v[st.r] > 0 ? ranks[r.code] + '.' : ''}</span>` : ''}<span>${esc(wName(r.code))}</span></div></td>${keys.map((k) => rzCell(k, r.v[k])).join('')}</tr>`).join('')}</tbody>`;
  tbl.querySelectorAll('thead button').forEach((b) => { b.onclick = () => go('svet/zasoby', params({ r: b.dataset.k })); });
  tbl.querySelectorAll('tbody tr[data-c]').forEach((tr) => { tr.onclick = () => rzSheet(tr.dataset.c); });
  const more = $('#wz-more');
  more.hidden = rows.length <= RZ_TOP;
  more.textContent = rzAll ? `Jen prvních ${RZ_TOP}` : `Zobrazit všech ${rows.length} zemí`;
  more.onclick = () => { rzAll = !rzAll; rzTable(st, group, regions, params); };
  $('#wz-title').textContent = { fuels: 'Kdo má jaká paliva', renewables: 'Kde je slunce a vítr', battery: 'Kdo má suroviny pro baterie' }[group.key] || group.name;
  $('#wz-sub').textContent = `${regionName}: ${rows.length} zemí · řazeno podle: ${RZR[st.r].name.toLowerCase()}`;
  $('#wz-thint').textContent = (RZ_HINT[group.key] ? RZ_HINT[group.key]() : '')
    + 'Barva buňky = velikost, – = nemá nebo není uvedeno, pořadí = místo ve světě podle zvoleného sloupce. '
    + 'Klepnutím na sloupec změníte řazení, na zemi otevřete detail se vším, co má.';
}

/* ------------------------------ what a country has: detail sheet here, card in Svět → Výroba */
const RZ_LACK = {
  none: 'Nemá',
  unlisted: 'Neuvedeno zvlášť (zdroj uvádí jen hlavní země)',
  sea: 'Bez moře nebo bez údajů',
  nodata: 'Bez údajů',
};
/** Everything `code` has, by group, with world share and rank; what it lacks is summed up in one line. */
function rzCountryHtml(code) {
  const v = RZ.data[code] || {};
  const dem = RZ.demand?.[code];
  const lack = {};
  const row = (m) => {
    const x = v[m.key];
    if (!(x > 0)) {
      let why;
      if (m.quality) why = 'nodata';
      else if (x === 0) why = 'none';
      else if (m.key === 'uranium' || isUsgs(m)) why = 'unlisted';
      else if (m.key === 'wind_off') why = 'sea';
      else why = RZ.data[code] ? 'nodata' : 'none';
      (lack[why] ||= []).push(m.name.toLowerCase());
      return '';
    }
    const y = RZ.years[code]?.[m.key];
    const vsDemand = m.unit.startsWith('TWh') && dem ? `<small>${fmtAmt(x / dem)}× roční spotřeba elektřiny</small>` : '';
    return `<tr><td>${swatch(rzSwatch(m))}${esc(m.name)}</td><td>${fmtAmt(x)}&nbsp;${esc(m.unit)}${y ? ` <span class="muted">(${y})</span>` : ''}${vsDemand}</td>`
      + `<td>${m.quality ? '–' : fmtShare(x / m.world)}</td><td>${rzRanks(m.key)[code]}.</td></tr>`;
  };
  const body = RZ.groups.map((g) => {
    const rows = g.items.map((k) => row(RZR[k])).join('');
    return rows ? `<tr class="grp"><th colspan="4">${esc(g.name)}</th></tr>${rows}` : '';
  }).join('');
  const lackHtml = Object.keys(RZ_LACK).filter((k) => lack[k])
    .map((k) => `<div><b>${esc(RZ_LACK[k])}:</b> ${esc(lack[k].join(', '))}</div>`).join('');
  return (body ? `<table class="rz-sheet"><thead><tr><th></th><th>Množství</th><th>Podíl na světě</th><th>Pořadí</th></tr></thead><tbody>${body}</tbody></table>` : '')
    + (lackHtml ? `<div class="muted rz-lack">${lackHtml}</div>` : '')
    + `<p class="muted rz-src">${dem ? `Spotřeba elektřiny ${fmtAmt(dem)} TWh (${RZ.demand_year}, Ember). ` : ''}Zdroje: ropa, plyn a uhlí EIA (${RZR.oil?.year}, ${RZR.coal?.year}),
      uran Red Book (${RZR.uranium?.year}), slunce Global Solar Atlas, vítr NREL, suroviny pro baterie USGS (${RZR.lithium?.year}).</p>`;
}

function rzSheet(code) {
  if (!RZ) return;
  const links = WE[code] ? `<a class="btn" href="${hashFor('svet/vyroba', { e: code })}">Výroba elektřiny →</a>` : '';
  openSheet(`<h3>${esc(wName(code))}</h3><div class="muted">Co má země k dispozici, ať už to využívá, nebo ne</div>
    ${rzCountryHtml(code)}${links}`);
}

/** Members of an aggregate we can sum (world, EU, continents), or null (G7, OECD…: unknown). */
function rzMembers(code) {
  if (code === 'world') return Object.keys(RZ.data);
  if (code === 'eu') return RZ.eu27.filter((c) => RZ.data[c]);
  if (W.regions.some((r) => r.key === code)) return Object.keys(RZ.data).filter((c) => WE[c]?.region === code);
  return null;
}
/** The same for the world, the EU or a continent: sums, share of the world, the country with the most. */
function rzAggHtml(code, members) {
  const world = code === 'world';
  const lack = [];
  const nZemi = (n) => `${n} ${n === 1 ? 'země' : n < 5 ? 'země' : 'zemí'}`;
  const row = (m) => {
    const have = members.filter((c) => RZ.data[c][m.key] > 0).sort((a, b) => RZ.data[b][m.key] - RZ.data[a][m.key]);
    if (!have.length) { lack.push(m.name.toLowerCase()); return ''; }
    const top = RZ.data[have[0]][m.key];
    const sum = world ? m.world : have.reduce((a, c) => a + RZ.data[c][m.key], 0);
    const total = m.quality ? '–' : `${fmtAmt(sum)}&nbsp;${esc(m.unit)}`;
    const best = `${esc(wName(have[0]))}<small>${fmtAmt(top)} ${esc(m.unit)}${m.quality ? '' : `, ${fmtShare(top / m.world)} světa`}</small>`;
    return `<tr><td>${swatch(rzSwatch(m))}${esc(m.name)}</td><td>${total}<small>${nZemi(have.length)}</small></td>`
      + (world ? '' : `<td>${m.quality ? '–' : fmtShare(sum / m.world)}</td>`) + `<td>${best}</td></tr>`;
  };
  const cols = world ? 3 : 4;
  const body = RZ.groups.map((g) => {
    const rows = g.items.map((k) => row(RZR[k])).join('');
    return rows ? `<tr class="grp"><th colspan="${cols}">${esc(g.name)}</th></tr>${rows}` : '';
  }).join('');
  return `<table class="rz-sheet rz-agg"><thead><tr><th></th><th>Celkem</th>${world ? '' : '<th>Podíl na světě</th>'}<th>Nejvíc má</th></tr></thead><tbody>${body}</tbody></table>`
    + (lack.length ? `<div class="muted rz-lack"><div><b>Žádná země zde nemá nebo neuvádí:</b> ${esc(lack.join(', '))}</div></div>` : '')
    + '<p class="muted rz-src">Součty zemí, u kterých zdroj uvádí číslo (uran a suroviny pro baterie jen hlavní země'
    + (world ? ', světový součet včetně ostatních' : '') + '). U slunce je nejlepší země, součet nedává smysl. '
    + `Zdroje: EIA (${RZR.oil?.year}, ${RZR.coal?.year}), Red Book (${RZR.uranium?.year}), Global Solar Atlas, NREL, USGS (${RZR.lithium?.year}).</p>`;
}

/** Card "Co země má" in Svět → Výroba when one country or region is shown (called by renderWorldProd). */
async function wResCard(st, seq) {
  const card = $('#w-res-card');
  const code = st.es.length === 1 && WE[st.es[0]] ? st.es[0] : null;
  if (!code) { card.hidden = true; return; }
  try { await reservesData(); } catch (e) { card.hidden = true; return; }
  if (seq !== renderSeq) return;
  const agg = WE[code].agg;
  const members = agg ? rzMembers(code) : null;
  if (agg ? !members || !members.length : !RZ.data[code]) { card.hidden = true; return; }
  $('#w-res-title').textContent = code === 'world' ? 'Co má svět' : agg ? `Co má ${WE[code].name}` : 'Co země má';
  $('#w-res-lead').textContent = agg
    ? 'Paliva, slunce a vítr a suroviny pro baterie: součty, podíl na světě a země, která má nejvíc. Vyberte zemi pro její údaje.'
    : 'Paliva, slunce a vítr a suroviny pro baterie, ať už je země využívá, nebo ne.';
  $('#w-res-body').innerHTML = agg ? rzAggHtml(code, members) : rzCountryHtml(code);
  const region = W.regions.find((r) => r.key === (agg ? code : WE[code].region));
  const link = $('#w-res-link');
  link.href = hashFor('svet/zasoby', { g: code === 'eu' ? 'eu' : region ? region.key : null });
  link.textContent = agg ? 'Mapa a tabulka všech zemí →' : `Porovnat s ostatními zeměmi${region ? ` (${region.name})` : ''} →`;
  card.hidden = false;
}
