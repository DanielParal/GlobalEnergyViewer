'use strict';
/* Energy Flows – Evropa → Ceny: day-ahead electricity prices (SDAC) of the bidding zones that
 * Energy-Charts publishes under CC BY 4.0 (Bundesnetzagentur | SMARD.de), pre-computed by
 * build_prices.py into data/prices/. Uses the helpers of app.js (getJSON, D, chart, go, …).
 *   #/ceny?z=cz,de-lu&p=today|7d|30d|ytd|lastyear&od=YYYY-MM-DD&do=…&g=q|hour|day|month */

Object.assign(VIEWS, {
  ceny: { area: 'eu', notice: '#c-notice', render: (q) => renderPrices(q) },
});

// Categorical slots of the validated reference palette (the same hues as Svět → Srovnání), light
// and dark step. A zone keeps its slot; when two selected zones share one, the later one takes the
// next free slot. Six at most: the line chart stays readable on a phone.
const ZONE_COLORS = [
  ['#257de0', '#338ced'], ['#f47230', '#e76624'], ['#00b894', '#00a888'],
  ['#f2a600', '#d28e05'], ['#ee7fac', '#e24d8b'], ['#008a17', '#0aac23'],
];
const MAX_ZONES = ZONE_COLORS.length;
// polarity of a single zone's price: blue above zero, red below (diverging pair of the palette)
const POS = () => (DARK ? '#338ced' : '#257de0');
const NEG = () => (DARK ? '#eb6263' : '#ec4647');
const PFIELDS = ['avg', 'min', 'max', 'neg', 'h'];
const PZ = {}; // zone code -> meta (+ slot)
let P = null; // META.prices

const eur = (v, d = 2) => (v == null ? '–' : NF(d).format(v));
const hm = (ms) => new Date(ms).toLocaleTimeString('cs-CZ', { timeZone: P.tz, hour: '2-digit', minute: '2-digit' });
const dayOf = (ms) => partsIn(ms, P.tz).date;
const lineKey = (color) => `<i style="display:inline-block;width:12px;height:3px;border-radius:2px;margin:0 6px 3px 0;vertical-align:middle;background:${color}"></i>`;

/** UTC ms of local midnight of day s in time zone tz. */
function tzMidnight(s, tz) {
  const guess = Date.parse(s + 'T00:00:00Z');
  const off = (t) => { const p = partsIn(t, tz); return Date.parse(`${p.date}T${String(p.hour).padStart(2, '0')}:00:00Z`) - t; };
  return guess - off(guess - off(guess));
}

function zoneColors(zs) {
  const used = new Set(); const out = {};
  for (const z of zs) {
    let s = PZ[z].slot;
    while (used.has(s)) s = (s + 1) % ZONE_COLORS.length;
    used.add(s);
    out[z] = ZONE_COLORS[s][DARK ? 1 : 0];
  }
  return out;
}

