// Builder Studio: signed community market proposals (question, category, horizon, opening price, oracle source,
// settlement criteria) ranked by upvotes. On-chain deployment through a factory contract is not live yet.
import { $, $$, esc, avatar, every, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub, refreshUser } from '../core/store.js';
import { signAction, requireAuth } from '../core/wallet.js';
import { pageHead, stat, seg, setSeg, empty, skelRows } from '../core/ui.js';
import { toast, toastErr } from '../core/overlay.js';
import { num, ago, dateUTC, shortAddr } from '../core/format.js';
import { loadOrvs, loadMyOrvs, checkOrvs, orvsLine } from '../core/orvs.js';

export const title = 'Builder Studio';

const CATS = ['Crypto', 'Macro', 'Sports', 'Tech', 'Politics'];
const HORIZONS = [7, 14, 30, 60];
const host = (u) => { try { return new URL(u).host; } catch { return ''; } };
const utcDate = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** Proposal templates derived from live numbers (perp marks and the Robinhood Chain head). */
function blueprints() {
  const l = state.live || {};
  const out = [];
  const nice = (v) => {
    const step = 10 ** Math.floor(Math.log10(v)) / 10;
    return Math.ceil(v / step) * step;
  };
  const price = (coin, src, label) => {
    const px = l.perps?.[coin]?.px;
    if (!px) return;
    const target = nice(px * 1.1);
    const end = Date.now() + 30 * 864e5;
    out.push({
      id: coin,
      label: `${label} > $${target.toLocaleString('en-US')}`,
      category: 'Crypto',
      horizon: 30,
      yes: 30,
      question: `Will ${coin} trade above $${target.toLocaleString('en-US')} before ${utcDate(end)} (UTC)?`,
      ticker: `${coin} > $${target.toLocaleString('en-US')}`,
      verifyUrl: src,
      criteria: `Resolves YES if the ${coin}/USDT spot price on Binance prints above $${target.toLocaleString('en-US')} on any 1-minute candle before the settlement date (UTC). Otherwise resolves NO.`,
    });
  };
  price('BTC', 'https://www.binance.com/en/trade/BTC_USDT', 'BTC');
  price('ETH', 'https://www.binance.com/en/trade/ETH_USDT', 'ETH');
  const c = l.chain || {};
  if (c.block && c.bps) {
    const end = Date.now() + 14 * 864e5;
    const expected = c.block + c.bps * 14 * 86400;
    const target = Math.round(expected / 1e6) * 1e6;
    out.push({
      id: 'RHC',
      label: 'Robinhood Chain blocks',
      category: 'Tech',
      horizon: 14,
      yes: 50,
      question: `Will Robinhood Chain reach block #${target.toLocaleString('en-US')} before ${utcDate(end)} (UTC)?`,
      ticker: `RHC #${(target / 1e6).toFixed(0)}M`,
      verifyUrl: 'https://robinhoodchain.blockscout.com/blocks',
      criteria: `Resolves YES if Robinhood Chain (chain ID 4663) block #${target.toLocaleString('en-US')} appears on the public Blockscout explorer with a timestamp before the settlement date (UTC). Otherwise resolves NO.`,
    });
  }
  return out;
}

