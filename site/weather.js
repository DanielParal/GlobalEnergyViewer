'use strict';
/* Energy Flows – weather layer (Open-Meteo), pre-computed by build_weather.py into data/weather/.
 * A narrow chart under the main chart of Výroba and Ceny with the same x axis: wind speed at
 * 100 m, solar irradiance or air temperature of the country or price zone. The weather gets its
 * own chart (and its own y axis) instead of a second scale on the production or price chart.
 * URL parameter of both views: w=wind|sun|temp. */

let WX = null; // weather/meta.json, false when missing
async function weatherMeta() {
  if (WX === null) WX = (await getJSON('weather/meta.json')) || false;
  return WX;
}
const WKINDS = {
  // colours of the matching source in the production chart (wind, solar), so the two read together
  wind: { key: 'w', title: 'Vítr ve 100 m', unitH: 'm/s', unitD: 'm/s', color: () => '#5aa9e6', fill: false, d: 1 },
  sun: { key: 'r', title: 'Sluneční záření', unitH: 'W/m²', unitD: 'kWh/m² za den', color: () => (DARK ? '#f5c518' : '#d9a400'), fill: true, d: 1 },
  temp: { key: 't', title: 'Teplota', unitH: '°C', unitD: '°C', color: () => (DARK ? '#e76624' : '#f47230'), fill: false, d: 1 },
};
/** The first of the candidate codes (price zone, its country…) that has weather data. */
const wxArea = (codes) => [].concat(codes).find((c) => c && WX && WX.areas[c]) || null;

/** Weather values aligned to x. time = ms timestamps (hourly data), else days / months / years. */
async function weatherSeries(area, kind, g, x, xMin, xMax) {
  const K = WKINDS[kind];
  const am = WX.areas[area];
  if (g === 'q' || g === 'hour') {
    const months = D.months(new Date(xMin).toISOString().slice(0, 10), new Date(xMax - 1).toISOString().slice(0, 10))
      .filter((m) => am.months.includes(m));
    const docs = await Promise.all(months.map((m) => getJSON(`weather/hourly/${area}/${m}.json`)));
    const out = [];
    for (const doc of docs) {
      if (!doc) continue;
      const s = Date.parse(doc.start);
      doc[K.key].forEach((v, i) => { const t = s + i * 3600e3; if (v != null && t >= xMin && t <= xMax) out.push([t, v]); });
    }
    return { time: true, data: out };
  }
  const doc = await getJSON(`weather/daily/${area}.json`);
  if (!doc) return { time: false, data: x.map(() => null) };
  const pos = new Map(doc.days.map((d, i) => [d, i]));
  if (g === 'day') return { time: false, data: x.map((d) => (pos.has(d) ? doc[K.key][pos.get(d)] : null)) };
  // month / year: mean of the days
  const acc = {};
  doc.days.forEach((d, i) => {
    const k = g === 'month' ? d.slice(0, 7) : d.slice(0, 4);
    const v = doc[K.key][i];
    if (v == null) return;
    const o = (acc[k] ||= [0, 0]); o[0] += v; o[1]++;
  });
  return { time: false, data: x.map((k) => (acc[k] ? acc[k][0] / acc[k][1] : null)) };
}

/**
 * o = { seq (renderSeq of the view), prefix ('p' | 'c'), area (code or candidate codes), kind, g, x,
 *       xMin, xMax (range of a time axis), boundaryGap, main (ECharts instance of the main chart, for
 *       the alignment), onKind(kind) }
 */
