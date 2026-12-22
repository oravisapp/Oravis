// Landing: blur-reveal hero, Ask box, floating live market cards and the rolling live ticker.
import { $, esc, every } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub } from '../core/store.js';
import { openAsk, openSearch, caPill, odometer } from '../core/ui.js';
import { usd, cents, chg, chgClass, num } from '../core/format.js';
import { toast } from '../core/overlay.js';
import { copyText } from '../core/dom.js';

export const title = '';

const DESK_LINKS = [
  ['/markets', 'markets', 'Markets'],
  ['/hunt', 'crosshair', 'Whale Hunt'],
  ['/arbitrage', 'scale', 'Arbitrage'],
  ['/range', 'range', 'Range Curves'],
  ['/hedge', 'shield', 'Perp Hedger'],
  ['/vault', 'vault', 'Vault'],
];

// Floating card slots (percent of hero box), depth 0 = far, 1 = near.
const SLOTS_D = [
  { x: 17, y: 22, z: 0.35, ry: 14 }, { x: 47, y: 13, z: 0.2, ry: -6 }, { x: 77, y: 19, z: 0.45, ry: -14 },
  { x: 6, y: 48, z: 0.5, ry: 18 }, { x: 86, y: 45, z: 0.85, ry: -16 }, { x: 14, y: 73, z: 1, ry: 12 },
  { x: 42, y: 80, z: 0.75, ry: 4 }, { x: 70, y: 68, z: 0.4, ry: -10 },
];
const SLOTS_M = [{ x: 3, y: 74, z: 0.7, ry: 14 }, { x: 54, y: 72, z: 1, ry: -12 }, { x: 28, y: 86, z: 0.45, ry: 6 }];

function cardData(b) {
  const m = b.markets?.[0];
  if (!m || b.ended) return null;
  let q;
  let side;
  let p;
  if (b.type === '1x2') {
    const i = b.markets.reduce((best, x, k) => (x.prices[0] > b.markets[best].prices[0] ? k : best), 0);
    const lead = b.markets[i];
    p = lead.prices[0];
    side = `${i === 1 ? 'DRAW' : (m.abbr?.[i === 0 ? 0 : 1] || lead.label || 'YES').toUpperCase()} ${cents(p)}`;
    q = `${b.league ? `${b.league}: ` : ''}${b.title}`;
  } else if (b.type === 'match') {
    const i = m.prices[0] >= (m.prices[1] ?? 0) ? 0 : 1;
    p = m.prices[i];
    side = `${(m.abbr?.[i] || m.outcomes[i]).toUpperCase()} ${cents(p)}`;
    q = `${b.league ? `${b.league}: ` : ''}${b.title}`;
  } else if (b.type === 'multi') {
    p = m.prices[0];
    q = m.label ? `${m.label} · ${b.title}` : b.title;
    side = `YES ${cents(p)}`;
  } else {
    p = m.prices[0];
    q = m.question || b.title;
    side = `YES ${cents(p)}`;
  }
  if (!(p > 0.015 && p < 0.985)) return null;
  return { id: b.id, q, side, p, cat: b.category, img: b.image || m.image, ch: b.change24Pct ?? m.change24Pct ?? 0, vol: b.vol24 };
}

function cardHTML(c) {
  return `<div class="ft">${c.img ? `<img src="${esc(c.img)}" alt="" loading="lazy" onerror="this.remove()">` : ''}<span>${esc(c.cat)}</span><span class="chg ${chgClass(c.ch)}">${chg(c.ch)}</span></div>
    <div class="fq">${esc(c.q)}</div>
    <div class="bar"><i style="width:${Math.max(2, Math.min(100, c.p * 100)).toFixed(1)}%"></i></div>
    <div class="fb"><span>${esc(c.side)}</span><span class="dim">${usd(c.vol)} ${icon('ext')}</span></div>`;
}

