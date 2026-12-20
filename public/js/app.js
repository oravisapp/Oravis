// Entry point: splash loader, background field, live data, wallet restore, shell and router.
import { startBackground } from './core/bg.js';
import { loadStatus, connectLive, setGhost, state } from './core/store.js';
import { initWallet } from './core/wallet.js';
import { mountShell } from './core/ui.js';
import { startRouter, routePath } from './core/router.js';
import { sleep } from './core/dom.js';

const loader = document.getElementById('loader');
const bar = loader?.querySelector('.loader-bar i');
const progress = (p) => { if (bar) bar.style.width = `${Math.round(p * 100)}%`; };

async function boot() {
  const t0 = performance.now();
  progress(0.12);
  window.__bg = startBackground(document.getElementById('bg'));
  setGhost(state.ghost);
  progress(0.3);
  const status = loadStatus().catch((e) => { console.warn('status', e.message); return null; });
  const fonts = document.fonts?.ready?.catch(() => null);
  await Promise.race([Promise.all([status, fonts]), sleep(2500)]);
  progress(0.75);
  connectLive();
  const main = mountShell(document.getElementById('root'));
  startRouter(main);
  initWallet();
  progress(1);
  const minShow = routePath() === '/' ? 1100 : 450;
  await sleep(Math.max(0, minShow - (performance.now() - t0)));
  loader?.classList.add('out');
  setTimeout(() => loader?.remove(), 700);
}

boot().catch((e) => {
  console.error(e);
  loader?.classList.add('out');
});
