// PvP Duels: signed 1v1 calls on live markets. A challenger takes the other side; duels settle on resolution, for points.
import { $, esc, every, on, avatar, copyText, debounce } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, me, sub } from '../core/store.js';
import { loadOrvs, loadMyOrvs, checkOrvs, orvsLine } from '../core/orvs.js';
import { pageHead, stat, seg, setSeg, empty, skelRows } from '../core/ui.js';
import { usd, cents, num, ago, left, shortAddr } from '../core/format.js';
import { mimg } from '../core/blocks.js';
import { signAction, requireAuth } from '../core/wallet.js';
import { toast, toastErr } from '../core/overlay.js';
import { setQuery, appUrl } from '../core/router.js';

export const title = 'PvP Duels';

const TABS = ['open', 'live', 'settled', 'all'];
const TAB_LABEL = { open: 'Open', live: 'Live', settled: 'Settled', all: 'All' };
const DEF_RULES = { duel_open: { pts: 15, daily: 5 }, duel_accept: { pts: 15, daily: 5 }, duel_win: { pts: 75, daily: 20 } };

const sideNames = (m) => (m && m.yesNo === false && m.outcomes?.length === 2 ? [m.outcomes[0], m.outcomes[1]] : ['YES', 'NO']);
const who = (u) => (u ? (u.handle ? `@${u.handle}` : shortAddr(u.address)) : '');
const same = (a, b) => Boolean(a && b && String(a).toLowerCase() === String(b).toLowerCase());
const mLabel = (b, m) => (b.type === 'multi' && m.label ? `${b.title} · ${m.label}` : m.question || b.title);

