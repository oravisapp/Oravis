// 404: unknown route. Suggests the closest real route and links every desk from the shared navigation map.
import { $, esc, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { state, sub } from '../core/store.js';
import { openSearch } from '../core/ui.js';
import { CORE, DESKS, ECO, ALL } from '../core/nav.js';
import { num, usd, gwei } from '../core/format.js';
import { routePath } from '../core/router.js';

export const title = 'Page not found';

function dist(a, b) {
  const m = a.length;
  const n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j += 1) d[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[m][n];
}

/** The nav entry whose path or label is closest to what was typed, if it is close enough to be a typo. */
function closest(path) {
  const p = path.toLowerCase().replace(/^\/+|\/+$/g, '').split('/')[0];
  if (!p) return null;
  let best = null;
  for (const it of ALL) {
    const h = it.href.slice(1);
    const l = it.label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const s = Math.min(dist(p, h), dist(p, l), h.startsWith(p) || p.startsWith(h) ? 1 : 99);
    if (!best || s < best.s) best = { it, s };
  }
  return best && best.s <= Math.max(2, Math.floor(p.length / 3)) ? best.it : null;
}

const group = (name, items) => `<section class="nf-group">
  <div class="pc-sec"><span class="lbl">${esc(name)}</span></div>
  <div class="nf-links">${items.map((it) => `<a class="nf-link" href="${it.href}">
    <span class="pc-ic">${icon(it.icon)}</span>
    <span class="grow"><b>${esc(it.label)}${it.soon ? '<span class="tag warn">Soon</span>' : ''}</b><span>${esc(it.desc)}</span></span>
    ${icon('chevR')}
  </a>`).join('')}</div>
</section>`;

export default async function render(root, { path }) {
  const guess = closest(path || routePath());
  root.innerHTML = `<div class="page pc-page nf-page">
    <section class="card nf-hero">
      <div class="nf-code" aria-hidden="true"><span>4</span><span class="nf-o">${icon('compass')}</span><span>4</span></div>
      <h1>Page not found</h1>
      <p>There is no page at <code class="inl">${esc(path || routePath())}</code>. It may have moved, or the link has a typo.</p>
      ${guess ? `<a class="nf-guess" href="${guess.href}">${icon('sparkle')} Did you mean <b>${esc(guess.label)}</b> <span class="mono">${esc(guess.href)}</span>${icon('arrowR')}</a>` : ''}
      <div class="nf-acts">
        <a class="btn acc" href="/markets">${icon('markets')} Go to Markets</a>
        <a class="btn" href="/">${icon('arrowL')} Home</a>
        <button type="button" class="btn" data-act="search">${icon('search')} Search</button>
      </div>
      <div class="nf-live" id="nfLive">${liveHTML()}</div>
    </section>
    <div class="nf-grid">
      ${group('Core', CORE)}
      ${group('Desks', DESKS)}
      ${group('Ecosystem', ECO)}
    </div>
  </div>`;

  function liveHTML() {
    const c = state.live?.chain || {};
    const b = state.live?.books || {};
    return [
      `<span class="pc-chip"><span class="dot ${c.ok === false ? 'off' : ''}"></span>Robinhood Chain <b>${c.block ? `#${num(c.block)}` : '—'}</b></span>`,
      c.gasGwei ? `<span class="pc-chip">Gas <b>${gwei(c.gasGwei)}</b></span>` : '',
      b.books ? `<span class="pc-chip">${icon('markets')}<b>${num(b.books)}</b> live books</span>` : '',
      b.vol24 ? `<span class="pc-chip">24h <b>${usd(b.vol24)}</b></span>` : '',
    ].join('');
  }

  const offs = [
    on(root, 'click', '[data-act="search"]', () => openSearch()),
    sub('tick', () => { const el = $('#nfLive', root); if (el) el.innerHTML = liveHTML(); }),
  ];
  return () => offs.forEach((o) => o());
}
