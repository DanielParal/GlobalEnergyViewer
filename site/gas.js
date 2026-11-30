'use strict';
/* Energy Flows – Plyn: gas storage (GIE AGSI+) and physical cross-border flows (ENTSOG), pre-computed
 * by build_gas.py into data/gas/. Uses the helpers of app.js (getJSON, D, chart, go, drawFlowMap, …).
 *   #/plyn/zasobniky?c=eu|<cc>&u=pct|twh
 *   #/plyn/toky?p=day|7d|30d|ytd|lastyear&d=YYYY-MM-DD */

Object.assign(VIEWS, {
  'plyn/zasobniky': { area: 'gas', notice: '#gs-notice', render: (q) => renderGasStorage(q) },
  'plyn/toky': { area: 'gas', notice: '#gf-notice', render: (q) => renderGasFlows(q) },
});

let G = null; // gas/meta.json
const GC = {}; // code -> {name, center, lng}
async function gasMeta() {
  if (G) return G;
  const m = await getJSON('gas/meta.json');
  if (!m) throw new Error('chybí data o plynu (spusťte pipeline/fetch_gas.py a build.py)');
  G = m;
  for (const c of m.flows?.countries || []) GC[c.code] = c;
  for (const c of m.storage?.countries || []) GC[c.code] = { ...GC[c.code], ...c, name: GC[c.code]?.name || c.name };
  const parts = [];
  if (m.storage) parts.push(`Zásobníky do ${D.label(m.storage.updated)}`);
  if (m.flows) parts.push(`toky do ${D.label(m.flows.to)}`);
  const txt = parts.join(', ');
  $('#updated-gas').textContent = txt.charAt(0).toUpperCase() + txt.slice(1);
  if (m.flows?.downloaded) $('#entsog-date').textContent = m.flows.downloaded.split('-').reverse().join('-');
  if (!m.storage) document.querySelector('.tabs a[data-view="plyn/zasobniky"]').hidden = true;
  if (!m.flows) document.querySelector('.tabs a[data-view="plyn/toky"]').hidden = true;
  return G;
}
const gName = (c) => (c === 'eu' ? 'EU' : GC[c]?.name || CC[c]?.name || c.toUpperCase());
const fmtGWhd = (v, signed = false) => {
  if (v == null || Number.isNaN(v)) return '–';
  const s = signed && v > 0 ? '+' : '';
  return s + (Math.abs(v) >= 100 ? nf0 : Math.abs(v) >= 10 ? nf1 : nf2).format(v) + ' GWh/d';
};
const fmtTWhG = (v) => (v == null ? '–' : (Math.abs(v) >= 100 ? nf0 : Math.abs(v) >= 10 ? nf1 : nf2).format(v) + ' TWh');
const pp = (v) => (v == null ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + nf1.format(Math.abs(v)) + ' p. b.');
const gTip = () => ({ backgroundColor: cssVar('--card'), borderColor: cssVar('--line'), textStyle: { color: cssVar('--text'), fontSize: 12 } });
const gRow = (l, r) => `<div style="display:flex;justify-content:space-between;gap:14px"><span>${l}</span><b>${r}</b></div>`;
const gKey = (color, dashed = false) => `<i style="display:inline-block;width:14px;height:0;border-top:${dashed ? '2px dashed' : '3px solid'} ${color};margin:0 6px 3px 0;vertical-align:middle"></i>`;

/* ============================================================ Zásobníky */
// this year = accent blue, last year = neutral ink, previous years = grey band (no hue: context only)
const G_NOW = () => (DARK ? '#338ced' : '#257de0');
const G_LAST = () => (DARK ? '#c2c7ce' : '#5f6b7a');
const G_BAND = () => (DARK ? '#4a525c' : '#cfd4da');

