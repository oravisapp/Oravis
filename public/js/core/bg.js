// Animated dot-matrix background: a flowing 3D simplex-noise field sampled on a fixed grid,
// masked by a radial vignette so the centre stays calm and the edges drift like smoke.

// ---- Simplex noise 3D (after Stefan Gustavson, public domain) ----
const G3 = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]];
const perm = new Uint8Array(512);
const permMod12 = new Uint8Array(512);
(() => {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  let s = 1337;
  for (let i = 255; i > 0; i--) {
    s = (s * 16807) % 2147483647;
    const j = s % (i + 1);
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) { perm[i] = p[i & 255]; permMod12[i] = perm[i] % 12; }
})();
const F3 = 1 / 3;
const G3c = 1 / 6;
function noise3(x, y, z) {
  const s = (x + y + z) * F3;
  const i = Math.floor(x + s), j = Math.floor(y + s), k = Math.floor(z + s);
  const t = (i + j + k) * G3c;
  const x0 = x - (i - t), y0 = y - (j - t), z0 = z - (k - t);
  let i1, j1, k1, i2, j2, k2;
  if (x0 >= y0) {
    if (y0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
    else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; }
    else { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; }
  } else if (y0 < z0) { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; }
  else if (x0 < z0) { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; }
  else { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
  const x1 = x0 - i1 + G3c, y1 = y0 - j1 + G3c, z1 = z0 - k1 + G3c;
  const x2 = x0 - i2 + 2 * G3c, y2 = y0 - j2 + 2 * G3c, z2 = z0 - k2 + 2 * G3c;
  const x3 = x0 - 1 + 0.5, y3 = y0 - 1 + 0.5, z3 = z0 - 1 + 0.5;
  const ii = i & 255, jj = j & 255, kk = k & 255;
  let n = 0;
  let t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
  if (t0 > 0) { const g = G3[permMod12[ii + perm[jj + perm[kk]]]]; t0 *= t0; n += t0 * t0 * (g[0] * x0 + g[1] * y0 + g[2] * z0); }
  let t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
  if (t1 > 0) { const g = G3[permMod12[ii + i1 + perm[jj + j1 + perm[kk + k1]]]]; t1 *= t1; n += t1 * t1 * (g[0] * x1 + g[1] * y1 + g[2] * z1); }
  let t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
  if (t2 > 0) { const g = G3[permMod12[ii + i2 + perm[jj + j2 + perm[kk + k2]]]]; t2 *= t2; n += t2 * t2 * (g[0] * x2 + g[1] * y2 + g[2] * z2); }
  let t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
  if (t3 > 0) { const g = G3[permMod12[ii + 1 + perm[jj + 1 + perm[kk + 1]]]]; t3 *= t3; n += t3 * t3 * (g[0] * x3 + g[1] * y3 + g[2] * z3); }
  return 32 * n; // ~[-1, 1]
}

const BUCKETS = 10;

export function startBackground(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w = 0, ht = 0, dpr = 1, step = 9, cols = 0, rows = 0, raf = 0, last = 0;
  let mouse = { x: -1e4, y: -1e4, tx: -1e4, ty: -1e4 };
  let intensity = 1; // pages can soften the field
  const t0 = performance.now();

  // Brightness buckets: dot radius grows with intensity (halftone), colour runs from the logo's cool grey to its lavender white.
  const fills = Array.from({ length: BUCKETS }, (_, k) => {
    const v = (k + 1) / BUCKETS;
    return `rgba(${Math.round(184 + v * 54)},${Math.round(188 + v * 52)},${Math.round(207 + v * 43)},${(0.16 + v * 0.16).toFixed(3)})`;
  });
  const radius = Array.from({ length: BUCKETS }, (_, k) => 0.6 + ((k + 1) / BUCKETS) * 1.75);

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    w = window.innerWidth;
    ht = window.innerHeight;
    step = w < 640 ? 8 : 9;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(ht * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${ht}px`;
    cols = Math.ceil(w / step) + 1;
    rows = Math.ceil(ht / step) + 1;
    draw(performance.now());
  }

  function draw(now) {
    const t = (now - t0) / 1000;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#07080f';
    ctx.fillRect(0, 0, w, ht);
    const cx = w / 2, cy = ht * 0.46;
    const rx = w * 0.5, ry = ht * 0.52;
    const scale = 0.0042;
    const z = t * 0.085;
    const drift = t * 0.018;
    const rs = step < 9 ? 0.88 : 1;
    mouse.x += (mouse.tx - mouse.x) * 0.08;
    mouse.y += (mouse.ty - mouse.y) * 0.08;
    const paths = Array.from({ length: BUCKETS }, () => new Path2D());
    const used = new Uint8Array(BUCKETS);
    for (let j = 0; j < rows; j++) {
      const y = j * step + step / 2;
      const dy = (y - cy) / ry;
      for (let i = 0; i < cols; i++) {
        const x = i * step + step / 2;
        const dx = (x - cx) / rx;
        const d = Math.sqrt(dx * dx + dy * dy);
        // vignette mask: empty centre, rising toward the edges
        let m = (d - 0.72) / 0.5;
        if (m <= 0) {
          // the cursor can still stir the calm centre a little
          const mdx = x - mouse.x, mdy = y - mouse.y;
          const md = mdx * mdx + mdy * mdy;
          if (md > 26000) continue;
          m = 0.6 * (1 - md / 26000);
        } else {
          m = Math.min(1, m);
          m = m * m * (3 - 2 * m);
          const mdx = x - mouse.x, mdy = y - mouse.y;
          const md = mdx * mdx + mdy * mdy;
          if (md < 26000) m = Math.min(1, m + 0.45 * (1 - md / 26000));
        }
        let nx = x * scale + drift, ny = y * scale * 1.15 - drift * 0.6;
        // domain warp gives the field its smoky, streaky look
        const wx = noise3(nx * 0.7 + 11.3, ny * 0.7, z * 0.7);
        nx += wx * 0.55;
        ny += wx * 0.35;
        let n = noise3(nx, ny, z) * 0.7 + noise3(nx * 2.4 + 7.1, ny * 2.4 - 3.7, z * 1.6) * 0.3;
        n = (n + 0.03) * 2.6; // threshold: carve smoky shapes out of the field
        if (n <= 0) continue;
        const v = Math.min(1, n * m * intensity);
        if (v < 0.1) continue;
        const b = Math.min(BUCKETS - 1, Math.floor(v * BUCKETS));
        const r = radius[b] * rs;
        paths[b].moveTo(x + r, y);
        paths[b].arc(x, y, r, 0, 6.2832);
        used[b] = 1;
      }
    }
    for (let b = 0; b < BUCKETS; b++) {
      if (!used[b]) continue;
      ctx.fillStyle = fills[b];
      ctx.fill(paths[b]);
    }
  }

  function loop(now) {
    raf = requestAnimationFrame(loop);
    if (document.hidden) return;
    if (now - last < 1000 / 30) return; // 30 fps is plenty for a smoke field
    last = now;
    draw(now);
  }

  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    mouse.tx = e.clientX;
    mouse.ty = e.clientY;
  }, { passive: true });
  document.addEventListener('pointerleave', () => { mouse.tx = -1e4; mouse.ty = -1e4; });
  resize();
  if (!reduce) raf = requestAnimationFrame(loop);

  return {
    setIntensity(v) { intensity = v; if (reduce) draw(performance.now()); },
    stop() { cancelAnimationFrame(raf); },
  };
}