/* ----------------------------------------------------------------- state */
function priceState(q) {
  const avail = P.zones.map((z) => z.code);
  let zs = [...new Set((q.get('z') || '').split(',').map((s) => s.trim().toLowerCase()).filter((z) => avail.includes(z)))]
    .slice(0, MAX_ZONES);
  if (!zs.length) zs = [(P.zones.find((z) => z.country === homeCountry) || P.zones.find((z) => z.code === 'cz') || P.zones[0]).code];
  const today = partsIn(Date.now(), P.tz).date;
  const last = P.to; // last market day with prices (tomorrow once the auction is published)
  let p = q.get('p');
  const od = q.get('od'), dd = q.get('do');
  if (isDate(od) && isDate(dd)) p = 'custom';
  else if (!['today', '7d', '30d', 'ytd', 'lastyear'].includes(p)) p = 'today';
  let from, to;
  if (p === 'today') {
    from = P.days.includes(today) ? today : P.days[P.days.length - 1];
    to = P.days.includes(D.add(from, 1)) ? D.add(from, 1) : from;
  } else if (p === '7d') { to = last; from = D.add(to, -6); }
  else if (p === '30d') { to = last; from = D.add(to, -29); }
  else if (p === 'ytd') { to = last; from = last.slice(0, 4) + '-01-01'; }
  else if (p === 'lastyear') { const y = +last.slice(0, 4) - 1; from = `${y}-01-01`; to = `${y}-12-31`; }
  else { from = normFrom(od); to = normTo(dd); if (from > to) [from, to] = [to, from]; }
  if (from < P.from) from = P.from;
  if (to > P.to) to = P.to;
  if (from > to) from = to;
  const days = D.days(from, to);
  const can = {
    q: D.range(from, to).every((d) => P.days.includes(d)),
    hour: days <= MAX_HOURLY_DAYS,
    day: true,
    month: true,
  };
  const def = p === 'today' ? 'q' : p === '7d' ? 'hour' : 'day';
  let g = ['q', 'hour', 'day', 'month'].includes(q.get('g')) ? q.get('g') : def;
  if (!can[g]) g = can.hour && g === 'q' ? 'hour' : 'day';
  const w = ['wind', 'sun', 'temp'].includes(q.get('w')) ? q.get('w') : null; // weather strip
  return { zs, p, from, to, g, can, today, w, od: p === 'custom' ? od : null, do: p === 'custom' ? dd : null,
    gParam: q.get('g') };
}
function priceParams(st, patch = {}) {
  const s = { ...st, ...patch };
  const custom = s.p === 'custom';
  return { z: s.zs.join(','), p: custom || s.p === 'today' ? null : s.p, od: custom ? s.od : null, do: custom ? s.do : null,
    g: s.gParam || null, w: s.w || null };
}

/* ------------------------------------------------------------------ data */
async function loadQuarters(st) {
  const docs = await Promise.all(D.range(st.from, st.to).map((d) => getJSON(`prices/day/${d}.json`)));
  const x = []; const data = Object.fromEntries(st.zs.map((z) => [z, []]));
  for (const doc of docs) {
    if (!doc) continue;
    const t0 = Date.parse(doc.start);
    for (let i = 0; i < doc.n; i++) {
      x.push(t0 + i * 900e3);
      for (const z of st.zs) data[z].push(doc.zones[z]?.[i] ?? null);
    }
  }
  return { x, data, step: 900e3, end: tzMidnight(D.add(st.to, 1), P.tz) };
}
async function loadHours(st) {
  const a = tzMidnight(st.from, P.tz), b = tzMidnight(D.add(st.to, 1), P.tz);
  const months = D.months(new Date(a).toISOString().slice(0, 10), new Date(b - 1).toISOString().slice(0, 10))
    .filter((m) => P.hourly_months.includes(m));
  const docs = await Promise.all(months.map((m) => getJSON(`prices/hourly/${m}.json`)));
  const x = []; for (let t = a; t < b; t += 3600e3) x.push(t);
  const pos = new Map(x.map((t, i) => [t, i]));
  const data = Object.fromEntries(st.zs.map((z) => [z, new Array(x.length).fill(null)]));
  for (const doc of docs) {
    if (!doc) continue;
    const s = Date.parse(doc.start);
    for (const z of st.zs) {
      (doc.zones[z] || []).forEach((v, j) => { const i = pos.get(s + j * 3600e3); if (i !== undefined) data[z][i] = v; });
    }
  }
  return { x, data, step: 3600e3, end: b };
}
const emptyFields = (n) => Object.fromEntries(PFIELDS.map((f) => [f, new Array(n).fill(null)]));
/** Daily values of the zones over [from, to]: {x: days, data: {zone: {avg, min, max, neg, h}}}. */
async function loadPriceDays(from, to, zones) {
  const x = D.range(from, to);
  const years = [...new Set(x.map((d) => +d.slice(0, 4)))].filter((y) => P.years.includes(y));
  const docs = await Promise.all(years.map((y) => getJSON(`prices/daily/${y}.json`)));
  const pos = new Map(x.map((d, i) => [d, i]));
  const data = Object.fromEntries(zones.map((z) => [z, emptyFields(x.length)]));
  for (const doc of docs) {
    if (!doc) continue;
    doc.days.forEach((d, j) => {
      const i = pos.get(d);
      if (i === undefined) return;
      for (const z of zones) {
        const zd = doc.zones[z];
        if (zd) for (const f of PFIELDS) data[z][f][i] = zd[f][j];
      }
    });
  }
  return { x, data };
}
async function loadPriceMonths(from, to, zones) {
  const x = D.months(from, to);
  const doc = await getJSON('prices/monthly.json');
  const data = Object.fromEntries(zones.map((z) => [z, emptyFields(x.length)]));
  if (doc) {
    const pos = new Map(x.map((m, i) => [m, i]));
    doc.months.forEach((m, j) => {
      const i = pos.get(m);
      if (i === undefined) return;
      for (const z of zones) {
        const zd = doc.zones[z];
        if (zd) for (const f of PFIELDS) data[z][f][i] = zd[f][j];
      }
    });
  }
  return { x, data };
}
/** Period summary from daily values: time-weighted mean, extremes (with their index), negative hours. */
function periodAgg(dd, i0 = 0, i1 = dd.avg.length - 1) {
  let s = 0, h = 0, neg = 0, min = null, max = null, minI = -1, maxI = -1;
  for (let i = i0; i <= i1; i++) {
    if (dd.avg[i] == null) continue;
    s += dd.avg[i] * dd.h[i]; h += dd.h[i]; neg += dd.neg[i] || 0;
    if (min == null || dd.min[i] < min) { min = dd.min[i]; minI = i; }
    if (max == null || dd.max[i] > max) { max = dd.max[i]; maxI = i; }
  }
  return h ? { avg: s / h, min, max, minI, maxI, neg, h } : null;
}