async function renderGasStorage(q) {
  const seq = ++renderSeq;
  await gasMeta();
  if (!G.storage) {
    // no storage data yet (the AGSI download needs a key): the flows are the start page of Plyn
    if (G.flows) { go('plyn/toky', {}, true); return; }
    showNotice('#gs-notice', 'Data o zásobnících zatím nejsou: stahování z GIE AGSI potřebuje API klíč (viz README).');
    return;
  }
  const codes = G.storage.countries.map((c) => c.code);
  const c = codes.includes(q.get('c')) ? q.get('c') : codes.includes('eu') ? 'eu' : codes[0];
  const u = q.get('u') === 'twh' ? 'twh' : 'pct';
  const st = { c, u };
  const params = (patch) => { const s = { ...st, ...patch }; return { c: s.c !== 'eu' ? s.c : null, u: s.u !== 'pct' ? s.u : null }; };

  const sel = $('#gs-country');
  const opts = [...G.storage.countries].sort((a, b) => (a.code === 'eu' ? -1 : b.code === 'eu' ? 1 : gName(a.code).localeCompare(gName(b.code), 'cs')));
  sel.replaceChildren(...opts.map((x) => { const o = document.createElement('option'); o.value = x.code; o.textContent = gName(x.code); return o; }));
  sel.value = c;
  sel.onchange = () => go('plyn/zasobniky', params({ c: sel.value }));
  document.querySelectorAll('#gs-unit button').forEach((b) => {
    b.classList.toggle('active', b.dataset.v === u);
    b.onclick = () => go('plyn/zasobniky', params({ u: b.dataset.v }), true);
  });

  const view = $('#view-plyn-zasobniky');
  view.classList.add('loading');
  const [doc, L] = await Promise.all([getJSON(`gas/storage/${c}.json`), getJSON('gas/storage_latest.json')]);
  if (seq !== renderSeq) return;
  view.classList.remove('loading');
  if (!doc || !L) { showNotice('#gs-notice', 'Pro zvolenou zemi nejsou data.'); return; }
  showNotice('#gs-notice', '');
  const x = L.countries[c];
  $('#gs-title').textContent = `Zásobníky plynu – ${gName(c)}`;
  $('#gs-date').textContent = x ? `plynárenský den ${D.label(x.date)}` : '';
  drawGasKpis(x);
  drawStorageYear(st, doc, x);
  drawStorageRank(st, L, params);
}

function drawGasKpis(x) {
  const tile = (k, v, s) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  if (!x) { $('#gs-kpis').innerHTML = ''; return; }
  const week = x.week != null ? x.full - x.week : null;
  const year = x.year != null ? x.full - x.year : null;
  const avg = x.avg5 != null ? x.full - x.avg5 : null;
  $('#gs-kpis').innerHTML =
    tile('Naplnění', nf1.format(x.full) + ' %', `${fmtTWhG(x.gas)} z ${fmtTWhG(x.wgv)}`)
    + tile('Za týden', pp(week), x.wd > x.inj ? `těží se ${fmtGWhd(x.wd - x.inj)}` : x.inj > x.wd ? `vtláčí se ${fmtGWhd(x.inj - x.wd)}` : 'beze změny')
    + tile('Proti loňsku', pp(year), x.year != null ? `loni ${nf1.format(x.year)} %` : 'bez loňských dat')
    + tile('Proti průměru', pp(avg), x.avg5 != null ? `5 let: ${nf1.format(x.avg5)} %` : 'méně než 5 let dat')
    + (x.cons ? tile('Roční spotřeba', fmtTWhG(x.cons), `zásoba = ${nf0.format((x.gas / x.cons) * 100)} % spotřeby`) : '');
}

