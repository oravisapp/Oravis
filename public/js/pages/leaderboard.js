// Leaderboard: outcome traders (public outcome books), perp traders (Hyperliquid public leaderboard), Oravis season points,
// plus a live whale tape of large outcome prints.
import { $, esc, avatar, every, debounce, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state } from '../core/store.js';
import { pageHead, stat, seg, setSeg, empty, skelRows } from '../core/ui.js';
import { setQuery } from '../core/router.js';
import { usd, usdFull, num, cents, pct, ago, shortAddr, timeUTC } from '../core/format.js';

export const title = 'Leaderboard';

const TABS = [['outcomes', 'Outcomes'], ['perps', 'Perps'], ['points', 'Season points']];
const PERIODS = [['DAY', '24h'], ['WEEK', '7d'], ['MONTH', '30d'], ['ALL', 'All']];
const PERIOD_LABEL = Object.fromEntries(PERIODS);
const PERP_BY = [['pnl', 'Day PnL'], ['volume', 'Day volume'], ['account', 'Account value']];
const MINS = [['500', '$500+'], ['1000', '$1K+'], ['5000', '$5K+']];

const signed = (v) => `<span class="${v > 0 ? 'up' : v < 0 ? 'down' : 'muted'}">${v > 0 ? '+' : ''}${usd(v)}</span>`;
const signedFull = (v) => `<span class="${v > 0 ? 'up' : v < 0 ? 'down' : 'muted'}">${v > 0 ? '+' : ''}${usdFull(v, 0)}</span>`;
const rankBadge = (r) => `<span class="lb-rk${r <= 3 ? ` lb-rk${r}` : ''}">${String(r).padStart(2, '0')}</span>`;

