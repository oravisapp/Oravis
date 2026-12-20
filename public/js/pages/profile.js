// My Profile: @handle claim/edit (signed), bio, follow stats, posts, Robinhood Chain wallet, points and referral link.
import { $, esc, avatar, copyText, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub, me, refreshUser } from '../core/store.js';
import { signAction, signIn, CHAIN } from '../core/wallet.js';
import { pageHead, stat, seg, setSeg, empty, skel, skelRows, connectGate } from '../core/ui.js';
import { toast, toastErr } from '../core/overlay.js';
import { num, ago, dateUTC, shortAddr, eth } from '../core/format.js';
import { pl, postsHTML, wirePosts, composerHTML, wireComposer, viewerAddr, cachedPost } from './feed.js';
import { appUrl } from '../core/router.js';

export const title = 'My Profile';

/* ------------------------------------------------------------------ shared with /trader */
export function chainCardHTML(info, address, err) {
  const head = `<div class="ch"><span class="ic">${icon('link')}</span><h3>Robinhood Chain wallet</h3><span class="sp"></span><span class="tag">ID ${CHAIN.id}</span></div>`;
  if (err) return `${head}<div class="cb"><div class="sub down">Could not read the chain: ${esc(err)}</div><a class="btn sm block mt12" href="${CHAIN.explorer}/address/${esc(address)}" target="_blank" rel="noopener">View on Blockscout ${icon('ext')}</a></div>`;
  if (!info) return `${head}<div class="cb">${skelRows(3, 18)}</div>`;
  return `${head}<div class="cb">
    <div class="pf-bal"><span class="lbl">Balance</span><span class="val lg priv">${eth(info.balanceWei)}</span></div>
    <div class="kv"><span>Transactions</span><span>${num(info.txCount)}</span></div>
    <div class="kv"><span>Account type</span><span>${info.isContract ? 'Contract' : 'Wallet (EOA)'}</span></div>
    <div class="kv"><span>Chain pillar</span><span class="up">+${num(Math.min(2500, (info.txCount || 0) * 4))} pts</span></div>
    <div class="kv"><span>Read at block</span><span>#${num(info.block)}</span></div>
    <div class="kv"><span>Address</span><span class="priv">${esc(shortAddr(address, 6))}</span></div>
    <a class="btn sm block mt12" href="${CHAIN.explorer}/address/${esc(address)}" target="_blank" rel="noopener">View on Blockscout ${icon('ext')}</a>
  </div>`;
}

export function heroHTML(u, { self = false } = {}) {
  const name = u.handle ? `@${u.handle}` : (self ? 'Unclaimed handle' : shortAddr(u.address));
  return `<div class="pf-hero">
    ${avatar(u.address, u.handle, 'lg')}
    <div class="grow pf-hero-b">
      <div class="row wrap pf-name-row"><h2 class="pf-name ${u.handle ? '' : self ? 'dim' : 'mono priv'}">${esc(name)}</h2>
        ${u.verified ? `<span class="tag acc">${icon('shieldCheck')}Verified</span>` : '<span class="tag">Unverified</span>'}
      </div>
      <div class="row pf-addr"><span class="mono priv">${esc(shortAddr(u.address, 6))}</span><button type="button" class="pf-copy" data-copy-addr="${esc(u.address)}" aria-label="Copy address">${icon('copy')}</button><a class="pf-copy" href="${CHAIN.explorer}/address/${esc(u.address)}" target="_blank" rel="noopener" aria-label="Open on explorer">${icon('ext')}</a></div>
      <p class="pf-bio ${u.bio ? '' : 'dim'}">${esc(u.bio || (self ? 'No bio yet. Tell traders what you trade and how.' : 'No bio yet.'))}</p>
      <div class="row wrap pf-meta">
        ${u.createdAt ? `<span>${icon('calendar')}Joined ${esc(dateUTC(u.createdAt, false))}</span>` : ''}
        <a href="/trader/${esc(u.address)}">${icon('link')}/trader/${esc(u.handle || shortAddr(u.address))}</a>
      </div>
    </div>
  </div>`;
}

