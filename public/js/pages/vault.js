// Vault: liquidity vault desk. Deposits are "Coming soon" (no contract yet). The page shows the live
// market-making context the vault would work with: the quotable book roster (spread, depth), aggregate
// book liquidity and 24h volume from the SSE tick, and the planned strategy.
import { $, esc, on, every } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub, me } from '../core/store.js';
import { pageHead, stat, seg, setSeg, empty, skelRows } from '../core/ui.js';
import { openConnect, CHAIN } from '../core/wallet.js';
import { usd, cents, num, ago, gwei, pct, shortAddr } from '../core/format.js';
import { mimg } from '../core/blocks.js';

export const title = 'Liquidity Vault';

const MAX_SPREAD = 0.02; // books wider than 2¢ are skipped by the planned strategy

const STRATEGY = [
  ['crosshair', 'Quote both sides around the live mid', 'The vault would rest bids and asks a tick or two around each book\'s mid price, sized against the depth that already sits within 2¢ of the mid.'],
  ['filter', 'Only deep, two-sided books', 'Books with an empty side or a spread wider than 2¢ are skipped. The roster on this page applies that rule to the live books right now.'],
  ['layers', 'Inventory limits per book', 'Exposure per outcome would be capped so that no single resolution dominates the vault. Exact limits ship with the contract, not before.'],
  ['alert', 'Losses are possible', 'Market making earns the spread but carries inventory risk when books move or resolve. This vault is not principal-protected; the protected design lives on the Zero-Loss desk.'],
  ['lock', 'Contract first, deposits second', 'No address accepts funds today. The vault contract, share accounting and withdrawal terms will be published and linked here before deposits open.'],
  ['globe', 'Honest data sources', 'Book prices and depth come from Polymarket public order books, polled by the Oravis server and streamed to this page.'],
];

const statusOf = (r) => (r.bid == null || r.ask == null ? 'one' : r.spread > MAX_SPREAD + 1e-9 ? 'wide' : 'ok');
const STATUS_TAG = { ok: '<span class="tag acc">Quotable</span>', wide: '<span class="tag warn">Wide</span>', one: '<span class="tag no">One-sided</span>' };

