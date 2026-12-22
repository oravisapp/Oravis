// App shell (header, More menu, mobile menu, footer, Ask AI drawer, search palette) and shared page widgets.
import { h, esc, $, $$, copyText, avatar, avatarStyle, debounce } from './dom.js';
import { icon } from './icons.js';
import { state, sub, api, setGhost } from './store.js';
import { openConnect, disconnect, signIn, walletLabel, ensureChain, CHAIN, prefetchPrivy } from './wallet.js';
import { navigate } from './router.js';
import { toast, toastErr, drawer } from './overlay.js';
import { renderBlocks, boardPrice } from './blocks.js';
import { CORE, DESKS, ECO, ALL } from './nav.js';
import { num, usd, gwei, ago, shortAddr } from './format.js';

// The single-file build passes the logo inline as a data URI.
export const LOGO = globalThis.ORAVIS_LOGO || '/img/logo.svg';
// Shown until /api/v1/status answers, so the $ORVS address is right from the first paint on slow connections.
const brand = () => state.status?.brand || { name: 'Oravis', ticker: 'ORVS', contract: '0xe2e85fd7aa5125a8408288d079373f68bac79f4c', xUrl: 'https://x.com/oravisapp', xHandle: '@oravisapp' };
// `&via=handle` for X share intents, so posts credit the official account.
export const xVia = () => {
  const b = brand();
  const handle = b.xUrl ? String(b.xHandle || '').replace(/^@/, '') : '';
  return handle ? `&via=${encodeURIComponent(handle)}` : '';
};

/* ------------------------------------------------------------------ header */
function menuItem(n) {
  return `<a href="${n.href}"><span class="ic">${icon(n.icon)}</span><span style="min-width:0"><b>${esc(n.label)}${n.soon ? '<span class="soon">SOON</span>' : ''}</b><small>${esc(n.desc)}</small></span></a>`;
}

