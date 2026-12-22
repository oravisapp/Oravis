// Holder Vote: $ORVS holders pick what Oravis builds next. One wallet, one signed vote (no gas), weighted by the
// $ORVS it holds and stakes. Weights are re-read from Robinhood Chain every few minutes while the vote is open and
// once more when it closes, so tokens moved between wallets never count twice.
import { $, esc, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, sub, me } from '../core/store.js';
import { pageHead, stat, empty, skelRows } from '../core/ui.js';
import { signAction, requireAuth } from '../core/wallet.js';
import { num, pct, left, dateUTC, ago } from '../core/format.js';
import { toast, toastErr } from '../core/overlay.js';
import { orvs, loadOrvs, loadMyOrvs, fmtOrvs } from '../core/orvs.js';

export const title = 'Holder Vote';

const SOON = { 'dark-pool': '/dark-pool', 'zero-loss': '/zero-loss' };

export default async function render(root, { isCurrent }) {
  let v = null; // GET /api/v1/vote
  let err = '';
  let busy = '';

  root.innerHTML = `<div class="page pc-page vt">
    ${pageHead({
      icon: 'vote',
      title: 'Holder Vote',
      desc: 'One wallet, one signed vote, weighted by the $ORVS it holds and stakes. No gas.',
      actions: `<button class="icon-btn" type="button" data-act="refresh" aria-label="Refresh">${icon('refresh')}</button>`,
      stats: statsHTML(),
    })}
    <div class="main-side">
      <div class="stack"><div class="card" id="vtMain">${skelRows(5, 40)}</div></div>
      <div class="side-sticky stack">
        <div class="card" id="vtMine"></div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('shieldCheck')}</span><h3>How the count works</h3></div>
          <div class="cb col gap8 vt-rules">
            <p>${icon('check')}<span>Each vote is a signed message from your wallet. It costs nothing and moves nothing.</span></p>
            <p>${icon('check')}<span>Your weight is the $ORVS in your wallet plus what you have staked. Tokens cooling after an unstake request do not count.</span></p>
            <p>${icon('check')}<span>Weights are re-read from Robinhood Chain every few minutes and once more at close, so moving tokens to another wallet does not count them twice.</span></p>
            <p>${icon('check')}<span>You can change your vote any time before the vote closes.</span></p>
          </div>
        </div>
      </div>
    </div>
  </div>`;

  function statsHTML() {
    const total = v?.totalWeight;
    return stat('Voters', v ? num(v.voters) : '—', 'Wallets that signed', { dot: true })
      + stat('Weight cast', v ? fmtOrvs(total) : '—', v && orvs.info?.supply ? `$ORVS · ${pct(total / orvs.info.supply, 2)} of supply` : '$ORVS held + staked')
      + stat(v?.poll?.open === false ? 'Closed' : 'Closes', v?.poll ? (v.poll.open ? esc(left(v.poll.closesAt).replace(' left', '')) : 'Final') : '—', v?.poll ? esc(dateUTC(v.poll.closesAt)) : '')
      + stat('Your weight', orvs.mine ? fmtOrvs(orvs.mine.total) : '—', me() ? (v?.mine ? `Voted ${esc(v.options.find((o) => o.id === v.mine.choice)?.label || '')}` : 'Not voted yet') : 'Connect wallet');
  }
  const paintStats = () => { const el = $('.statgrid', root); if (el) el.innerHTML = statsHTML(); };

  function paintMain() {
    const el = $('#vtMain', root);
    if (!el) return;
    if (err) { el.innerHTML = empty(`Could not load the vote: ${esc(err)}`, 'alert'); return; }
    if (!v) { el.innerHTML = skelRows(5, 40); return; }
    if (!v.live) { el.innerHTML = empty('Voting opens with $ORVS on Robinhood Chain.', 'vote'); return; }
    const lead = [...v.options].sort((a, b) => b.weight - a.weight)[0];
    el.innerHTML = `<div class="ch col stk-ch">
        <div class="row" style="width:100%"><span class="lbl">Vote 01 · ${v.poll.open ? 'Open' : 'Closed'}</span><span class="sp"></span><span class="tag ${v.poll.open ? 'acc' : ''}">${v.poll.open ? `${icon('dot')} Live` : v.poll.final ? 'Final count' : 'Counting'}</span></div>
        <h3>${esc(v.poll.question)}</h3>
      </div>
      <div class="cb col gap12">
        <div class="grid g2 vt-opts">${v.options.map((o) => {
          const mine = v.mine?.choice === o.id;
          const leading = v.totalWeight > 0 && lead.id === o.id;
          return `<div class="box vt-opt ${mine ? 'mine' : ''}">
            <div class="row gap8"><span class="vt-ic">${icon(o.icon)}</span><b class="grow">${esc(o.label)}</b>${mine ? '<span class="tag solid">Your vote</span>' : leading ? '<span class="tag acc">Leading</span>' : ''}</div>
            <p class="sub">${esc(o.desc)}</p>
            <div class="vt-share"><span class="val">${pct(o.share, 1)}</span><span class="sub mono">${fmtOrvs(o.weight)} $ORVS · ${num(o.voters)} ${o.voters === 1 ? 'wallet' : 'wallets'}</span></div>
            <div class="bar thick"><i style="width:${(o.share * 100).toFixed(1)}%"></i></div>
            <div class="row gap8">
              <button class="btn ${mine ? '' : 'white'} grow ${busy === o.id ? 'loading' : ''}" type="button" data-vote="${esc(o.id)}" ${!v.poll.open || busy || mine ? 'disabled' : ''}>${icon(mine ? 'check' : 'vote')}${mine ? 'Voted' : v.mine ? 'Switch my vote' : 'Vote'}</button>
              ${SOON[o.id] ? `<a class="btn" href="${SOON[o.id]}">Preview ${icon('arrowR')}</a>` : ''}
            </div>
          </div>`;
        }).join('')}</div>
        <p class="sub" style="margin:0">Opened ${esc(dateUTC(v.poll.openedAt))}${v.poll.weighedAt ? ` · weights re-read ${esc(ago(v.poll.weighedAt))}` : ''}. The winning desk goes on the build list first.</p>
      </div>`;
  }

  function paintMine() {
    const el = $('#vtMine', root);
    if (!el) return;
    const m = orvs.mine && orvs.mine.address === me() ? orvs.mine : null;
    if (!me()) {
      el.innerHTML = `<div class="ch"><span class="ic">${icon('wallet')}</span><h3>Your ballot</h3></div><div class="cb col gap12">${empty('Connect a wallet holding $ORVS to vote.', 'wallet')}<button class="btn white block" type="button" data-act="auth">${icon('wallet')} Connect wallet</button></div>`;
      return;
    }
    el.innerHTML = `<div class="ch"><span class="ic">${icon('vote')}</span><h3>Your ballot</h3><span class="sp"></span>${v?.mine ? '<span class="tag acc">Counted</span>' : '<span class="tag">Not voted</span>'}</div>
      <div class="cb">
        <div class="kv"><span>$ORVS held</span><span class="priv">${m ? fmtOrvs(m.held) : '—'}</span></div>
        <div class="kv"><span>$ORVS staked</span><span class="priv">${m ? fmtOrvs(m.staked) : '—'}</span></div>
        <div class="kv"><span>Voting weight</span><span class="priv">${m ? fmtOrvs(m.total) : '—'}</span></div>
        ${v?.mine ? `<div class="kv"><span>Your vote</span><span>${esc(v.options.find((o) => o.id === v.mine.choice)?.label || v.mine.choice)}</span></div><div class="kv"><span>Signed</span><span>${esc(dateUTC(v.mine.at))}</span></div>` : ''}
        ${m && !(m.total > 0) ? `<div class="notice mt12">${icon('info')}<div>This wallet holds no $ORVS yet, so it has no weight. <a href="/stake">See how to hold or stake ${icon('arrowR')}</a></div></div>` : ''}
      </div>`;
  }

  const paintAll = () => { paintStats(); paintMain(); paintMine(); };

  async function load() {
    try {
      await loadOrvs();
      if (me()) await loadMyOrvs().catch(() => null);
      v = await api('vote');
      err = '';
    } catch (e) {
      err = e.message;
    }
    if (isCurrent()) paintAll();
  }

  async function cast(choice) {
    if (busy) return;
    if (!(await requireAuth())) return;
    busy = choice;
    paintMain();
    try {
      const m = await loadMyOrvs({ fresh: true }).catch(() => null);
      if (m && !(m.total > 0)) throw new Error('Voting needs $ORVS in this wallet, held or staked.');
      const sig = await signAction('Vote', [`Poll: ${v.poll.id}`, `Choice: ${choice}`]);
      v = await api('vote', { method: 'POST', body: { choice, ...sig } });
      toast(`Vote counted with ${fmtOrvs(v.mine?.weight)} $ORVS`);
    } catch (e) {
      toastErr(e);
    } finally {
      busy = '';
      if (isCurrent()) paintAll();
    }
  }

  paintAll();
  await load();
  if (!isCurrent()) return undefined;

  const offs = [
    on(root, 'click', '[data-vote]', (e, b) => cast(b.dataset.vote)),
    on(root, 'click', '[data-act="auth"]', () => requireAuth().then(load)),
    on(root, 'click', '[data-act="refresh"]', async (e, b) => { b.classList.add('loading'); await load(); b.classList.remove('loading'); }),
  ];
  const unsubs = [sub('orvs', () => { paintStats(); paintMine(); }), sub('session', load), sub('wallet', load)];
  const t = setInterval(() => { if (!document.hidden) load(); }, 60000);
  return () => { offs.forEach((f) => f()); unsubs.forEach((f) => f()); clearInterval(t); };
}