/* ---------------------------------------------------------------- render */
async function renderPrices(q) {
  const seq = ++renderSeq;
  P = META.prices;
  if (!P) { showNotice('#c-notice', 'Chybí data cen – spusťte pipeline/fetch.py --endpoints price a build.py.'); return; }
  if (!Object.keys(PZ).length) P.zones.forEach((z, i) => { PZ[z.code] = { ...z, slot: i % ZONE_COLORS.length }; });
  const st = priceState(q);
  if (st.zs.length === 1 && PZ[st.zs[0]].country) homeCountry = PZ[st.zs[0]].country;
  drawPriceControls(st);
  const view = $('#view-ceny');
  view.classList.add('loading');
  const all = P.zones.map((z) => z.code);
  const [S, days] = await Promise.all([
    st.g === 'q' ? loadQuarters(st) : st.g === 'hour' ? loadHours(st)
      : st.g === 'day' ? loadPriceDays(st.from, st.to, st.zs) : loadPriceMonths(st.from, st.to, st.zs),
    loadPriceDays(st.from, st.to, all),
  ]);
  if (seq !== renderSeq) return;
  view.classList.remove('loading');

  const colors = zoneColors(st.zs);
  const has = st.zs.some((z) => (S.data[z].avg || S.data[z]).some((v) => v != null));
  let notice = has ? '' : 'Pro zvolené období nejsou k dispozici ceny.';
  if (st.p === 'today' && st.from !== st.today) notice = `Nejnovější ceny jsou za ${D.label(P.to)}.`;
  showNotice('#c-notice', notice);

  const names = st.zs.map((z) => PZ[z].short);
  $('#c-title').textContent = 'Cena elektřiny – ' + (names.length > 3 ? `${names.length} zóny` : names.join(', '));
  $('#c-unit').textContent = { q: 'EUR/MWh, po 15 min', hour: 'EUR/MWh, po hodinách', day: 'EUR/MWh, denní průměr', month: 'EUR/MWh, měsíční průměr' }[st.g];
  $('#c-range-label').textContent = st.from === st.to ? D.label(st.from) : `${D.label(st.from)} – ${D.label(st.to)}`;
  $('#c-legend').innerHTML = st.zs.length > 1
    ? st.zs.map((z) => `<span>${lineKey(colors[z])}${esc(PZ[z].name)}</span>`).join('')
    : '';

  const lo = drawPriceChart(st, S, colors);
  drawNegStrip(st, S, colors);
  // weather of the zone (or its country) under the chart, on the same x axis (weather.js)
  const z0 = st.zs[0];
  const time = st.g === 'q' || st.g === 'hour';
  drawWeatherStrip({
    seq, prefix: 'c', area: st.zs.length === 1 ? [z0, PZ[z0].country] : null, kind: st.w, g: st.g, x: S.x,
    xMin: time ? S.x[0] : null, xMax: time ? S.end : null, boundaryGap: st.g === 'month' || (!time && S.x.length <= 3),
    main: chart('chart-price'), onKind: (w) => go('ceny', priceParams(st, { w }), true),
  }).catch((e) => console.error(e));
  const hint = ['Cena na denním trhu (day-ahead): za kolik se elektřina na daný úsek obchodovala den předem.'];
  if (st.g === 'q' || st.g === 'hour') hint.push('Od 1. 10. 2025 se obchoduje po čtvrthodinách, dříve po hodinách.');
  if (st.g === 'day' && st.zs.length === 1) hint.push('Čára = průměr dne, plocha = rozpětí od nejnižší do nejvyšší ceny dne.');
  if (lo < 0) hint.push(st.zs.length === 1 ? 'Červeně jsou záporné ceny: výrobci za odběr elektřiny platí (slunečné a větrné dny s malou spotřebou).'
    : 'Červeně podbarvená oblast = záporné ceny.');
  if (st.p === 'today') hint.push('Ceny na zítřek se zveřejňují kolem 13:00, web je načte odpoledne.');
  $('#c-hint').textContent = hint.join(' ');

  const agg = Object.fromEntries(all.map((z) => [z, periodAgg(days.data[z])]));
  drawPriceSummary(st, S, days, agg, colors);
  drawPriceRank(st, agg, colors);
}