export default async function render(root, { query, isCurrent }) {
  const st = {
    duels: null,
    err: '',
    tab: TABS.includes(query.tab) ? query.tab : 'open',
    focus: query.id || '',
    rules: DEF_RULES,
    hot: null,
    // create form
    pick: null, // { id, title, image, outcomes:[a,b], prices:[a,b], category }
    side: 0,
    results: null,
    searching: false,
    busy: false,
  };

  root.innerHTML = `<div class="page bpage duel">
    ${pageHead({
      icon: 'swords',
      title: 'PvP Duels',
      tabs: `<span id="duelTabs">${seg(TABS.map((t) => [t, TAB_LABEL[t], '—']), st.tab, 'data-dtab')}</span>`,
      actions: `<button class="btn primary sm" type="button" data-new>${icon('plus')}New duel</button><button class="icon-btn" type="button" data-refresh aria-label="Refresh">${icon('refresh')}</button>`,
      desc: 'Signed 1v1 calls on live markets · a challenger takes the other side · settled automatically when the market resolves',
      stats: [
        stat('Open duels', '—', 'Waiting for a challenger', { id: 'dsOpen', dot: true }),
        stat('Live duels', '—', 'Both sides locked', { id: 'dsLive' }),
        stat('Settled', '—', '—', { id: 'dsDone' }),
        stat('Points per win', `+${DEF_RULES.duel_win.pts}`, '+15 to open · +15 to accept', { id: 'dsPts' }),
      ].join(''),
    })}
    <div class="main-side wide-side">
      <div class="stack">
        <div class="card" id="duelList">${skelRows(4, 60)}</div>
        <div class="card" id="duelHot">${skelRows(5)}</div>
      </div>
      <div class="side-sticky stack">
        <div class="card" id="duelNew">
          <div class="ch"><span class="ic">${icon('swords')}</span><h3 class="grow">Open a duel</h3><span class="tag v">Signed</span></div>
          <form class="cb col gap12" id="duelForm" autocomplete="off">
            <div class="field"><label>Market</label>
              <div class="duel-search"><span class="duel-si">${icon('search')}</span><input class="input" id="duelQ" type="search" placeholder="Search a live market: team, asset, topic…" aria-label="Search markets" maxlength="80"></div>
              <div id="duelRes"></div>
            </div>
            <div id="duelPick"></div>
            <div class="field"><label>Call note <small id="duelCnt">0 / 140</small></label>
              <textarea class="textarea duel-note" id="duelNote" rows="2" maxlength="140" placeholder="Why you are right, in one line (optional)"></textarea>
            </div>
            <div id="duelSum"></div>
            <div id="duelPass"></div>
            <button class="btn primary block lg" type="submit" id="duelGo" disabled>${icon('swords')}Sign &amp; open duel</button>
            <div class="notice">${icon('info')}<div>Duels are played for reputation points and settle on the market’s resolution. <b>USDC stakes in on-chain escrow are coming soon</b>; nothing is staked or traded today.</div></div>
          </form>
        </div>
        <div class="card" id="duelRules"></div>
      </div>
    </div>
  </div>`;

  const els = { list: $('#duelList', root), hot: $('#duelHot', root), res: $('#duelRes', root), pick: $('#duelPick', root), sum: $('#duelSum', root), go: $('#duelGo', root), rules: $('#duelRules', root) };
  const setStat = (id, val, sub2) => {
    const n = $(`#${id}`, root);
    if (!n) return;
    n.querySelector('.val').innerHTML = val;
    if (sub2 !== undefined) n.querySelector('.sub').innerHTML = sub2;
  };

  /* ---------------------------------------------------------- duel list */
  const duelCard = (d) => {
    const m = d.market || {};
    const names = sideNames(m);
    const px = Number.isFinite(m.prices?.[d.side]) ? m.prices[d.side] : null;
    const mine = same(d.creator?.address, me());
    const imChallenger = same(d.challenger?.address, me());
    const move = px != null && Number.isFinite(d.entry) ? (px - d.entry) * 100 : null;
    const ahead = move == null ? null : move > 0 ? 'c' : move < 0 ? 'x' : null;
    const won = d.status === 'settled' ? (same(d.winner, d.creator?.address) ? 'c' : 'x') : null;
    const lead = won || (d.status === 'live' ? ahead : null);
    const pctC = px != null ? Math.round(px * 100) : 50;
    const seat = (u, label, entry, k) => `<div class="duel-seat ${k}${lead === k ? ' lead' : ''}">
      ${u ? `<a href="/trader/${esc(u.address)}" class="priv">${avatar(u.address, u.handle, 'sm')}</a>` : `<span class="duel-empty">${icon('user')}</span>`}
      <div class="col gap4" style="min-width:0">
        <span class="duel-who">${won === k ? `<span class="duel-win" title="Winner">${icon('trophy')}</span>` : ''}<span class="ellipsis">${u ? `<a href="/trader/${esc(u.address)}" class="priv">${esc(who(u))}</a>` : '<span class="dim">Open seat</span>'}</span></span>
        <span class="mono sub ellipsis"><b class="${k === 'c' ? 'duel-cs' : 'duel-xs'}">${esc(label)}</b> @ ${cents(entry)}</span>
      </div>
    </div>`;
    const statusTag = d.status === 'open' ? '<span class="tag acc">Open</span>' : d.status === 'live' ? '<span class="tag v">Live</span>' : d.status === 'expired' ? '<span class="tag">Expired</span>' : '<span class="tag">Settled</span>';
    return `<article class="duel-c${st.focus === d.id ? ' focus' : ''}" id="duel-${esc(d.id)}">
      <div class="duel-h">
        ${mimg(m.image)}
        <div class="col gap4 grow" style="min-width:0"><a class="duel-t ellipsis" href="/markets/${esc(d.marketId)}">${esc(m.title || d.title)}</a><span class="sub mono">${esc(m.category || '')}${m.category ? ' · ' : ''}${d.status === 'settled' ? `settled ${esc(ago(d.settledAt))}` : d.status === 'expired' ? `expired ${esc(ago(d.expiredAt || d.createdAt))}` : d.status === 'live' ? `accepted ${esc(ago(d.acceptedAt))}` : `opened ${esc(ago(d.createdAt))}`}</span></div>
        ${statusTag}
      </div>
      <div class="duel-vs">
        ${seat(d.creator, d.sideLabel || names[d.side], d.entry, 'c')}
        <span class="duel-x mono">VS</span>
        ${seat(d.challenger, d.counterLabel || names[1 - d.side], Number.isFinite(d.entry) ? 1 - d.entry : null, 'x')}
      </div>
      <div class="duel-bar" title="Live price of each side"><i style="width:${pctC}%"></i></div>
      <div class="duel-bl mono"><span>${esc(d.sideLabel)} ${px != null ? cents(px) : '—'}</span><span>${move == null || !m.live ? (m.live === false ? 'Market not in live cache' : '') : `${move >= 0 ? '+' : ''}${move.toFixed(1)}¢ since open`}</span><span>${esc(d.counterLabel)} ${px != null ? cents(1 - px) : '—'}</span></div>
      ${d.note ? `<p class="duel-note-t">“${esc(d.note)}”</p>` : ''}
      <div class="duel-a">
        ${d.status === 'open' ? (mine ? '<span class="tag">Your duel · waiting</span>' : `<button type="button" class="btn sm acc" data-accept="${esc(d.id)}">${icon('swords')}Take ${esc(d.counterLabel || names[1 - d.side])}</button>`) : imChallenger || mine ? `<span class="tag v">You are in this duel</span>` : ''}
        <span class="sp"></span>
        <a class="btn sm ghost" href="/markets/${esc(d.marketId)}">${icon('activity')}Book</a>
        <button type="button" class="icon-btn sm" data-share="${esc(d.id)}" aria-label="Copy link to this duel">${icon('share')}</button>
      </div>
    </article>`;
  };

  const paintList = () => {
    const all = st.duels || [];
    const counts = { open: 0, live: 0, settled: 0, all: all.length };
    for (const d of all) counts[d.status] = (counts[d.status] || 0) + 1;
    for (const b of root.querySelectorAll('[data-dtab]')) {
      const ct = b.querySelector('.ct');
      if (ct) ct.textContent = st.duels ? counts[b.dataset.dtab] : '—';
    }
    setStat('dsOpen', st.duels ? num(counts.open) : '—');
    setStat('dsLive', st.duels ? num(counts.live) : '—');
    const mineN = all.filter((d) => same(d.creator?.address, me()) || same(d.challenger?.address, me())).length;
    setStat('dsDone', st.duels ? num(counts.settled) : '—', me() ? `${num(mineN)} involve your wallet` : 'Settle on market resolution');
    const list = all.filter((d) => st.tab === 'all' || d.status === st.tab);
    const head = `<div class="ch"><span class="dot"></span><div class="grow"><h3>${esc(TAB_LABEL[st.tab])} duels</h3><div class="hint">${st.tab === 'open' ? 'Take the other side of any open call · one click, signed with your wallet' : st.tab === 'live' ? 'Both seats filled · marked to the live book until resolution' : st.tab === 'settled' ? 'Resolved duels and their winners' : 'Every duel on Oravis, newest first'}</div></div><span class="tag">${num(list.length)}</span></div>`;
    if (!st.duels) { els.list.innerHTML = head + (st.err ? empty(`Could not load duels: ${esc(st.err)}`, 'alert') : skelRows(4, 60)); return; }
    if (!list.length) {
      els.list.innerHTML = `${head}<div class="duel-zero">
        <span class="duel-zi">${icon('swords')}</span>
        <b>${st.tab === 'settled' ? 'No duels have settled yet' : st.tab === 'live' ? 'No live duels right now' : st.tab === 'open' ? 'No open duels right now' : 'No duels yet'}</b>
        <p class="sub">${st.tab === 'settled' ? 'Duels settle automatically once their market resolves.' : 'Pick a live market, choose your side and sign the call. Anyone can take the other side; the winner earns points when the market resolves.'}</p>
        <button class="btn primary" type="button" data-new>${icon('plus')}Open a duel</button>
      </div>`;
      return;
    }
    els.list.innerHTML = `${head}<div class="duel-grid">${list.map(duelCard).join('')}</div>`;
  };

  const paintHot = () => {
    const b = st.hot;
    els.hot.innerHTML = `<div class="ch"><span class="ic">${icon('flame')}</span><div class="grow"><h3>Books worth a duel</h3><div class="hint">Most traded two-sided markets right now · pick a side to prefill a duel</div></div></div>
      ${!b ? skelRows(5) : !b.length ? empty('No live two-sided books right now.') : `<div class="duel-hot">${b.map((x) => {
        const m = x.markets[0];
        const n = m.yesNo === false && m.abbr?.length === 2 ? m.abbr : sideNames(m);
        return `<div class="duel-hr">${mimg(x.image)}<a class="col gap4 grow" style="min-width:0" href="/markets/${esc(x.id)}"><span class="ellipsis">${esc(x.title)}</span><span class="sub mono">${esc(x.league || x.category || '')} · ${usd(x.vol24)} 24h${x.live ? ' · <span class="up">In play</span>' : x.endDate ? ` · ${esc(left(x.endDate))}` : ''}</span></a>
          <div class="duel-hs">${[0, 1].map((i) => `<button type="button" class="btn sm" data-hot="${esc(m.id)}" data-side="${i}"><span class="ellipsis">${esc(n[i])}</span><b class="mono">${cents(m.prices[i])}</b></button>`).join('')}</div></div>`;
      }).join('')}</div>`}`;
  };

  const paintRules = () => {
    const r = st.rules;
    els.rules.innerHTML = `<div class="ch"><span class="ic">${icon('trophy')}</span><h3 class="grow">How duels score</h3><a class="sub" href="/points">Points ${icon('arrowR')}</a></div>
      <div class="cb col gap4">
        ${[['duel_open', 'Open a duel'], ['duel_accept', 'Accept a duel'], ['duel_win', 'Win at resolution']].map(([k, l]) => `<div class="kv"><span>${l}</span><span><b class="up">+${num(r[k]?.pts ?? 0)}</b> <span class="dim">· ${num(r[k]?.daily ?? 0)}/day max</span></span></div>`).join('')}
        <div class="kv"><span>Open duels per wallet</span><span>5 at a time</span></div>
        <div class="kv"><span>Settlement</span><span>Live book at resolution</span></div>
      </div>`;
  };

  /* ---------------------------------------------------------- create form */
  const paintRes = () => {
    if (!st.results) { els.res.innerHTML = ''; return; }
    if (st.searching && !st.results.length) { els.res.innerHTML = `<div class="duel-res">${skelRows(3)}</div>`; return; }
    if (!st.results.length) { els.res.innerHTML = '<div class="duel-res"><div class="duel-rr dim">No live market matches. Try a team, asset or topic.</div></div>'; return; }
    els.res.innerHTML = `<div class="duel-res">${st.results.map((o) => `<button type="button" class="duel-rr" data-opt="${esc(o.id)}">${mimg(o.image)}<span class="grow ellipsis">${esc(o.title)}</span><span class="mono sub">${esc(o.outcomes[0])} ${cents(o.prices[0])}</span></button>`).join('')}</div>`;
  };
  const paintPick = () => {
    const p = st.pick;
    const pass = $('#duelPass', root);
    if (pass) pass.innerHTML = orvsLine('holder', 'Opening or accepting a duel');
    els.go.disabled = !p || st.busy;
    if (!p) {
      els.pick.innerHTML = '';
      els.sum.innerHTML = '';
      return;
    }
    els.pick.innerHTML = `<div class="box duel-pk">
      <div class="row gap12">${mimg(p.image)}<span class="grow duel-pt">${esc(p.title)}</span><button type="button" class="icon-btn sm" data-unpick aria-label="Clear market">${icon('x')}</button></div>
      <div class="duel-sides">${[0, 1].map((i) => `<button type="button" class="duel-sb${st.side === i ? ' on' : ''}${i ? ' b' : ''}" data-dside="${i}"><span class="lbl">${i === st.side ? 'Your side' : 'Challenger'}</span><b class="ellipsis">${esc(p.outcomes[i])}</b><span class="mono">${cents(p.prices[i])}</span></button>`).join('')}</div>
    </div>`;
    els.sum.innerHTML = `<div class="duel-sum">
      <div class="kv"><span>You call</span><span>${esc(p.outcomes[st.side])} @ ${cents(p.prices[st.side])}</span></div>
      <div class="kv"><span>Challenger takes</span><span>${esc(p.outcomes[1 - st.side])} @ ${cents(p.prices[1 - st.side])}</span></div>
      <div class="kv"><span>Points</span><span><b class="up">+${num(st.rules.duel_open?.pts ?? 15)}</b> now · <b class="up">+${num(st.rules.duel_win?.pts ?? 75)}</b> if right</span></div>
    </div>`;
  };
  const setPick = (o, side = 0) => {
    st.pick = o;
    st.side = side;
    st.results = null;
    $('#duelQ', root).value = '';
    paintRes();
    paintPick();
  };
  const optionsFrom = (boards) => {
    const out = [];
    for (const b of boards) {
      const ms = (b.markets || []).filter((m) => m.acceptingOrders !== false && m.prices?.length === 2);
      const list = b.type === 'multi' ? [...ms].sort((x, y) => y.prices[0] - x.prices[0]).slice(0, 4) : ms.slice(0, 1);
      for (const m of list) out.push({ id: String(m.id), title: mLabel(b, m), image: m.image || b.image, outcomes: sideNames(m), prices: m.prices, category: b.category });
      if (out.length >= 8) break;
    }
    return out;
  };
  let qseq = 0;
  const search = debounce(async (q) => {
    const id = ++qseq;
    if (q.length < 2) { st.results = null; paintRes(); return; }
    st.searching = true;
    st.results = st.results || [];
    paintRes();
    try {
      const r = await api(`search?q=${encodeURIComponent(q)}`);
      if (!isCurrent() || id !== qseq) return;
      st.results = optionsFrom(r.results || []);
    } catch (e) {
      if (!isCurrent() || id !== qseq) return;
      st.results = [];
    }
    st.searching = false;
    paintRes();
  }, 250);
  const pickById = async (marketId, side = 0) => {
    try {
      const r = await api(`markets/${encodeURIComponent(marketId)}`);
      if (!isCurrent()) return;
      const m = r.market;
      if (!m || m.prices?.length !== 2) throw new Error('That market cannot be dueled (needs exactly two sides)');
      setPick({ id: String(m.id), title: r.board ? mLabel(r.board, m) : m.question, image: m.image || r.board?.image, outcomes: sideNames(m), prices: m.prices, category: m.category }, side);
    } catch (e) {
      if (isCurrent()) toastErr(e);
    }
  };

  /* ---------------------------------------------------------- data */
  const loadDuels = async () => {
    try {
      const r = await api('duels');
      if (!isCurrent()) return;
      st.duels = r.duels || [];
      st.err = '';
    } catch (e) {
      if (!isCurrent()) return;
      st.err = e.message;
    }
    paintList();
  };
  const loadHot = async () => {
    try {
      const r = await api('boards?type=match&limit=16');
      if (!isCurrent()) return;
      st.hot = (r.boards || []).filter((b) => !b.ended && (b.live || !b.endDate || new Date(b.endDate) > Date.now()) && b.markets?.[0]?.prices?.length === 2 && b.markets[0].prices[0] > 0.03 && b.markets[0].prices[0] < 0.97).slice(0, 6);
    } catch {
      if (!isCurrent()) return;
      st.hot = st.hot || [];
    }
    paintHot();
  };
  const loadRules = async () => {
    try {
      const r = await api('points');
      if (!isCurrent()) return;
      st.rules = { ...DEF_RULES, ...Object.fromEntries(Object.entries(r.rules || {}).filter(([k]) => k.startsWith('duel_'))) };
      setStat('dsPts', `+${num(st.rules.duel_win.pts)}`, `+${num(st.rules.duel_open.pts)} to open · +${num(st.rules.duel_accept.pts)} to accept`);
    } catch {
      /* keep defaults */
    }
    paintRules();
    paintPick();
  };

  /* ---------------------------------------------------------- events */
  const offs = [
    on(root, 'click', '[data-dtab]', (e, b) => {
      st.tab = b.dataset.dtab;
      setSeg(root, 'data-dtab', st.tab);
      setQuery({ tab: st.tab });
      paintList();
    }),
    on(root, 'click', '[data-new]', () => {
      $('#duelNew', root).scrollIntoView({ block: 'start', behavior: 'smooth' });
      setTimeout(() => $('#duelQ', root)?.focus({ preventScroll: true }), 350);
    }),
    on(root, 'input', '#duelQ', (e, i) => search(i.value.trim())),
    on(root, 'click', '[data-opt]', (e, b) => {
      const o = (st.results || []).find((x) => x.id === b.dataset.opt);
      if (o) setPick(o, 0);
    }),
    on(root, 'click', '[data-unpick]', () => { st.pick = null; paintPick(); $('#duelQ', root).focus(); }),
    on(root, 'click', '[data-dside]', (e, b) => { st.side = Number(b.dataset.dside); paintPick(); }),
    on(root, 'click', '[data-hot]', (e, b) => {
      const bd = (st.hot || []).find((x) => String(x.markets[0].id) === b.dataset.hot);
      if (!bd) return;
      const m = bd.markets[0];
      setPick({ id: String(m.id), title: mLabel(bd, m), image: m.image || bd.image, outcomes: sideNames(m), prices: m.prices, category: bd.category }, Number(b.dataset.side));
      $('#duelNew', root).scrollIntoView({ block: 'start', behavior: 'smooth' });
    }),
    on(root, 'input', '#duelNote', (e, t) => { $('#duelCnt', root).textContent = `${t.value.length} / 140`; }),
    on(root, 'submit', '#duelForm', async (e) => {
      e.preventDefault();
      if (!st.pick || st.busy) return;
      if (!(await checkOrvs('holder', 'Opening a duel'))) return;
      st.busy = true;
      els.go.classList.add('loading');
      els.go.disabled = true;
      try {
        const marketId = st.pick.id;
        const { message, signature } = await signAction('Duel', [`Market: ${marketId}`]);
        const r = await api('duels', { method: 'POST', body: { marketId, side: st.side, note: $('#duelNote', root).value.trim(), message, signature } });
        if (!isCurrent()) return;
        toast(`Duel opened: you called ${r.duel?.sideLabel || st.pick.outcomes[st.side]}`);
        $('#duelNote', root).value = '';
        $('#duelCnt', root).textContent = '0 / 140';
        st.pick = null;
        st.focus = r.duel?.id || '';
        st.tab = 'open';
        setSeg(root, 'data-dtab', 'open');
        await loadDuels();
        if (st.focus) $(`#duel-${CSS.escape(st.focus)}`, root)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } catch (err) {
        if (isCurrent()) toastErr(err);
      }
      st.busy = false;
      els.go.classList.remove('loading');
      paintPick();
    }),
    on(root, 'click', '[data-accept]', async (e, b) => {
      b.classList.add('loading');
      try {
        if (!(await requireAuth())) return;
        if (!(await checkOrvs('holder', 'Accepting a duel'))) return;
        const d = (st.duels || []).find((x) => x.id === b.dataset.accept);
        if (d && same(d.creator?.address, state.session?.address)) throw new Error('You cannot accept your own duel');
        const r = await api(`duels/${encodeURIComponent(b.dataset.accept)}/accept`, { method: 'POST' });
        if (!isCurrent()) return;
        toast(`Duel accepted: you hold ${r.duel?.counterLabel || 'the other side'}`);
        st.focus = b.dataset.accept;
        st.tab = 'live';
        setSeg(root, 'data-dtab', 'live');
        await loadDuels();
      } catch (err) {
        if (isCurrent()) toastErr(err);
      } finally {
        b.classList.remove('loading');
      }
    }),
    on(root, 'click', '[data-share]', async (e, b) => {
      await copyText(appUrl(`/duels?tab=all&id=${encodeURIComponent(b.dataset.share)}`));
      toast('Link to this duel copied');
    }),
    on(root, 'click', '[data-refresh]', async (e, b) => { b.classList.add('loading'); await Promise.all([loadDuels(), loadHot()]); b.classList.remove('loading'); }),
  ];
  const unUser = sub('user', () => paintList());
  const unOrvs = sub('orvs', () => { if (isCurrent()) paintPick(); });
  loadOrvs().then(() => loadMyOrvs()).catch(() => null);

  paintRules();
  if (query.market) pickById(query.market, query.side === '1' ? 1 : 0);
  loadRules();
  await loadDuels();
  if (!isCurrent()) return () => {};
  if (st.focus) {
    const d = (st.duels || []).find((x) => x.id === st.focus);
    if (d && st.tab !== 'all' && d.status !== st.tab) { st.tab = d.status; setSeg(root, 'data-dtab', st.tab); paintList(); }
    $(`#duel-${CSS.escape(st.focus)}`, root)?.scrollIntoView({ block: 'center' });
  }
  const stopDuels = every(15000, loadDuels, false);
  const stopHot = every(60000, loadHot);

  return () => {
    stopDuels();
    stopHot();
    unUser();
    unOrvs();
    offs.forEach((f) => f());
  };
}