export function mountShell(root) {
  const b = brand();
  const header = h('div.hdr-wrap');
  header.innerHTML = `
    <header class="hdr" id="hdr">
      <a class="brand" href="/" aria-label="${esc(b.name)} home"><img src="${LOGO}" alt="">${esc(b.name)}</a>
      <nav class="nav app" id="nav">
        ${CORE.map((n) => `<a href="${n.href}" data-nav="${n.href}">${esc(n.label)}</a>`).join('')}
        <button type="button" id="moreBtn" aria-haspopup="true" aria-expanded="false">More ${icon('chev', 'chev')}</button>
      </nav>
      <div class="hdr-r" id="hdrR"></div>
      <button class="icon-btn burger" id="burger" aria-label="Menu">${icon('menu')}</button>
      <div class="mega" id="mega" role="menu">
        <div class="mega-col"><div class="mega-h">Trading Desks</div>${DESKS.map(menuItem).join('')}</div>
        <div class="mega-col"><div class="mega-h">Ecosystem &amp; Build</div>${ECO.map(menuItem).join('')}</div>
      </div>
    </header>`;
  const mmenu = h('div.mmenu', { id: 'mmenu' });
  const main = h('main#app');
  const footer = h('footer.ftr', { id: 'ftr' });
  root.append(header, mmenu, main, footer);

  // More menu
  const more = $('#moreBtn', header);
  const mega = $('#mega', header);
  const setMega = (open) => {
    mega.classList.toggle('open', open);
    more.classList.toggle('open', open);
    more.setAttribute('aria-expanded', String(open));
  };
  more.addEventListener('click', (e) => { e.stopPropagation(); setMega(!mega.classList.contains('open')); });
  document.addEventListener('click', (e) => { if (!e.target.closest('#mega') && !e.target.closest('#acctMenu')) { setMega(false); closeAcct(); closeStatus(); } });
  mega.addEventListener('click', (e) => { if (e.target.closest('a')) setMega(false); });

  // Mobile menu
  const burger = $('#burger', header);
  const setM = (open) => {
    mmenu.classList.toggle('open', open);
    burger.innerHTML = icon(open ? 'x' : 'menu');
    document.body.classList.toggle('lock', open);
  };
  burger.addEventListener('click', () => setM(!mmenu.classList.contains('open')));
  mmenu.addEventListener('click', (e) => {
    const sec = e.target.closest('.sec');
    if (sec) {
      sec.classList.toggle('closed');
      sec.nextElementSibling.classList.toggle('closed');
      return;
    }
    if (e.target.closest('a')) setM(false);
    if (e.target.closest('[data-ghost]')) setGhost(!state.ghost);
  });

  const renderMobile = () => {
    const bb = brand();
    mmenu.innerHTML = `
      <a class="enter" href="/markets">Enter App ${icon('arrowR')}</a>
      <div class="sec" style="cursor:default">Core desks</div>
      <div>${CORE.map((n) => `<a class="mi" href="${n.href}"><span class="ic">${icon(n.icon)}</span>${esc(n.label)}${icon('chevR', 'arr')}</a>`).join('')}</div>
      <button class="sec closed" type="button">Trading desks (${DESKS.length}) ${icon('chev')}</button>
      <div class="sec-items closed">${DESKS.map((n) => `<a class="mi" href="${n.href}"><span class="ic">${icon(n.icon)}</span>${esc(n.label)}${n.soon ? '<span class="soon">SOON</span>' : ''}${icon('chevR', 'arr')}</a>`).join('')}</div>
      <button class="sec closed" type="button">Ecosystem &amp; Build (${ECO.length}) ${icon('chev')}</button>
      <div class="sec-items closed">${ECO.map((n) => `<a class="mi" href="${n.href}"><span class="ic">${icon(n.icon)}</span>${esc(n.label)}${icon('chevR', 'arr')}</a>`).join('')}</div>
      <div class="mfoot">
        <span class="row"><span class="dot ${state.live?.chain?.ok === false ? 'off' : ''}"></span><span class="mono" id="mBlock">${esc(CHAIN.name)} #${num(state.live?.chain?.block)}</span></span>
        <button class="ghost-btn ${state.ghost ? 'on' : ''}" data-ghost type="button" style="display:inline-flex">${icon('ghost')} Ghost ${state.ghost ? 'on' : 'off'}</button>
        <span class="live-pill" style="display:inline-flex"><span class="dot"></span>Live stream</span>
        ${bb.xUrl ? `<a href="${esc(bb.xUrl)}" target="_blank" rel="noopener" class="row">${icon('xlogo')} ${esc(bb.xHandle || 'X')}</a>` : ''}
      </div>`;
  };
  renderMobile();
  sub('ghost', renderMobile);
  sub('status', renderMobile);

  // Right side: actions + wallet
  const hdrR = $('#hdrR', header);
  const renderRight = () => {
    const landing = document.documentElement.dataset.landing === '1';
    const bb = brand();
    const addr = state.wallet.address;
    const signed = state.session && addr && state.session.address === addr;
    const acct = addr
      ? `<div style="position:relative" id="acctMenu"><button class="btn" id="acctBtn" type="button"><span class="avatar" style="${avatarStyle(addr)};width:20px;height:20px;font-size:0"></span><span class="priv">${esc(walletLabel())}</span>${signed ? '' : '<span class="dot warn" title="Not signed in"></span>'}${icon('chev')}</button><div class="mega" id="acctPop" style="left:auto;right:0;transform:none;width:260px;grid-template-columns:1fr;top:44px"></div></div>`
      : `<button class="btn ${landing ? '' : 'white'}" id="connectBtn" type="button">${icon('wallet')}<span>${landing ? 'Connect' : 'Connect Wallet'}</span></button>`;
    hdrR.innerHTML = landing
      ? `${bb.xUrl ? `<a class="icon-btn" href="${esc(bb.xUrl)}" target="_blank" rel="noopener" aria-label="X">${icon('xlogo')}</a>` : ''}${acct}<a class="btn white hide-m" href="/markets">Enter App ${icon('arrowR')}</a>`
      : `<button class="btn ai hide-m" id="askBtn" type="button">${icon('sparkle')} Ask AI</button>
         <button class="icon-btn hide-m" id="searchBtn" type="button" aria-label="Search (Ctrl K)">${icon('search')}</button>
         <div style="position:relative" class="hide-m"><button class="live-pill" id="liveBtn" type="button"><span class="dot ${state.liveOk || state.live ? '' : 'off'}" id="liveDot"></span><span id="liveTxt">Live</span></button><div class="mega" id="statusPop" style="left:auto;right:0;transform:none;width:300px;grid-template-columns:1fr;top:44px"></div></div>
         <button class="ghost-btn ${state.ghost ? 'on' : ''}" id="ghostBtn" type="button" title="Ghost mode hides balances and addresses on screen">${icon(state.ghost ? 'eyeOff' : 'eye')}</button>
         ${acct}`;
  };
  renderRight();
  hdrR.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.id === 'connectBtn') openConnect();
    if (t.id === 'askBtn') openAsk();
    if (t.id === 'searchBtn') openSearch();
    if (t.id === 'ghostBtn') setGhost(!state.ghost);
    if (t.id === 'liveBtn') { e.stopPropagation(); toggleStatus(); }
    if (t.id === 'acctBtn') { e.stopPropagation(); toggleAcct(); }
  });
  for (const evt of ['wallet', 'user', 'session', 'ghost', 'status']) sub(evt, renderRight);
  // Fetch the wallet login bundle as soon as a visitor points at any Connect button.
  const warm = (e) => {
    const b = e.target.closest?.('button, a');
    if (b && /^\s*connect( wallet)?\b/i.test(b.textContent || '')) prefetchPrivy();
  };
  document.addEventListener('pointerover', warm, { passive: true });
  document.addEventListener('focusin', warm);

  // Account dropdown
  function closeAcct() { $('#acctPop')?.classList.remove('open'); }
  function toggleAcct() {
    const pop = $('#acctPop');
    if (!pop) return;
    if (pop.classList.contains('open')) return closeAcct();
    const a = state.wallet.address;
    const signed = state.session && state.session.address === a;
    const wrong = state.wallet.chainId && state.wallet.chainId !== CHAIN.id;
    pop.innerHTML = `<div class="mega-col" style="padding:6px">
      <div style="padding:10px;display:flex;gap:10px;align-items:center">${avatar(a, state.user?.handle)}<div style="min-width:0"><b class="priv" style="display:block">${esc(state.user?.handle ? `@${state.user.handle}` : shortAddr(a))}</b><small class="muted mono priv">${esc(shortAddr(a, 6))}</small></div></div>
      ${signed ? '' : `<a href="#" data-a="signin"><span class="ic">${icon('key')}</span><span><b>Verify wallet</b><small>One free signature, no gas</small></span></a>`}
      ${wrong ? `<a href="#" data-a="chain"><span class="ic">${icon('link')}</span><span><b>Switch to Robinhood Chain</b><small>Chain ID ${CHAIN.id}</small></span></a>` : ''}
      <a href="/profile"><span class="ic">${icon('user')}</span><span><b>My Profile</b><small>Handle, bio & posts</small></span></a>
      <a href="/portfolio"><span class="ic">${icon('portfolio')}</span><span><b>Portfolio</b><small>Balances & positions</small></span></a>
      <a href="/points"><span class="ic">${icon('medal')}</span><span><b>Points</b><small>${num(state.user?.points ?? 0)} pts</small></span></a>
      <a href="#" data-a="copy"><span class="ic">${icon('copy')}</span><span><b>Copy address</b><small class="mono">${esc(shortAddr(a, 6))}</small></span></a>
      <a href="${CHAIN.explorer}/address/${a}" target="_blank" rel="noopener"><span class="ic">${icon('ext')}</span><span><b>View on explorer</b><small>Robinhood Chain Blockscout</small></span></a>
      <a href="#" data-a="out"><span class="ic">${icon('logout')}</span><span><b>Disconnect</b><small>${esc(state.wallet.name || 'Wallet')}</small></span></a>
    </div>`;
    pop.classList.add('open');
  }
  hdrR.addEventListener('click', async (e) => {
    const a = e.target.closest('#acctPop a');
    if (!a) return;
    if (a.dataset.a) e.preventDefault();
    closeAcct();
    try {
      if (a.dataset.a === 'signin') await signIn();
      if (a.dataset.a === 'chain') await ensureChain();
      if (a.dataset.a === 'copy') { await copyText(state.wallet.address); toast('Address copied'); }
      if (a.dataset.a === 'out') await disconnect();
    } catch (err) { toastErr(err); }
  });

  // Live status popover
  function closeStatus() { $('#statusPop')?.classList.remove('open'); }
  function statusHTML() {
    const l = state.live || {};
    const c = l.chain || {};
    const bk = l.books || {};
    const wh = l.whales || {};
    return `<div class="mega-col" style="padding:12px;display:flex;flex-direction:column;gap:2px">
      <div class="lbl" style="margin-bottom:6px">Live data feeds</div>
      <div class="kv"><span>Robinhood Chain</span><span>${c.ok ? '<span class="up">●</span>' : '<span class="down">●</span>'} #${num(c.block)}</span></div>
      <div class="kv"><span>Gas</span><span>${gwei(c.gasGwei)}</span></div>
      <div class="kv"><span>Outcome books</span><span>${num(bk.boards)} boards · ${bk.at ? ago(bk.at) : '—'}</span></div>
      <div class="kv"><span>Perp tape</span><span>${num(wh.tracked)} accounts · ${wh.at ? ago(wh.at) : '—'}</span></div>
      <div class="kv"><span>Stream</span><span>${state.liveOk ? 'SSE · 2s ticks' : 'reconnecting…'}</span></div>
      <div class="sub" style="margin-top:8px">Prices stream from public order books every few seconds; on-chain data comes straight from the Robinhood Chain RPC.</div>
    </div>`;
  }
  function toggleStatus() {
    const pop = $('#statusPop');
    if (!pop) return;
    if (pop.classList.contains('open')) return closeStatus();
    pop.innerHTML = statusHTML();
    pop.classList.add('open');
  }

  // Footer
  const renderFooter = () => {
    const bb = brand();
    const c = state.live?.chain || {};
    footer.innerHTML = `
      <div class="chainline"><span class="dot ${c.ok === false ? 'off' : ''}"></span><b>${esc(CHAIN.name)} Mainnet</b><span class="dim">·</span><span id="fBlock">Block #${num(c.block)}</span><span class="dim hide-s">Arbitrum Orbit · Chain ID ${CHAIN.id} · ${gwei(c.gasGwei)}</span></div>
      <div class="r">
        ${caPill(bb)}
        <a href="/developers">Docs</a>
        ${bb.xUrl ? `<a href="${esc(bb.xUrl)}" target="_blank" rel="noopener" class="row gap4">${icon('xlogo')} ${esc(bb.xHandle || 'X')}</a>` : ''}
      </div>`;
  };
  renderFooter();
  sub('status', renderFooter);
  let lastBlock = 0;
  sub('tick', (l) => {
    const c = l?.chain || {};
    if (c.block && c.block !== lastBlock) {
      lastBlock = c.block;
      const fb = $('#fBlock');
      if (fb) fb.textContent = `Block #${num(c.block)}`;
      const mb = $('#mBlock');
      if (mb) mb.textContent = `${CHAIN.name} #${num(c.block)}`;
    }
    const dot = $('#liveDot');
    if (dot) dot.classList.toggle('off', !state.liveOk);
    if ($('#statusPop')?.classList.contains('open')) $('#statusPop').innerHTML = statusHTML();
  });
  sub('live-down', () => $('#liveDot')?.classList.add('off'));

  footer.addEventListener('click', async (e) => {
    const c = e.target.closest('[data-copy]');
    if (c) { await copyText(c.dataset.copy); toast('Contract address copied'); }
  });

  // Route changes: landing vs app chrome, active nav
  sub('route', ({ path }) => {
    const landing = path === '/';
    document.documentElement.dataset.landing = landing ? '1' : '0';
    $('#hdr').classList.toggle('landing', landing);
    $('#nav').classList.toggle('center', landing);
    footer.style.display = landing ? 'none' : '';
    for (const a of $$('[data-nav]', header)) a.classList.toggle('on', path === a.dataset.nav || path.startsWith(`${a.dataset.nav}/`));
    const inMore = [...DESKS, ...ECO].some((n) => path === n.href || path.startsWith(`${n.href}/`));
    more.classList.toggle('on', inMore);
    setMega(false);
    renderRight();
  });

  // Keyboard: Ctrl/Cmd+K search, "/" search
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (mega.classList.contains('open') || mmenu.classList.contains('open'))) { setMega(false); setM(false); closeAcct(); closeStatus(); return; }
    if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !/input|textarea|select/i.test(document.activeElement?.tagName) && !document.activeElement?.isContentEditable)) {
      e.preventDefault();
      openSearch();
    }
  });

  return main;
}