let pMulti = false;
function drawPriceControls(st) {
  if (st.zs.length > 1) pMulti = true;
  const drop = $('#c-zones');
  const multi = $('#c-multi');
  multi.checked = pMulti;
  multi.onchange = () => {
    pMulti = multi.checked;
    if (!pMulti && st.zs.length > 1) go('ceny', priceParams(st, { zs: [st.zs[0]] }));
  };
  if (!drop.__wired) {
    drop.__wired = true;
    document.addEventListener('click', (e) => { if (drop.open && !drop.contains(e.target)) drop.open = false; });
  }
  const full = st.zs.length >= MAX_ZONES;
  const list = $('#c-zones-list');
  list.replaceChildren(...[...P.zones].sort((a, b) => a.name.localeCompare(b.name, 'cs')).map((z) => {
    const b = document.createElement('button');
    const on = st.zs.includes(z.code);
    b.className = 'chip' + (on ? ' on' : '');
    b.textContent = z.name;
    b.disabled = pMulti && full && !on;
    b.onclick = () => {
      if (!pMulti) { drop.open = false; go('ceny', priceParams(st, { zs: [z.code] })); return; }
      const set = new Set(st.zs);
      if (set.has(z.code)) { if (set.size > 1) set.delete(z.code); } else set.add(z.code);
      go('ceny', priceParams(st, { zs: [...set] }));
    };
    return b;
  }));
  $('#c-zones-label').textContent = st.zs.length > 3 ? `${st.zs.length} zóny` : st.zs.map((z) => PZ[z].short).join(', ');

  document.querySelectorAll('#c-period button').forEach((b) => {
    const v = b.dataset.v;
    b.classList.toggle('active', v === st.p);
    if (v === 'lastyear') {
      const y = +P.to.slice(0, 4) - 1;
      b.disabled = !P.years.includes(y);
      b.title = b.disabled ? `Ceny za rok ${y} nejsou stažené` : '';
    }
    b.onclick = () => {
      if (v === 'custom') { go('ceny', priceParams(st, { p: 'custom', od: st.from, do: st.to })); return; }
      go('ceny', priceParams(st, { p: v, gParam: null }));
    };
  });
  $('#c-range').hidden = st.p !== 'custom';
  const fi = $('#c-from'), ti = $('#c-to');
  fi.min = ti.min = P.from; fi.max = ti.max = P.to;
  fi.value = st.from; ti.value = st.to;
  fi.onchange = ti.onchange = () => {
    if (fi.value && ti.value) go('ceny', priceParams(st, { p: 'custom', od: fi.value, do: ti.value }));
  };
  document.querySelectorAll('#c-step button').forEach((b) => {
    const v = b.dataset.v;
    b.classList.toggle('active', v === st.g);
    b.disabled = !st.can[v];
    b.title = v === 'q' && !st.can.q ? `Po 15 minutách jsou ceny za posledních ${P.days.length - 1} dní` : '';
    b.onclick = () => go('ceny', priceParams(st, { gParam: v }), true);
  });
}