/** % full (or TWh) by day of the year: this year, last year and the range of the 5 years before. */
function drawStorageYear(st, doc, x) {
  const years = Object.keys(doc.years).sort();
  const cur = x ? x.date.slice(0, 4) : years[years.length - 1];
  const last = String(+cur - 1);
  const band = years.filter((y) => y < cur && y >= String(+cur - 5));
  const f = st.u === 'pct' ? 'full' : 'gas';
  const n = 366;
  const val = (y, i) => {
    const arr = doc.years[y]?.[f];
    if (!arr) return null;
    // align 29 Feb: in a common year, day i >= 59 is one day earlier
    const leap = arr.length === 366;
    if (leap) return arr[i] ?? null;
    if (i === 59) return null;
    return arr[i > 59 ? i - 1 : i] ?? null;
  };
  const lo = [], hi = [];
  for (let i = 0; i < n; i++) {
    const vs = band.map((y) => val(y, i)).filter((v) => v != null);
    lo.push(vs.length >= 2 ? Math.min(...vs) : null);
    hi.push(vs.length >= 2 ? Math.max(...vs) - Math.min(...vs) : null);
  }
  const xs = Array.from({ length: n }, (_, i) => i);
  const label = (i) => { const d = new Date(Date.UTC(2024, 0, 1 + i)); return `${d.getUTCDate()}. ${d.getUTCMonth() + 1}.`; };
  const series = [];
  if (band.length >= 2) {
    series.push({ name: 'min', type: 'line', data: lo, stack: 'band', symbol: 'none', lineStyle: { width: 0 }, silent: true });
    series.push({ name: 'band', type: 'line', data: hi, stack: 'band', symbol: 'none', lineStyle: { width: 0 }, silent: true,
      areaStyle: { color: G_BAND(), opacity: DARK ? 0.55 : 0.6 } });
  }
  if (doc.years[last]) series.push({ name: last, type: 'line', data: xs.map((i) => val(last, i)), symbol: 'none', color: G_LAST(), lineStyle: { width: 1.5, type: 'dashed' } });
  series.push({ name: cur, type: 'line', data: xs.map((i) => val(cur, i)), symbol: 'none', color: G_NOW(), lineStyle: { width: 2.5 },
    endLabel: { show: true, formatter: (p) => (p.value == null ? '' : st.u === 'pct' ? nf0.format(p.value) + ' %' : nf0.format(p.value)), color: cssVar('--text'), fontSize: 11 } });
  $('#gs-legend').innerHTML = `<span>${gKey(G_NOW())}${cur}</span>` + (doc.years[last] ? `<span>${gKey(G_LAST(), true)}${last}</span>` : '')
    + (band.length >= 2 ? `<span><i style="background:${G_BAND()}"></i>rozpětí ${band[0]}–${band[band.length - 1]}</span>` : '');
  $('#gs-unit-label').textContent = st.u === 'pct' ? '% pracovního objemu' : 'TWh v zásobnících';
  const c = chart('chart-gas-year');
  c.setOption({
    backgroundColor: 'transparent', textStyle: baseText(), animationDuration: 300,
    grid: { left: 8, right: 36, top: 12, bottom: 8, containLabel: true },
    tooltip: {
      trigger: 'axis', confine: true, ...gTip(),
      formatter: (ps) => {
        const i = ps[0].dataIndex;
        const fm = (v) => (v == null ? '–' : st.u === 'pct' ? nf1.format(v) + ' %' : fmtTWhG(v));
        let s = `<div style="font-weight:600;margin-bottom:4px">${label(i)}</div>` + gRow(gKey(G_NOW()) + cur, fm(val(cur, i)));
        if (doc.years[last]) s += gRow(gKey(G_LAST(), true) + last, fm(val(last, i)));
        if (band.length >= 2 && lo[i] != null) s += gRow(`${band[0]}–${band[band.length - 1]}`, `${fm(lo[i])} až ${fm(lo[i] + hi[i])}`);
        return s;
      },
    },
    xAxis: {
      type: 'category', data: xs, boundaryGap: false, ...axisCommon(), splitLine: { show: false },
      axisLabel: { ...axisCommon().axisLabel, interval: (i) => [0, 59, 120, 181, 243, 304].includes(i), formatter: (i) => MONTHS[new Date(Date.UTC(2024, 0, 1 + +i)).getUTCMonth()] },
      axisTick: { interval: (i) => [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334].includes(i) },
    },
    yAxis: { type: 'value', min: 0, max: st.u === 'pct' ? 100 : null, ...axisCommon(),
      axisLabel: { ...axisCommon().axisLabel, formatter: (v) => nf0.format(v) + (st.u === 'pct' ? ' %' : '') } },
    series,
  }, true);
}