export function caPill(bb = brand()) {
  const ca = bb.contract;
  return `<span class="ca"${ca ? ` data-copy="${esc(ca)}" style="cursor:pointer" title="Copy contract address"` : ''}><img src="${LOGO}" alt=""><b>$${esc(bb.ticker)}</b><span class="sepv"></span>${ca ? `<span>${esc(shortAddr(ca))}</span>${icon('copy')}` : '<span class="cs">CA: Coming soon</span>'}</span>`;
}

/* ------------------------------------------------------------------ Ask AI */
export function openAsk(prompt = '', intent = '') {
  const s = state.status;
  const body = h('div.col', { style: { gap: '14px' } });
  const form = h('form', { class: 'askbox', style: { margin: '0', width: '100%' } });
  form.innerHTML = `<textarea rows="2" placeholder="Ask about any live book, arbitrage, parlays or hedges…" maxlength="500"></textarea>
    <div class="af"><span class="model">${icon('sparkle')}<span class="ellipsis">${esc(s?.engine || 'Oravis Engine')}</span></span><span class="sp"></span><button class="btn acc sm" type="submit">Ask ${icon('arrowUp')}</button></div>`;
  const chips = h('div', { class: 'row wrap', style: { gap: '6px' } });
  chips.innerHTML = (s?.intents || []).map((i) => `<button class="chip" type="button" data-intent="${esc(i.id)}" style="height:30px;font-size:12.5px">${esc(i.label)}</button>`).join('');
  const intro = h('div', { class: 'msg', html: `<div class="meta">${icon('sparkle')} ${esc(s?.engine || 'Oravis Engine')}</div><div class="ans muted">Every answer is computed from live order books, the perp tape and the Robinhood Chain RPC at the moment you ask. ${s?.ai ? '' : 'Narration uses the built-in engine; set an Anthropic API key on the server to enable Claude.'}</div>` });
  body.append(intro, chips);
  const d = drawer({ title: 'Ask Oravis', body, foot: form });
  const ta = form.querySelector('textarea');
  const ask = async (p, it) => {
    if (!p && !it) return;
    const um = h('div.msg.user', h('div.bubble', p || (s?.intents || []).find((x) => x.id === it)?.label || it));
    const am = h('div.msg', { html: `<div class="meta">${icon('sparkle')} thinking</div><div class="typing"><i></i><i></i><i></i></div>` });
    body.append(um, am);
    d.body.scrollTop = d.body.scrollHeight;
    try {
      const r = await api('agent', { method: 'POST', body: { prompt: p, intent: it || undefined, address: state.wallet.address || state.session?.address || undefined }, timeout: 60000 });
      am.innerHTML = `<div class="meta">${icon('sparkle')} ${esc(r.engine)} · ${esc(r.title)} · ${(r.ms / 1000).toFixed(1)}s</div><div class="ans">${esc(r.answer)}</div>${renderBlocks(r.blocks)}`;
    } catch (e) {
      am.innerHTML = `<div class="meta">${icon('alert')} error</div><div class="ans down">${esc(e.message)}</div>`;
    }
    d.body.scrollTop = d.body.scrollHeight;
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); const p = ta.value.trim(); ta.value = ''; ask(p); });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
  chips.addEventListener('click', (e) => { const c = e.target.closest('[data-intent]'); if (c) ask('', c.dataset.intent); });
  d.el.addEventListener('click', (e) => { if (e.target.closest('a[href^="/"]')) d.close(); });
  setTimeout(() => ta.focus(), 50);
  if (prompt || intent) ask(prompt, intent);
}

