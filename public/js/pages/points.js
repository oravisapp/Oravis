// Season 1 points: tiers, earning rules, standings, the connected (or checked) wallet's breakdown including the
// Robinhood Chain pillar, the daily signed check-in and referral binding. Token drops and rebate payouts are not live yet.
import { $, esc, avatar, copyText, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub, me, refreshUser } from '../core/store.js';
import { signAction, requireAuth, openConnect, CHAIN } from '../core/wallet.js';
import { pageHead, stat, seg, setSeg, empty, skelRows, xVia } from '../core/ui.js';
import { toast, toastErr } from '../core/overlay.js';
import { setQuery, appUrl } from '../core/router.js';
import { num, shortAddr, compact } from '../core/format.js';
import { eventsHTML } from './profile.js';
import { orvs, loadOrvs, fmtOrvs } from '../core/orvs.js';
import { pl } from './feed.js';

export const title = 'Season 1 Points';

const PILLARS = {
  activity: { icon: 'calendar', name: 'Daily activity', desc: 'Sign a free check-in message once per UTC day. Verifying your wallet counts as that day’s check-in.', cta: ['checkin', 'Check in'] },
  identity: { icon: 'at', name: 'Identity', desc: 'Claim a wallet-signed @handle for your public dossier.', cta: ['/profile', 'Claim handle'] },
  social: { icon: 'feed', name: 'Social dispatches', desc: 'Publish signed posts, and earn when traders like your calls or follow you.', cta: ['/feed', 'Open feed'] },
  builder: { icon: 'codeBox', name: 'Builders', desc: 'Register a builder code, mint action links that get clicked, and propose markets the community upvotes.', cta: ['/builders', 'Builder codes'] },
  duels: { icon: 'swords', name: 'PvP duels', desc: 'Open, accept and win signed reputation duels settled on live books.', cta: ['/duels', 'Open duels'] },
  agents: { icon: 'agents', name: 'Agent desks', desc: 'Runs of the agent desks against live books.', cta: ['/agents', 'Agents'], soon: true },
  chain: { icon: 'link', name: 'Robinhood Chain', desc: 'Your wallet’s transaction count on Robinhood Chain, read live from the RPC every time points are checked.', rules: [['Transaction sent on Robinhood Chain', '+4', 'cap 2,500']], cta: [`${CHAIN.explorer}`, 'Blockscout'] },
  referral: { icon: 'gift', name: 'Referrals', desc: 'Earn 10% of every referred wallet’s base points; wallets that bind a code get a +5% boost on every award.', rules: [['Referred wallet earns points', '10%', 'of their base'], ['Bound a referral code', '+5%', 'on every award']], cta: ['#ref', 'Invite'] },
};
const ORDER = ['activity', 'identity', 'social', 'builder', 'duels', 'chain', 'referral', 'agents'];

const fmtPts = (v) => num(v, v % 1 ? 1 : 0);