/** All countries: % full, with last year's level as a tick. */
function drawStorageRank(st, L, params) {
  const items = Object.entries(L.countries).filter(([, v]) => v.full != null)
    .map(([code, v]) => ({ code, v })).sort((a, b) => b.v.full - a.v.full);
  const el = document.getElementById('chart-gas-rank');
  el.style.height = `${30 + items.length * 28}px`;
  const c = chart('chart-gas-rank');
  c.resize();
  c.setOption({
    backgroundColor: 'transparent', textStyle: baseText(), animationDuration: 300,
    grid: { left: 6, right: 46, top: 4, bottom: 4, containLabel: true },
    tooltip: {
      trigger: 'axis', axisPointer: { type: 'shadow' }, confine: true, ...gTip(),
      formatter: (ps) => {
        const it = items[ps[0].dataIndex];
        if (!it) return '';
        const v = it.v;
        return `<div style="font-weight:600;margin-bottom:4px">${esc(gName(it.code))} · ${D.label(v.date)}</div>`
          + gRow('Naplnění', nf1.format(v.full) + ' %') + gRow('Zásoba', `${fmtTWhG(v.gas)} z ${fmtTWhG(v.wgv)}`)
          + gRow('Loni ve stejný den', v.year != null ? nf1.format(v.year) + ' %' : '–');
      },
    },
    xAxis: { type: 'value', max: 100, ...axisCommon(), axisLabel: { show: false }, splitLine: { show: false } },
    yAxis: {
      type: 'category', inverse: true, data: items.map((i) => i.code), ...axisCommon(), axisTick: { show: false }, triggerEvent: true,
      axisLabel: {
        ...axisCommon().axisLabel, fontSize: 12, color: cssVar('--text'),
        formatter: (k) => (k === st.c ? `{on|${gName(k)}}` : gName(k)),
        rich: { on: { fontWeight: 700, fontSize: 12, color: cssVar('--text') } },
      },
    },
    series: [
      {
        type: 'bar', barWidth: 14, z: 2,
        data: items.map((i) => ({ value: i.v.full, itemStyle: { color: i.code === st.c ? G_NOW() : cssVar('--neu'), borderRadius: [0, 3, 3, 0] } })),
        label: { show: true, position: 'right', fontSize: 11, color: cssVar('--text'), formatter: (p) => nf0.format(p.value) + ' %' },
      },
      {
        type: 'scatter', z: 3, symbol: 'rect', symbolSize: [3, 18], silent: true, color: G_LAST(),
        data: items.map((i) => i.v.year),
      },
    ],
  }, true);
  c.__open = (code) => go('plyn/zasobniky', params({ c: code }));
  if (!c.__wired) {
    c.__wired = true;
    let lastTap = 0;
    const open = (code) => { if (Date.now() - lastTap < 400 || !code) return; lastTap = Date.now(); c.__open(code); };
    c.on('click', (p) => open(p.componentType === 'yAxis' ? p.value : c.getOption().yAxis[0].data[p.dataIndex]));
    c.getZr().on('click', (e) => setTimeout(() => {
      const pt = [e.offsetX, e.offsetY];
      if (!c.containPixel('grid', pt)) return;
      const [, yi] = c.convertFromPixel('grid', pt);
      open(c.getOption().yAxis[0].data[Math.round(yi)]);
    }, 0));
  }
}

/* ================================================================ Toky */
function gasFlowState(q) {
  const f = G.flows;
  const p = ['day', '7d', '30d', 'ytd', 'lastyear'].includes(q.get('p')) ? q.get('p') : 'day';
  let d = /^\d{4}-\d{2}-\d{2}$/.test(q.get('d') || '') ? q.get('d') : f.to;
  if (d < f.from) d = f.from;
  if (d > f.to) d = f.to;
  let from = d, to = d;
  if (p === '7d') from = D.add(d, -6);
  if (p === '30d') from = D.add(d, -29);
  if (p === 'ytd') from = d.slice(0, 4) + '-01-01';
  if (p === 'lastyear') { const y = +d.slice(0, 4) - 1; from = `${y}-01-01`; to = `${y}-12-31`; }
  if (from < f.from) from = f.from;
  return { p, d, from, to };
}
const gasFlowParams = (st, patch = {}) => { const s = { ...st, ...patch }; return { p: s.p !== 'day' ? s.p : null, d: s.d }; };

