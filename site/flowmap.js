'use strict';
/* Energy Flows – the map of cross-border flows (Europe), shared by Evropa → Toky (electricity) and
 * Plyn → Toky (gas). Countries are filled by their net balance (import red, export green), each
 * border gets one arrow in the direction of the net flow, its width by volume. Uses app.js helpers. */

/**
 * id: element id of the map; m = {
 *   borders: [{a, b, ab, ba}] (ab = flow a -> b), saldo: {code: export - import},
 *   has: Set of codes with their own data (filled), places: [{code, center}] (labels),
 *   center(code) -> [lon, lat], name(code) -> string, fmt(value, signed) -> string,
 *   onCountry(code), onBorder(border) }
 */
function drawFlowMap(id, m) {
  const c = chart(id);
  const { borders, saldo } = m;
  const values = Object.entries(saldo).filter(([k]) => m.has.has(k));
  const maxAbs = Math.max(1e-9, ...values.map(([, v]) => Math.abs(v)));
  const maxNet = Math.max(1e-9, ...borders.map((b) => Math.abs(b.ab - b.ba)));
  const flowColor = DARK ? '#a9c8f5' : '#163a6e';

  const lines = [];
  for (const br of borders) {
    const net = br.ab - br.ba;
    const [from, to] = net >= 0 ? [br.a, br.b] : [br.b, br.a];
    const A = m.center(from), B = m.center(to);
    if (!A || !B || Math.abs(net) < maxNet * 0.004) continue;
    const lerp = (t) => [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t];
    const w = 1.2 + 7 * Math.sqrt(Math.abs(net) / maxNet);
    lines.push({
      coords: [lerp(0.2), lerp(0.8)], br, net: Math.abs(net), from, to,
      lineStyle: { width: w }, symbolSize: [0, Math.max(7, w * 2.2)],
    });
  }
  const labels = m.places.filter((x) => x.center && (m.has.has(x.code) || saldo[x.code] !== undefined))
    .map((x) => ({ name: x.code, value: x.center }));

  const tooltip = HOVER ? {
    trigger: 'item', confine: true, backgroundColor: cssVar('--card'), borderColor: cssVar('--line'),
    textStyle: { color: cssVar('--text'), fontSize: 12 },
    formatter: (p) => {
      if (p.seriesType === 'lines') {
        const d = p.data;
        return `<b>${esc(m.name(d.from))} → ${esc(m.name(d.to))}</b><br>${m.fmt(d.net)}`;
      }
      if (p.seriesType === 'map' || p.componentType === 'geo') {
        const code = p.name; const v = saldo[code];
        if (!m.has.has(code) || v === undefined) return `<b>${esc(m.name(code))}</b><br><span style="opacity:.7">bez vlastních dat</span>`;
        return `<b>${esc(m.name(code))}</b><br>saldo ${m.fmt(v, true)} (${v >= 0 ? 'vývoz' : 'dovoz'})`;
      }
      return '';
    },
  } : { show: false };

  // diverging fill: import (red) <- neutral grey -> export (green), intensity by size
  const neu = hexRgb(cssVar('--neu')), imp = hexRgb(cssVar('--imp')), exp = hexRgb(cssVar('--exp'));
  const regions = values.map(([k, v]) => {
    const t = Math.pow(Math.min(1, Math.abs(v) / maxAbs), 0.75);
    const to = v >= 0 ? exp : imp;
    const rgb = neu.map((n, i) => Math.round(n + (to[i] - n) * t));
    return { name: k, itemStyle: { areaColor: `rgb(${rgb.join(',')})` }, emphasis: { itemStyle: { areaColor: `rgb(${rgb.join(',')})`, borderColor: cssVar('--text'), borderWidth: 1.2 } } };
  });

  const el = document.getElementById(id);
  const portrait = el.clientHeight > el.clientWidth;
  const prev = c.getOption && c.getOption();
  const keepView = prev && prev.geo && prev.geo[0];
  c.setOption({
    backgroundColor: 'transparent',
    textStyle: baseText(),
    tooltip,
    geo: {
      map: 'europe', nameProperty: 'id', projection: proj, roam: true, triggerEvent: true,
      center: keepView ? keepView.center : proj.project(portrait ? [10, 53.4] : [11, 50.5]),
      zoom: keepView ? keepView.zoom : (portrait ? 2.15 : 1.5),
      scaleLimit: { min: 1, max: 12 },
      itemStyle: { areaColor: cssVar('--land'), borderColor: cssVar('--border-map'), borderWidth: 0.8 },
      emphasis: { label: { show: false }, itemStyle: { areaColor: cssVar('--land-hover') } },
      select: { disabled: true },
      selectedMode: false,
      tooltip: { show: HOVER },
      regions,
    },
    series: [
      {
        type: 'lines', coordinateSystem: 'geo', zlevel: 1, data: lines,
        symbol: ['none', 'arrow'],
        lineStyle: { color: flowColor, opacity: 0.85, curveness: 0.12, cap: 'round' },
        effect: { show: true, period: 3, trailLength: 0.15, symbol: 'circle', symbolSize: 4, color: DARK ? '#ffffff' : '#ffe680' },
        emphasis: { lineStyle: { opacity: 1 } },
      },
      {
        type: 'scatter', coordinateSystem: 'geo', zlevel: 2, silent: true, symbolSize: 0, data: labels,
        label: {
          show: true, formatter: (p) => p.name.toUpperCase(), color: cssVar('--text'), fontSize: 10, fontWeight: 600,
          textBorderColor: cssVar('--card'), textBorderWidth: 2,
        },
      },
    ],
  }, { replaceMerge: ['series', 'geo'] });

  // handlers of the latest render (the listeners are attached once per chart)
  c.__onCountry = m.onCountry;
  c.__onBorder = m.onBorder;
  if (!c.__wired) {
    c.__wired = true;
    let lastLineTap = 0;
    c.on('click', (p) => {
      if (p.seriesType === 'lines') { lastLineTap = Date.now(); c.__onBorder(p.data.br); return; }
      if (p.seriesType === 'map' || p.componentType === 'geo') { lastLineTap = Date.now(); c.__onCountry(p.name); }
    });
    // fallback hit-test for taps on regions that the map series does not report
    c.getZr().on('click', (e) => {
      setTimeout(() => {
        if (Date.now() - lastLineTap < 300) return;
        const pt = [e.offsetX, e.offsetY];
        if (!c.containPixel('geo', pt)) return;
        const [lon, lat] = c.convertFromPixel('geo', pt);
        const hit = geoIndex.find((g) => g.polys.some((poly) => inRing(lon, lat, poly[0])));
        if (hit) c.__onCountry(hit.code);
      }, 0);
    });
  }
}