async function drawWeatherStrip(o) {
  await weatherMeta();
  const row = $(`#${o.prefix}-wx`), wrap = $(`#${o.prefix}-wx-wrap`);
  const area = o.area && wxArea(o.area);
  row.hidden = !area;
  document.querySelectorAll(`#${o.prefix}-wx-seg button`).forEach((b) => {
    b.classList.toggle('active', (b.dataset.v || null) === (o.kind || null));
    b.onclick = () => o.onKind(b.dataset.v || null);
  });
  wrap.hidden = !area || !WKINDS[o.kind];
  if (wrap.hidden) return;
  const K = WKINDS[o.kind];
  const am = WX.areas[area];
  const S = await weatherSeries(area, o.kind, o.g, o.x, o.xMin, o.xMax);
  if (o.seq !== undefined && o.seq !== renderSeq) return; // the view has been redrawn meanwhile
  const unit = S.time ? K.unitH : K.unitD;
  const pts = am.points.map((p) => p[0]);
  $(`#${o.prefix}-wx-title`).textContent = `${K.title} (${unit}) · ${pts.length > 1 ? 'průměr: ' : ''}${pts.join(', ')}`;
  const c = chart(`chart-${o.prefix}-wx`);
  c.resize();
  // the strip's plot area = the main chart's plot area, so the x positions line up
  let grid = { left: 46, right: 12, top: 8, bottom: 22 };
  try {
    const r = o.main.getModel().getComponent('grid', 0).coordinateSystem.getRect();
    grid = { left: r.x, width: r.width, top: 8, bottom: 22 };
  } catch (e) { /* main chart not laid out yet: keep the default */ }
  const color = K.color();
  const now = Date.now();
  const series = [];
  const fmtV = (v) => (v == null ? '–' : NF(K.d).format(v) + ' ' + unit);
  if (S.time) {
    // past solid, forecast (after now) dashed; the two share the point at "now"
    const past = S.data.filter(([t]) => t <= now), future = S.data.filter(([t]) => t >= now - 3600e3);
    const base = { type: 'line', symbol: 'none', color, lineStyle: { width: 1.6 }, connectNulls: false };
    series.push({ ...base, name: K.title, data: past, areaStyle: K.fill ? { opacity: 0.25 } : undefined });
    if (future.length && future[future.length - 1][0] > now) {
      series.push({ ...base, name: K.title + ' (předpověď)', data: future, lineStyle: { width: 1.6, type: 'dashed' },
        areaStyle: K.fill ? { opacity: 0.12 } : undefined });
    }
  } else {
    series.push({ type: o.g === 'month' || o.g === 'year' ? 'bar' : 'line', name: K.title, data: S.data, color, symbol: 'none',
      barMaxWidth: 18, itemStyle: { borderRadius: [2, 2, 0, 0] }, lineStyle: { width: 1.6 }, areaStyle: K.fill && o.g === 'day' ? { opacity: 0.25 } : undefined });
  }
  c.setOption({
    backgroundColor: 'transparent', textStyle: baseText(), animationDuration: 300, grid,
    tooltip: {
      trigger: 'axis', confine: true, backgroundColor: cssVar('--card'), borderColor: cssVar('--line'), textStyle: { color: cssVar('--text'), fontSize: 12 },
      formatter: (ps) => {
        const p = ps.find((x) => x.value != null && (!S.time || x.value[1] != null)) || ps[0];
        if (!p) return '';
        const head = S.time
          ? new Date(p.value[0]).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
          : o.g === 'day' ? D.label(p.axisValue) : o.g === 'month' ? D.monthLabel(p.axisValue) : p.axisValue;
        const v = S.time ? p.value[1] : p.value;
        return `<div style="font-weight:600;margin-bottom:4px">${esc(head)}${S.time && p.value[0] > now ? ' · předpověď' : ''}</div>${esc(K.title)}: <b>${fmtV(v)}</b>`;
      },
    },
    xAxis: S.time
      ? { type: 'time', min: o.xMin, max: o.xMax, ...axisCommon(), axisLabel: { show: false }, splitLine: { show: false } }
      : { type: 'category', data: o.x, boundaryGap: !!o.boundaryGap, ...axisCommon(), axisLabel: { show: false }, axisTick: { show: false }, splitLine: { show: false } },
    yAxis: {
      type: 'value', splitNumber: 2, scale: o.kind === 'temp', min: o.kind === 'temp' ? null : 0, ...axisCommon(),
      axisLabel: { ...axisCommon().axisLabel, formatter: (v) => nf0.format(v) },
    },
    series,
  }, true);
}