function median(a) {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export default async function render(root, { isCurrent }) {
  let roster = null;
  let rosterErr = '';
  let rosterAt = 0;
  let tab = 'overview';
  let sort = 'vol';
  let side = 'deposit';

  root.innerHTML = `<div class="page pc-page vlt">
    ${pageHead({
      icon: 'vault',
      title: 'Liquidity Vault',
      tabs: `<span id="vltTabs">${seg([['overview', 'Overview'], ['books', 'Books', '—'], ['strategy', 'Strategy']], tab)}</span>`,
      actions: `<span class="tag warn">${icon('clock')} Deposits soon</span><button class="icon-btn" type="button" data-act="refresh" aria-label="Refresh">${icon('refresh')}</button><a class="btn sm" href="/zero-loss">Zero-Loss ${icon('arrowR')}</a>`,
      below: `<div class="pc-below">
        <span class="pc-chip">${icon('vault')}Vault contract<b class="warn">Not deployed</b></span>
        <span class="pc-chip">${icon('globe')}Quotes<b>Polymarket books</b></span>
        <span class="sp"></span>
        <span class="pc-chip" id="vltFeed"><span class="dot"></span>Books —</span>
      </div>`,
      stats: statsHTML(),
    })}
    <div class="main-side">
      <div class="stack" id="vltMain"></div>
      <div class="side-sticky">
        <div class="card vlt-console">
          <div class="ch"><span class="dot ${''}"></span><h3 class="grow">Onchain Execution</h3><span class="mono sub">1 share = <span class="warn">n/a</span></span></div>
          <div class="cb col gap12" id="vltConsole"></div>
        </div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('activity')}</span><div class="grow"><h3>Live feeds</h3><div class="hint">What the vault would read, streamed every 2s</div></div></div>
          <div class="cb" id="vltFeeds"></div>
        </div>
      </div>
    </div>
  </div>`;

  /* ---------------- derived roster metrics ---------------- */
  function metrics() {
    if (!roster) return null;
    const two = roster.filter((r) => r.bid != null && r.ask != null);
    const ok = roster.filter((r) => statusOf(r) === 'ok');
    const bidD = roster.reduce((s, r) => s + (r.bidDepth || 0), 0);
    const askD = roster.reduce((s, r) => s + (r.askDepth || 0), 0);
    const vol = roster.reduce((s, r) => s + (r.vol24 || 0), 0);
    const levels = roster.reduce((s, r) => s + (r.levels || 0), 0);
    return { n: roster.length, two: two.length, ok: ok.length, med: median(two.map((r) => r.spread)), bidD, askD, depth: bidD + askD, vol, levels, top: [...roster].sort((a, b) => b.vol24 - a.vol24)[0] };
  }

  function statsHTML() {
    const b = state.live?.books || {};
    return stat('Live book liquidity', usd(b.liquidity), `${num(b.boards)} boards · ${num(b.books)} books`, { dot: true })
      + stat('24h volume', usd(b.vol24), 'Across every tracked book')
      + stat('Open interest', usd(b.openInterest), `${num(b.leagues)} leagues · ${Object.keys(b.byCategory || {}).length} categories`)
      + stat('Vault TVL', 'Coming soon', 'No contract · no deposits', { cls: 'warn' });
  }

  /* ---------------- main panels ---------------- */
  function telemetryHTML() {
    const m = metrics();
    if (!m) return `<div class="card"><div class="ch"><span class="dot"></span><span class="lbl">Market-making telemetry</span></div>${rosterErr ? empty(esc(rosterErr), 'alert') : skelRows(4, 26)}</div>`;
    const bidShare = m.depth ? m.bidD / m.depth : 0.5;
    return `<div class="card">
      <div class="ch"><span class="dot"></span><span class="lbl">Market-making telemetry</span><span class="sp"></span><span class="pc-chip sm">${num(m.n)} books · ${num(m.levels)} levels</span></div>
      <div class="pc-cells">
        <div><div class="row"><span class="lbl">Median spread</span><span class="sp"></span><b>${m.two} two-sided</b></div><span class="val lg">${m.med == null ? '—' : cents(m.med)}</span><div class="bar"><i style="width:${m.med == null ? 0 : Math.max(4, 100 - (m.med / 0.05) * 100).toFixed(0)}%"></i></div><span class="sub">Tighter is greener · ${cents(MAX_SPREAD, 0)} cap for quoting</span></div>
        <div><div class="row"><span class="lbl">Depth within ±2¢</span><span class="sp"></span><b>${pct(bidShare)} bid</b></div><span class="val lg">${usd(m.depth)}</span><div class="bar split"><i style="width:${(bidShare * 100).toFixed(1)}%;background:var(--yes)"></i><i style="width:${((1 - bidShare) * 100).toFixed(1)}%;background:var(--no)"></i></div><span class="sub">Bids ${usd(m.bidD)} · asks ${usd(m.askD)}</span></div>
        <div><div class="row"><span class="lbl">Quotable books</span><span class="sp"></span><b>${pct(m.n ? m.ok / m.n : 0)}</b></div><span class="val lg">${num(m.ok)} <span class="dim">/ ${num(m.n)}</span></span><div class="bar"><i style="width:${m.n ? ((m.ok / m.n) * 100).toFixed(1) : 0}%"></i></div><span class="sub">Two-sided with spread ≤ ${cents(MAX_SPREAD, 0)}</span></div>
        <div><div class="row"><span class="lbl">Roster 24h volume</span><span class="sp"></span><b>${m.top ? esc(m.top.league || m.top.category || '') : ''}</b></div><span class="val lg">${usd(m.vol)}</span><div class="bar"><i style="width:${m.top && m.vol ? ((m.top.vol24 / m.vol) * 100).toFixed(1) : 0}%;background:var(--violet)"></i></div><span class="sub ellipsis">Top: ${m.top ? esc(m.top.title) : '—'}</span></div>
      </div>
    </div>`;
  }

  function strategyCardHTML() {
    return `<div class="card vlt-strat">
      <div class="cb col gap12">
        <div class="row"><span class="tag v">${icon('sparkle')} Planned strategy</span><span class="sp"></span><span class="sub mono">${roster ? `${num(metrics().ok)} books eligible now` : ''}</span></div>
        <h3 class="vlt-h">Two-sided quotes on the deepest live books</h3>
        <div class="box" style="padding:4px 12px">
          <div class="kv"><span>Edge source</span><span>Bid/ask spread</span></div>
          <div class="kv"><span>Universe</span><span>Top binary books by 24h volume</span></div>
          <div class="kv"><span>Skip rule</span><span>One-sided or &gt; ${cents(MAX_SPREAD, 0)} wide</span></div>
          <div class="kv"><span>Principal</span><span class="warn">At market risk</span></div>
        </div>
        <div class="row wrap gap4"><a class="btn acc sm" href="/makers">${icon('bank')} Maker Arena ${icon('arrowR')}</a><button class="btn sm" type="button" data-tabgo="strategy">Full strategy</button></div>
      </div>
    </div>`;
  }

  function sorted() {
    const list = [...(roster || [])];
    if (sort === 'spread') list.sort((a, b) => (a.spread ?? 9) - (b.spread ?? 9));
    else if (sort === 'depth') list.sort((a, b) => (b.bidDepth + b.askDepth) - (a.bidDepth + a.askDepth));
    else list.sort((a, b) => b.vol24 - a.vol24);
    return list;
  }

  function tableHTML(limit) {
    if (!roster) return rosterErr ? empty(esc(rosterErr), 'alert') : skelRows(6);
    if (!roster.length) return empty('No binary books are live right now. The roster refills as soon as the book poller sees liquid markets.', 'database');
    const list = sorted().slice(0, limit || 99);
    const maxD = Math.max(1, ...roster.map((r) => r.bidDepth + r.askDepth));
    return `<div class="tbl-wrap"><table class="tbl vlt-tbl">
      <thead><tr><th>Book</th><th class="r">Bid</th><th class="r">Ask</th><th class="r">Spread</th><th>Depth ±2¢ (bid · ask)</th><th class="r hide-s">Levels</th><th class="r">24h vol</th><th class="r">Status</th></tr></thead>
      <tbody>${list.map((r) => {
        const d = r.bidDepth + r.askDepth;
        const w = (d / maxD) * 100;
        const bs = d ? r.bidDepth / d : 0;
        return `<tr>
          <td><a class="row vlt-book" href="/markets/${encodeURIComponent(r.boardId)}">${mimg(r.image, 'sm')}<span class="col" style="gap:1px;min-width:0"><span class="ellipsis">${esc(r.title)}</span><span class="sub mono">${esc(r.league || r.category || '')}</span></span></a></td>
          <td class="r m up">${r.bid == null ? '<span class="dim">—</span>' : cents(r.bid)}</td>
          <td class="r m down">${r.ask == null ? '<span class="dim">—</span>' : cents(r.ask)}</td>
          <td class="r m">${r.spread == null ? '<span class="dim">—</span>' : cents(r.spread)}</td>
          <td><div class="vlt-depth"><div class="bar split" style="width:${Math.max(6, w).toFixed(1)}%"><i style="width:${(bs * 100).toFixed(1)}%;background:var(--yes)"></i><i style="width:${((1 - bs) * 100).toFixed(1)}%;background:var(--no)"></i></div><span class="mono sub">${usd(r.bidDepth, 1)} · ${usd(r.askDepth, 1)}</span></div></td>
          <td class="r m hide-s">${num(r.levels)}</td>
          <td class="r m">${usd(r.vol24)}</td>
          <td class="r">${STATUS_TAG[statusOf(r)]}</td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
  }

  function booksCardHTML(limit) {
    return `<div class="card">
      <div class="ch"><span class="ic">${icon('table')}</span><div class="grow"><h3>Books the vault would quote</h3><div class="hint">Top binary books by 24h volume · live top of book and depth within 2¢ of mid</div></div>
        <span id="vltSort" class="hide-s">${seg([['vol', 'Volume'], ['spread', 'Spread'], ['depth', 'Depth']], sort, 'data-sort')}</span></div>
      <div id="vltTable">${tableHTML(limit)}</div>
      <div class="cf"><span class="sub">${rosterAt ? `Updated ${ago(rosterAt)} · refreshes every 20s` : 'Loading live books…'}</span><span class="sp"></span>${limit && roster && roster.length > limit ? `<button class="btn sm" type="button" data-tabgo="books">All ${num(roster.length)} books ${icon('arrowR')}</button>` : '<a class="btn sm ghost" href="/markets">Markets ' + icon('arrowR') + '</a>'}</div>
    </div>`;
  }

  function categoryHTML() {
    const bc = state.live?.books?.byCategory || {};
    const rows = Object.entries(bc).sort((a, b) => b[1] - a[1]);
    const total = rows.reduce((s, [, v]) => s + v, 0);
    return `<div class="card">
      <div class="ch"><span class="ic">${icon('grid')}</span><div class="grow"><h3>Board mix by category</h3><div class="hint">Where live liquidity sits right now</div></div><span class="pc-chip sm">${num(total)} boards</span></div>
      <div class="cb col" style="gap:10px">${rows.length ? rows.map(([k, v]) => `<div class="vlt-cat"><span>${esc(k)}</span><div class="bar"><i style="width:${total ? ((v / total) * 100).toFixed(1) : 0}%"></i></div><span class="mono">${num(v)}</span><span class="mono dim">${pct(total ? v / total : 0)}</span></div>`).join('') : empty('Waiting for the first book snapshot.')}</div>
    </div>`;
  }

  function ledgerHTML() {
    const b = state.live?.books || {};
    return `<div class="card">
      <div class="ch"><span class="ic">${icon('book')}</span><div class="grow"><h3>Vault ledger</h3><div class="hint">Deposits, quotes and fills will be listed here</div></div><span class="tag warn">Not live</span></div>
      <div class="cb col gap12">
        <div class="notice">${icon('info')}<div>The vault has no contract yet, so there are no deposits, quotes or fills to show. Nothing here is simulated. Until launch, the live roster on the left is the exact universe it would start from.</div></div>
        <div class="row wrap gap4"><a class="btn sm" href="/makers">${icon('bank')} Maker Arena</a><a class="btn sm" href="/arbitrage">${icon('scale')} Arbitrage desk</a><a class="btn sm" href="/feed">${icon('feed')} Launch updates</a></div>
        <span class="sub mono">Book feed v${num(b.version)} · ${b.at ? `updated ${ago(b.at)}` : 'waiting'}</span>
      </div>
    </div>`;
  }

  function strategyHTML() {
    return `<div class="card">
      <div class="ch col" style="align-items:flex-start;gap:4px;padding:14px 16px"><span class="lbl">Planned strategy</span><h3 style="font-size:17px">How the vault would make markets</h3></div>
      <div class="cb"><div class="grid g2">${STRATEGY.map(([ic, h, t]) => `<div class="box vlt-rule"><div class="row">${icon(ic)}<b>${esc(h)}</b></div><p>${esc(t)}</p></div>`).join('')}</div></div>
    </div>`;
  }

  function paintMain() {
    const el = $('#vltMain', root);
    if (!el) return;
    if (tab === 'books') el.innerHTML = booksCardHTML(0);
    else if (tab === 'strategy') el.innerHTML = `${strategyHTML()}<div class="grid vlt-row">${categoryHTML()}${ledgerHTML()}</div>`;
    else el.innerHTML = `<div class="grid vlt-top">${telemetryHTML()}${strategyCardHTML()}</div>${booksCardHTML(8)}<div class="grid vlt-row">${categoryHTML()}${ledgerHTML()}</div>`;
    const bt = $('#vltTabs [data-tab="books"] .ct', root);
    if (bt) bt.textContent = roster ? String(roster.length) : '—';
  }

  /* ---------------- sidebar ---------------- */
  function paintConsole() {
    const el = $('#vltConsole', root);
    if (!el) return;
    const addr = me();
    el.innerHTML = `
      <div class="seg stk-side">${[['deposit', 'Deposit'], ['withdraw', 'Withdraw']].map(([v, l]) => `<button type="button" data-side="${v}" class="${side === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="field">
        <label>${side === 'deposit' ? 'Deposit into the vault' : 'Withdraw vault shares'}<small>${addr ? `<span class="priv">${esc(shortAddr(addr))}</span>` : 'Wallet disconnected'}</small></label>
        <div class="pc-amt is-off"><span class="mono" style="padding-left:10px;font-size:16px">${side === 'deposit' ? '$' : '#'}</span><input class="input mono" type="text" placeholder="0" disabled aria-disabled="true"><span class="mono">${side === 'deposit' ? 'Asset TBA' : 'Shares'}</span></div>
      </div>
      <div class="pc-quick">${['$25', '$100', '$500', '$1,000'].map((q) => `<button class="btn sm" type="button" disabled>${q}</button>`).join('')}</div>
      <div>
        <div class="kv"><span>Vault contract</span><span class="warn">Not deployed</span></div>
        <div class="kv"><span>Share price</span><span class="dim">No shares minted</span></div>
        <div class="kv"><span>Deposit asset</span><span>Announced at launch</span></div>
        <div class="kv"><span>Network</span><span>${esc(CHAIN.name)} · ${CHAIN.id}</span></div>
        <div class="kv"><span>Network gas</span><span id="vltGas">${gwei(state.live?.chain?.gasGwei)}</span></div>
      </div>
      <button class="btn lg block pc-off" type="button" disabled>${icon('lock')} ${side === 'deposit' ? 'Deposits' : 'Withdrawals'} coming soon</button>
      ${addr ? '' : `<button class="btn white block" type="button" data-act="connect">${icon('wallet')} Connect Wallet</button>`}
      <p class="sub" style="margin:0">No vault contract exists yet, so nothing on this page accepts funds. APR and TVL appear only once they can be read on-chain.</p>`;
  }

  function paintFeeds(l = state.live) {
    const b = l?.books || {};
    const c = l?.chain || {};
    const f = $('#vltFeed', root);
    if (f) f.innerHTML = `<span class="dot ${b.ok === false ? 'off' : ''}"></span>Books v${num(b.version)}<b>${b.at ? ago(b.at) : '—'}</b>`;
    const g = $('#vltGas', root);
    if (g) g.textContent = gwei(c.gasGwei);
    const el = $('#vltFeeds', root);
    if (!el) return;
    el.innerHTML = `<div class="kv"><span>Outcome books</span><span>${b.ok === false ? '<span class="down">● </span>' : '<span class="up">● </span>'}${num(b.books)} books · ${b.at ? ago(b.at) : '—'}</span></div>
      <div class="kv"><span>Top book</span><span class="ellipsis" style="max-width:190px">${b.top ? `${esc(b.top.title)} ${cents(b.top.price)}` : '—'}</span></div>
      <div class="kv"><span>Robinhood Chain</span><span>${c.ok === false ? '<span class="down">● </span>' : '<span class="up">● </span>'}#${num(c.block)}</span></div>
      <div class="kv"><span>Roster</span><span>${rosterAt ? `${num(roster?.length)} books · ${ago(rosterAt)}` : '—'}</span></div>`;
  }

  /* ---------------- data ---------------- */
  async function loadRoster() {
    try {
      const r = await api('makers/roster');
      if (!isCurrent()) return;
      roster = r.roster || [];
      rosterErr = '';
      rosterAt = Date.now();
    } catch (e) {
      if (!isCurrent()) return;
      rosterErr = `Could not load the book roster: ${e.message}`;
    }
    paintMain();
    paintFeeds();
  }

  paintMain();
  paintConsole();
  paintFeeds();

  const offs = [
    on(root, 'click', '#vltTabs [data-tab]', (e, b) => { tab = b.dataset.tab; setSeg($('#vltTabs', root), 'data-tab', tab); paintMain(); }),
    on(root, 'click', '[data-tabgo]', (e, b) => { tab = b.dataset.tabgo; setSeg($('#vltTabs', root), 'data-tab', tab); paintMain(); window.scrollTo({ top: 0, behavior: 'smooth' }); }),
    on(root, 'click', '[data-sort]', (e, b) => { sort = b.dataset.sort; setSeg(root, 'data-sort', sort); const t = $('#vltTable', root); if (t) t.innerHTML = tableHTML(tab === 'books' ? 0 : 8); }),
    on(root, 'click', '[data-side]', (e, b) => { side = b.dataset.side; paintConsole(); }),
    on(root, 'click', '[data-act="connect"]', () => openConnect()),
    on(root, 'click', '[data-act="refresh"]', async (e, b) => { b.classList.add('loading'); await loadRoster(); b.classList.remove('loading'); }),
  ];
  let lastStats = 0;
  const unsubs = [
    sub('tick', (l) => {
      paintFeeds(l);
      if (Date.now() - lastStats > 4000) {
        lastStats = Date.now();
        const sg = $('.statgrid', root);
        if (sg) sg.innerHTML = statsHTML();
      }
    }),
    sub('wallet', paintConsole),
    sub('session', paintConsole),
  ];
  const stop = every(20000, loadRoster);

  return () => {
    offs.forEach((f) => f());
    unsubs.forEach((f) => f());
    stop();
  };
}