const tipBox = () => ({ backgroundColor: cssVar('--card'), borderColor: cssVar('--line'), textStyle: { color: cssVar('--text'), fontSize: 12 } });
const tipLine = (l, r, extra = '') => `<div style="display:flex;justify-content:space-between;gap:14px;${extra}"><span>${l}</span><b>${r}</b></div>`;
const xLabel = (g) => (v) => (g === 'day' ? D.short(v) : g === 'month' ? D.monthLabel(v) : v);
// fixed margins (no containLabel), so the strip under the chart lines up with it
const P_GRID = { left: 46, right: 12, top: 12, bottom: 24 };

/** Main chart; returns the lowest value shown (to explain negative prices). */
function drawPriceChart(st, S, colors) {
  const c = chart('chart-price');
  const g = st.g, time = g === 'q' || g === 'hour', single = st.zs.length === 1;
  const pos = POS(), neg = NEG();
  const series = [];
  let lo = Infinity;
  const track = (arr) => arr.forEach((v) => { if (v != null && v < lo) lo = v; });
  if (time) {
    for (const z of st.zs) {
      track(S.data[z]);
      series.push({ name: PZ[z].short, type: 'line', step: 'start', symbol: 'none', connectNulls: false,
        data: S.x.map((t, i) => [t, S.data[z][i]]), color: single ? pos : colors[z], lineStyle: { width: single ? 2 : 1.6 } });
    }
  } else if (g === 'month') {
    for (const z of st.zs) {
      const d = S.data[z];
      track(d.avg);
      series.push({ name: PZ[z].short, type: 'bar', barMaxWidth: 26, barGap: '12%', color: single ? pos : colors[z],
        itemStyle: { borderRadius: 3 },
        data: single ? d.avg.map((v) => ({ value: v, itemStyle: { color: v != null && v < 0 ? neg : pos } })) : d.avg });
    }
  } else if (single) {
    const d = S.data[st.zs[0]];
    track(d.min);
    // min–max band: an invisible base at the minimum + the range stacked on it ('all': signs may differ)
    series.push({ name: 'min', type: 'line', data: d.min, stack: 'band', stackStrategy: 'all', symbol: 'none',
      lineStyle: { width: 0 }, silent: true });
    series.push({ name: 'band', type: 'line', stack: 'band', stackStrategy: 'all', symbol: 'none', lineStyle: { width: 0 },
      areaStyle: { color: pos, opacity: DARK ? 0.22 : 0.16 }, silent: true,
      data: d.max.map((v, i) => (v == null || d.min[i] == null ? null : v - d.min[i])) });
    series.push({ name: PZ[st.zs[0]].short, type: 'line', data: d.avg, color: pos, lineStyle: { width: 2 },
      symbol: S.x.length <= 3 ? 'circle' : 'none', symbolSize: 8 });
  } else {
    for (const z of st.zs) {
      track(S.data[z].avg);
      series.push({ name: PZ[z].short, type: 'line', data: S.data[z].avg, color: colors[z], lineStyle: { width: 1.8 },
        symbol: S.x.length <= 3 ? 'circle' : 'none', symbolSize: 8 });
    }
  }
  const main = series[series.length - 1];
  // negative prices: shaded band below zero
  if (lo < 0 && !(single && g === 'month')) {
    main.markArea = { silent: true, itemStyle: { color: neg, opacity: 0.08 }, data: [[{ yAxis: lo }, { yAxis: 0 }]] };
  }
  // Dnes: where "now" is and where tomorrow starts
  if (time && st.p === 'today') {
    const marks = [];
    const now = Date.now();
    if (now >= S.x[0] && now < S.end) marks.push({ xAxis: now, label: { formatter: 'teď' } });
    if (st.to !== st.from) marks.push({ xAxis: tzMidnight(st.to, P.tz), label: { formatter: 'zítra' } });
    main.markLine = { silent: true, symbol: 'none', lineStyle: { color: cssVar('--muted'), type: 'dashed', width: 1 },
      label: { color: cssVar('--muted'), fontSize: 11, position: 'insideEndTop' }, data: marks };
  }
  // (only with negative values: a piece that covers no data crashes ECharts' line gradient)
  const visualMap = single && g !== 'month' && lo < 0 ? [{
    type: 'piecewise', show: false, seriesIndex: series.length - 1,
    pieces: [{ lt: 0, color: neg }, { gte: 0, color: pos }],
  }] : [];
  const stepMs = S.step;
  c.setOption({
    backgroundColor: 'transparent', textStyle: baseText(), animationDuration: 300,
    grid: P_GRID, legend: { show: false }, visualMap,
    tooltip: {
      trigger: 'axis', confine: true, ...tipBox(), axisPointer: { type: g === 'month' ? 'shadow' : 'line' },
      formatter: (ps) => {
        if (!ps.length) return '';
        const i = ps[0].dataIndex;
        let head;
        if (time) {
          const t = S.x[i];
          head = `${D.label(dayOf(t))}, ${hm(t)}–${hm(t + stepMs)}`;
        } else head = g === 'day' ? D.label(S.x[i]) : D.monthLabel(S.x[i]);
        let rows;
        if (!time && single) {
          const d = S.data[st.zs[0]];
          if (d.avg[i] == null) return `<b>${esc(head)}</b><br>bez dat`;
          rows = tipLine('Průměr', eur(d.avg[i]) + ' EUR/MWh') + tipLine('Nejnižší', eur(d.min[i])) + tipLine('Nejvyšší', eur(d.max[i]))
            + tipLine('Záporná cena', d.neg[i] ? `${nf2.format(d.neg[i])} h` : 'ne');
        } else {
          const unit = single ? ' EUR/MWh' : '';
          rows = st.zs.map((z) => {
            const v = time ? S.data[z][i] : S.data[z].avg[i];
            return tipLine(lineKey(single ? (v < 0 ? neg : pos) : colors[z]) + esc(PZ[z].short), v == null ? '–' : eur(v) + unit);
          }).join('') + (single ? '' : '<div style="opacity:.7;margin-top:3px">EUR/MWh</div>');
        }
        return `<div style="font-weight:600;margin-bottom:4px">${esc(head)}</div>${rows}`;
      },
    },
    xAxis: time
      ? { type: 'time', min: S.x[0], max: S.end, ...axisCommon(), axisLabel: timeAxisLabel(), splitLine: { show: false } }
      : { type: 'category', data: S.x, boundaryGap: g === 'month' || S.x.length <= 3, ...axisCommon(),
          axisLabel: { ...axisCommon().axisLabel, formatter: xLabel(g) }, splitLine: { show: false } },
    yAxis: { type: 'value', scale: false, ...axisCommon(), axisLabel: { ...axisCommon().axisLabel, formatter: (v) => nf0.format(v) } },
    series,
  }, true);
  return lo;
}