/** Mean daily flow per border and direction over the period (GWh/d) + LNG per country. */
async function loadGasBorders(st) {
  const years = [...new Set([st.from.slice(0, 4), st.to.slice(0, 4)])].map(Number).filter((y) => G.flows.years.includes(y));
  const docs = (await Promise.all(years.map((y) => getJSON(`gas/flows_daily/${y}.json`)))).filter(Boolean);
  const acc = {}, lng = {};
  let ndays = 0;
  for (const doc of docs) {
    const idx = doc.days.map((d, i) => (d >= st.from && d <= st.to ? i : -1)).filter((i) => i >= 0);
    ndays += idx.length;
    for (const [k, v] of Object.entries(doc.borders)) {
      const o = (acc[k] ||= { ab: 0, ba: 0, n: 0 });
      for (const i of idx) {
        if (v.ab[i] == null && v.ba[i] == null) continue;
        o.ab += v.ab[i] || 0; o.ba += v.ba[i] || 0; o.n++;
      }
    }
    for (const [cc, arr] of Object.entries(doc.lng)) {
      const o = (lng[cc] ||= { s: 0, n: 0 });
      for (const i of idx) if (arr[i] != null) { o.s += arr[i]; o.n++; }
    }
  }
  const borders = Object.entries(acc).filter(([, o]) => o.n).map(([k, o]) => {
    const [a, b] = k.split('-');
    return { a, b, ab: o.ab / o.n, ba: o.ba / o.n };
  });
  const lngMean = Object.fromEntries(Object.entries(lng).filter(([, o]) => o.n).map(([cc, o]) => [cc, o.s / o.n]));
  return { borders, lng: lngMean, ndays };
}

let gasCtx = null;
async function renderGasFlows(q) {
  const seq = ++renderSeq;
  await gasMeta();
  if (!G.flows) { showNotice('#gf-notice', 'Data o tocích plynu zatím nejsou (spusťte pipeline/fetch_gas.py).'); return; }
  const st = gasFlowState(q);
  drawGasFlowControls(st);
  await ensureMap();
  const view = $('#view-plyn-toky');
  view.classList.add('loading');
  const res = await loadGasBorders(st);
  if (seq !== renderSeq) return;
  view.classList.remove('loading');
  const caption = st.p === 'day' ? D.label(st.d) : `${D.label(st.from)} – ${D.label(st.to)}`;
  $('#gf-caption').textContent = caption + (st.p === 'day' ? ' · GWh/d' : ' · průměr GWh/d');
  showNotice('#gf-notice', res.borders.length ? '' : 'Pro zvolené období nejsou k dispozici data o tocích plynu.');
  const saldo = saldoByCountry(res.borders);
  gasCtx = { st, ...res, saldo, caption };
  const places = G.flows.countries.filter((c) => c.center);
  drawFlowMap('gmap', {
    borders: res.borders, saldo, unit: 'GWh/d',
    has: new Set(G.flows.countries.map((c) => c.code)),
    places, center: (code) => GC[code]?.center || CC[code]?.center, name: gName,
    fmt: (v, signed) => fmtGWhd(v, signed),
    onCountry: gasCountrySheet, onBorder: gasBorderSheet,
  });
  drawLngChart(res.lng);
}

function drawGasFlowControls(st) {
  const f = G.flows;
  document.querySelectorAll('#gf-period button').forEach((b) => {
    b.classList.toggle('active', b.dataset.v === st.p);
    if (b.dataset.v === 'lastyear') b.disabled = !f.years.includes(+st.d.slice(0, 4) - 1);
    b.onclick = () => go('plyn/toky', gasFlowParams(st, { p: b.dataset.v }));
  });
  const di = $('#gf-date');
  di.min = f.from; di.max = f.to; di.value = st.d;
  di.onchange = () => { if (di.value) go('plyn/toky', gasFlowParams(st, { d: di.value })); };
  const step = st.p === 'day' ? 1 : st.p === '7d' ? 7 : st.p === '30d' ? 30 : 0;
  const shift = (dir) => {
    let d = step ? D.add(st.d, dir * step) : `${+st.d.slice(0, 4) + dir}${st.d.slice(4)}`;
    if (d > f.to) d = f.to;
    if (d < f.from) d = f.from;
    go('plyn/toky', gasFlowParams(st, { d }));
  };
  $('#gf-prev').onclick = () => shift(-1);
  $('#gf-next').onclick = () => shift(1);
  $('#gf-prev').disabled = st.d <= f.from;
  $('#gf-next').disabled = st.d >= f.to;
}