export default async function render(root) {
  const s = state.status;
  const words = ['Command', 'live', 'outcomes.'];
  const intents = (s?.intents || []).slice(0, 4);
  root.innerHTML = `
  <section class="home">
    <div class="floats" id="floats"></div>
    <div class="hero">
      <div class="fade-up" id="heroCa" style="animation-delay:.15s">${caPill()}</div>
      <h1 aria-label="Command live outcomes.">${words.map((w, i) => `<span class="blur-word" style="animation-delay:${0.25 + i * 0.16}s">${w}</span>`).join(' ')}</h1>
      <p class="lead fade-up" style="animation-delay:.7s">Ask Oravis to scan live arbitrage, compose multi-leg parlays, or route straight into live outcome books on Robinhood Chain.</p>
      <form class="askbox fade-up" id="askForm" style="animation-delay:.85s">
        <textarea rows="2" maxlength="500" placeholder="Scan live arbitrage, build a 3-leg parlay, or ask about any live book…" aria-label="Ask Oravis"></textarea>
        <div class="af">
          <span class="model">${icon('sparkle')}<span>${esc(s?.engine || 'Oravis Engine')}</span><span class="dim">·</span><span class="mono" id="bookCount">${num(s?.books?.books)} live books</span></span>
          <span class="sp"></span>
          <button class="icon-btn" type="button" id="homeSearch" aria-label="Search markets">${icon('search')}</button>
          <button class="btn acc" type="submit">Ask ${icon('arrowUp')}</button>
        </div>
      </form>
      <div class="chips fade-up" style="animation-delay:1s">${intents.map((i) => `<button class="chip" type="button" data-intent="${esc(i.id)}">${esc(i.label)}</button>`).join('')}</div>
      <div class="desklinks fade-up" style="animation-delay:1.1s">${DESK_LINKS.map(([href, ic, label]) => `<a href="${href}">${icon(ic)}${label}</a>`).join('')}</div>
      <div class="built-on fade-up" style="animation-delay:1.2s"><span class="dot"></span>Built on <b>Robinhood Chain</b></div>
    </div>
    <div class="ticker" id="ticker">
      <div class="tcell"><span class="dot" style="margin-right:8px"></span><span class="lbl">Live outcomes</span><span id="tkBooks"></span></div>
      <div class="tcell"><span class="lbl">24h volume</span><span id="tkVol"></span></div>
      <div class="tcell"><span class="lbl">Top book</span><span class="tb" id="tkTop">—</span></div>
      <div class="tcell"><span class="lbl">Robinhood Chain</span><span id="tkBlock"></span></div>
    </div>
  </section>`;

  // Ask box & chips
  const form = $('#askForm', root);
  const ta = $('textarea', form);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const p = ta.value.trim();
    if (!p) { ta.focus(); return; }
    ta.value = '';
    openAsk(p);
  });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
  $('#homeSearch', root).addEventListener('click', openSearch);
  root.addEventListener('click', async (e) => {
    const c = e.target.closest('[data-intent]');
    if (c) openAsk('', c.dataset.intent);
    const ca = e.target.closest('[data-copy]');
    if (ca) { await copyText(ca.dataset.copy); toast('Contract address copied'); }
  });

  // Ticker (odometer digits roll on every live tick)
  const tk = { books: $('#tkBooks', root), vol: $('#tkVol', root), top: $('#tkTop', root), block: $('#tkBlock', root) };
  const paint = (l) => {
    if (!l) return;
    const b = l.books || {};
    if (Number.isFinite(b.books)) odometer(tk.books, num(b.books));
    if (Number.isFinite(b.vol24)) odometer(tk.vol, `$${(b.vol24 / 1e6).toFixed(2)}M`);
    if (b.top) tk.top.textContent = `${b.top.title} ${b.top.abbr?.[0] ? `${b.top.abbr[0]} ` : ''}${cents(b.top.price)}`;
    if (l.chain?.block) odometer(tk.block, `#${num(l.chain.block)}`);
    const bc = $('#bookCount', root);
    if (bc && Number.isFinite(b.books)) bc.textContent = `${num(b.books)} live books`;
  };
  paint(state.live);
  const unTick = sub('tick', paint);
  const unStatus = sub('status', () => { const el = document.getElementById('heroCa'); if (el) el.innerHTML = caPill(); });

  // Floating live cards
  const floats = $('#floats', root);
  const mobile = matchMedia('(max-width: 640px)').matches;
  const slots = mobile ? SLOTS_M : SLOTS_D;
  let pool = [];
  let cursor = 0;
  const cards = slots.map((sl, i) => {
    const a = document.createElement('a');
    a.className = 'fcard';
    a.style.left = `${sl.x}%`;
    a.style.top = `${sl.y}%`;
    a.style.setProperty('--o', (0.32 + sl.z * 0.42).toFixed(2));
    if (sl.z < 0.4) a.style.filter = 'blur(1.2px)';
    a.dataset.i = i;
    floats.appendChild(a);
    return { el: a, sl, phase: i * 1.7 + Math.random(), data: null };
  });

  const loadPool = async () => {
    const { boards } = await api('boards?limit=60&sort=vol24');
    const byCat = {};
    for (const b of boards) {
      const c = cardData(b);
      if (!c || !c.q) continue;
      (byCat[c.cat] ||= []).push(c);
    }
    // interleave categories so neighbours differ
    const cats = Object.keys(byCat);
    const out = [];
    for (let i = 0; out.length < 40 && cats.some((c) => byCat[c][i]); i++) for (const c of cats) if (byCat[c][i]) out.push(byCat[c][i]);
    if (out.length) pool = out;
  };
  const fill = (card) => {
    if (!pool.length) return;
    const used = new Set(cards.map((c) => c.data?.id));
    let next = pool[cursor++ % pool.length];
    for (let k = 0; k < pool.length && used.has(next.id); k++) next = pool[cursor++ % pool.length];
    card.data = next;
    card.el.href = `/markets/${encodeURIComponent(next.id)}`;
    card.el.innerHTML = cardHTML(next);
  };
  const stopPool = every(30000, async () => {
    await loadPool();
    cards.forEach((c, i) => {
      if (!c.data) { fill(c); setTimeout(() => c.el.classList.add('on'), 300 + i * 160); }
      else {
        const fresh = pool.find((p) => p.id === c.data.id);
        if (fresh) { c.data = fresh; c.el.innerHTML = cardHTML(fresh); }
      }
    });
  });

  // cycle one card at a time: fade out, swap market, fade in
  const cycle = setInterval(() => {
    if (document.hidden || !pool.length) return;
    const c = cards[Math.floor(Math.random() * cards.length)];
    c.el.classList.remove('on');
    setTimeout(() => { fill(c); c.el.classList.add('on'); }, 1400);
  }, 4200);

  // drift + 3D tilt
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let raf = 0;
  const t0 = performance.now();
  const drift = (now) => {
    raf = requestAnimationFrame(drift);
    const t = (now - t0) / 1000;
    for (const c of cards) {
      const { sl, phase } = c;
      const dx = Math.sin(t * 0.21 + phase) * 14;
      const dy = Math.cos(t * 0.17 + phase * 1.3) * 11;
      const rx = 16 + Math.sin(t * 0.25 + phase) * 5;
      const ry = sl.ry + Math.cos(t * 0.19 + phase) * 6;
      const rz = Math.sin(t * 0.13 + phase) * 2.5;
      const sc = 0.78 + sl.z * 0.3;
      c.el.style.transform = `translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) rotateZ(${rz.toFixed(2)}deg) scale(${sc.toFixed(3)})`;
    }
  };
  if (!reduce) raf = requestAnimationFrame(drift);
  else cards.forEach((c) => { c.el.style.transform = `rotateX(16deg) rotateY(${c.sl.ry}deg) scale(${0.78 + c.sl.z * 0.3})`; });

  return () => {
    unStatus();
    unTick();
    stopPool();
    clearInterval(cycle);
    cancelAnimationFrame(raf);
  };
}