/* ------------------------------------------------------------------ search palette */
export function openSearch() {
  if ($('.palette')) return;
  const scrim = h('div.scrim');
  const pal = h('div.palette', { role: 'dialog', 'aria-modal': 'true' });
  pal.innerHTML = `<div class="pi">${icon('search')}<input placeholder="Search live books, desks and pages…" autocomplete="off" spellcheck="false"><span class="kbd">esc</span></div><div class="pr"></div>`;
  document.body.append(scrim, pal);
  document.body.classList.add('lock');
  requestAnimationFrame(() => { scrim.classList.add('open'); pal.classList.add('open'); });
  const input = $('input', pal);
  const results = $('.pr', pal);
  let items = [];
  let act = 0;
  const close = () => {
    scrim.remove();
    pal.remove();
    document.body.classList.remove('lock');
    document.removeEventListener('keydown', keys, true);
  };
  const paint = () => {
    results.innerHTML = items.length
      ? items.map((it, i) => `<a href="${esc(it.href)}" class="${i === act ? 'act' : ''}">${it.html}</a>`).join('')
      : '<div class="empty" style="padding:22px">No matching live book or page.</div>';
  };
  const pages = (q) => ALL.filter((n) => !q || `${n.label} ${n.desc}`.toLowerCase().includes(q)).slice(0, q ? 5 : 8).map((n) => ({ href: n.href, html: `<span class="ic" style="width:24px;display:grid;place-items:center;color:var(--muted)">${icon(n.icon)}</span><span class="grow">${esc(n.label)}</span><span class="sub">${esc(n.desc)}</span>` }));
  const run = debounce(async (q) => {
    const base = pages(q.toLowerCase());
    if (!q) { items = base; act = 0; paint(); return; }
    try {
      const { results: r } = await api(`search?q=${encodeURIComponent(q)}`);
      if (input.value.trim() !== q) return;
      items = [...r.map((b) => ({ href: `/markets/${b.id}`, html: `${b.image ? `<img class="mimg sm" src="${esc(b.image)}" alt="">` : '<span class="mimg sm"></span>'}<span class="grow ellipsis">${esc(b.title)}</span><span class="mono muted" style="font-size:12px">${boardPrice(b)}</span>` })), ...base];
    } catch { items = base; }
    act = 0;
    paint();
  }, 160);
  const keys = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); act = Math.min(items.length - 1, act + 1); paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); act = Math.max(0, act - 1); paint(); }
    else if (e.key === 'Enter' && items[act]) { e.preventDefault(); close(); navigate(items[act].href); }
  };
  document.addEventListener('keydown', keys, true);
  input.addEventListener('input', () => run(input.value.trim()));
  scrim.addEventListener('click', close);
  results.addEventListener('click', (e) => { if (e.target.closest('a')) close(); });
  run('');
  input.focus();
}