/** Hours with a negative price per day / month, as a strip under the main chart (same x). */
function drawNegStrip(st, S, colors) {
  const wrap = $('#c-neg-wrap');
  const g = st.g, single = st.zs.length === 1;
  const show = (g === 'day' || g === 'month') && st.zs.some((z) => S.data[z].neg.some((v) => v > 0));
  wrap.hidden = !show;
  if (!show) return;
  const c = chart('chart-price-neg');
  c.resize();
  c.setOption({
    backgroundColor: 'transparent', textStyle: baseText(), animationDuration: 300,
    grid: { ...P_GRID, top: 8 },
    tooltip: {
      trigger: 'axis', confine: true, ...tipBox(), axisPointer: { type: 'shadow' },
      formatter: (ps) => {
        const i = ps[0].dataIndex;
        const head = g === 'day' ? D.label(S.x[i]) : D.monthLabel(S.x[i]);
        return `<div style="font-weight:600;margin-bottom:4px">${esc(head)}</div>` + st.zs.map((z) => {
          const v = S.data[z].neg[i];
          return tipLine(lineKey(single ? NEG() : colors[z]) + esc(PZ[z].short), v == null ? '–' : `${nf2.format(v)} h`);
        }).join('');
      },
    },
    xAxis: { type: 'category', data: S.x, ...axisCommon(), axisLabel: { show: false }, axisTick: { show: false }, splitLine: { show: false } },
    yAxis: { type: 'value', minInterval: 1, splitNumber: 2, ...axisCommon(), axisLabel: { ...axisCommon().axisLabel, formatter: (v) => nf0.format(v) + ' h' } },
    series: st.zs.map((z) => ({ name: PZ[z].short, type: 'bar', data: S.data[z].neg, color: single ? NEG() : colors[z],
      barMaxWidth: 14, barGap: '15%', itemStyle: { borderRadius: [2, 2, 0, 0] } })),
  }, true);
}