export default async function render(root, { query, isCurrent }) {
  const st = {
    tab: query.tab === 'standings' ? 'standings' : 'rules',
    season: null,
    focus: null, // points payload of the wallet being shown
    focusAddr: /^0x[0-9a-fA-F]{40}$/.test(query.address || '') ? query.address.toLowerCase() : null,
    checked: false, // focus is a pasted wallet rather than mine
    loadingFocus: false,
  };
  if (st.focusAddr) st.checked = true;

  root.innerHTML = `<div class="page pt">
    ${pageHead({
    icon: 'medal',
    title: 'Season 1 Points',
    tabs: '<span id="ptTabs"></span>',
    actions: `<button type="button" class="btn sm acc" data-checkin>${icon('calendar')}Daily check-in</button><button class="icon-btn" type="button" id="ptRefresh" aria-label="Refresh">${icon('refresh')}</button>`,
    below: `<form class="pt-below" id="ptCheck" autocomplete="off"><label class="search pt-search">${icon('search')}<input class="input mono" name="a" placeholder="Paste any 0x wallet to check its points…" spellcheck="false" aria-label="Wallet address"></label><button class="btn sm acc" type="submit">${icon('shieldCheck')}Check 0x</button><span id="ptTop" class="row pt-top"></span></form>`,
    stats: stat('Checked points', '—', '&nbsp;', { dot: true }) + stat('Tier & rebate', '—', '&nbsp;') + stat('Season wallets', '—', '&nbsp;') + stat('Referral boost', '—', '&nbsp;'),
  })}
    <div class="main-side">
      <div class="stack">
        <div class="card" id="ptDossier">${skelRows(4, 22)}</div>
        <div id="ptBody"></div>
      </div>
      <aside class="side-sticky">
        <div class="card" id="ptRef"></div>
        <div class="card" id="ptLadder">${skelRows(5, 26)}</div>
        <div class="card" id="ptSeason">${skelRows(2, 20)}</div>
      </aside>
    </div>
  </div>`;
  const q = (s) => $(s, root);

  /* ---------- painters ---------- */
  const paintTabs = () => {
    const n = st.season?.standings.length;
    q('#ptTabs').innerHTML = seg([['rules', 'Earning pillars', ORDER.length], ['standings', 'Standings', n ?? null]], st.tab);
  };
  const paintTop = () => {
    const top = (st.season?.standings || []).slice(0, 2);
    q('#ptTop').innerHTML = top.map((r) => `<button type="button" class="tag pt-chip ${st.focusAddr === r.address ? 'acc' : ''}" data-check="${esc(r.address)}">#${String(r.rank).padStart(2, '0')} <span class="priv">${esc(r.user?.handle ? `@${r.user.handle}` : shortAddr(r.address))}</span></button>`).join('');
  };
  const paintStats = () => {
    const f = st.focus;
    const s = st.season?.stats;
    const t = f?.tier;
    q('.statgrid').innerHTML = stat('Checked points', f ? fmtPts(f.total) : '—', f ? `<span class="priv">${f.rank ? `Rank #${num(f.rank)}` : 'Unranked'} · ${esc(shortAddr(f.address))}</span>` : 'Connect or paste a wallet', { dot: true, cls: f ? 'up' : '' })
      + stat('Tier & rebate', t ? esc(t.name) : '—', t ? `${t.bps} bps rebate · ${t.boost.toFixed(2)}x · payouts soon` : 'Five tiers · up to 35 bps')
      + stat('Season wallets', s ? num(s.wallets) : '—', s ? `${compact(s.totalPoints)} pts issued` : '&nbsp;')
      + stat('Referral boost', f ? `+${fmtPts(f.referral)} pts` : '—', f ? `${pl(f.referees, 'ref')} · ${esc(f.referralCode)}` : '+10% / +5%');
  };

  // $ORVS amount (held + staked) that reaches each tier, or null while $ORVS is off. Tier 0 needs nothing.
  const orvsMin = (i) => (orvs.info?.live && i > 0 ? orvs.info.tiers[i - 1]?.min ?? null : null);
  // Index of the tier a wallet holds: the server's effective tier (points or $ORVS, whichever is higher).
  const tierIdx = (f) => {
    const tiers = st.season?.tiers || [];
    if (!f) return -1;
    const i = tiers.findIndex((t) => t.name === f.tier?.name);
    if (i >= 0) return i;
    let cur = 0;
    tiers.forEach((t, k) => { if (f.total >= t.min) cur = k; });
    return cur;
  };
  const ladderHTML = (f) => {
    const tiers = st.season?.tiers || [];
    const cur = tierIdx(f);
    return tiers.map((t, i) => `<div class="pt-tl ${f && i === cur ? 'on' : ''} ${f && i < cur ? 'done' : ''}"><b>${esc(t.name)}</b><small class="mono">${compact(t.min)}+${orvsMin(i) ? ` · ${compact(orvsMin(i))} $ORVS` : ''} · ${t.bps} bps</small></div>`).join('');
  };

  const paintDossier = () => {
    const box = q('#ptDossier');
    const f = st.focus;
    if (st.loadingFocus) { box.innerHTML = skelRows(4, 22); return; }
    if (!f) {
      box.innerHTML = `<div class="ch"><span class="ic">${icon('shieldCheck')}</span><h3>Wallet dossier</h3><span class="sp"></span><span class="tag">Not connected</span></div>
        <div class="cb pt-guest"><div class="pt-ladder pt-ladder-row">${ladderHTML(null)}</div>
        <div class="row wrap pt-guest-r"><p class="sub grow" style="margin:0">Connect your wallet to see your Season 1 total, tier, Robinhood Chain pillar and every signed action that earned points, or paste any 0x wallet above.</p><button type="button" class="btn white" data-connect>${icon('wallet')}Connect Wallet</button></div></div>`;
      return;
    }
    const t = f.tier;
    const tiers = st.season?.tiers || [];
    const idx = Math.max(0, tiers.findIndex((x) => x.name === t.name));
    const overall = tiers.length > 1 ? Math.min(100, ((idx + (t.next ? t.progress : 0)) / (tiers.length - 1)) * 100) : 0;
    const topPct = f.rank && f.of ? Math.max(0.1, (f.rank / f.of) * 100) : null;
    const pillars = Object.entries(f.pillars || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    if (f.chainPts) pillars.push(['chain', f.chainPts]);
    pillars.sort((a, b) => b[1] - a[1]);
    const mine = me() === f.address;
    box.innerHTML = `<div class="ch pt-dh"><span class="ic">${icon('shieldCheck')}</span><h3>${mine ? 'Your dossier' : 'Checked wallet dossier'}</h3><span class="tag mono priv">${esc(shortAddr(f.address))}</span><span class="sp"></span><span class="tag acc hide-s">${esc(t.name)} · ${t.bps} bps</span><a class="btn xs" href="/trader/${esc(f.address)}">Dossier ${icon('arrowR')}</a><a class="btn xs hide-s" href="${CHAIN.explorer}/address/${esc(f.address)}" target="_blank" rel="noopener">Blockscout ${icon('ext')}</a></div>
      <div class="cb col gap12">
        <div class="box pt-total">
          <div class="pt-tot-row">
            <div><span class="lbl">Total season allocation</span><div class="row pt-big"><span class="val xl">${fmtPts(f.total)}</span><span class="mono up pt-unit">pts</span></div>
              <div class="sub mono">${f.rank ? `Rank #${num(f.rank)} / ${num(f.of)}${topPct ? ` · top ${topPct < 1 ? topPct.toFixed(1) : Math.round(topPct)}%` : ''}` : 'Not ranked yet: earn any points to enter the standings'}</div></div>
            <div class="pt-reb"><b class="mono">${t.bps} bps fee rebate · ${t.boost.toFixed(2)}x boost</b><span class="sub">${t.via === 'orvs' ? `${esc(t.name)} through $ORVS · ${fmtOrvs(f.orvs?.total)} held + staked` : t.next ? `${num(Math.ceil(t.next.min - f.total))} pts to ${esc(t.next.name)}` : 'Top tier unlocked'}</span>${f.orvs && t.via !== 'orvs' ? `<span class="sub">$ORVS path: ${fmtOrvs(f.orvs.total)} held + staked</span>` : ''}<span class="sub">Rebate payouts <span class="soon">SOON</span></span></div>
          </div>
          <div class="bar thick pt-bar"><i style="width:${Math.max(1.5, overall).toFixed(1)}%"></i></div>
          <div class="pt-ladder pt-ladder-row">${ladderHTML(f)}</div>
        </div>
        <div class="grid g3 pt-boxes">
          <div class="box"><span class="lbl">Signed actions</span><span class="val">+${fmtPts(f.base)} pts</span><span class="sub">Check-ins, posts, builders &amp; duels</span></div>
          <div class="box"><span class="lbl">Robinhood Chain</span><span class="val">+${fmtPts(f.chainPts)} pts</span><span class="sub mono">${f.chain ? `${num(f.chain.txCount)} tx × 4 · cap 2,500` : 'RPC unavailable right now'}</span></div>
          <div class="box"><span class="lbl">Referrals</span><span class="val">+${fmtPts(f.referral)} pts</span><span class="sub">${pl(f.referees, 'wallet')} · +10% / +5%</span></div>
        </div>
        ${pillars.length ? `<div class="pt-pills">${pillars.map(([k, v]) => `<div class="pt-pill"><span class="row"><span class="pt-pi">${icon(PILLARS[k]?.icon || 'dot')}</span><span class="grow">${esc(PILLARS[k]?.name || k)}</span><b class="mono">${fmtPts(v)}</b></span><div class="bar"><i style="width:${Math.max(2, (v / Math.max(1, f.total)) * 100).toFixed(1)}%"></i></div></div>`).join('')}</div>` : ''}
        <details class="pt-evd" ${f.events?.length ? '' : 'open'}><summary><span class="lbl">Recent point events</span><span class="tag">${num(f.events?.length || 0)}</span></summary>${eventsHTML(f.events)}</details>
      </div>`;
  };

  const rulesFor = (key) => {
    const R = st.season?.rules || {};
    if (PILLARS[key].rules) return PILLARS[key].rules;
    return Object.values(R).filter((r) => r.pillar === key).map((r) => [r.label, `+${r.pts}`, r.once ? 'once' : `${r.daily}/day`]);
  };
  const paintBody = () => {
    const box = q('#ptBody');
    if (!st.season) { box.innerHTML = `<div class="card">${skelRows(5, 30)}</div>`; return; }
    if (st.tab === 'standings') {
      const rows = st.season.standings;
      box.innerHTML = `<div class="card"><div class="ch"><span class="ic">${icon('podium')}</span><h3>Season 1 standings</h3><span class="tag">${num(rows.length)}</span><span class="sp"></span><a class="btn xs" href="/leaderboard?tab=points">Leaderboard ${icon('arrowR')}</a></div>
        ${rows.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>#</th><th>Wallet</th><th>Tier</th><th class="r">Points</th><th class="r"></th></tr></thead><tbody>${rows.map((r) => {
    const tiers = st.season.tiers;
    let tn = tiers[0].name;
    for (const x of tiers) if (r.total >= x.min) tn = x.name;
    return `<tr class="${me() === r.address ? 'sel' : ''}"><td><span class="lb-rk${r.rank <= 3 ? ` lb-rk${r.rank}` : ''}">${String(r.rank).padStart(2, '0')}</span></td><td><a class="lb-tr" href="/trader/${esc(r.address)}">${avatar(r.address, r.user?.handle, 'sm')}<span class="lb-trn"><b class="priv ellipsis ${r.user?.handle ? '' : 'mono'}">${esc(r.user?.handle ? `@${r.user.handle}` : shortAddr(r.address))}</b></span></a></td><td><span class="tag ${r.total >= 250 ? 'acc' : ''}">${esc(tn)}</span></td><td class="r m up">${fmtPts(r.total)}</td><td class="r"><button type="button" class="btn xs" data-check="${esc(r.address)}">Breakdown</button></td></tr>`;
  }).join('')}</tbody></table></div>`
    : `${empty('No wallet has earned points yet this season. Verify your wallet and sign the daily check-in to take rank #1.', 'medal')}<div class="fd-emptyb"><button type="button" class="btn primary" data-checkin>${icon('calendar')}Sign the first check-in</button></div>`}</div>`;
      return;
    }
    const f = st.focus;
    box.innerHTML = `<div class="grid g2 pt-grid">${ORDER.map((k) => {
      const P = PILLARS[k];
      const rules = rulesFor(k);
      const yours = f ? (k === 'chain' ? f.chainPts : k === 'referral' ? f.referral : f.pillars?.[k] || 0) : null;
      const [href, label] = P.cta;
      const ext = href.startsWith('http');
      const cta = href === 'checkin' ? `<button type="button" class="btn sm" data-checkin>${label} ${icon('arrowR')}</button>`
        : href === '#ref' ? `<button type="button" class="btn sm" data-goref>${label} ${icon('arrowR')}</button>`
          : `<a class="btn sm" href="${esc(ext && f ? `${href}/address/${f.address}` : href)}"${ext ? ' target="_blank" rel="noopener"' : ''}>${label} ${icon(ext ? 'ext' : 'arrowR')}</a>`;
      return `<div class="card pt-pc">
        <div class="row"><span class="pt-pic">${icon(P.icon)}</span><span class="sp"></span>${P.soon ? '<span class="tag warn">Tracking soon</span>' : `<span class="tag acc">${rules.length > 1 && /^\+\d/.test(rules[0]?.[1] || '') ? `up to +${Math.max(...rules.map((r) => Number(String(r[1]).replace(/[^\d.]/g, '')) || 0))}` : esc(rules[0]?.[1] || '')}</span>`}</div>
        <div><h4>${esc(P.name)}</h4><p class="sub">${esc(P.desc)}</p></div>
        <div class="pt-rules">${rules.map(([l, p, lim]) => `<div><span class="grow ellipsis">${esc(l)}</span><b class="mono up">${esc(p)}</b><small class="mono dim">${esc(lim)}</small></div>`).join('')}</div>
        <div class="row pt-pcf"><span class="mono sub">${yours === null ? 'Connect to see yours' : `Yours: <b class="${yours ? 'up' : ''}">${fmtPts(yours)} pts</b>`}</span><span class="sp"></span>${cta}</div>
      </div>`;
    }).join('')}</div>`;
  };

  const paintRef = () => {
    const box = q('#ptRef');
    const f = st.focus && me() === st.focus.address ? st.focus : null;
    const signedIn = Boolean(state.session);
    const pre = query.ref ? String(query.ref).toUpperCase().slice(0, 16) : '';
    const link = f ? appUrl(`/points?ref=${f.referralCode}`) : '';
    box.innerHTML = `<div class="ch"><span class="ic">${icon('gift')}</span><h3>Referrals</h3><span class="sp"></span><span class="tag acc">+10% / +5%</span></div>
      <div class="cb col gap12" id="ref">
        <div class="box"><span class="lbl">Referral network</span><p class="sub" style="margin:6px 0 0">Earn 10% of the base points of every wallet you refer. Wallets that bind a code get a +5% boost on every award.</p></div>
        ${f ? `<div class="pf-ref"><span class="mono ellipsis">${esc(link.replace(/^https?:\/\//, ''))}</span><button type="button" class="btn xs" data-copyref>${icon('copy')}Copy</button></div>
          <div class="sub">${pl(f.referees, 'wallet')} referred · +${fmtPts(f.referral)} pts earned</div>` : ''}
        <div class="lbl">Activate +5% referee boost</div>
        ${f?.referrer ? `<div class="notice acc">${icon('check')}<div>Bound to <a href="/trader/${esc(f.referrer)}" class="mono priv">${esc(shortAddr(f.referrer))}</a>. Your awards carry the +5% boost.</div></div>`
    : `<form class="row pt-bind" data-bind><input class="input mono" name="code" maxlength="16" placeholder="OR-XXXXXX" value="${esc(pre)}" aria-label="Referral code" autocomplete="off" spellcheck="false"><button class="btn sm" type="submit">${signedIn ? 'Bind +5%' : 'Sign in & bind'}</button></form>`}
        ${f ? `<div class="grid g2"><a class="btn sm" href="https://x.com/intent/post?text=${encodeURIComponent('Earning Season 1 points on Oravis, agentic prediction markets on Robinhood Chain.')}&url=${encodeURIComponent(link)}${xVia()}" target="_blank" rel="noopener">${icon('xlogo')}Post on X</a><button type="button" class="btn sm" data-copyref>${icon('copy')}Copy link</button></div>`
    : `<button type="button" class="btn white block" data-connect>${icon('wallet')}Connect Wallet</button>`}
      </div>`;
  };

  const paintLadder = () => {
    const s = st.season;
    if (!s) return;
    const cur = tierIdx(st.focus);
    q('#ptLadder').innerHTML = `<div class="ch"><span class="ic">${icon('layers')}</span><h3>Rebate ladder</h3><span class="sp"></span><span class="tag">Up to ${s.tiers[s.tiers.length - 1].bps} bps</span></div>
      <div class="cb col pt-lad">${s.tiers.map((t, i) => `<div class="pt-li ${i === cur ? 'on' : ''}"><div class="grow"><b>${esc(t.name)}${i === cur ? ' <span class="tag acc">Active</span>' : ''}</b><small class="mono">${num(t.min)}+ pts${orvsMin(i) ? ` or ${fmtOrvs(orvsMin(i))} $ORVS` : ''}</small></div><div class="r"><b class="mono">${t.bps ? `${t.bps} bps` : 'Standard'}</b><small class="mono">${t.boost.toFixed(2)}x</small></div></div>`).join('')}
        ${orvs.info?.live ? `<div class="notice acc pt-soon">${icon('coins')}<div>Your tier is the higher of your points tier and your $ORVS tier. Tokens in your wallet and tokens <a href="/stake">staked</a> both count, and the boost multiplies every award.</div></div>` : `<div class="notice pt-soon">${icon('clock')}<div>Points are tracked from verified, signed actions. Fee rebate payouts are <b>Coming soon</b>.</div></div>`}
      </div>`;
  };
  const paintSeason = () => {
    const s = st.season?.stats;
    if (!s) return;
    q('#ptSeason').innerHTML = `<div class="ch"><span class="ic">${icon('activity')}</span><h3>Season stats</h3><span class="sp"></span><span class="tag acc"><span class="dot"></span>Live</span></div>
      <div class="cb fd-season">
        <div><span class="lbl">Wallets</span><span class="val">${num(s.wallets)}</span></div>
        <div><span class="lbl">Points issued</span><span class="val">${num(Math.round(s.totalPoints))}</span></div>
        <div><span class="lbl">Verified actions</span><span class="val">${num(s.events)}</span></div>
        <div><span class="lbl">Bound referrals</span><span class="val">${num(s.referrals)}</span></div>
      </div>`;
  };
  const paintAll = () => { paintTabs(); paintTop(); paintStats(); paintDossier(); paintBody(); paintRef(); paintLadder(); paintSeason(); };

  /* ---------- data ---------- */
  const loadSeason = async () => {
    try {
      st.season = await api('points');
    } catch (e) {
      if (isCurrent()) q('#ptBody').innerHTML = `<div class="card">${empty(`Could not load the season: ${esc(e.message)}`, 'alert')}</div>`;
      return;
    }
    if (!isCurrent()) return;
    paintTabs(); paintTop(); paintStats(); paintDossier(); paintBody(); paintLadder(); paintSeason();
  };
  let fseq = 0;
  const loadFocus = async () => {
    const addr = st.checked ? st.focusAddr : me();
    const id = ++fseq;
    if (!addr) { st.focus = null; st.loadingFocus = false; paintStats(); paintDossier(); paintBody(); paintRef(); paintLadder(); return; }
    st.loadingFocus = !st.focus || st.focus.address !== addr;
    if (st.loadingFocus) paintDossier();
    try {
      const f = await api(`points/${addr}`);
      if (id !== fseq || !isCurrent()) return;
      st.focus = f;
    } catch (e) {
      if (id !== fseq || !isCurrent()) return;
      st.focus = null;
      toastErr(e);
    }
    st.loadingFocus = false;
    paintTop(); paintStats(); paintDossier(); paintBody(); paintRef(); paintLadder();
  };

  /* ---------- actions ---------- */
  const offs = [];
  offs.push(on(root, 'click', '#ptTabs [data-tab]', (e, b) => {
    st.tab = b.dataset.tab;
    setSeg(q('#ptTabs'), 'data-tab', st.tab);
    setQuery({ tab: st.tab === 'rules' ? null : st.tab });
    paintBody();
  }));
  offs.push(on(root, 'submit', '#ptCheck', (e, f) => {
    e.preventDefault();
    const v = f.a.value.trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(v)) { toast('Paste a full 0x wallet address (42 characters)', 'err'); f.a.focus(); return; }
    st.checked = v !== me();
    st.focusAddr = v;
    setQuery({ address: st.checked ? v : null });
    loadFocus();
  }));
  offs.push(on(root, 'click', '[data-check]', (e, b) => {
    const v = b.dataset.check;
    st.checked = v !== me();
    st.focusAddr = v;
    setQuery({ address: st.checked ? v : null });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    loadFocus();
  }));
  offs.push(on(root, 'click', '[data-connect]', () => openConnect()));
  offs.push(on(root, 'click', '[data-goref]', () => q('#ptRef').scrollIntoView({ behavior: 'smooth', block: 'center' })));
  offs.push(on(root, 'click', '[data-copyref]', async () => {
    const f = st.focus;
    if (!f) return;
    await copyText(appUrl(`/points?ref=${f.referralCode}`));
    toast('Referral link copied');
  }));
  offs.push(on(root, 'click', '[data-checkin]', async (e, b) => {
    b.classList.add('loading');
    try {
      // Connect + verify first (one shared sign-in), then sign the check-in itself.
      if (!(await requireAuth())) return;
      const { message, signature } = await signAction('Check-in', ['Daily check-in']);
      const r = await api('checkin', { method: 'POST', body: { message, signature } });
      if (r.awarded > 0) toast(`Checked in: +${fmtPts(r.awarded)} pts`);
      else toast('You already checked in today. The next check-in opens at 00:00 UTC.', 'info', 6500);
      st.checked = false;
      st.focusAddr = null;
      setQuery({ address: null });
      st.focus = r.points;
      paintAll();
      loadSeason();
      refreshUser();
    } catch (err) { toastErr(err); } finally { b.classList.remove('loading'); }
  }));
  offs.push(on(root, 'submit', 'form[data-bind]', async (e, f) => {
    e.preventDefault();
    const code = f.code.value.trim().toUpperCase();
    if (!/^OR-[0-9A-F]{6}$/.test(code)) { toast('Referral codes look like OR-1A2B3C', 'err'); f.code.focus(); return; }
    const btn = $('button[type=submit]', f);
    btn.classList.add('loading');
    try {
      if (!(await requireAuth())) return;
      const r = await api('referral/bind', { method: 'POST', body: { code } });
      toast(`Referral bound to ${r.referrer.handle ? `@${r.referrer.handle}` : shortAddr(r.referrer.address)}: +5% on every award`);
      setQuery({ ref: null });
      st.checked = false;
      await loadFocus();
      loadSeason();
    } catch (err) { toastErr(err); } finally { btn.classList.remove('loading'); }
  }));
  offs.push(on(root, 'click', '#ptRefresh', async (e, b) => {
    b.classList.add('loading');
    await Promise.allSettled([loadSeason(), loadFocus()]);
    b.classList.remove('loading');
  }));

  let lastMe = me();
  const onAuth = () => {
    if (!isCurrent()) return;
    if (me() !== lastMe) {
      lastMe = me();
      if (!st.checked) loadFocus();
    }
    paintRef();
  };
  offs.push(sub('wallet', onAuth), sub('session', onAuth));

  paintAll();
  loadOrvs().then(() => { if (isCurrent()) paintAll(); });
  await Promise.all([loadSeason(), loadFocus()]);
  if (query.ref && isCurrent() && !st.focus?.referrer) setTimeout(() => q('form[data-bind] input')?.focus(), 200);

  return () => offs.forEach((f) => f());
}