/* ------------------------------------------------------------------ page widgets */

/** Page header card: icon + title + optional tabs/actions, with an optional 2x2 stat card beside it. */
export function pageHead({ icon: ic, title, desc, tabs = '', actions = '', below = '', stats = null }) {
  return `<div class="phead"${stats ? '' : ' style="grid-template-columns:minmax(0,1fr)"'}>
    <div class="card ptitle">
      <div class="ptitle-row">${ic ? `<span class="pic">${icon(ic)}</span>` : ''}<h1>${esc(title)}</h1>${tabs}<span class="sp"></span>${actions}</div>
      ${desc ? `<div class="pdesc">${desc}</div>` : ''}
      ${below}
    </div>
    ${stats ? `<div class="card statgrid">${stats}</div>` : ''}
  </div>`;
}

/** One stat cell: label, value (raw HTML allowed) and optional sub line. */
export function stat(label, value, sub = '', { id = '', dot = false, cls = '' } = {}) {
  return `<div${id ? ` id="${id}"` : ''}><span class="lbl">${dot ? '<span class="dot"></span>' : ''}${esc(label)}</span><span class="val ${cls}">${value}</span>${sub ? `<span class="sub">${sub}</span>` : ''}</div>`;
}

export function seg(items, active, attr = 'data-tab') {
  return `<div class="seg">${items.map((it) => {
    const [val, label, count] = Array.isArray(it) ? it : [it, it];
    return `<button type="button" ${attr}="${esc(val)}" class="${String(val) === String(active) ? 'on' : ''}">${esc(label)}${count !== undefined && count !== null ? `<span class="ct">${esc(count)}</span>` : ''}</button>`;
  }).join('')}</div>`;
}

