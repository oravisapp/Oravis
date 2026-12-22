// Coming-soon desks: /dark-pool, /zero-loss and /privacy. Each page explains the planned mechanics honestly, shows
// live context from the running data engine and links to Feeds for launch news. Nothing here pretends to be live.
import { $, esc, on, every } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub, me, setGhost } from '../core/store.js';
import { pageHead, stat, seg, setSeg, empty, skelRows } from '../core/ui.js';
import { openConnect, CHAIN } from '../core/wallet.js';
import { usd, usdFull, num, pct, cents, gwei, shortAddr, mult } from '../core/format.js';
import { mimg } from '../core/blocks.js';
import { routePath } from '../core/router.js';

const DESKS = {
  '/dark-pool': {
    key: 'dp',
    icon: 'moon',
    title: 'Dark Pool',
    kicker: 'Sealed-bid outcome book',
    desc: 'A sealed-bid book for outcome markets. Orders are committed as hashes, collected in short batches and revealed together, so nobody sees size or price before a batch clears.',
    steps: [
      ['lock', 'Commit', 'You sign a commitment: a hash of market, side, size, limit price and a random salt. The book only ever sees the hash.'],
      ['clock', 'Batch', 'Commitments collect for a fixed window. Nobody, including makers and other traders, can read an order inside the window.'],
      ['eye', 'Reveal', 'When the window closes, each trader reveals the order behind their hash. A reveal that does not match its hash is void.'],
      ['scale', 'Clear', 'Each market clears at one uniform price where revealed demand meets supply. Unfilled size is released back to you.'],
    ],
    status: [['Mechanism', 'Commit, batch, reveal, uniform clear'], ['Contracts on Robinhood Chain', 'Not deployed'], ['Batch window and fees', 'To be published'], ['Launch date', 'Not announced']],
    live: [['/markets', 'markets', 'Markets', 'Live public outcome books'], ['/arbitrage', 'scale', 'Arbitrage', 'Dutch-book scanner'], ['/makers', 'bank', 'Maker Arena', 'Competing quote engines']],
  },
  '/zero-loss': {
    key: 'zl',
    icon: 'shieldCheck',
    title: 'Zero-Loss Parlays',
    kicker: 'Principal-protected jackpots',
    desc: 'Principal-protected parlays. Your deposit earns yield, only that yield buys a parlay ticket, and the principal comes back at the end of the term whether the parlay hits or not.',
    steps: [
      ['vault', 'Deposit', 'Principal goes into a vault on Robinhood Chain for a fixed term. You can see the term before you sign.'],
      ['percent', 'Earn', 'The vault earns yield on the principal over the term. The yield source and rate will be published before launch.'],
      ['layers', 'Ticket', 'Only the yield is spent. It buys an N-leg parlay priced at the live asks of liquid, uncorrelated books.'],
      ['shieldCheck', 'Return', 'At the end of the term your principal is returned. If every leg wins, the parlay payout is added on top.'],
    ],
    status: [['Parlay pricing', 'Live today (preview below)'], ['Vault contract', 'Not deployed'], ['Yield source and rate', 'To be published'], ['Launch date', 'Not announced']],
    live: [['/makers', 'bank', 'Maker Arena', 'Live parlay quotes'], ['/markets', 'markets', 'Markets', 'Live public outcome books'], ['/vault', 'vault', 'Vault', 'Liquidity vault plans']],
  },
  '/privacy': {
    key: 'pv',
    icon: 'eyeOff',
    title: 'Privacy',
    kicker: 'Shielded balances & Ghost mode',
    desc: 'Two layers of privacy. Ghost mode hides balances and PnL on your screen and works today. Shielded balances, planned for Robinhood Chain, will keep amounts private on-chain too.',
    steps: [
      ['lock', 'Shield', 'Deposit ETH into a shielded pool contract on Robinhood Chain. Your public address shows the deposit, not what happens next.'],
      ['key', 'Prove', 'Trade and transfer inside the pool with zero-knowledge proofs, so amounts and links between your addresses stay private.'],
      ['wallet', 'Unshield', 'Withdraw to any address you choose, whenever you choose.'],
      ['eye', 'Disclose', 'Optional viewing keys let you prove a balance or history to someone you pick, and nobody else.'],
    ],
    status: [['Ghost mode', 'Live on every page'], ['Shielded pool contract', 'Not deployed'], ['Proof system and audits', 'To be published'], ['Launch date', 'Not announced']],
    live: [['/portfolio', 'portfolio', 'Portfolio', 'Try Ghost mode on real balances'], ['/profile', 'user', 'My Profile', 'Wallet activity'], ['/precompiles', 'cpu', 'Chain Studio', 'Read what is public on-chain']],
  },
};

