// Agents: rule-based signal agents with a live, marked-to-market call ledger, plus the Ask console over live tools.
import { $, esc, every, on, copyText, setHTML } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, me, sub } from '../core/store.js';
import { pageHead, stat, seg, empty, skelRows } from '../core/ui.js';
import { usd, cents, pct, num, ago, left, shortAddr } from '../core/format.js';
import { renderBlocks, mimg } from '../core/blocks.js';
import { slipLegs, toggleLeg, inSlip, onSlip } from '../core/slip.js';
import { toast, toastErr } from '../core/overlay.js';
import { appUrl } from '../core/router.js';
import { signAction, requireAuth } from '../core/wallet.js';
import { orvs, loadOrvs, loadMyOrvs, isHolderNow, fmtOrvs } from '../core/orvs.js';

export const title = 'Agents';

const AGENTS = [
  {
    kind: 'momentum',
    name: 'Momentum agent',
    ic: 'activity',
    rule: 'Rides books that moved 6¢ or more in 24h, in the direction of the move.',
    rules: ['Liquidity ≥ $20K and 24h volume ≥ $40K', '|24h change| ≥ 6¢ on the leading outcome', 'Entry between 8¢ and 92¢'],
  },
  {
    kind: 'favorite',
    name: 'Favorite agent',
    ic: 'crown',
    rule: 'Backs clear favorites in tight, heavily traded books for carry into settlement.',
    rules: ['Liquidity ≥ $20K and 24h volume ≥ $40K', 'Favorite priced 58¢ to 80¢', 'Spread ≤ 2¢'],
  },
];
const FEATURED = ['arbitrage', 'parlay', 'hedge'];
const FEAT_DESC = {
  arbitrage: 'Scan multi-outcome partitions for Σask < $1 basket edge',
  parlay: 'Compose an uncorrelated 3-leg slip across liquid books',
  hedge: 'Price outcome rails against a live perp position',
};

const PAGE = typeof matchMedia === 'function' && matchMedia('(max-width: 640px)').matches ? 6 : 12;
const ret = (s, mark) => (Number.isFinite(mark) && s.entry > 0 ? (mark - s.entry) / s.entry : null);