/** KPI tiles for one zone, a table for several. */
function drawPriceSummary(st, S, days, agg, colors) {
  const box = $('#c-kpis');
  const tw = $('#c-table-wrap');
  const single = st.zs.length === 1;
  box.hidden = !single; tw.hidden = single;
  const link = $('#c-prod-link');
  const cc = single && PZ[st.zs[0]].country;
  link.hidden = !(cc && CC[cc]?.power);
  if (!link.hidden) link.href = hashFor('vyroba', { c: cc, od: st.from, do: st.to, g: st.g === 'q' || st.g === 'hour' ? 'hour' : 'day' });
  if (!single) {
    const rows = st.zs.map((z) => {
      const a = agg[z];
      return `<tr><td>${lineKey(colors[z])}${esc(PZ[z].short)}</td><td>${a ? eur(a.avg, 1) : '–'}</td><td>${a ? eur(a.min, 1) : '–'}</td>`
        + `<td>${a ? eur(a.max, 1) : '–'}</td><td>${a ? nf2.format(a.neg) + ' h' : '–'}</td></tr>`;
    }).join('');
    $('#c-table').innerHTML = `<thead><tr><th>EUR/MWh</th><th>průměr</th><th>min.</th><th>max.</th><th>záporná</th></tr></thead><tbody>${rows}</tbody>`;
    return;
  }
  const z = st.zs[0];
  const dd = days.data[z];
  const a = agg[z];
  // when the native resolution is loaded, show the exact time of the extremes
  const when = (val, i) => {
    if (i < 0) return '';
    const day = days.x[i];
    if (st.g === 'q') {
      const k = S.data[z].findIndex((v, j) => v === val && dayOf(S.x[j]) === day);
      if (k >= 0) return `${st.from === st.to ? '' : D.short(day) + ' '}${hm(S.x[k])}`;
    }
    return D.short(day);
  };
  const tile = (k, v, s) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  const negS = (x) => (x.neg ? `${nf2.format(x.neg)} h z ${nf0.format(x.h)} h` : 'nebyla');
  if (!a) { box.innerHTML = tile('Průměr', '–', 'bez dat'); return; }
  if (st.p === 'today') {
    const t0 = periodAgg(dd, 0, 0);
    const t1 = days.x.length > 1 ? periodAgg(dd, 1, 1) : null;
    box.innerHTML = tile(st.from === st.today ? 'Dnes' : D.short(st.from), t0 ? eur(t0.avg, 1) : '–', t0 ? `průměr · ${eur(t0.min, 0)} až ${eur(t0.max, 0)}` : '')
      + tile('Zítra', t1 ? eur(t1.avg, 1) : '–', t1 ? `průměr · ${eur(t1.min, 0)} až ${eur(t1.max, 0)}` : 'zveřejní se kolem 13:00')
      + tile('Nejnižší', eur(a.min, 1), when(a.min, a.minI))
      + tile('Záporná cena', a.neg ? `${nf2.format(a.neg)} h` : 'ne', a.neg ? 'za oba dny' : 'nebyla');
    return;
  }
  box.innerHTML = tile('Průměr', eur(a.avg, 1), 'EUR/MWh (base)')
    + tile('Nejnižší', eur(a.min, 1), when(a.min, a.minI))
    + tile('Nejvyšší', eur(a.max, 1), when(a.max, a.maxI))
    + tile('Záporná cena', a.neg ? `${nf2.format(a.neg)} h` : 'ne', negS(a));
}