export function profileStats(u, pts) {
  return stat('Dispatches', num(u?.posts), 'Posts &amp; replies, EIP-191 signed')
    + stat('Followers', num(u?.followers), 'Wallets tracking this dossier')
    + stat('Following', num(u?.following), 'Tracked in Following')
    + stat('Season points', num(Math.round(pts?.total ?? u?.points ?? 0)), pts?.tier ? `${esc(pts.tier.name)}${pts.rank ? ` · rank #${num(pts.rank)}` : ''}` : 'Season 1', { cls: 'up' });
}

export function eventsHTML(events) {
  if (!events?.length) return empty('No points activity yet. Check in, post or claim a handle to start earning.', 'medal');
  return `<div class="pf-events">${events.map((e) => `<div class="pf-ev"><span class="pf-evi">${icon('plus')}</span><span class="grow ellipsis">${esc(e.label || e.type)}</span><span class="mono up">+${num(e.pts, e.pts % 1 ? 1 : 0)}</span><span class="mono dim" title="${esc(dateUTC(e.at))}">${ago(e.at)}</span></div>`).join('')}</div>`;
}

/** Row of address pill + external activity links (honest data sources). */
export function linksRowHTML(address) {
  return `<div class="pf-links"><button type="button" class="tag pf-pill" data-copy-addr="${esc(address)}" title="Copy address"><span class="priv">${esc(shortAddr(address, 5))}</span>${icon('copy')}</button>
    <a class="tag pf-pill" href="${CHAIN.explorer}/address/${esc(address)}" target="_blank" rel="noopener">Blockscout ${icon('ext')}</a>
    <a class="tag pf-pill" href="https://polymarket.com/profile/${esc(address)}" target="_blank" rel="noopener">Outcome activity ${icon('ext')}</a>
    <a class="tag pf-pill" href="https://app.hyperliquid.xyz/explorer/address/${esc(address)}" target="_blank" rel="noopener">Perp activity ${icon('ext')}</a></div>`;
}

const DESK_LINKS = [
  ['/feed', 'feed', 'Trader Feeds', '/feed'],
  ['/portfolio', 'portfolio', 'Portfolio', '/portfolio'],
  ['/markets', 'markets', 'Markets', '/markets'],
  ['/leaderboard', 'podium', 'Rankings', '/leaderboard'],
];
export const desksCardHTML = (titleText = 'Oravis desks') => `<div class="ch"><span class="ic">${icon('grid')}</span><h3>${esc(titleText)}</h3><span class="sp"></span><span class="tag">${DESK_LINKS.length} routes</span></div>
  <div class="cb fd-desks">${DESK_LINKS.map(([href, ic, label, d]) => `<a href="${href}" class="fd-desk"><span class="row"><span class="ic">${icon(ic)}</span><span class="sp"></span>${icon('ext', 'dim')}</span><b>${label}</b><small class="mono">${d}</small></a>`).join('')}</div>`;

/* ------------------------------------------------------------------ gate preview (no data) */
function previewHTML() {
  return `<div class="page pf">
    ${pageHead({ icon: 'user', title: 'My Profile', tabs: seg([['posts', 'Posts'], ['activity', 'Points activity']], 'posts'), stats: profileStats(null, null) })}
    <div class="main-side"><div class="stack">
      <div class="card pad">${heroHTML({ address: '', handle: null, bio: '', verified: false }, { self: true })}</div>
      <div class="card">${skelRows(3, 40)}</div>
    </div><aside class="stack"><div class="card">${chainCardHTML(null, '')}</div><div class="card">${desksCardHTML()}</div></aside></div>
  </div>`;
}

/* ------------------------------------------------------------------ page */
export default async function render(root, { isCurrent }) {
  let shownFor;
  let inner = null;
  const paint = () => {
    if (!isCurrent()) return;
    const a = me();
    if (a === shownFor) return;
    shownFor = a;
    inner?.();
    inner = null;
    if (!a) {
      connectGate(root, { title: 'Trader Profile', text: 'Connect your wallet to manage your profile, handle and posts.', preview: previewHTML() });
      return;
    }
    inner = mount(root, a, () => isCurrent() && shownFor === a);
  };
  paint();
  const offs = [sub('wallet', paint), sub('session', paint)];
  return () => {
    offs.forEach((f) => f());
    inner?.();
  };
}

function mount(root, a, alive) {
  const st = { user: null, posts: [], chain: null, chainErr: null, pts: null, tab: 'posts', editing: false };
  const self = () => viewerAddr() === a;

  root.innerHTML = `<div class="page pf">
    ${pageHead({
    icon: 'user',
    title: 'My Profile',
    tabs: `<span id="pfTabs">${seg([['posts', 'Posts'], ['activity', 'Points activity']], st.tab)}</span>`,
    actions: `<button class="btn sm" type="button" data-edit>${icon('settings')}<span class="hide-s">Edit profile</span></button><a class="btn sm" href="/trader/${esc(a)}">Public view ${icon('ext')}</a>`,
    desc: 'Your wallet-signed identity: handle, bio, dispatches and season points.',
    below: linksRowHTML(a),
    stats: profileStats(null, null),
  })}
    <div id="pfNotice"></div>
    <div class="main-side">
      <div class="stack">
        <div class="card" id="pfId"><div class="cb">${skel(56, '56px')}${skelRows(2, 16)}</div></div>
        <div id="pfComposer"></div>
        <div class="card">
          <div class="ch"><span class="ic" id="pfListIc">${icon('feed')}</span><h3 id="pfListT">Published dispatches</h3><span class="sp"></span><span class="tag" id="pfListN">—</span></div>
          <div id="pfList">${skelRows(3, 40)}</div>
        </div>
      </div>
      <aside class="side-sticky">
        <div class="card" id="pfChain">${chainCardHTML(null, a)}</div>
        <div class="card" id="pfPts"><div class="cb">${skelRows(3, 18)}</div></div>
        <div class="card">${desksCardHTML()}</div>
      </aside>
    </div>
  </div>`;

  const $id = (s) => $(s, root);
  const paintNotice = () => {
    const n = $id('#pfNotice');
    if (self()) { n.innerHTML = ''; return; }
    n.innerHTML = `<div class="notice warn pf-notice">${icon('key')}<div class="grow">Verify this wallet with one free EIP-191 signature (no gas) to claim a handle, edit your bio and publish posts.</div><button type="button" class="btn sm white" data-verify>Verify wallet</button></div>`;
  };
  const paintId = () => {
    const u = st.user;
    if (!u) return;
    const open = st.editing || (self() && !u.handle);
    $id('#pfId').innerHTML = `<div class="cb">${heroHTML(u, { self: true })}</div>
      ${self() ? `<form class="pf-form cf" data-pform ${open ? '' : 'hidden'}>
        <div class="pf-form-h"><b>${u.handle ? 'Edit identity' : 'Claim your @handle'}</b>${u.handle ? '' : '<span class="tag acc">+50 pts</span>'}<span class="sp"></span><span class="sub">Signed with your wallet · no gas</span></div>
        <div class="grid pf-fgrid">
          <div class="field"><label for="pfH">Handle <small>3–20 · a-z 0-9 _</small></label><div class="pf-at"><span>@</span><input class="input mono" id="pfH" name="handle" maxlength="21" placeholder="your_handle" value="${esc(u.handle || '')}" autocomplete="off" spellcheck="false"></div></div>
          <div class="field"><label for="pfB">Bio <small data-bioc>${(u.bio || '').length}/160</small></label><textarea class="textarea" id="pfB" name="bio" maxlength="160" rows="2" placeholder="What do you trade, and how?">${esc(u.bio || '')}</textarea></div>
        </div>
        <div class="row pf-fbtns">${u.handle ? '<button class="btn sm" type="button" data-cancel>Cancel</button>' : ''}<span class="sp"></span><button class="btn primary sm" type="submit">${icon('key')}Sign &amp; save</button></div>
      </form>` : ''}`;
  };
  const paintStats = () => { $id('.statgrid').innerHTML = profileStats(st.user, st.pts); };
  const paintList = () => {
    const list = $id('#pfList');
    if (st.tab === 'activity') {
      $id('#pfListT').textContent = 'Points activity';
      $id('#pfListIc').innerHTML = icon('medal');
      $id('#pfListN').textContent = `${pl(st.pts?.events?.length, 'event')}`;
      list.innerHTML = st.pts ? eventsHTML(st.pts.events) : skelRows(3, 24);
      return;
    }
    $id('#pfListT').textContent = 'Published dispatches';
    $id('#pfListIc').innerHTML = icon('feed');
    $id('#pfListN').textContent = `${num(st.posts.length)} ${st.posts.length === 1 ? 'post' : 'posts'}`;
    list.innerHTML = st.posts.length
      ? postsHTML(st.posts)
      : `${empty(self() ? 'You have not published a dispatch yet. Your signed posts appear here and on the public feed.' : 'No dispatches from this wallet yet.', 'feed')}`;
  };
  const paintComposer = () => { $id('#pfComposer').innerHTML = self() ? composerHTML() : ''; };
  const paintPts = () => {
    const p = st.pts;
    const box = $id('#pfPts');
    if (!p) return;
    const t = p.tier || {};
    const toNext = t.next ? Math.max(0, t.next.min - p.total) : 0;
    box.innerHTML = `<div class="ch"><span class="ic">${icon('medal')}</span><h3>Season 1 points</h3><span class="sp"></span><span class="tag acc">${esc(t.name || 'Unranked')}</span></div>
      <div class="cb col gap12">
        <div class="row pf-ptrow"><span class="val lg up">${num(Math.round(p.total))}</span><span class="sub">pts</span><span class="sp"></span><span class="mono sub">${p.rank ? `Rank #${num(p.rank)} / ${num(p.of)}` : 'Not ranked yet'}</span></div>
        <div class="bar thick"><i style="width:${Math.max(2, Math.min(100, (t.progress || 0) * 100)).toFixed(1)}%"></i></div>
        <div class="sub">${t.next ? `${num(Math.ceil(toNext))} pts to ${esc(t.next.name)}` : 'Top tier reached'}</div>
        <div class="divider" style="margin:2px 0"></div>
        <div class="lbl">Your referral link</div>
        <div class="pf-ref"><span class="mono ellipsis">${esc(appUrl(`/points?ref=${p.referralCode}`).replace(/^[a-z]+:\/\//, ''))}</span><button type="button" class="btn xs" data-copy-ref="${esc(p.referralCode)}">${icon('copy')}Copy</button></div>
        <div class="sub">Code <b class="mono" style="color:var(--text-2)">${esc(p.referralCode)}</b> · ${num(p.referees)} referred · you earn 10% of their base points, they get a +5% boost.</div>
        <a class="btn sm block" href="/points">Points breakdown ${icon('arrowR')}</a>
      </div>`;
  };

  const load = async () => {
    const [u, c, p] = await Promise.allSettled([api(`users/${a}`), api(`chain/wallet/${a}`), api(`points/${a}`)]);
    if (!alive()) return;
    if (u.status === 'fulfilled') {
      st.user = u.value.user;
      st.posts = u.value.posts;
    } else {
      st.user = { address: a, handle: null, bio: '', verified: false, followers: 0, following: 0, posts: 0, points: 0 };
      toastErr(u.reason);
    }
    if (c.status === 'fulfilled') st.chain = c.value; else st.chainErr = c.reason.message;
    if (p.status === 'fulfilled') st.pts = p.value;
    paintId();
    paintStats();
    paintList();
    $id('#pfChain').innerHTML = chainCardHTML(st.chain, a, st.chainErr);
    if (st.pts) paintPts(); else $id('#pfPts').innerHTML = `<div class="cb sub down">${esc(p.reason?.message || 'Points unavailable')}</div>`;
  };

  paintNotice();
  paintComposer();
  const findPost = (id) => st.posts.find((p) => p.id === id) || cachedPost(id);
  const offs = [
    wirePosts($id('#pfList'), { findPost, onChange: () => load() }),
    wireComposer($id('#pfComposer'), { onPosted: (post) => { st.posts.unshift(post); if (st.user) st.user.posts += 1; st.tab = 'posts'; setSeg(root, 'data-tab', 'posts'); paintList(); paintStats(); refreshUser(); } }),
  ];
  offs.push(on(root, 'click', '[data-tab]', (e, b) => { st.tab = b.dataset.tab; setSeg(root, 'data-tab', st.tab); paintList(); }));
  offs.push(on(root, 'click', '[data-edit]', async () => {
    if (!self()) {
      try { await signIn(); } catch (err) { toastErr(err); return; }
    }
    st.editing = true;
    paintId();
    setTimeout(() => $id('#pfH')?.focus(), 30);
  }));
  offs.push(on(root, 'click', '[data-cancel]', () => { st.editing = false; paintId(); }));
  offs.push(on(root, 'click', '[data-verify]', async (e, b) => {
    b.classList.add('loading');
    try { await signIn(); } catch (err) { toastErr(err); } finally { b.classList.remove('loading'); }
  }));
  offs.push(on(root, 'input', '#pfB', (e, t) => { const c = $('[data-bioc]', root); if (c) c.textContent = `${t.value.length}/160`; }));
  offs.push(on(root, 'input', '#pfH', (e, i) => {
    const v = i.value.toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_]/g, '');
    if (v !== i.value) i.value = v;
  }));
  offs.push(on(root, 'submit', 'form[data-pform]', async (e, f) => {
    e.preventDefault();
    const h = $('#pfH', f).value.trim().toLowerCase().replace(/^@/, '');
    const bio = $('#pfB', f).value.trim();
    if (!/^[a-z0-9_]{3,20}$/.test(h)) { toast('Handle must be 3–20 characters: a-z, 0-9 or underscore', 'err'); $('#pfH', f).focus(); return; }
    if (bio.length > 160) { toast('Bio must be at most 160 characters', 'err'); return; }
    const btn = $('button[type=submit]', f);
    btn.classList.add('loading');
    try {
      const { message, signature } = await signAction('Profile', [`Handle: @${h}`]);
      const { user } = await api('profile', { method: 'POST', body: { handle: h, bio, message, signature } });
      st.user = { ...st.user, ...user };
      st.editing = false;
      paintId();
      paintStats();
      toast(`Profile saved as @${user.handle}`);
      refreshUser();
      load(); // posts carry the author handle, so refetch them with the new identity
    } catch (err) { toastErr(err); } finally { btn.classList.remove('loading'); }
  }));
  offs.push(on(root, 'click', '[data-copy-addr]', async (e, b) => { await copyText(b.dataset.copyAddr); toast('Address copied'); }));
  offs.push(on(root, 'click', '[data-copy-ref]', async (e, b) => { await copyText(appUrl(`/points?ref=${b.dataset.copyRef}`)); toast('Referral link copied'); }));
  const onUser = () => { if (alive()) { paintNotice(); paintComposer(); paintId(); } };
  offs.push(sub('user', onUser));

  load();
  return () => offs.forEach((f) => f());
}