function drawLngChart(lng) {
  const items = Object.entries(lng).filter(([, v]) => v > 0.05).sort((a, b) => b[1] - a[1]);
  $('#gf-lng-card').hidden = !items.length;
  if (!items.length) return;
  const el = document.getElementById('chart-gas-lng');
  el.style.height = `${30 + items.length * 26}px`;
  const c = chart('chart-gas-lng');
  c.resize();
  c.setOption({
    backgroundColor: 'transparent', textStyle: baseText(), animationDuration: 300,
    grid: { left: 6, right: 70, top: 4, bottom: 4, containLabel: true },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, confine: true, ...gTip(),
      formatter: (ps) => `<b>${esc(gName(items[ps[0].dataIndex][0]))}</b><br>${fmtGWhd(items[ps[0].dataIndex][1])}` },
    xAxis: { type: 'value', ...axisCommon(), axisLabel: { show: false }, splitLine: { show: false } },
    yAxis: { type: 'category', inverse: true, data: items.map(([k]) => gName(k)), ...axisCommon(), axisTick: { show: false },
      axisLabel: { ...axisCommon().axisLabel, fontSize: 12, color: cssVar('--text') } },
    series: [{ type: 'bar', barWidth: 14, data: items.map(([, v]) => v), color: G_NOW(), itemStyle: { borderRadius: [0, 3, 3, 0] },
      label: { show: true, position: 'right', fontSize: 11, color: cssVar('--text'), formatter: (p) => fmtGWhd(p.value) } }],
  }, true);
}

function gasCountrySheet(code) {
  if (!gasCtx) return;
  const { borders, lng, caption } = gasCtx;
  const mine = borders.filter((b) => b.a === code || b.b === code).map((b) => {
    const out = b.a === code ? b.ab : b.ba, inn = b.a === code ? b.ba : b.ab;
    return { nb: b.a === code ? b.b : b.a, out, inn, net: out - inn };
  }).filter((r) => r.out > 0.05 || r.inn > 0.05).sort((x, y) => Math.abs(y.net) - Math.abs(x.net));
  const exp = mine.reduce((a, r) => a + r.out, 0), imp = mine.reduce((a, r) => a + r.inn, 0);
  const l = lng[code] || 0;
  const cls = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
  const rows = mine.map((r) => `<tr><td>${esc(gName(r.nb))}</td><td>${fmtGWhd(r.out)}</td><td>${fmtGWhd(r.inn)}</td><td class="${cls(r.net)}">${fmtGWhd(r.net, true)}</td></tr>`).join('');
  const hasStorage = G.storage?.countries.some((c) => c.code === code);
  openSheet(`
    <h3>${esc(gName(code))}</h3><div class="muted">${esc(caption)} · průměr za den</div>
    <div class="kpis" style="margin-top:10px">
      <div class="kpi"><div class="k">Dovoz plynovody</div><div class="v">${fmtGWhd(imp)}</div></div>
      <div class="kpi"><div class="k">Vývoz plynovody</div><div class="v">${fmtGWhd(exp)}</div></div>
      <div class="kpi"><div class="k">LNG do sítě</div><div class="v">${l ? fmtGWhd(l) : '–'}</div><div class="s">${l ? 'z terminálů' : 'bez terminálu'}</div></div>
      <div class="kpi"><div class="k">Saldo plynovodů</div><div class="v ${cls(exp - imp)}">${fmtGWhd(exp - imp, true)}</div><div class="s">${exp >= imp ? 'čistý vývoz' : 'čistý dovoz'}</div></div>
    </div>
    ${mine.length ? `<table><thead><tr><th>Soused</th><th>Vývoz</th><th>Dovoz</th><th>Saldo</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted">Žádné toky přes hranice.</p>'}
    ${hasStorage ? `<a class="btn" href="${hashFor('plyn/zasobniky', { c: code })}">Zásobníky →</a>` : ''}`);
}

function gasBorderSheet(br) {
  if (!gasCtx) return;
  const A = gName(br.a), B = gName(br.b);
  const net = br.ab - br.ba;
  const [f, t] = net >= 0 ? [A, B] : [B, A];
  openSheet(`
    <h3>${esc(A)} ↔ ${esc(B)}</h3><div class="muted">${esc(gasCtx.caption)} · průměr za den</div>
    <table>
      <tr><td>${esc(A)} → ${esc(B)}</td><td>${fmtGWhd(br.ab)}</td></tr>
      <tr><td>${esc(B)} → ${esc(A)}</td><td>${fmtGWhd(br.ba)}</td></tr>
      <tr><th>Čistý tok</th><th>${esc(f)} → ${esc(t)}: ${fmtGWhd(Math.abs(net))}</th></tr>
    </table>
    <p class="hint">Fyzické toky plynu přes hranici podle ENTSOG, součet všech propojovacích bodů. Pro představu: 1 GWh/d ≈ 0,1 mil. m³ plynu za den.</p>`);
}
