// Lightweight SVG charts: area/line chart with hover tooltip, and inline sparklines.
import { esc } from './dom.js';
import { dateUTC } from './format.js';

let gid = 0;

/** Sparkline SVG markup from an array of numbers. */
export function sparkline(values, { w = 120, h = 32, color = 'var(--accent)', fill = true, stroke = 1.6 } = {}) {
  const v = (values || []).filter((x) => Number.isFinite(x));
  if (v.length < 2) return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" stroke="var(--line-2)" stroke-dasharray="3 3"/></svg>`;
  const min = Math.min(...v), max = Math.max(...v);
  const span = max - min || 1;
  const pts = v.map((y, i) => [(i / (v.length - 1)) * w, h - 2 - ((y - min) / span) * (h - 4)]);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
  const id = `sg${++gid}`;
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${fill ? `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".28"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><path d="${d}L${w},${h}L0,${h}Z" fill="url(#${id})"/>` : ''}<path d="${d}" fill="none" stroke="${color}" stroke-width="${stroke}" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
}

/**
 * Interactive area chart inside `el` (which should have a fixed height).
 * points: [{ t: ms, v: number }]; fmt(v) for labels; tfmt(t) for the tooltip time.
 */
export function areaChart(el, points, { color = 'var(--accent)', fmt = (v) => v.toFixed(2), tfmt = (t) => dateUTC(t), yMin, yMax, refLines = [] } = {}) {
  el.classList.add('chart');
  const pts = (points || []).filter((p) => Number.isFinite(p.v) && Number.isFinite(p.t));
  if (pts.length < 2) {
    el.innerHTML = '<div class="empty" style="height:100%;justify-content:center">Not enough trades in this window to draw a curve.</div>';
    return;
  }
  const W = 1000, H = 300, PAD_T = 12, PAD_B = 22, PAD_R = 0;
  let lo = yMin ?? Math.min(...pts.map((p) => p.v));
  let hi = yMax ?? Math.max(...pts.map((p) => p.v));
  if (hi - lo < 1e-9) { lo -= 0.01; hi += 0.01; }
  const pad = (hi - lo) * 0.08;
  if (yMin === undefined) lo -= pad;
  if (yMax === undefined) hi += pad;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const X = (t) => ((t - t0) / (t1 - t0 || 1)) * (W - PAD_R);
  const Y = (v) => PAD_T + (1 - (v - lo) / (hi - lo)) * (H - PAD_T - PAD_B);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join('');
  const id = `ac${++gid}`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => lo + (hi - lo) * (1 - f));
  const grid = ticks.map((v) => `<line x1="0" x2="${W - PAD_R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)" stroke-dasharray="2 4" vector-effect="non-scaling-stroke"/>`).join('');
  // axis labels as HTML so they never stretch with the responsive SVG
  const labels = ticks.map((v) => `<span class="yl" style="top:${((Y(v) / H) * 100).toFixed(2)}%">${esc(fmt(v))}</span>`).join('');
  const inRange = refLines.filter((r) => r.v >= lo && r.v <= hi);
  const refs = inRange.map((r) => `<line x1="0" x2="${W - PAD_R}" y1="${Y(r.v)}" y2="${Y(r.v)}" stroke="${r.color || 'var(--warn)'}" stroke-dasharray="5 4" stroke-width="1" vector-effect="non-scaling-stroke"/>`).join('');
  const refLabels = inRange.map((r) => `<span class="rl" style="top:${((Y(r.v) / H) * 100).toFixed(2)}%;color:${r.color || 'var(--warn)'}">${esc(r.label || '')}</span>`).join('');
  const last = pts[pts.length - 1];
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="overflow:visible;width:calc(100% - 50px)">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".22"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    ${grid}${refs}
    <path d="${d}L${X(t1)},${H - PAD_B}L0,${H - PAD_B}Z" fill="url(#${id})"/>
    <path d="${d}" fill="none" stroke="${color}" stroke-width="1.8" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
    <line class="xh" x1="0" x2="0" y1="${PAD_T}" y2="${H - PAD_B}" stroke="var(--line-3)" vector-effect="non-scaling-stroke" style="display:none"/>
  </svg>${labels}${refLabels}<i class="lp" style="left:calc((100% - 50px) * ${(X(last.t) / W).toFixed(4)});top:${((Y(last.v) / H) * 100).toFixed(2)}%;background:${color}"></i><i class="xp2"></i><div class="tip"></div>`;
  const svg = el.querySelector('svg');
  const tip = el.querySelector('.tip');
  const xh = el.querySelector('.xh');
  const xp = el.querySelector('.xp2');
  xp.style.background = color;
  const move = (e) => {
    const r = svg.getBoundingClientRect();
    const fx = ((e.clientX - r.left) / r.width) * W;
    const tt = t0 + (Math.min(W - PAD_R, Math.max(0, fx)) / (W - PAD_R)) * (t1 - t0);
    let best = pts[0];
    for (const p of pts) if (Math.abs(p.t - tt) < Math.abs(best.t - tt)) best = p;
    const x = X(best.t), y = Y(best.v);
    xh.setAttribute('x1', x); xh.setAttribute('x2', x); xh.style.display = '';
    xp.style.left = `calc((100% - 50px) * ${(x / W).toFixed(4)})`; xp.style.top = `${(y / H) * 100}%`; xp.style.display = 'block';
    tip.innerHTML = `${esc(fmt(best.v))} <span class="dim">· ${esc(tfmt(best.t))}</span>`;
    tip.style.left = `${(x / W) * r.width}px`;
    tip.style.top = `${(y / H) * r.height}px`;
    tip.style.opacity = '1';
  };
  const leave = () => { xh.style.display = 'none'; xp.style.display = 'none'; tip.style.opacity = '0'; };
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerleave', leave);
}