/** All zones side by side: mean price over the period. */
function drawPriceRank(st, agg, colors) {
  const items = P.zones.map((z) => ({ z: z.code, a: agg[z.code] })).filter((i) => i.a).sort((a, b) => b.a.avg - a.a.avg);
  const el = document.getElementById('chart-price-rank');
  el.style.height = `${30 + items.length * 28}px`;
  const c = chart('chart-price-rank');
  c.resize();
  const single = st.zs.length === 1;
  const sel = (z) => st.zs.includes(z);
  c.setOption({
    backgroundColor: 'transparent', textStyle: baseText(), animationDuration: 300,
    grid: { left: 6, right: 44, top: 4, bottom: 4, containLabel: true },
    tooltip: {
      trigger: 'axis', axisPointer: { type: 'shadow' }, confine: true, ...tipBox(),
      formatter: (ps) => {
        const it = items[ps[0].dataIndex];
        if (!it) return '';
        const a = it.a;
        return `<div style="font-weight:600;margin-bottom:4px">${esc(PZ[it.z].name)}</div>`
          + tipLine('Průměr', eur(a.avg) + ' EUR/MWh') + tipLine('Nejnižší', eur(a.min)) + tipLine('Nejvyšší', eur(a.max))
          + tipLine('Záporná cena', a.neg ? `${nf2.format(a.neg)} h` : 'ne');
      },
    },
    xAxis: { type: 'value', ...axisCommon(), axisLabel: { show: false }, splitLine: { show: false } },
    yAxis: {
      type: 'category', inverse: true, data: items.map((i) => i.z), ...axisCommon(), axisTick: { show: false }, triggerEvent: true,
      axisLabel: {
        ...axisCommon().axisLabel, fontSize: 12, color: cssVar('--text'),
        formatter: (z) => (sel(z) ? `{on|${PZ[z].short}}` : PZ[z].short),
        rich: { on: { fontWeight: 700, fontSize: 12, color: cssVar('--text') } },
      },
    },
    series: [{
      type: 'bar', barWidth: 14,
      data: items.map((i) => ({
        value: i.a.avg,
        itemStyle: { color: sel(i.z) ? (single ? POS() : colors[i.z]) : cssVar('--neu'), borderRadius: i.a.avg >= 0 ? [0, 3, 3, 0] : [3, 0, 0, 3] },
      })),
      label: { show: true, position: 'right', fontSize: 11, color: cssVar('--text'), formatter: (p) => nf0.format(p.value) },
    }],
  }, true);
  c.__st = st;
  if (!c.__wired) {
    c.__wired = true;
    let last = 0;
    const open = (z) => {
      if (Date.now() - last < 400 || !PZ[z]) return;
      last = Date.now();
      const s = c.__st;
      if (pMulti) {
        const set = new Set(s.zs);
        if (set.has(z)) { if (set.size > 1) set.delete(z); } else if (set.size < MAX_ZONES) set.add(z);
        go('ceny', priceParams(s, { zs: [...set] }));
      } else go('ceny', priceParams(s, { zs: [z] }));
    };
    c.on('click', (p) => open(p.componentType === 'yAxis' ? p.value : c.getOption().yAxis[0].data[p.dataIndex]));
    c.getZr().on('click', (e) => setTimeout(() => {
      const pt = [e.offsetX, e.offsetY];
      if (!c.containPixel('grid', pt)) return;
      const [, yi] = c.convertFromPixel('grid', pt);
      open(c.getOption().yAxis[0].data[Math.round(yi)]);
    }, 0));
  }
}