export default async function render(root, { isCurrent }) {
  const st = {
    cat: 'Crypto',
    horizon: 30,
    yes: 50,
    proposals: null,
    total: 0,
    filter: 'All',
  };

  root.innerHTML = `<div class="page cr">
    ${pageHead({
    icon: 'plusSquare',
    title: 'Builder Studio',
    tabs: '<span id="crTabs"></span>',
    actions: `<span class="tag hide-s">Signed proposals · community votes</span><button class="icon-btn" type="button" id="crRefresh" aria-label="Refresh">${icon('refresh')}</button>`,
    below: '<div class="cr-below" id="crBp"></div>',
    stats: stat('Proposals', '—', '&nbsp;', { dot: true }) + stat('Community votes', '—', '&nbsp;') + stat('Top category', '—', '&nbsp;') + stat('Deployed markets', '<span class="dim">Soon</span>', 'Factory contract not deployed'),
  })}
    <div class="main-side">
      <form class="stack" id="crForm" autocomplete="off" novalidate>
        <div class="cr-row">
          <div class="card cr-sec">
            <div class="ch"><span class="lbl cr-step">01 · Market thesis</span><span class="sp"></span><span class="mono dim cr-cnt" data-c="question">0/160</span></div>
            <div class="cb col gap12">
              <div class="field"><label>Category</label><div class="cr-seg" id="crCat">${seg(CATS, st.cat, 'data-cat')}</div></div>
              <div class="field"><label for="crQ">Binary market question <small>12–160 chars · required</small></label><textarea class="textarea cr-q" id="crQ" name="question" maxlength="160" rows="2" placeholder="e.g. Will ETH trade above $2,000 before Mar 31, 2027 (UTC)?"></textarea></div>
              <div class="field"><label for="crT">Slip ticker <small>Optional · auto-derived</small></label><input class="input" id="crT" name="ticker" maxlength="40" placeholder="Short label for combo slips"></div>
            </div>
          </div>
          <div class="card cr-sec">
            <div class="ch"><span class="lbl cr-step">02 · Odds &amp; horizon</span><span class="sp"></span><span class="tag acc" id="crHz">${st.horizon}D</span></div>
            <div class="cb col gap12">
              <div class="field"><label>Settlement horizon</label><div class="cr-seg" id="crH">${seg(HORIZONS.map((d) => [d, `${d}D`]), st.horizon, 'data-h')}</div></div>
              <div class="field"><label for="crY">Opening YES midpoint <small>5¢–95¢ · required</small></label>
                <div class="row cr-yn"><span class="mono up" id="crYl"></span><span class="sp"></span><span class="mono down" id="crNl"></span></div>
                <div class="row cr-yr"><input type="range" class="range-input" id="crY" min="5" max="95" step="1" value="${st.yes}" aria-label="Opening YES price"><label class="cr-yi"><input class="input mono" type="number" name="yes" min="5" max="95" step="1" value="${st.yes}" aria-label="Opening YES in cents"><span>¢</span></label></div>
              </div>
              <div class="grid g2 cr-pay"><div><span class="lbl">YES payout</span><b class="mono up" id="crYp"></b></div><div><span class="lbl">NO payout</span><b class="mono down" id="crNp"></b></div></div>
            </div>
          </div>
        </div>
        <div class="card cr-sec">
          <div class="ch"><span class="lbl cr-step">03 · Deterministic oracle</span><span class="sp"></span><span class="mono dim cr-cnt">Public HTTPS source</span></div>
          <div class="cb grid cr-oracle">
            <div class="field"><label for="crU">Verification URL <small>https only · required</small></label><input class="input mono" id="crU" name="verifyUrl" maxlength="300" placeholder="https://robinhoodchain.blockscout.com/blocks" spellcheck="false"><span class="sub" id="crUh">The page anyone can open to check the outcome.</span></div>
            <div class="field"><label for="crC">Settlement criteria <small data-c="criteria">0/400</small></label><textarea class="textarea" id="crC" name="criteria" maxlength="400" rows="4" placeholder="Resolves YES if … as shown on the verification URL before the settlement date (UTC). Otherwise resolves NO."></textarea></div>
          </div>
        </div>
      </form>
      <aside class="side-sticky">
        <div class="card glow cr-prev" id="crPrev"></div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('info')}</span><h3>How proposals work</h3></div>
          <div class="cb">
            <div class="kv"><span>Signature</span><span>EIP-191 · no gas</span></div>
            <div class="kv"><span>Ranking</span><span>Community upvotes</span></div>
            <div class="kv"><span>Season points</span><span>+60 · +3 per upvote</span></div>
            <div class="kv"><span>Settlement</span><span>Public HTTPS oracle</span></div>
            <div class="kv"><span>Deployment</span><span class="warn">Factory · Coming soon</span></div>
          </div>
        </div>
      </aside>
    </div>
    <div class="card cr-list" id="crList">
      <div class="ch"><span class="ic">${icon('vote')}</span><h3>Community proposals</h3><span class="tag" id="crN">—</span><span class="sp"></span><span id="crFilter"></span></div>
      <div id="crItems">${skelRows(3, 40)}</div>
    </div>
  </div>`;
  const q = (s) => $(s, root);
  const form = q('#crForm');

  /* ---------- live preview ---------- */
  const autoTicker = (question) => question.replace(/^will\s+/i, '').replace(/\?.*$/, '').replace(/\s+before\s+.*$/i, '').slice(0, 32).trim();
  const paintOdds = () => {
    const y = st.yes;
    q('#crYl').textContent = `YES ${y}¢ · ${(100 / y).toFixed(2)}x`;
    q('#crNl').textContent = `NO ${100 - y}¢ · ${(100 / (100 - y)).toFixed(2)}x`;
    q('#crYp').textContent = `${(100 / y).toFixed(2)}x`;
    q('#crNp').textContent = `${(100 / (100 - y)).toFixed(2)}x`;
    q('#crY').style.setProperty('--p', `${((y - 5) / 90) * 100}%`);
  };
  const paintPreview = () => {
    const f = form.elements;
    const question = f.question.value.trim();
    const ticker = f.ticker.value.trim() || autoTicker(question);
    const url = f.verifyUrl.value.trim();
    const a = state.session?.address;
    const u = state.user;
    const y = st.yes;
    q('#crPrev').innerHTML = `<div class="ch"><span class="dot"></span><h3>Live proposal preview</h3><span class="sp"></span><span class="tag">${esc(st.cat)} · ${st.horizon}D</span></div>
      <div class="cb col gap12">
        <div class="box cr-pv">
          <div class="cr-pvq ${question ? '' : 'dim'}">${esc(question || 'Your binary market question appears here')}</div>
          <div class="grid g2 cr-pvo"><div><span class="lbl up">YES outcome</span><b class="mono up">${y.toFixed(1)}¢ · ${(100 / y).toFixed(2)}x</b></div><div><span class="lbl down">NO outcome</span><b class="mono down">${(100 - y).toFixed(1)}¢ · ${(100 / (100 - y)).toFixed(2)}x</b></div></div>
          <div class="bar split thick"><i style="width:${y}%;background:var(--yes)"></i><i style="flex:1;background:var(--no);opacity:.55"></i></div>
        </div>
        <div>
          <div class="kv"><span>Slip ticker</span><span class="ellipsis cr-kvv">${esc(ticker || '—')}</span></div>
          <div class="kv"><span>Creator</span><span class="priv">${a ? esc(u?.handle ? `@${u.handle}` : shortAddr(a)) : 'Connect wallet'}</span></div>
          <div class="kv"><span>Settles</span><span>${esc(dateUTC(Date.now() + st.horizon * 864e5, false))}</span></div>
          <div class="kv"><span>Oracle source</span><span class="ellipsis cr-kvv">${esc(host(url) || 'HTTPS public page')}</span></div>
          <div class="kv"><span>Status after signing</span><span>In review</span></div>
        </div>
        ${orvsLine('lock', 'Proposing a market')}
        <button class="btn ${a ? 'primary' : 'white'} block lg" type="submit" form="crForm">${icon(a ? 'key' : 'wallet')}${a ? 'Sign &amp; submit proposal' : 'Connect wallet to submit'}</button>
        <div class="notice warn cr-soon">${icon('clock')}<div><b>On-chain deployment: Coming soon.</b> The market factory contract is not deployed yet. Proposals are signed, stored and ranked by community votes today.</div></div>
      </div>`;
  };

  /* ---------- proposals ---------- */
  const propHTML = (p) => `<div class="cr-p" data-pid="${esc(p.id)}">
    <button type="button" class="cr-vote ${p.voted ? 'on' : ''}" data-vote="${esc(p.id)}" aria-label="Upvote">${icon('arrowUp')}<b class="mono">${num(p.votes)}</b></button>
    <div class="grow cr-pb">
      <div class="cr-pq">${esc(p.question)}</div>
      <div class="row wrap cr-pm">
        <span class="tag">${esc(p.category)}</span><span class="tag">${num(p.horizonDays)}D</span><span class="mono up">YES ${num(p.openingYes)}¢</span>
        ${p.ticker ? `<span class="mono dim ellipsis" style="max-width:180px">${esc(p.ticker)}</span>` : ''}
        <span class="dim">·</span><a class="row cr-au" href="/trader/${esc(p.author?.address)}">${avatar(p.author?.address, p.author?.handle, 'sm')}<span class="${p.author?.handle ? '' : 'mono'} priv">${esc(p.author?.handle ? `@${p.author.handle}` : shortAddr(p.author?.address))}</span></a>
        <span class="mono dim" title="${esc(dateUTC(p.createdAt))}">${ago(p.createdAt)}</span>
        <span class="sp"></span><span class="tag warn">${esc(p.status || 'In review')}</span>
      </div>
      <details class="cr-pd"><summary>Settlement criteria</summary>
        <p>${esc(p.criteria)}</p>
        <div class="row wrap cr-pdm"><a class="mono" href="${esc(p.verifyUrl)}" target="_blank" rel="noopener nofollow">${esc(host(p.verifyUrl) || p.verifyUrl)} ${icon('ext')}</a><span class="sub">Settles ${esc(dateUTC(p.settlesAt, false))}</span></div>
      </details>
    </div>
  </div>`;
  const paintList = () => {
    const box = q('#crItems');
    const list = st.proposals;
    q('#crFilter').innerHTML = seg(['All', ...CATS].map((c) => [c, c, c === 'All' ? (list || []).length : (list || []).filter((p) => p.category === c).length || null]), st.filter, 'data-filter');
    if (!list) return;
    q('#crN').textContent = num(st.total);
    const shown = list.filter((p) => st.filter === 'All' || p.category === st.filter).sort((a, b) => b.votes - a.votes || b.createdAt - a.createdAt);
    box.innerHTML = shown.length
      ? shown.map(propHTML).join('')
      : list.length ? empty(`No ${esc(st.filter)} proposals yet.`, 'filter')
        : `${empty('No market proposals yet. Draft one above (or start from a live blueprint), sign it with your wallet and the community can upvote it.', 'plusSquare')}`;
  };
  const paintStats = () => {
    const list = st.proposals || [];
    const votes = list.reduce((s, p) => s + p.votes, 0);
    const byCat = {};
    for (const p of list) byCat[p.category] = (byCat[p.category] || 0) + 1;
    const top = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];
    const week = list.filter((p) => Date.now() - p.createdAt < 7 * 864e5).length;
    q('.statgrid').innerHTML = stat('Proposals', st.proposals ? num(st.total) : '—', `${num(week)} this week`, { dot: true })
      + stat('Community votes', st.proposals ? num(votes) : '—', list.length ? `${(votes / list.length).toFixed(1)} per proposal` : 'Signed upvotes')
      + stat('Top category', top ? esc(top[0]) : '—', top ? `${num(top[1])} ${top[1] === 1 ? 'proposal' : 'proposals'}` : 'No proposals yet')
      + stat('Deployed markets', '<span class="dim">Soon</span>', 'Factory contract not deployed');
    q('#crTabs').innerHTML = seg([['studio', 'Studio'], ['proposals', 'Proposals', st.proposals ? st.total : null]], 'studio', 'data-jump');
  };
  const load = async () => {
    try {
      const r = await api('proposals');
      if (!isCurrent()) return;
      st.proposals = r.proposals;
      st.total = r.total;
    } catch (e) {
      if (!isCurrent()) return;
      q('#crItems').innerHTML = empty(`Could not load proposals: ${esc(e.message)}`, 'alert');
      return;
    }
    paintList();
    paintStats();
  };

  /* ---------- blueprints ---------- */
  const paintBp = () => {
    const bps = blueprints();
    q('#crBp').innerHTML = `<span class="lbl">Live blueprints</span>${bps.map((b) => `<button type="button" class="chip cr-chip" data-bp="${esc(b.id)}">${icon('sparkle')}${esc(b.label)}</button>`).join('') || '<span class="sub">Waiting for live data…</span>'}<span class="sp"></span><span class="tag warn">Market factory · Coming soon</span>`;
    return bps;
  };
  let bps = paintBp();

  /* ---------- events ---------- */
  const offs = [];
  const setCount = (name) => {
    const el = form.elements[name];
    const c = $(`[data-c="${name}"]`, root);
    if (el && c) c.textContent = `${el.value.length}/${el.maxLength}`;
  };
  offs.push(on(root, 'click', '[data-cat]', (e, b) => { st.cat = b.dataset.cat; setSeg(q('#crCat'), 'data-cat', st.cat); paintPreview(); }));
  offs.push(on(root, 'click', '[data-h]', (e, b) => { st.horizon = Number(b.dataset.h); setSeg(q('#crH'), 'data-h', st.horizon); q('#crHz').textContent = `${st.horizon}D`; paintPreview(); }));
  const setYes = (v, from) => {
    st.yes = Math.max(5, Math.min(95, Math.round(Number(v) || 50)));
    if (from !== 'range') q('#crY').value = st.yes;
    if (from !== 'num') form.elements.yes.value = st.yes;
    paintOdds();
    paintPreview();
  };
  offs.push(on(root, 'input', '#crY', (e, i) => setYes(i.value, 'range')));
  offs.push(on(root, 'change', '[name=yes]', (e, i) => setYes(i.value)));
  offs.push(on(root, 'input', '[name=yes]', (e, i) => { if (Number(i.value) >= 5 && Number(i.value) <= 95) setYes(i.value, 'num'); }));
  offs.push(on(form, 'input', '[name=question],[name=ticker],[name=verifyUrl],[name=criteria]', (e, i) => {
    setCount(i.name);
    if (i.name === 'verifyUrl') {
      const ok = !i.value || /^https:\/\/[^\s]{4,300}$/.test(i.value.trim());
      q('#crUh').textContent = ok ? (host(i.value) ? `Source: ${host(i.value)}` : 'The page anyone can open to check the outcome.') : 'Must be a full https:// link';
      q('#crUh').classList.toggle('down', !ok);
    }
    paintPreview();
  }));
  offs.push(on(root, 'click', '[data-bp]', (e, b) => {
    const bp = bps.find((x) => x.id === b.dataset.bp);
    if (!bp) return;
    const f = form.elements;
    st.cat = bp.category;
    st.horizon = bp.horizon;
    setSeg(q('#crCat'), 'data-cat', st.cat);
    setSeg(q('#crH'), 'data-h', st.horizon);
    q('#crHz').textContent = `${st.horizon}D`;
    f.question.value = bp.question;
    f.ticker.value = bp.ticker;
    f.verifyUrl.value = bp.verifyUrl;
    f.criteria.value = bp.criteria;
    ['question', 'criteria'].forEach(setCount);
    q('#crUh').textContent = `Source: ${host(bp.verifyUrl)}`;
    q('#crUh').classList.remove('down');
    setYes(bp.yes);
    toast('Blueprint loaded from live data: review every field before signing', 'info');
  }));
  offs.push(on(root, 'click', '[data-jump]', (e, b) => {
    if (b.dataset.jump === 'proposals') q('#crList').scrollIntoView({ behavior: 'smooth', block: 'start' });
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  }));
  offs.push(on(root, 'click', '[data-filter]', (e, b) => { st.filter = b.dataset.filter; paintList(); }));
  offs.push(on(root, 'click', '#crRefresh', async (e, b) => { b.classList.add('loading'); bps = paintBp(); await load(); b.classList.remove('loading'); }));
  offs.push(on(root, 'click', '[data-vote]', async (e, b) => {
    if (!(await requireAuth())) return;
    b.classList.add('loading');
    try {
      const r = await api(`proposals/${encodeURIComponent(b.dataset.vote)}/vote`, { method: 'POST' });
      const p = st.proposals.find((x) => x.id === b.dataset.vote);
      if (p) { p.votes = r.votes; p.voted = r.voted; }
      b.classList.toggle('on', r.voted);
      $('b', b).textContent = num(r.votes);
      paintStats();
    } catch (err) { toastErr(err); } finally { b.classList.remove('loading'); }
  }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.session) { if (await requireAuth()) paintPreview(); return; }
    const f = form.elements;
    const question = f.question.value.trim().replace(/\s+/g, ' ');
    const verifyUrl = f.verifyUrl.value.trim();
    const criteria = f.criteria.value.trim();
    const ticker = f.ticker.value.trim() || autoTicker(question);
    const fail = (msg, el) => { toast(msg, 'err'); el?.focus(); };
    if (question.length < 12 || question.length > 160) return fail('The question must be 12–160 characters', f.question);
    if (!/^https:\/\/[^\s]{4,300}$/.test(verifyUrl)) return fail('The verification URL must be a full https:// link', f.verifyUrl);
    if (criteria.length < 20 || criteria.length > 400) return fail('Settlement criteria must be 20–400 characters', f.criteria);
    const btn = $('#crPrev button[type=submit]', root);
    btn?.classList.add('loading');
    try {
      if (!(await checkOrvs('lock', 'Proposing a market'))) return;
      const { message, signature } = await signAction('Market Proposal', [question]);
      await api('proposals', { method: 'POST', body: { question, category: st.cat, horizonDays: st.horizon, openingYes: st.yes, verifyUrl, criteria, ticker, message, signature } });
      toast('Proposal signed and submitted: +60 pts');
      form.reset();
      setYes(50);
      ['question', 'criteria'].forEach(setCount);
      paintPreview();
      refreshUser();
      await load();
      q('#crList').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { toastErr(err); } finally { btn?.classList.remove('loading'); }
    return undefined;
  });
  offs.push(on(form, 'keydown', 'input', (e) => { if (e.key === 'Enter') e.preventDefault(); }));

  const onAuth = () => { if (isCurrent()) { paintPreview(); load(); } };
  offs.push(sub('session', onAuth), sub('user', () => isCurrent() && paintPreview()), sub('orvs', () => isCurrent() && paintPreview()));
  loadOrvs().then(() => loadMyOrvs()).catch(() => null);
  let bpReady = bps.length > 0;
  offs.push(sub('tick', () => { if (!bpReady && isCurrent()) { bps = paintBp(); bpReady = bps.length > 0; } }));

  paintOdds();
  paintPreview();
  paintStats();
  const stop = every(30000, load);
  return () => {
    offs.forEach((f) => f());
    stop();
  };
}