export default async function render(root, { query, isCurrent }) {
  const st = {
    list: null,
    err: '',
    status: 'all',
    kind: 'all',
    live: new Map(), // marketId -> { prices, outcomes, yesNo, abbr }
    liveAt: 0,
    focus: query.signal || '',
    answers: [],
    asking: false,
    books: null,
    shown: PAGE,
    delayed: 0, // open calls this wallet will see once the non-holder delay passes
    delayMin: 0,
    holder: false,
    hAgents: null, // published holder agents
    hList: null, // their calls
    hErr: '',
    form: { open: false, name: '', strategy: 'momentum', category: 'All', minLiquidity: 20000, move: 6, bandLo: 60, bandHi: 80, busy: false },
  };
  const intents = state.status?.intents || [];
  const tools = state.status?.mcpTools;
  const engine = state.status?.engine || 'Oravis Engine';

  root.innerHTML = `<div class="page bpage agt">
    ${pageHead({
      icon: 'agents',
      title: 'Agents',
      tabs: `<span class="tag v hide-s">${num(AGENTS.length)} signal agents</span><span class="tag hide-s">${tools ? `${num(tools)} live tools` : 'Live tools'}</span>`,
      actions: `<button class="icon-btn" type="button" data-refresh aria-label="Refresh">${icon('refresh')}</button>`,
      desc: 'Rule-based agents scan live books every 5 minutes · every call is logged, marked to market and settled on resolution',
      stats: [
        stat('Open calls', '—', '—', { id: 'agOpen', dot: true }),
        stat('Avg call return', '—', '—', { id: 'agRet' }),
        stat('Win rate', '—', '—', { id: 'agWin' }),
        stat('Agents online', `${num(AGENTS.length + 1)}`, `Momentum · Favorite · ${esc(engine)}`, { id: 'agOn' }),
      ].join(''),
    })}
    <div class="main-side wide-side">
      <div class="stack">
        <div class="card agt-con">
          <div class="ch"><span class="ic">${icon('sparkle')}</span><div class="grow"><h3>${esc(engine)} console</h3><div class="hint">Ask about live books, arbitrage, slips, perp hedges or a wallet · answers are computed from live data</div></div><span class="tag v hide-s">${tools ? `${num(tools)} tools` : 'Live'}</span></div>
          <div class="cb col gap12">
            <div class="agt-feat">${FEATURED.map((id) => intents.find((x) => x.id === id)).filter(Boolean).map((x) => `<button type="button" class="agt-fc" data-intent="${esc(x.id)}"><span class="lbl">${esc(x.id === 'arbitrage' ? 'Dutch book' : x.id === 'parlay' ? 'Multi-leg' : 'Perp shield')}</span><b>${esc(x.label)}</b><span class="sub">${esc(FEAT_DESC[x.id] || '')}</span></button>`).join('')}</div>
            <div class="agt-chips">${intents.filter((x) => !FEATURED.includes(x.id)).map((x) => `<button type="button" class="btn sm" data-intent="${esc(x.id)}">${esc(x.label)}</button>`).join('')}</div>
            <form class="agt-ask" id="agtForm">
              <textarea id="agtPrompt" rows="2" maxlength="500" placeholder="Ask about live books, scan arbitrage, or build a 3-leg slip…" aria-label="Ask the agent"></textarea>
              <div class="agt-askf"><span class="b-src">${me() ? 'Wallet-aware answers for your connected address' : 'Connect a wallet for portfolio-aware answers'} · read-only, nothing executes</span><button class="btn primary" type="submit" id="agtGo">${icon('send')}Ask</button></div>
            </form>
            <div id="agtAns" class="col gap12"></div>
          </div>
        </div>
        <div class="card" id="agtRoster"></div>
        <div class="card" id="agtLedger">${skelRows(6, 40)}</div>
        <div class="card" id="agtHolders" hidden></div>
      </div>
      <div class="side-sticky stack">
        <div class="card" id="agtSlip"></div>
        <div class="card" id="agtBooks">${skelRows(5)}</div>
      </div>
    </div>
  </div>`;

  const els = { ans: $('#agtAns', root), roster: $('#agtRoster', root), ledger: $('#agtLedger', root), slip: $('#agtSlip', root), books: $('#agtBooks', root), holders: $('#agtHolders', root) };
  const setStat = (id, val, sub) => {
    const n = $(`#${id}`, root);
    if (!n) return;
    n.querySelector('.val').innerHTML = val;
    n.querySelector('.sub').innerHTML = sub;
  };

  /* ---------------------------------------------------------- live marks */
  const markOf = (s) => {
    if (s.status !== 'open') return s.mark;
    const m = st.live.get(String(s.marketId));
    const p = m?.prices?.[s.side];
    return Number.isFinite(p) ? p : s.mark;
  };
  const otherLabel = (s) => {
    const m = st.live.get(String(s.marketId));
    if (m?.outcomes?.length === 2) return m.outcomes[1 - s.side];
    if (/^yes$/i.test(s.sideLabel)) return 'NO';
    if (/^no$/i.test(s.sideLabel)) return 'YES';
    return 'other side';
  };
  const kindStats = (list) => {
    const open = list.filter((s) => s.status === 'open');
    const res = list.filter((s) => s.status === 'resolved');
    const rets = list.map((s) => ret(s, markOf(s))).filter((x) => x !== null);
    return {
      calls: list.length,
      open: open.length,
      resolved: res.length,
      won: res.filter((s) => s.won).length,
      avg: rets.length ? rets.reduce((a, b) => a + b, 0) / rets.length : null,
      green: rets.filter((x) => x > 0).length,
    };
  };

  /* ---------------------------------------------------------- paint */
  const paintStats = () => {
    const list = st.list || [];
    const k = kindStats(list);
    setStat('agOpen', num(k.open), `${num(k.calls)} calls logged`);
    setStat('agRet', k.avg != null ? `<span class="${k.avg >= 0 ? 'up' : 'down'}">${k.avg >= 0 ? '+' : ''}${(k.avg * 100).toFixed(1)}%</span>` : '—', k.calls ? `${num(k.green)} of ${num(k.calls)} calls in the green` : 'No calls yet');
    setStat('agWin', k.resolved ? pct(k.won / k.resolved, 0) : 'Tracking', k.resolved ? `${num(k.won)} won · ${num(k.resolved - k.won)} lost` : 'No calls settled yet');
  };

  const paintRoster = () => {
    const list = st.list || [];
    els.roster.innerHTML = `<div class="ch"><span class="ic">${icon('agents')}</span><div class="grow"><h3>Agent roster</h3><div class="hint">Each agent runs a fixed, auditable rule set over the live board · up to 40 open calls</div></div></div>
      <div class="cb"><div class="agt-roster">
        ${AGENTS.map((a) => {
          const k = kindStats(list.filter((s) => s.kind === a.kind));
          return `<div class="agt-ag${st.kind === a.kind ? ' on' : ''}">
            <div class="row gap12"><span class="agt-av ${a.kind}">${icon(a.ic)}</span><div class="col gap4 grow" style="min-width:0"><b>${esc(a.name)}</b><span class="sub mono agt-live"><span class="dot"></span>Live · scans every 5m</span></div></div>
            <p class="sub">${esc(a.rule)}</p>
            <ul class="agt-rules">${a.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
            <div class="agt-ks">
              <span><span class="lbl">Calls</span><b class="mono">${num(k.calls)}</b></span>
              <span><span class="lbl">Open</span><b class="mono">${num(k.open)}</b></span>
              <span><span class="lbl">Avg ret</span><b class="mono ${k.avg == null ? '' : k.avg >= 0 ? 'up' : 'down'}">${k.avg == null ? '—' : `${k.avg >= 0 ? '+' : ''}${(k.avg * 100).toFixed(1)}%`}</b></span>
              <span><span class="lbl">Win rate</span><b class="mono">${k.resolved ? pct(k.won / k.resolved, 0) : '—'}</b></span>
            </div>
            <button type="button" class="btn sm block" data-kindpick="${a.kind}">${icon('filter')}${st.kind === a.kind ? 'Showing its calls' : 'Show its calls'}</button>
          </div>`;
        }).join('')}
        ${orvs.info?.live ? `<div class="agt-ag dep">
          <div class="row gap12"><span class="agt-av">${icon('plus')}</span><div class="col gap4 grow"><b>Publish your own agent</b><span class="sub mono agt-live"><span class="dot"></span>For $ORVS holders</span></div></div>
          <p class="sub">Pick a strategy and your own filters, sign once, and your agent publishes calls to the public ledger while your wallet holds ${fmtOrvs(orvs.info.holderMin)} $ORVS.</p>
          <ul class="agt-rules"><li>Momentum or favorite rules, your filters</li><li>Public, marked-to-market track record</li><li>Runs every 5 minutes with the house agents</li></ul>
          <button type="button" class="btn sm block" data-hgo>${icon('agents')}Publish an agent</button>
        </div>` : `<div class="agt-ag dep">
          <div class="row gap12"><span class="agt-av">${icon('plus')}</span><div class="col gap4 grow"><b>Publish your own agent</b><span class="sub mono agt-live">For $ORVS holders</span></div></div>
          <p class="sub">Holders publish their own agents to this ledger with their own filters.</p>
          <ul class="agt-rules"><li>Custom filters over live books</li><li>Public, marked-to-market track record</li><li>Runs with the house agents</li></ul>
          <button type="button" class="btn sm block" disabled>${icon('lock')}Publish an agent</button>
        </div>`}
      </div></div>`;
  };

  const sigCard = (s) => {
    const mark = markOf(s);
    const r = ret(s, mark);
    const d = Number.isFinite(mark) ? (mark - s.entry) * 100 : null;
    const done = s.status === 'resolved';
    const live = s.status === 'open' && st.live.has(String(s.marketId));
    const yes = inSlip(s.marketId, s.side);
    const fade = inSlip(s.marketId, 1 - s.side);
    const other = otherLabel(s);
    const sideTag = /^no$/i.test(s.sideLabel) ? 'no' : 'acc';
    return `<article class="agt-sig${st.focus === s.id ? ' focus' : ''}${done ? ' done' : ''}" id="sig-${esc(s.id)}">
      <div class="agt-st">
        <span class="tag ${sideTag} agt-sd" title="${esc(s.sideLabel)}">${esc(s.sideLabel)} ${cents(s.entry)}</span>
        <span class="tag hide-s">${esc(s.league || s.category || '')}</span>
        <span class="sub mono">${esc(ago(s.createdAt))}</span>
        <span class="sp"></span>
        ${done ? `<span class="tag ${s.won ? 'acc' : 'no'}">${s.won ? 'Won' : 'Lost'}</span>` : `<span class="tag">Open${s.conviction ? ` · ${esc(s.conviction)}` : ''}</span>`}
      </div>
      <div class="agt-sh">
        ${mimg(s.image)}
        <div class="col gap4" style="min-width:0"><h4>${esc(s.headline)}</h4><a class="sub ellipsis agt-mk" href="/markets/${esc(s.boardId)}">${esc(s.title)}${s.endDate ? ` · ${esc(left(s.endDate))}` : ''}</a></div>
      </div>
      <p class="agt-body">${esc(s.body)}</p>
      ${s.risk ? `<p class="agt-risk"><b>Risk</b> ${esc(s.risk)}</p>` : ''}
      <div class="agt-m3">
        <span><span class="lbl">Entry</span><b class="mono">${cents(s.entry)}</b></span>
        <span><span class="lbl">${done ? 'Settled' : live ? 'Live mark' : 'Mark'}</span><b class="mono">${cents(mark)}</b></span>
        <span><span class="lbl">Call PnL</span><b class="mono ${r == null ? '' : r >= 0 ? 'up' : 'down'}">${r == null ? '—' : `${r >= 0 ? '+' : ''}${(r * 100).toFixed(1)}%`}</b><span class="sub mono">${d == null ? '' : `${d >= 0 ? '+' : ''}${d.toFixed(1)}¢`}</span></span>
      </div>
      <div class="agt-sf mono"><span>${s.agentName ? `${esc(s.agentName)} · holder agent` : esc(AGENTS.find((a) => a.kind === s.kind)?.name || s.kind)}</span><span>24h ${usd(s.vol24)} · depth ${usd(s.liquidity)}</span></div>
      ${done ? '' : `<div class="agt-sa">
        <button type="button" class="btn sm ${yes ? 'acc' : ''}" data-leg="${esc(s.id)}" data-side="${s.side}">${icon(yes ? 'check' : 'plus')}<span class="ellipsis">${yes ? 'In slip' : `Back ${esc(s.sideLabel)}`}</span></button>
        <button type="button" class="btn sm ${fade ? 'no' : ''}" data-leg="${esc(s.id)}" data-side="${1 - s.side}">${icon(fade ? 'check' : 'repeat')}<span class="ellipsis">${fade ? 'In slip' : `Fade · ${esc(other)}`}</span></button>
        <button type="button" class="icon-btn sm" data-share="${esc(s.id)}" aria-label="Copy link to this call">${icon('share')}</button>
      </div>`}
    </article>`;
  };

  const paintLedger = () => {
    const all = st.list || [];
    const list = all.filter((s) => (st.status === 'all' || s.status === st.status) && (st.kind === 'all' || s.kind === st.kind));
    const counts = { all: all.length, open: all.filter((s) => s.status === 'open').length, resolved: all.filter((s) => s.status === 'resolved').length };
    const shown = Math.max(st.shown, st.focus ? list.findIndex((s) => s.id === st.focus) + 1 : 0);
    els.ledger.innerHTML = `<div class="ch agt-lh"><span class="dot"></span><div class="grow"><h3>Live signal ledger</h3><div class="hint mono" id="agtLedAt">${st.liveAt ? `Marks refreshed ${esc(ago(st.liveAt))}` : 'Marking calls to live books…'}</div></div>
        ${seg([['all', 'All', counts.all], ['open', 'Open', counts.open], ['resolved', 'Resolved', counts.resolved]], st.status, 'data-st')}
        ${seg([['all', 'Both'], ['momentum', 'Momentum'], ['favorite', 'Favorite']], st.kind, 'data-kind').replace('class="seg"', 'class="seg agt-kseg"')}
      </div>
      ${st.delayMin && !st.holder ? `<div class="cb agt-delay"><div class="notice">${icon('clock')}<div>${st.delayed ? `<b>${num(st.delayed)} new ${st.delayed === 1 ? 'call is' : 'calls are'} waiting.</b> ` : ''}Wallets holding ${fmtOrvs(orvs.info?.holderMin)} $ORVS see every call the moment it fires; everyone else sees it ${num(st.delayMin)} minutes later. <a href="/stake">Stake or hold $ORVS ${icon('arrowR')}</a></div></div></div>` : st.delayMin && st.holder ? `<div class="cb agt-delay"><div class="notice acc">${icon('bolt')}<div>Holder desk: you see calls the moment they fire.</div></div></div>` : ''}
      ${!st.list ? (st.err ? empty(`Could not load the ledger: ${esc(st.err)}`, 'alert') : skelRows(6, 40)) : !list.length ? empty(st.status === 'resolved' ? 'No calls have settled yet. Calls settle when their market resolves.' : 'No calls match this filter. Agents publish new calls every 5 minutes when books qualify.', 'activity') : `
      <div class="agt-grid">${list.slice(0, shown).map(sigCard).join('')}</div>
      ${list.length > shown ? `<div class="cf"><button class="btn block" type="button" data-more>Show ${num(Math.min(PAGE, list.length - shown))} more of ${num(list.length - shown)}</button></div>` : ''}`}
      <div class="cf"><span class="sub">Calls are informational, not advice. Marks use live outcome prices from Polymarket public order books; trades happen on the source venue.</span></div>`;
  };

  const paintSlip = () => {
    const legs = slipLegs();
    els.slip.innerHTML = `<div class="ch"><span class="ic">${icon('layers')}</span><h3 class="grow">Staged slip</h3><span class="tag ${legs.length >= 2 ? 'acc' : ''}">${num(legs.length)} / 5</span></div>
      <div class="cb col gap12">
        ${legs.length ? `<div class="mini">${legs.map((l, i) => `<div class="mini-row"><span class="mono dim">${String(i + 1).padStart(2, '0')}</span><span class="grow ellipsis">${esc(l.label || l.marketId)}</span><span class="mono sub">${cents(l.price)}</span><button type="button" class="icon-btn sm" data-unleg="${esc(l.marketId)}" data-side="${esc(l.side)}" aria-label="Remove leg">${icon('x')}</button></div>`).join('')}</div>` : '<p class="sub" style="margin:0">Stage 2 to 5 legs from agent calls or console answers, then compare live quotes from three pricing engines.</p>'}
        <a class="btn block ${legs.length >= 2 ? 'acc' : ''}" href="/makers">${icon('bank')}${legs.length >= 2 ? 'Quote slip in Maker Arena' : 'Open Maker Arena'}</a>
      </div>`;
  };

  const paintBooks = () => {
    const b = st.books;
    els.books.innerHTML = `<div class="ch"><span class="ic">${icon('flame')}</span><h3 class="grow">Top live books</h3><span class="lbl">24h vol</span></div>
      ${!b ? skelRows(5) : !b.length ? empty('No live books right now.') : `<div class="agt-books">${b.map((x) => {
        const m = x.markets?.[0];
        const p = m?.prices?.[0];
        return `<div class="agt-bk">${mimg(x.image)}<a class="col gap4 grow" style="min-width:0" href="/markets/${esc(x.id)}"><span class="ellipsis">${esc(x.title)}</span><span class="sub mono">${m ? `${esc(m.yesNo ? 'YES' : m.abbr?.[0] || m.outcomes?.[0] || '')} ${cents(p)}` : ''} · ${usd(x.vol24)}</span></a><button type="button" class="btn xs" data-audit="${esc(x.title)}" title="Ask the console about this book">Ask</button></div>`;
      }).join('')}</div>`}`;
  };

  const paintAnswers = () => {
    els.ans.innerHTML = `${st.asking ? `<div class="agt-a pending"><div class="row gap4"><span class="tag v">${esc(st.asking)}</span><span class="sp"></span><span class="sub mono">Querying live tools…</span></div>${skelRows(3)}</div>` : ''}
      ${st.answers.map((a) => `<div class="agt-a">
        <div class="row gap4 agt-ah"><span class="tag v">${esc((intents.find((x) => x.id === a.intent)?.label) || a.intent)}</span><b class="ellipsis">${esc(a.title)}</b><span class="sp"></span><span class="sub mono">${esc(a.engine)} · ${num(a.ms)}ms</span></div>
        ${a.prompt ? `<div class="agt-q mono">› ${esc(a.prompt)}</div>` : ''}
        <p class="agt-at">${esc(a.answer)}</p>
        ${renderBlocks(a.blocks || [])}
      </div>`).join('')}`;
  };

  /* ---------------------------------------------------------- holder agents */
  const LIQ = [10000, 20000, 50000, 100000];
  const CATS = ['All', 'Sports', 'Crypto', 'Politics', 'Macro', 'Tech', 'Culture'];
  const ruleText = (a) => (a.strategy === 'momentum'
    ? `Momentum · 24h move ≥ ${a.move}¢`
    : `Favorite · ${a.band?.[0]}–${a.band?.[1]}¢ band`) + ` · ${a.category === 'All' ? 'all categories' : a.category} · depth ≥ ${usd(a.minLiquidity)}`;
  const holderForm = () => {
    const f = st.form;
    const opt = (list, cur, lab = (x) => x) => list.map((x) => `<option value="${esc(x)}" ${String(x) === String(cur) ? 'selected' : ''}>${esc(lab(x))}</option>`).join('');
    return `<form class="agt-hform" id="agtHForm">
      <div class="grid g2">
        <label class="field"><span>Agent name</span><input class="input" name="name" maxlength="24" placeholder="e.g. Late Line Hunter" value="${esc(f.name)}" autocomplete="off" required></label>
        <label class="field"><span>Strategy</span><select class="input" name="strategy">${opt(['momentum', 'favorite'], f.strategy, (x) => (x === 'momentum' ? 'Momentum: follow sharp 24h moves' : 'Favorite: back tight-spread favorites'))}</select></label>
        <label class="field"><span>Category</span><select class="input" name="category">${opt(CATS, f.category)}</select></label>
        <label class="field"><span>Minimum book depth</span><select class="input" name="minLiquidity">${opt(LIQ, f.minLiquidity, (x) => usd(x))}</select></label>
        ${f.strategy === 'momentum'
    ? `<label class="field"><span>24h move at least</span><select class="input" name="move">${opt([3, 6, 10], f.move, (x) => `${x}¢`)}</select></label>`
    : `<label class="field"><span>Price band (cents)</span><span class="row gap8"><input class="input mono" name="bandLo" type="number" min="50" max="85" step="1" value="${f.bandLo}"><span class="dim">to</span><input class="input mono" name="bandHi" type="number" min="55" max="90" step="1" value="${f.bandHi}"></span></label>`}
      </div>
      <p class="sub" style="margin:0">Your agent runs every 5 minutes with the house agents: up to ${orvs.info?.agentLimits?.perTick || 2} new calls per run and ${orvs.info?.agentLimits?.openCalls || 8} open at once. It pauses while your wallet holds less than ${fmtOrvs(orvs.info?.holderMin)} $ORVS. Publishing asks for one signature, no gas.</p>
      <div class="row gap8"><button class="btn white ${f.busy ? 'loading' : ''}" type="submit" ${f.busy ? 'disabled' : ''}>${icon('send')}Sign and publish</button><button class="btn" type="button" data-hcancel>Cancel</button></div>
    </form>`;
  };
  const paintHolders = () => {
    const box = els.holders;
    if (!box) return;
    if (!orvs.info?.live) { box.hidden = true; return; }
    box.hidden = false;
    const agents = st.hAgents || [];
    const mineAgent = agents.find((a) => a.mine);
    const holder = isHolderNow();
    const calls = (st.hList || []).slice(0, 6);
    box.innerHTML = `<div class="ch"><span class="ic">${icon('agents')}</span><div class="grow"><h3>Holder agents</h3><div class="hint">Published by $ORVS holders · same rules engine, their filters, the same public ledger</div></div><span class="tag acc">${num(agents.length)} live</span></div>
      <div class="cb col gap12">
        ${st.form.open ? holderForm() : mineAgent ? '' : `<div class="notice ${holder ? 'acc' : ''}">${icon(holder ? 'check' : 'lock')}<div>${holder ? 'Your wallet holds enough $ORVS to publish an agent.' : `Publishing an agent needs ${fmtOrvs(orvs.info.holderMin)} $ORVS held or staked${me() ? '' : '. Connect a wallet to check yours'}.`} ${holder ? '<button class="btn sm white" type="button" data-hgo>Publish an agent</button>' : '<a class="btn sm" href="/stake">Get to holder level</a>'}</div></div>`}
        ${st.hErr ? empty(`Could not load holder agents: ${esc(st.hErr)}`, 'alert') : !st.hAgents ? skelRows(3, 36) : !agents.length ? empty('No holder agents yet. The first one published shows up here with its full track record.', 'agents') : `<div class="agt-hlist">${agents.map((a) => `<div class="agt-hrow${a.mine ? ' mine' : ''}">
          <span class="agt-av ${a.strategy}">${icon(a.strategy === 'momentum' ? 'activity' : 'target')}</span>
          <div class="col gap4 grow" style="min-width:0"><b class="ellipsis">${esc(a.name)}${a.mine ? ' <span class="tag acc">Yours</span>' : ''}</b><span class="sub ellipsis">${esc(ruleText(a))} · by <a class="priv" href="/trader/${esc(a.owner?.address)}">${esc(a.owner?.handle ? `@${a.owner.handle}` : shortAddr(a.owner?.address))}</a></span></div>
          <span class="agt-hk"><span class="lbl">Calls</span><b class="mono">${num(a.calls)}</b></span>
          <span class="agt-hk"><span class="lbl">Open</span><b class="mono">${num(a.open)}</b></span>
          <span class="agt-hk hide-s"><span class="lbl">Win rate</span><b class="mono">${a.winRate == null ? '—' : `${a.winRate.toFixed(0)}%`}</b></span>
          <span class="agt-hk"><span class="lbl">Avg ret</span><b class="mono ${a.calls ? (a.avgReturn >= 0 ? 'up' : 'down') : ''}">${a.calls ? `${a.avgReturn >= 0 ? '+' : ''}${a.avgReturn.toFixed(1)}%` : '—'}</b></span>
          ${a.mine ? `<button class="icon-btn sm" type="button" data-hdel="${esc(a.id)}" aria-label="Remove agent" title="Remove agent">${icon('trash')}</button>` : ''}
        </div>`).join('')}</div>`}
        ${calls.length ? `<div class="pc-sec"><span class="lbl">Latest holder calls</span></div><div class="agt-grid">${calls.map(sigCard).join('')}</div>` : ''}
      </div>`;
  };
  const loadHolders = async () => {
    await loadOrvs();
    if (!isCurrent() || !orvs.info?.live) { paintHolders(); return; }
    if (me()) loadMyOrvs().catch(() => null);
    try {
      const [a, b] = await Promise.all([api('holder-agents'), api('signals?scope=holders&status=all&limit=60')]);
      if (!isCurrent()) return;
      st.hAgents = a.agents || [];
      st.hList = b.signals || [];
      st.hErr = '';
    } catch (e) {
      if (!isCurrent()) return;
      st.hErr = e.message;
    }
    paintHolders();
    paintRoster();
  };
  const publishAgent = async (form) => {
    const fd = Object.fromEntries(new FormData(form).entries());
    const f = st.form;
    Object.assign(f, { name: String(fd.name || '').trim() });
    if (!(await requireAuth())) return;
    f.busy = true;
    paintHolders();
    try {
      const body = { name: f.name, strategy: f.strategy, category: f.category, minLiquidity: Number(f.minLiquidity) };
      if (f.strategy === 'momentum') body.move = Number(f.move);
      else Object.assign(body, { bandLo: Number(f.bandLo), bandHi: Number(f.bandHi) });
      const sig = await signAction('Publish Agent', [`Agent: ${body.name}`, `Strategy: ${body.strategy}`]);
      await api('holder-agents', { method: 'POST', body: { ...body, ...sig } });
      toast(`${body.name} is live. Its first calls arrive with the next agent run.`);
      Object.assign(f, { open: false, name: '' });
      await loadHolders();
    } catch (e) {
      toastErr(e);
    } finally {
      f.busy = false;
      paintHolders();
    }
  };

  /* ---------------------------------------------------------- data */
  const loadSignals = async () => {
    try {
      const r = await api('signals?status=all');
      if (!isCurrent()) return;
      st.list = r.signals || [];
      st.delayed = r.delayed || 0;
      st.delayMin = r.delayMin || 0;
      st.holder = Boolean(r.holder);
      st.err = '';
    } catch (e) {
      if (!isCurrent()) return;
      st.err = e.message;
    }
    paintStats();
    paintRoster();
    paintLedger();
  };
  const loadMarks = async () => {
    if (st.books && st.list && !st.list.some((s) => s.status === 'open')) return;
    try {
      const [a, b] = await Promise.all([api('boards?type=match&limit=400'), api('boards?type=binary&limit=400')]);
      if (!isCurrent()) return;
      const live = new Map();
      for (const bd of [...(a.boards || []), ...(b.boards || [])]) for (const m of bd.markets || []) live.set(String(m.id), { prices: m.prices, outcomes: m.abbr?.length === 2 ? m.abbr : m.outcomes, yesNo: m.yesNo });
      st.live = live;
      st.liveAt = Date.now();
      if (!st.books) {
        st.books = [...(a.boards || []), ...(b.boards || [])].sort((x, y) => y.vol24 - x.vol24).slice(0, 5);
        paintBooks();
      }
    } catch {
      return;
    }
    if (!st.list) return;
    paintStats();
    paintRoster();
    paintLedger();
  };
  const focusSignal = () => {
    if (!st.focus) return;
    const n = $(`#sig-${CSS.escape(st.focus)}`, root);
    if (n) n.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  let askCtrl = null;
  const ask = async ({ intent, prompt }) => {
    if (st.asking) return;
    st.asking = intent ? (intents.find((x) => x.id === intent)?.label || intent) : 'Prompt';
    paintAnswers();
    const btn = $('#agtGo', root);
    btn.classList.add('loading');
    askCtrl = new AbortController();
    try {
      const r = await api('agent', { method: 'POST', body: { prompt: prompt || '', intent, address: me() || undefined }, timeout: 60000, signal: askCtrl.signal });
      if (!isCurrent()) return;
      st.answers = [{ ...r, prompt }, ...st.answers].slice(0, 3);
    } catch (e) {
      if (!isCurrent()) return;
      toastErr(e);
    }
    st.asking = false;
    btn.classList.remove('loading');
    paintAnswers();
  };

  /* ---------------------------------------------------------- events */
  const offs = [
    on(root, 'click', '[data-intent]', (e, b) => ask({ intent: b.dataset.intent })),
    on(root, 'submit', '#agtForm', (e) => {
      e.preventDefault();
      const t = $('#agtPrompt', root);
      const p = t.value.trim();
      if (!p) { t.focus(); return; }
      if (st.asking) return;
      t.value = '';
      ask({ prompt: p });
    }),
    on(root, 'keydown', '#agtPrompt', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#agtForm', root).requestSubmit(); }
    }),
    on(root, 'click', '[data-audit]', (e, b) => {
      $('#agtPrompt', root).value = b.dataset.audit;
      ask({ prompt: b.dataset.audit });
      $('.agt-con', root).scrollIntoView({ block: 'start', behavior: 'smooth' });
    }),
    on(root, 'click', '[data-st]', (e, b) => { st.status = b.dataset.st; st.shown = PAGE; paintLedger(); }),
    on(root, 'click', '[data-kind]', (e, b) => { st.kind = b.dataset.kind; st.shown = PAGE; paintLedger(); paintRoster(); }),
    on(root, 'click', '[data-kindpick]', (e, b) => {
      st.kind = st.kind === b.dataset.kindpick ? 'all' : b.dataset.kindpick;
      st.shown = PAGE;
      paintRoster();
      paintLedger();
      els.ledger.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }),
    on(root, 'click', '[data-more]', () => { st.shown += PAGE; paintLedger(); }),
    on(root, 'click', '[data-leg]', (e, b) => {
      const s = (st.list || []).find((x) => x.id === b.dataset.leg);
      if (!s) return;
      const side = Number(b.dataset.side);
      const m = st.live.get(String(s.marketId));
      const lbl = side === s.side ? s.sideLabel : otherLabel(s);
      const price = m?.prices?.[side] ?? (side === s.side ? s.mark : 1 - s.mark);
      const added = toggleLeg({ marketId: s.marketId, side, boardId: s.boardId, label: `${s.title} · ${lbl}`, price });
      if (added) toast(`Added ${lbl} to your slip`);
    }),
    on(root, 'click', '[data-unleg]', (e, b) => {
      const l = slipLegs().find((x) => x.marketId === b.dataset.unleg && String(x.side) === b.dataset.side);
      if (l) toggleLeg(l);
    }),
    on(root, 'click', '[data-share]', async (e, b) => {
      await copyText(appUrl(`/agents?signal=${encodeURIComponent(b.dataset.share)}`));
      toast('Link to this call copied');
    }),
    on(root, 'click', '[data-refresh]', async (e, b) => { b.classList.add('loading'); await Promise.all([loadSignals(), loadMarks(), loadHolders()]); b.classList.remove('loading'); }),
    on(root, 'click', '[data-hgo]', async () => {
      if (!me() && !(await requireAuth())) return;
      await loadMyOrvs().catch(() => null);
      if (!isHolderNow()) { toast(`Publishing an agent needs ${fmtOrvs(orvs.info?.holderMin)} $ORVS held or staked.`, 'info', 6000); paintHolders(); els.holders.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
      st.form.open = true;
      paintHolders();
      els.holders.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }),
    on(root, 'click', '[data-hcancel]', () => { st.form.open = false; paintHolders(); }),
    on(root, 'change', '#agtHForm select, #agtHForm input', (e, el) => {
      if (el.name === 'name') { st.form.name = el.value; return; }
      st.form[el.name] = el.name === 'strategy' || el.name === 'category' ? el.value : Number(el.value);
      if (el.name === 'strategy') { st.form.name = $('#agtHForm [name="name"]', root)?.value || st.form.name; paintHolders(); }
    }),
    on(root, 'submit', '#agtHForm', (e, form) => { e.preventDefault(); publishAgent(form); }),
    on(root, 'click', '[data-hdel]', async (e, b) => {
      if (!(await requireAuth())) return;
      b.classList.add('loading');
      try {
        await api(`holder-agents/${encodeURIComponent(b.dataset.hdel)}`, { method: 'DELETE' });
        toast('Agent removed. Its past calls stay on the ledger.');
        await loadHolders();
      } catch (err) { toastErr(err); b.classList.remove('loading'); }
    }),
  ];
  const unOrvs = sub('orvs', () => { if (isCurrent()) paintHolders(); });
  const unSess = sub('session', () => { if (isCurrent()) { loadSignals(); loadHolders(); } });
  const unSlip = onSlip(() => { paintSlip(); if (st.list) paintLedger(); });

  paintSlip();
  paintRoster();
  paintAnswers();
  loadHolders();
  await loadSignals();
  if (!isCurrent()) return () => {};
  focusSignal();
  const stopSig = every(60000, loadSignals, false);
  const stopMarks = every(30000, loadMarks);
  const ageT = setInterval(() => { if (st.liveAt) setHTML($('#agtLedAt', root), `Marks refreshed ${esc(ago(st.liveAt))}`); }, 5000);

  return () => {
    stopSig();
    stopMarks();
    clearInterval(ageT);
    askCtrl?.abort();
    unSlip();
    unOrvs();
    unSess();
    offs.forEach((f) => f());
  };
}