function traderCell({ address, name, image, sub = '', verified = false }) {
  const pic = image ? `<img class="avatar sm lb-img" src="${esc(image)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : avatar(address, name, 'sm');
  return `<a class="lb-tr" href="/trader/${esc(address)}">${pic}<span class="lb-trn"><b class="${name ? '' : 'mono'} priv ellipsis">${esc(name || shortAddr(address))}${verified ? ` <span class="soc-ver">${icon('shieldCheck')}</span>` : ''}</b>${sub ? `<small class="mono dim priv">${sub}</small>` : ''}</span></a>`;
}

export default async function render(root, { query, isCurrent }) {
  const st = {
    tab: TABS.some(([k]) => k === query.tab) ? query.tab : 'outcomes',
    period: PERIOD_LABEL[query.period] ? query.period : 'DAY',
    sort: query.sort === 'PNL' ? 'PNL' : 'VOLUME',
    by: PERP_BY.some(([k]) => k === query.by) ? query.by : 'pnl',
    filter: '',
    rows: null,
    meta: {},
    err: null,
    colSort: null,
    colDir: -1,
    trades: null,
    min: '1000',
    season: null,
  };

  root.innerHTML = `<div class="page lb">
    ${pageHead({
    icon: 'podium',
    title: 'Leaderboard',
    tabs: `<span id="lbTabs">${seg(TABS, st.tab)}</span>`,
    actions: '<button class="icon-btn" type="button" id="lbRefresh" aria-label="Refresh">' + icon('refresh') + '</button>',
    below: `<div class="lb-below"><label class="search lb-search">${icon('search')}<input class="input" id="lbQ" placeholder="Filter by 0x wallet or name…" autocomplete="off" spellcheck="false" aria-label="Filter traders"></label><span id="lbCtl" class="lb-ctl"></span><span class="sp"></span><span class="tag" id="lbRanked">— ranked</span><span class="tag hide-s" id="lbSrc"></span></div>`,
    stats: stat('Ranked wallets', '—', '&nbsp;', { dot: true }) + stat('Tracked volume', '—', '&nbsp;') + stat('Top PnL', '—', '&nbsp;') + stat('Live whale prints', '—', '&nbsp;'),
  })}
    <div class="main-side">
      <div class="stack">
        <div class="lb-pod" id="lbPod"></div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('table')}</span><h3 id="lbTblT">Ledger</h3><span class="tag" id="lbTblN">—</span><span class="sp"></span><span class="tag hide-s" id="lbSortTag"></span></div>
          <div class="tbl-wrap" id="lbTbl">${skelRows(8, 22)}</div>
        </div>
      </div>
      <aside class="side-sticky">
        <div class="card">
          <div class="ch"><span class="ic">${icon('whale')}</span><h3>Live whale tape</h3><span class="sp"></span><span class="tag acc"><span class="dot"></span>10s</span></div>
          <div class="cb lb-minseg">${seg(MINS, st.min, 'data-min')}<span class="sub" id="lbTapeN"></span></div>
          <div id="lbTape" class="lb-tape">${skelRows(6, 30)}</div>
        </div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('info')}</span><h3>Data sources</h3></div>
          <div class="cb lb-src">
            <div class="kv"><span>Outcome traders</span><span>Polymarket public leaderboard</span></div>
            <div class="kv"><span>Perp traders</span><span>Hyperliquid public API</span></div>
            <div class="kv"><span>Season points</span><span>Signed Oravis actions</span></div>
            <div class="kv"><span>Whale tape</span><span>Public outcome prints</span></div>
            <p class="sub" style="margin:10px 0 0">Ranks are read live and never edited. Oravis does not execute these trades; open any wallet's dossier for its signed posts and Robinhood Chain activity.</p>
          </div>
        </div>
      </aside>
    </div>
  </div>`;

  const ctlHTML = () => {
    if (st.tab === 'outcomes') return `${seg(PERIODS, st.period, 'data-period')}${seg([['VOLUME', 'Volume'], ['PNL', 'PnL']], st.sort, 'data-sort')}`;
    if (st.tab === 'perps') return seg(PERP_BY, st.by, 'data-by');
    return '';
  };

  /* ---------- normalised rows ---------- */
  const norm = () => {
    if (!st.rows) return [];
    let list = st.rows;
    const f = st.filter.toLowerCase();
    if (f) list = list.filter((r) => r.address.includes(f) || (r.name || '').toLowerCase().includes(f));
    if (st.colSort) list = [...list].sort((a, b) => ((a[st.colSort] ?? -Infinity) - (b[st.colSort] ?? -Infinity)) * st.colDir);
    return list;
  };

  const COLS = {
    outcomes: [
      ['rank', '#', false], ['trader', 'Trader', false], ['pnl', 'PnL', true], ['volume', 'Volume', true], ['eff', 'PnL / volume', true], ['act', '', false],
    ],
    perps: [
      ['rank', '#', false], ['trader', 'Trader', false], ['accountValue', 'Account value', true], ['dayPnl', 'Day PnL', true], ['dayRoi', 'Day ROI', true], ['monthPnl', '30d PnL', true], ['dayVolume', 'Day volume', true], ['act', '', false],
    ],
    points: [
      ['rank', '#', false], ['trader', 'Wallet', false], ['tier', 'Tier', false], ['total', 'Points', true], ['top', 'Top pillar', false], ['act', '', false],
    ],
  };
  const tierOf = (total) => {
    const tiers = st.season?.tiers || [];
    let t = tiers[0];
    for (const x of tiers) if (total >= x.min) t = x;
    return t?.name || '—';
  };
  const topPillar = (p) => {
    const e = Object.entries(p || {}).sort((a, b) => b[1] - a[1])[0];
    return e ? `${e[0]} · ${num(Math.round(e[1]))}` : '—';
  };

  const cell = (r, k) => {
    if (k === 'rank') return `<td>${rankBadge(r.rank)}</td>`;
    if (k === 'trader') return `<td class="lb-tdtr">${traderCell({ address: r.address, name: r.name, image: r.image, verified: r.verified, sub: r.x ? `@${esc(r.x)}` : r.name ? esc(shortAddr(r.address)) : '' })}</td>`;
    if (k === 'act') {
      const venue = st.tab === 'outcomes' ? `https://polymarket.com/profile/${r.address}` : st.tab === 'perps' ? `https://app.hyperliquid.xyz/explorer/address/${r.address}` : null;
      return `<td class="r nowrap">${venue ? `<a class="btn xs" href="${esc(venue)}" target="_blank" rel="noopener" title="Open on the source venue">Venue ${icon('ext')}</a> ` : ''}<a class="btn xs" href="/trader/${esc(r.address)}">Dossier ${icon('arrowR')}</a></td>`;
    }
    if (k === 'pnl' || k === 'dayPnl' || k === 'monthPnl') return `<td class="r m">${signedFull(r[k])}</td>`;
    if (k === 'volume' || k === 'accountValue' || k === 'dayVolume') return `<td class="r m">${r[k] ? usdFull(r[k], 0) : '<span class="dim">—</span>'}</td>`;
    if (k === 'eff') return `<td class="r m ${r.eff > 0 ? 'up' : r.eff < 0 ? 'down' : 'muted'}">${Number.isFinite(r.eff) ? `${(r.eff * 100).toFixed(2)}%` : '—'}</td>`;
    if (k === 'dayRoi') return `<td class="r m ${r.dayRoi > 0 ? 'up' : r.dayRoi < 0 ? 'down' : 'muted'}">${r.dayRoi ? `${r.dayRoi > 0 ? '+' : ''}${(r.dayRoi * 100).toFixed(2)}%` : '—'}</td>`;
    if (k === 'tier') return `<td><span class="tag ${r.total >= 250 ? 'acc' : ''}">${esc(tierOf(r.total))}</span></td>`;
    if (k === 'total') return `<td class="r m up">${num(r.total, r.total % 1 ? 1 : 0)}</td>`;
    if (k === 'top') return `<td class="m muted">${esc(topPillar(r.pillars))}</td>`;
    return '<td></td>';
  };

  const paintTable = () => {
    const box = $('#lbTbl', root);
    $('#lbTblT', root).textContent = st.tab === 'outcomes' ? 'Outcome trader ledger' : st.tab === 'perps' ? 'Perp trader ledger' : 'Season 1 standings';
    if (st.err) { box.innerHTML = empty(`Could not load rankings: ${esc(st.err)}`, 'alert'); return; }
    if (!st.rows) { box.innerHTML = skelRows(8, 22); return; }
    const rows = norm();
    $('#lbTblN', root).textContent = num(rows.length);
    const cols = COLS[st.tab];
    const sortName = st.colSort ? cols.find((c) => c[0] === st.colSort)?.[1] : st.tab === 'outcomes' ? (st.sort === 'PNL' ? 'PnL' : 'Volume') : st.tab === 'perps' ? PERP_BY.find((b) => b[0] === st.by)[1] : 'Points';
    $('#lbSortTag', root).textContent = `Sort: ${sortName} · ${st.colSort && st.colDir === 1 ? 'asc' : 'desc'}`;
    if (!rows.length) {
      box.innerHTML = st.tab === 'points' && !st.filter
        ? `${empty('No season points yet. Verify a wallet and sign the daily check-in to open the standings.', 'medal')}<div class="fd-emptyb"><a class="btn primary" href="/points">${icon('medal')}Earn the first points</a></div>`
        : st.tab === 'perps' && st.meta.loading ? empty('The perp leaderboard is still loading from the Hyperliquid public API. Refresh in a few seconds.', 'clock')
          : empty(st.filter ? `No ranked wallet matches “${esc(st.filter)}”.` : 'No ranked wallets for this window yet.', 'search');
      return;
    }
    box.innerHTML = `<table class="tbl lb-tbl"><thead><tr>${cols.map(([k, label, sortable]) => `<th class="${sortable ? 'sortable' : ''} ${['pnl', 'volume', 'eff', 'accountValue', 'dayPnl', 'dayRoi', 'monthPnl', 'dayVolume', 'total', 'act'].includes(k) ? 'r' : ''} ${st.colSort === k ? 'lb-on' : ''}" ${sortable ? `data-col="${k}"` : ''}>${esc(label)}${sortable ? icon(st.colSort === k ? (st.colDir === 1 ? 'up' : 'down') : 'filter', 'lb-si') : ''}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((r) => `<tr class="${me() === r.address ? 'sel' : ''}">${cols.map(([k]) => cell(r, k)).join('')}</tr>`).join('')}</tbody></table>`;
  };
  const me = () => state.session?.address || state.wallet.address || null;

  const podCard = (r) => {
    const metrics = st.tab === 'outcomes'
      ? [['Volume', usd(r.volume), PERIOD_LABEL[st.period]], ['PnL', signed(r.pnl), r.volume ? `${((r.pnl / r.volume) * 100).toFixed(2)}% of volume` : '—']]
      : st.tab === 'perps'
        ? [['Day PnL', signed(r.dayPnl), r.dayRoi ? `${(r.dayRoi * 100).toFixed(2)}% ROI` : '—'], ['Account', usd(r.accountValue), r.monthPnl ? `30d ${r.monthPnl > 0 ? '+' : ''}${usd(r.monthPnl)}` : '30d —']]
        : [['Points', `<span class="up">${num(r.total, r.total % 1 ? 1 : 0)}</span>`, esc(tierOf(r.total))], ['Top pillar', esc(topPillar(r.pillars).split(' · ')[0]), esc(topPillar(r.pillars).split(' · ')[1] || '')]];
    return `<div class="card lb-pc${r.rank === 1 ? ' glow' : ''}">
      <div class="row lb-pch">${rankBadge(r.rank)}${traderCell({ address: r.address, name: r.name, image: r.image, verified: r.verified, sub: r.name ? esc(shortAddr(r.address)) : '' })}</div>
      <div class="lb-pm">${metrics.map(([l, v, s]) => `<div><span class="lbl">${l}</span><span class="val">${v}</span><span class="sub mono">${s}</span></div>`).join('')}</div>
      <div class="lb-pb"><a class="btn sm" href="/trader/${esc(r.address)}">Dossier ${icon('arrowR')}</a>${st.tab === 'points' ? `<a class="btn sm" href="/points?address=${esc(r.address)}">Breakdown ${icon('medal')}</a>` : `<a class="btn sm" href="${esc(st.tab === 'outcomes' ? `https://polymarket.com/profile/${r.address}` : `https://app.hyperliquid.xyz/explorer/address/${r.address}`)}" target="_blank" rel="noopener">Venue ${icon('ext')}</a>`}</div>
    </div>`;
  };
  const paintPod = () => {
    const pod = $('#lbPod', root);
    const top = (st.rows || []).slice(0, 3);
    pod.innerHTML = st.rows ? top.map(podCard).join('') : [0, 1, 2].map(() => '<div class="card skel" style="height:172px"></div>').join('');
    pod.hidden = st.rows !== null && !top.length;
  };

  const paintStats = () => {
    const g = $('.statgrid', root);
    const rows = st.rows || [];
    const tr = st.trades || [];
    const maxPrint = tr.reduce((m, t) => Math.max(m, t.notional), 0);
    const whale = stat('Live whale prints', st.trades ? num(tr.length) : '—', st.trades ? `${MINS.find((m) => m[0] === st.min)[1]} · max ${usd(maxPrint)}` : 'loading…');
    if (st.tab === 'points') {
      const s = st.season?.stats;
      g.innerHTML = stat('Season wallets', s ? num(s.wallets) : '—', 'Wallets with points', { dot: true })
        + stat('Points issued', s ? num(Math.round(s.totalPoints)) : '—', s ? `${num(s.events)} verified actions` : '&nbsp;')
        + stat('Top wallet', rows[0] ? esc(rows[0].name || shortAddr(rows[0].address)) : '—', rows[0] ? `${num(rows[0].total, rows[0].total % 1 ? 1 : 0)} pts` : 'No points yet', { cls: 'priv' })
        + whale;
      return;
    }
    if (st.tab === 'perps') {
      const best = rows.reduce((b, r) => (!b || r.dayPnl > b.dayPnl ? r : b), null);
      const acct = rows.reduce((s, r) => s + (r.accountValue || 0), 0);
      g.innerHTML = stat('Ranked accounts', st.meta.total ? num(st.meta.total) : '—', `Top ${rows.length} shown · ${PERP_BY.find((b) => b[0] === st.by)[1]}`, { dot: true })
        + stat('Account value', rows.length ? usd(acct) : '—', `Across top ${rows.length}`)
        + stat('Top day PnL', best ? signed(best.dayPnl) : '—', best ? `<span class="priv">${esc(best.name || shortAddr(best.address))}</span>` : '&nbsp;')
        + whale;
      return;
    }
    const vol = rows.reduce((s, r) => s + (r.volume || 0), 0);
    const best = rows.reduce((b, r) => (!b || r.pnl > b.pnl ? r : b), null);
    g.innerHTML = stat('Ranked wallets', st.rows ? num(rows.length) : '—', `Outcome books · ${PERIOD_LABEL[st.period]}`, { dot: true })
      + stat('Tracked volume', st.rows ? usd(vol) : '—', `Top ${rows.length} · ${PERIOD_LABEL[st.period]}`)
      + stat('Top PnL', best ? signed(best.pnl) : '—', best ? `<span class="priv">${esc(best.name || shortAddr(best.address))}</span>` : '&nbsp;')
      + whale;
  };

  const paintMeta = () => {
    $('#lbCtl', root).innerHTML = ctlHTML();
    $('#lbRanked', root).textContent = st.rows ? `${num(st.tab === 'perps' && st.meta.total ? st.meta.total : st.rows.length)} ranked` : '— ranked';
    $('#lbSrc', root).innerHTML = `<span class="dot" style="width:6px;height:6px"></span>${st.tab === 'outcomes' ? 'Polymarket public data' : st.tab === 'perps' ? 'Hyperliquid public API' : 'Signed Oravis actions'}`;
  };
  const paintAll = () => { paintMeta(); paintPod(); paintTable(); paintStats(); };

  let seq = 0;
  const load = async () => {
    const id = ++seq;
    st.err = null;
    try {
      if (st.tab === 'outcomes') {
        const r = await api(`leaderboard/outcomes?period=${st.period}&sort=${st.sort}`);
        if (id !== seq || !isCurrent()) return;
        st.rows = r.rows.map((x) => ({ rank: x.rank, address: x.wallet, name: x.name, image: x.image, x: x.x, verified: x.verified, pnl: x.pnl, volume: x.volume, eff: x.volume ? x.pnl / x.volume : null }));
        st.meta = {};
      } else if (st.tab === 'perps') {
        const r = await api(`leaderboard/perps?by=${st.by}`);
        if (id !== seq || !isCurrent()) return;
        st.rows = r.rows.map((x, i) => ({ rank: i + 1, ...x }));
        st.meta = { total: r.total, at: r.at, loading: r.loading };
      } else {
        const r = await api('points');
        if (id !== seq || !isCurrent()) return;
        st.season = r;
        st.rows = r.standings.map((x) => ({ rank: x.rank, address: x.address, name: x.user?.handle ? `@${x.user.handle}` : null, verified: x.user?.verified, total: x.total, pillars: x.pillars }));
        st.meta = {};
      }
    } catch (e) {
      if (id !== seq || !isCurrent()) return;
      st.err = e.message;
      st.rows = [];
    }
    paintAll();
  };

  /* ---------- whale tape ---------- */
  const paintTape = () => {
    const box = $('#lbTape', root);
    if (!st.trades) return;
    $('#lbTapeN', root).textContent = `${num(st.trades.length)} prints`;
    box.innerHTML = st.trades.length
      ? st.trades.slice(0, 16).map((t) => `<div class="lb-tp">
          <span class="tag ${t.side === 'BUY' ? 'acc' : 'no'}">${esc(t.side)}</span>
          <div class="lb-tpb"><div class="ellipsis lb-tpt" title="${esc(t.title)}">${t.icon ? `<img class="mimg sm" src="${esc(t.icon)}" alt="" loading="lazy" onerror="this.style.display='none'">` : ''}<span class="ellipsis">${esc(t.outcome)} · ${esc(t.title)}</span></div>
            <div class="row lb-tpm"><a class="mono priv ellipsis" href="/trader/${esc(t.wallet)}">${esc(t.name || shortAddr(t.wallet))}</a><span class="sp"></span><span class="mono dim" title="${esc(timeUTC(t.ts))}">${ago(t.ts)}</span></div></div>
          <div class="lb-tpv"><b class="mono">${usd(t.notional)}</b><small class="mono dim">@ ${cents(t.price)}</small></div>
        </div>`).join('')
      : empty(`No outcome prints of ${esc(MINS.find((m) => m[0] === st.min)[1])} in the latest tape. Lower the threshold or wait for the next sweep.`, 'whale');
  };
  const loadTape = async () => {
    const min = st.min;
    const r = await api(`trades?min=${min}`);
    if (!isCurrent() || min !== st.min) return;
    st.trades = r.trades;
    paintTape();
    paintStats();
  };

  /* ---------- events ---------- */
  const offs = [];
  offs.push(on(root, 'click', '#lbTabs [data-tab]', (e, b) => {
    if (b.dataset.tab === st.tab) return;
    st.tab = b.dataset.tab;
    st.rows = null;
    st.colSort = null;
    setSeg($('#lbTabs', root), 'data-tab', st.tab);
    setQuery({ tab: st.tab === 'outcomes' ? null : st.tab });
    paintAll();
    load();
  }));
  offs.push(on(root, 'click', '[data-period]', (e, b) => { st.period = b.dataset.period; st.rows = null; setQuery({ period: st.period === 'DAY' ? null : st.period }); paintAll(); load(); }));
  offs.push(on(root, 'click', '[data-sort]', (e, b) => { st.sort = b.dataset.sort; st.rows = null; st.colSort = null; setQuery({ sort: st.sort === 'VOLUME' ? null : st.sort }); paintAll(); load(); }));
  offs.push(on(root, 'click', '[data-by]', (e, b) => { st.by = b.dataset.by; st.rows = null; st.colSort = null; setQuery({ by: st.by === 'pnl' ? null : st.by }); paintAll(); load(); }));
  offs.push(on(root, 'click', 'th[data-col]', (e, th) => {
    const k = th.dataset.col;
    if (st.colSort === k) st.colDir = -st.colDir; else { st.colSort = k; st.colDir = -1; }
    paintTable();
  }));
  offs.push(on(root, 'click', '[data-min]', (e, b) => {
    st.min = b.dataset.min;
    setSeg(root, 'data-min', st.min);
    st.trades = null;
    $('#lbTape', root).innerHTML = skelRows(5, 30);
    loadTape().catch((err) => { if (isCurrent()) $('#lbTape', root).innerHTML = empty(esc(err.message), 'alert'); });
  }));
  offs.push(on(root, 'click', '#lbRefresh', async (e, b) => {
    b.classList.add('loading');
    await Promise.allSettled([load(), loadTape()]);
    b.classList.remove('loading');
  }));
  const q = $('#lbQ', root);
  const onQ = debounce(() => { st.filter = q.value.trim(); paintTable(); }, 150);
  q.addEventListener('input', onQ);

  paintAll();
  // Season tiers are needed for the points tab labels; fetch once in the background.
  if (st.tab !== 'points') api('points').then((r) => { st.season = r; }).catch(() => {});
  const stopTape = every(10000, () => loadTape().catch((err) => {
    if (isCurrent() && !st.trades) $('#lbTape', root).innerHTML = empty(esc(err.message), 'alert');
  }));
  const stopRows = every(60000, load, false);
  await load();

  return () => {
    offs.forEach((f) => f());
    q.removeEventListener('input', onQ);
    stopTape();
    stopRows();
  };
}