export function setSeg(root, attr, val) {
  for (const b of $$(`[${attr}]`, root)) b.classList.toggle('on', b.getAttribute(attr) === String(val));
}

export const empty = (text, ic = 'info') => `<div class="empty">${icon(ic)}<div>${text}</div></div>`;
export const skel = (hgt = 16, w = '100%') => `<div class="skel" style="height:${hgt}px;width:${w}"></div>`;
export const skelRows = (n = 5, hgt = 18) => `<div class="col" style="gap:12px;padding:16px">${Array.from({ length: n }, () => skel(hgt)).join('')}</div>`;

/** Blurred page behind a "Connect wallet" card. renderPreview(el) paints the blurred placeholder. */
export function connectGate(root, { title = 'Connect Wallet', text = 'Connect your wallet to continue.', preview = '' } = {}) {
  root.innerHTML = `<div class="gated"><div class="gated-content">${preview}</div><div class="gate"><div class="gcard"><img src="${LOGO}" alt=""><h3>${esc(title)}</h3><p>${esc(text)}</p><button class="btn white block lg" type="button" data-gate>${icon('wallet')} Connect Wallet</button></div></div></div>`;
  root.querySelector('[data-gate]').addEventListener('click', () => openConnect());
}

/* ------------------------------------------------------------------ odometer */
const DIGITS = '0123456789';
/** Rolling-digit number display. Call again with new text to animate. */
export function odometer(el, text) {
  text = String(text);
  if (el.__odo === text) return;
  const prev = el.__odo;
  el.__odo = text;
  if (!el.classList.contains('odo')) el.classList.add('odo');
  if (!prev || prev.length !== text.length || [...prev].some((c, i) => DIGITS.includes(c) !== DIGITS.includes(text[i]))) {
    el.innerHTML = [...text].map((c) => (DIGITS.includes(c)
      ? `<span><span class="col" style="transform:translateY(-${Number(c) * 1.25}em)">${[...DIGITS].map((d) => `<span>${d}</span>`).join('')}</span></span>`
      : `<span>${esc(c)}</span>`)).join('');
    el.setAttribute('aria-label', text);
    return;
  }
  const cols = el.children;
  [...text].forEach((c, i) => {
    if (DIGITS.includes(c)) cols[i].firstElementChild.style.transform = `translateY(-${Number(c) * 1.25}em)`;
    else cols[i].textContent = c;
  });
  el.setAttribute('aria-label', text);
}

export { icon, esc, usd };