export const title = () => (DESKS[routePath().replace(/\/+$/, '')] || DESKS['/dark-pool']).title;

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export default async function render(root, { path, isCurrent }) {
  const D = DESKS[path] || DESKS['/dark-pool'];
  const k = D.key;
  const stops = [];
  const offs = [];

  root.innerHTML = `<div class="page pc-page sn-page sn-${k}">
    ${pageHead({
      icon: D.icon,
      title: D.title,
      desc: esc(D.desc),
      actions: `<span class="tag warn">${icon('clock')} Coming soon</span><a class="btn sm acc" href="/feed">${icon('feed')} Notify me</a>`,
      below: `<div class="pc-below">
        <span class="pc-chip">${icon('info')}<b>${esc(D.kicker)}</b></span>
        <span class="pc-chip">Status<b class="warn">Not live</b></span>
        <a class="pc-chip" id="soonChain" href="${CHAIN.explorer}" target="_blank" rel="noopener"><span class="dot"></span>Robinhood Chain ${CHAIN.id}</a>
      </div>`,
      stats: statsHTML(),
    })}

    <div class="soon-grid">
      <div class="soon-main">
        <section class="card">
          <div class="ch"><span class="pc-ic acc">${icon('layers')}</span><div class="grow"><h3>${k === 'pv' ? 'Shielded balances: how they will work' : 'How it will work'}</h3><div class="hint">Planned mechanics. Parameters are published before anything opens.</div></div><span class="tag">Planned</span></div>
          <div class="soon-steps">${D.steps.map(([ic, h, t], i) => `<div class="soon-step"><div class="soon-sh"><span class="soon-n">${String(i + 1).padStart(2, '0')}</span><span class="pc-ic">${icon(ic)}</span></div><b>${esc(h)}</b><p>${esc(t)}</p></div>`).join('')}</div>
          ${k === 'zl' ? `<div class="soon-note">${icon('alert')}<div>Principal protection depends on the yield source and on contract safety. It is not a bank deposit or an insured product. Full terms, including what happens if the yield source fails, will be published before deposits open.</div></div>` : ''}
        </section>
        <div id="soonLive">${skelRows(6)}</div>
      </div>

      <aside class="soon-side">
        <section class="card soon-cta">
          <div class="soon-cta-in">
            <span class="soon-glow">${icon(D.icon)}</span>
            <div><b>${esc(D.title)} is coming soon</b><p>Launch news is posted in Feeds by verified wallets. Follow along there and you will see it first.</p></div>
          </div>
          <a class="btn acc block" href="/feed">${icon('feed')} Notify me in Feeds</a>
          ${k !== 'pv' ? `<a class="btn block" href="/vote">${icon('vote')} $ORVS holders: vote on what ships first</a>` : ''}
        </section>
        <section class="card">
          <div class="ch"><span class="pc-ic">${icon('list')}</span><div class="grow"><h3>Launch status</h3></div></div>
          <div class="soon-status">${D.status.map(([a, b]) => `<div class="kv"><span>${esc(a)}</span><span class="${/^Live/.test(b) ? 'up' : /Not|To be/.test(b) ? 'warn' : ''}">${esc(b)}</span></div>`).join('')}</div>
        </section>
        <section class="card">
          <div class="ch"><span class="pc-ic">${icon('bolt')}</span><div class="grow"><h3>Live today</h3><div class="hint">Desks you can use right now</div></div></div>
          <div class="soon-links">${D.live.map(([href, ic, t, d]) => `<a class="soon-link" href="${href}"><span class="pc-ic">${icon(ic)}</span><span class="grow"><b>${esc(t)}</b><span>${esc(d)}</span></span>${icon('chevR')}</a>`).join('')}</div>
        </section>
      </aside>
    </div>
  </div>`;

  const live = $('#soonLive', root);

  function statsHTML(extra = {}) {
    const b = state.live?.books || {};
    const c = state.live?.chain || {};
    if (k === 'dp') {
      return [
        stat('Public book liquidity', b.liquidity ? usd(b.liquidity) : '—', 'Polymarket books, live', { dot: true }),
        stat('24h volume', b.vol24 ? usd(b.vol24) : '—', `${num(b.books)} books tracked`),
        stat('Robinhood Chain', c.block ? `#${num(c.block)}` : '—', c.gasGwei ? gwei(c.gasGwei) : 'head block'),
        stat('Dark pool', '<span class="warn">Soon</span>', 'sealed batches not live'),
      ].join('');
    }
    if (k === 'zl') {
      const p = extra.parlay;
      return [
        stat(`Live ${p?.n || 3}-leg parlay`, p ? mult(p.multiplier) : '—', 'priced at live asks', { dot: true }),
        stat('Implied odds', p ? pct(1 / p.multiplier, 1) : '—', p ? `fair ${mult(p.fairMultiplier)} at mids` : 'all legs win'),
        stat('24h volume', b.vol24 ? usd(b.vol24) : '—', `${num(b.boards)} live boards`),
        stat('Zero-Loss vault', '<span class="warn">Soon</span>', 'deposits not open'),
      ].join('');
    }
    const addr = me();
    return [
      stat('Ghost mode', state.ghost ? '<span class="up">On</span>' : 'Off', 'header eye toggle', { dot: !!state.ghost }),
      stat('Wallet', addr ? `<span class="priv">${esc(shortAddr(addr))}</span>` : '—', addr ? 'connected' : 'not connected'),
      stat('Shielded pool', '<span class="warn">Soon</span>', 'contract not deployed'),
      stat('Robinhood Chain', c.block ? `#${num(c.block)}` : '—', `chain id ${CHAIN.id}`),
    ].join('');
  }
  let statExtra = {};
  const paintStats = () => { const g = $('.statgrid', root); if (g) g.innerHTML = statsHTML(statExtra); };

  offs.push(sub('tick', () => { if (isCurrent()) paintStats(); }));

  // ---------------- Dark Pool: reference books + local sealed-bid preview ----------------
  if (k === 'dp') {
    let books = [];
    let sel = 0;
    let side = 0;
    const loadBooks = async () => {
      try {
        const r = await api('boards?limit=8&sort=vol24&type=binary');
        if (!isCurrent()) return;
        books = (r.boards || []).map((b) => ({ b, m: b.markets?.[0] })).filter((x) => x.m && x.m.bestBid !== undefined && x.m.bestAsk !== undefined).slice(0, 6);
        if (!$('#dpBooks', root)) paintDP(); else paintBooks();
      } catch (e) {
        if (!$('#dpBooks', root)) live.innerHTML = `<section class="card">${empty(`Live books are unavailable right now: ${esc(e.message)}`, 'alert')}</section>`;
      }
    };
    const mid = (m) => (m.bestBid + m.bestAsk) / 2;
    function paintDP() {
      if (!books.length) { live.innerHTML = `<section class="card">${empty('No live binary books right now.', 'markets')}</section>`; return; }
      const m = books[sel].m;
      live.innerHTML = `<div class="grid soon-two">
        <section class="card">
          <div class="ch"><span class="pc-ic v">${icon('lock')}</span><div class="grow"><h3>Seal a bid</h3><div class="hint">Local preview · nothing leaves your browser</div></div></div>
          <form class="dp-form cb" id="dpForm" autocomplete="off">
            <label class="lbl">Market</label>
            <select class="select" id="dpMkt">${books.map((x, i) => `<option value="${i}" ${i === sel ? 'selected' : ''}>${esc(x.b.title)}</option>`).join('')}</select>
            <div class="dp-row">
              <div><label class="lbl">Side</label>${seg([[0, m.outcomes?.[0] || 'Yes'], [1, m.outcomes?.[1] || 'No']], side, 'data-side')}</div>
              <div><label class="lbl">Size (USD)</label><input class="input mono" id="dpSize" inputmode="decimal" placeholder="250"></div>
              <div><label class="lbl">Limit (¢)</label><input class="input mono" id="dpLim" inputmode="decimal" value="${(side ? 1 - mid(m) : mid(m)) * 100 >= 0 ? ((side ? 1 - mid(m) : mid(m)) * 100).toFixed(1) : ''}"></div>
            </div>
            <button class="btn block" type="submit">${icon('lock')} Seal commitment</button>
          </form>
          <div id="dpOut" class="dp-out">${empty('Seal a bid to see exactly what the book would and would not see.', 'lock')}</div>
        </section>
        <section class="card">
          <div class="ch"><span class="pc-ic">${icon('markets')}</span><div class="grow"><h3>Reference books</h3><div class="hint">Public top of book a batch could reference · top 24h volume</div></div></div>
          <div id="dpBooks"></div>
        </section>
      </div>`;
      paintBooks();
    }
    function paintBooks() {
      const el = $('#dpBooks', root);
      if (!el) return;
      el.innerHTML = `<div class="dp-books">${books.map((x, i) => `<button type="button" class="dp-book ${i === sel ? 'on' : ''}" data-book="${i}">
        ${mimg(x.b.image, 'sm')}
        <span class="grow"><span class="ellipsis">${esc(x.b.title)}</span><span class="sub mono">${esc(x.b.league || x.b.category || '')} · ${usd(x.b.vol24)} 24h</span></span>
        <span class="dp-q"><span class="up">${cents(x.m.bestBid)}</span><span class="dim">/</span><span class="down">${cents(x.m.bestAsk)}</span></span>
      </button>`).join('')}</div>
      <div class="pc-below dp-src"><span class="sub">Bid / ask from Polymarket public order books, refreshed every 30s.</span></div>`;
    }
    async function seal() {
      const x = books[sel];
      if (!x) return;
      const size = Number($('#dpSize', root).value || 0);
      const lim = Number($('#dpLim', root).value || 0);
      const out = $('#dpOut', root);
      if (!(size > 0) || !(lim > 0 && lim < 100)) { out.innerHTML = `<div class="soon-note">${icon('alert')}<div>Enter a size above 0 and a limit between 0 and 100¢.</div></div>`; return; }
      if (!crypto?.subtle) { out.innerHTML = `<div class="soon-note">${icon('alert')}<div>This browser does not expose Web Crypto here, so the preview cannot hash.</div></div>`; return; }
      const saltB = crypto.getRandomValues(new Uint8Array(16));
      const salt = `0x${hex(saltB)}`;
      const outcome = x.m.outcomes?.[side] || (side ? 'No' : 'Yes');
      const order = { market: x.m.id, side: outcome, sizeUsd: size, limit: lim / 100, salt };
      const digest = `0x${hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(order))))}`;
      if (!isCurrent()) return;
      const ref = side ? x.m.bestBid !== undefined ? 1 - x.m.bestBid : null : x.m.bestAsk;
      out.innerHTML = `<div class="dp-seal">
        <div class="lbl">Commitment (SHA-256 preview)</div>
        <code class="dp-hash">${esc(digest)}</code>
        <div class="dp-vis">
          <div class="box"><div class="lbl up">${icon('eye')} Public during the batch</div><div class="kv"><span>Commitment</span><span>${esc(shortAddr(digest, 6))}</span></div><div class="kv"><span>Signer</span><span>your address</span></div><div class="kv"><span>Time</span><span>${esc(`${new Date().toISOString().slice(11, 19)} UTC`)}</span></div></div>
          <div class="box"><div class="lbl warn">${icon('eyeOff')} Hidden until reveal</div><div class="kv"><span>Market</span><span class="ellipsis">${esc(x.b.title)}</span></div><div class="kv"><span>Side · size</span><span>${esc(outcome)} · ${usdFull(size)}</span></div><div class="kv"><span>Limit</span><span>${lim.toFixed(1)}¢${ref ? ` <span class="dim">vs ask ${cents(ref)}</span>` : ''}</span></div><div class="kv"><span>Salt</span><span>${esc(shortAddr(salt, 6))}</span></div></div>
        </div>
        <p class="sub">Revealing means publishing the order and salt; anyone can re-hash them and check they match the commitment. The live version is planned to use the hash and signature scheme of the deployed contract.</p>
      </div>`;
    }
    offs.push(
      on(root, 'click', '[data-book]', (e, el) => { sel = Number(el.dataset.book); paintDP(); }),
      on(root, 'change', '#dpMkt', (e, el) => { sel = Number(el.value); paintDP(); }),
      on(root, 'click', '[data-side]', (e, el) => {
        side = Number(el.dataset.side);
        setSeg(root, 'data-side', side);
        const m = books[sel]?.m;
        if (m) $('#dpLim', root).value = ((side ? 1 - mid(m) : mid(m)) * 100).toFixed(1);
      }),
      on(root, 'submit', '#dpForm', (e) => { e.preventDefault(); seal(); }),
    );
    stops.push(every(30000, loadBooks));
  }

  // ---------------- Zero-Loss: live parlay + yield calculator ----------------
  if (k === 'zl') {
    let n = 3;
    let parlay = null;
    let err = '';
    const load = async () => {
      try {
        const r = await api(`parlay?n=${n}`);
        if (!isCurrent()) return;
        parlay = r?.legs?.length ? r : null;
        err = parlay ? '' : 'No parlay could be built from the live books right now.';
      } catch (e) { err = e.message; }
      statExtra = { parlay };
      paintStats();
      paintZL();
    };
    live.innerHTML = `<div class="grid soon-two">
      <section class="card">
        <div class="ch"><span class="pc-ic acc">${icon('layers')}</span><div class="grow"><h3>Live jackpot preview</h3><div class="hint">What the yield would buy, priced now</div></div>${seg([[2, '2'], [3, '3'], [4, '4'], [5, '5']], n, 'data-n')}</div>
        <div id="zlTicket">${skelRows(4)}</div>
      </section>
      <section class="card">
        <div class="ch"><span class="pc-ic">${icon('percent')}</span><div class="grow"><h3>Yield calculator</h3><div class="hint">Your own assumptions · Oravis publishes no rate yet</div></div></div>
        <form class="cb zl-calc" id="zlCalc" autocomplete="off">
          <div><label class="lbl">Principal (USD)</label><input class="input mono" id="zlP" inputmode="decimal" placeholder="1000"></div>
          <div><label class="lbl">APY assumption (%)</label><input class="input mono" id="zlA" inputmode="decimal" placeholder="your estimate"></div>
          <div><label class="lbl">Term (days)</label><input class="input mono" id="zlD" inputmode="numeric" placeholder="30"></div>
        </form>
        <div id="zlRes" class="zl-res"></div>
      </section>
    </div>`;
    function paintZL() {
      const el = $('#zlTicket', root);
      if (!el) return;
      if (!parlay) { el.innerHTML = empty(esc(err || 'Loading…'), 'layers'); calc(); return; }
      el.innerHTML = `<div class="zl-legs">${parlay.legs.map((l, i) => `<a class="zl-leg" href="/markets/${encodeURIComponent(l.boardId)}">
          <span class="soon-n">${i + 1}</span>${mimg(l.image, 'sm')}
          <span class="grow"><span class="ellipsis">${esc(l.title)}</span><span class="sub mono">${esc(l.league || l.category || '')}</span></span>
          <span class="tag ${l.side === 0 ? 'acc' : ''}">${esc(l.sideLabel)}</span>
          <span class="mono zl-ask">${cents(l.ask)}</span>
        </a>`).join('')}</div>
        <div class="zl-sum">
          <div><span class="lbl">Payout</span><b class="up">${mult(parlay.multiplier)}</b></div>
          <div><span class="lbl">Implied odds</span><b>${pct(1 / parlay.multiplier, 1)}</b></div>
          <div><span class="lbl">Fair at mids</span><b>${mult(parlay.fairMultiplier)}</b></div>
        </div>
        <div class="pc-below dp-src"><span class="sub">Legs picked by the auto-parlay engine from liquid, uncorrelated public books (Polymarket). Prices move; refreshed every 30s.</span></div>`;
      calc();
    }
    function calc() {
      const el = $('#zlRes', root);
      if (!el) return;
      const P = Number($('#zlP', root)?.value || 0);
      const A = $('#zlA', root)?.value.trim();
      const days = Number($('#zlD', root)?.value || 0);
      const apy = A === '' ? null : Number(A);
      const ok = P > 0 && apy !== null && apy >= 0 && apy < 1000 && days > 0 && days <= 3650;
      const y = ok ? (P * (apy / 100) * days) / 365 : null;
      const win = y !== null && parlay ? y * parlay.multiplier : null;
      el.innerHTML = `<div class="zl-out">
        <div class="kv"><span>Yield spent on the ticket</span><span>${y !== null ? usdFull(y) : '—'}</span></div>
        <div class="kv"><span>Principal returned</span><span>${P > 0 ? usdFull(P) : '—'}</span></div>
        <div class="kv"><span>If every leg wins</span><span class="up">${win !== null ? `+${usdFull(win)}` : '—'}</span></div>
        <div class="kv"><span>If any leg loses</span><span>${P > 0 ? `${usdFull(P)} back, yield spent` : '—'}</span></div>
      </div>
      ${ok ? `<p class="sub zl-fine">${usdFull(P)} at ${apy}% for ${days} days, ticket at the live ${mult(parlay?.multiplier)} price. Illustration only, before any fees.</p>` : `<p class="sub zl-fine">Fill in all three fields. The APY is your own assumption and is left blank on purpose.</p>`}`;
    }
    offs.push(
      on(root, 'click', '[data-n]', (e, el) => { n = Number(el.dataset.n); setSeg(root, 'data-n', n); $('#zlTicket', root).innerHTML = skelRows(4); load(); }),
      on(root, 'input', '#zlCalc input', () => calc()),
      on(root, 'submit', '#zlCalc', (e) => e.preventDefault()),
    );
    stops.push(every(30000, load));
  }

  // ---------------- Privacy: working Ghost mode + what each layer hides ----------------
  if (k === 'pv') {
    let wallet = null;
    let werr = '';
    const loadWallet = async () => {
      const a = me();
      if (!a) { wallet = null; paintPV(); return; }
      try {
        const r = await api(`chain/wallet/${a}`);
        if (!isCurrent()) return;
        wallet = r;
        werr = '';
      } catch (e) { werr = e.message; }
      paintPV();
    };
    function paintPV() {
      const a = me();
      const px = state.live?.perps?.ETH?.px;
      const bal = wallet ? Number(wallet.balanceEth ?? NaN) : NaN;
      live.innerHTML = `<div class="grid soon-two">
        <section class="card pv-ghost ${state.ghost ? 'on' : ''}">
          <div class="ch"><span class="pc-ic ${state.ghost ? 'acc' : ''}">${icon(state.ghost ? 'eyeOff' : 'eye')}</span><div class="grow"><h3>Ghost mode</h3><div class="hint">Live today · stored on this device only</div></div><span class="tag acc">Live</span></div>
          <div class="cb">
            <button type="button" class="pv-toggle ${state.ghost ? 'on' : ''}" data-act="ghost" aria-pressed="${state.ghost ? 'true' : 'false'}">
              <span class="pv-knob"></span><span>${state.ghost ? 'Ghost mode is on' : 'Ghost mode is off'}</span>
            </button>
            <p class="sub">Same switch as the eye icon in the header. Balances, position sizes and PnL are blurred across Oravis; hover to peek.</p>
            ${a ? `<div class="pv-demo">
                <div class="kv"><span>Wallet</span><span class="priv">${esc(shortAddr(a, 6))}</span></div>
                <div class="kv"><span>ETH on Robinhood Chain</span><span class="priv">${Number.isFinite(bal) ? `${bal.toFixed(bal < 1 ? 5 : 4)} ETH` : werr ? '—' : '…'}</span></div>
                <div class="kv"><span>USD value</span><span class="priv">${Number.isFinite(bal) && px ? usdFull(bal * px) : '—'}</span></div>
                <div class="kv"><span>Transactions sent</span><span class="priv">${wallet?.txCount !== undefined ? num(wallet.txCount) : '—'}</span></div>
              </div>`
            : `<div class="pv-demo empty-demo"><p class="sub">Connect a wallet to watch your own Robinhood Chain balance blur when Ghost mode is on.</p><button type="button" class="btn sm acc" data-act="connect">${icon('wallet')} Connect wallet</button></div>`}
          </div>
        </section>
        <section class="card">
          <div class="ch"><span class="pc-ic">${icon('shield')}</span><div class="grow"><h3>What each layer hides</h3><div class="hint">Ghost mode is on-screen only; shielding is on-chain</div></div></div>
          <div class="tbl-wrap"><table class="tbl pv-tbl"><thead><tr><th></th><th>Ghost mode <span class="tag acc">Live</span></th><th>Shielded <span class="tag warn">Soon</span></th></tr></thead><tbody>
            <tr><td>People looking at your screen</td><td class="up">Hidden</td><td class="up">Hidden</td></tr>
            <tr><td>Balances on block explorers</td><td class="muted">Visible</td><td class="up">Hidden</td></tr>
            <tr><td>Links between your addresses</td><td class="muted">Visible</td><td class="up">Hidden</td></tr>
            <tr><td>Where the setting lives</td><td>This browser</td><td>Pool contract</td></tr>
            <tr><td>Cost</td><td>Free</td><td>Network gas</td></tr>
          </tbody></table></div>
          <div class="pc-below dp-src"><span class="sub">Ghost mode changes what this app displays. It does not change any on-chain data.</span></div>
        </section>
      </div>`;
    }
    offs.push(
      on(root, 'click', '[data-act="ghost"]', () => setGhost(!state.ghost)),
      on(root, 'click', '[data-act="connect"]', () => openConnect()),
      sub('ghost', () => { if (isCurrent()) { paintPV(); paintStats(); } }),
      sub('wallet', () => { if (isCurrent()) { loadWallet(); paintStats(); } }),
      sub('session', () => { if (isCurrent()) { loadWallet(); paintStats(); } }),
    );
    paintPV();
    stops.push(every(60000, loadWallet));
  }

  return () => {
    stops.forEach((s) => s());
    offs.forEach((o) => o());
  };
}
