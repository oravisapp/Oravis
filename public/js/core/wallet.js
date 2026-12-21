// Wallet connection: Privy login (with a built-in EIP-6963 picker as fallback), Robinhood Chain switching,
// EIP-191 sign-in and per-action signatures.
import { state, emit, api, setSession, refreshUser, sub as onState } from './store.js';
import { modal, toast, toastErr } from './overlay.js';
import { h, esc, sleep } from './dom.js';
import { icon } from './icons.js';
import { shortAddr } from './format.js';

const CHAIN = { id: 4663, hex: '0x1237', name: 'Robinhood Chain', rpc: 'https://rpc.mainnet.chain.robinhood.com', explorer: 'https://robinhoodchain.blockscout.com' };
const LAST = 'oravis.wallet';
const providers = new Map(); // rdns -> { info, provider }

const KNOWN = [
  { rdns: 'io.rabby', name: 'Rabby', url: 'https://rabby.io' },
  { rdns: 'io.metamask', name: 'MetaMask', url: 'https://metamask.io/download/', deep: (u) => `https://metamask.app.link/dapp/${u.replace(/^https?:\/\//, '')}` },
  { rdns: 'app.phantom', name: 'Phantom', url: 'https://phantom.app/download', deep: (u) => `https://phantom.app/ul/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(location.origin)}` },
  { rdns: 'com.coinbase.wallet', name: 'Coinbase Wallet', url: 'https://www.coinbase.com/wallet/downloads', deep: (u) => `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(u)}` },
  { rdns: 'com.okex.wallet', name: 'OKX Wallet', url: 'https://www.okx.com/web3', deep: (u) => `okx://wallet/dapp/url?dappUrl=${encodeURIComponent(u)}` },
];

const isMobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

/* ---------------------------------------------------------------- Privy
 * Connect Wallet opens Privy (external wallets, or email with an embedded wallet) when the server
 * publishes a Privy app id. The bundle in /js/vendor/privy is only fetched on demand. If it cannot
 * load (offline, the single-file build, a blocked script) the built-in wallet picker below is used. */
const PRIVY_URL = '/js/vendor/privy/privy.js';
let privyCtl = null;
let privyLoading = null;

const privyAppId = () => {
  if (location.protocol === 'file:') return '';
  // The single-file build carries no Privy bundle unless it is deployed next to one (the GitHub Pages site).
  if (globalThis.ORAVIS_STANDALONE) return globalThis.ORAVIS_ENV?.PRIVY_APP_ID || '';
  return state.status?.privy?.appId || '';
};

export function loadPrivy() {
  const appId = privyAppId();
  if (!appId) return Promise.resolve(null);
  if (!privyLoading) {
    const url = PRIVY_URL;
    privyLoading = import(url)
      .then((m) => {
        privyCtl = m.mountPrivy({
          appId,
          chain: CHAIN,
          logo: new URL('/img/logo-256.png', location.origin).href,
          brand: state.status?.brand?.name || 'Oravis',
        });
        privyCtl.onChange(onPrivyChange);
        return privyCtl;
      })
      .catch((e) => {
        console.warn('Privy did not load, using the built-in wallet picker:', e?.message || e);
        privyLoading = null;
        return null;
      });
  }
  return privyLoading;
}

/** Warm the Privy bundle when the visitor is about to connect (hover or focus on the button). */
export function prefetchPrivy() {
  if (privyAppId()) loadPrivy();
}

function adoptPrivy(w) {
  providers.set('privy', { info: { rdns: 'privy', name: w.name, icon: null }, provider: w.provider });
  state.wallet.provider = null; // force bind() to attach listeners to the new provider
  bind(w.provider, 'privy', w.name);
  state.wallet.address = w.address;
  w.provider.request({ method: 'eth_chainId' }).then((c) => { state.wallet.chainId = parseInt(c, 16); emit('wallet', state.wallet); }, () => {});
  if (state.session && state.session.address !== w.address) setSession(null);
  emit('wallet', state.wallet);
}

function onPrivyChange(addr) {
  if (localStorage.getItem(LAST) !== 'privy') return;
  if (!addr) {
    // Privy session ended (logout in another tab, expiry): drop the local wallet and session too.
    setSession(null);
    state.user = null;
    state.wallet = { address: null, chainId: null, provider: null, name: null };
    emit('wallet', state.wallet);
    emit('user', null);
    return;
  }
  if (addr !== state.wallet.address) privyCtl?.restore().then((w) => w && adoptPrivy(w));
}

/** true = connected, null = the visitor closed Privy, false = Privy is not available. */
async function connectWithPrivy() {
  const slow = setTimeout(() => toast('Opening wallet login…', 'info', 2500), 450);
  const ctl = await loadPrivy();
  clearTimeout(slow);
  if (!ctl) return false;
  const w = await ctl.connect();
  if (!w) return null;
  adoptPrivy(w);
  return true;
}

function afterConnect() {
  ensureChain().catch(() => toast('Add Robinhood Chain (ID 4663) in your wallet to transact on-chain', 'info', 6000));
  if (!state.session) signIn().catch((e) => { if (e) e.shown = true; toast(`${e.message}. You can sign in later from the wallet menu.`, 'info', 6000); });
}

window.addEventListener('eip6963:announceProvider', (e) => {
  const { info, provider } = e.detail || {};
  if (info?.rdns && provider) providers.set(info.rdns, { info, provider });
});

function discover() {
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  if (window.ethereum && !providers.size) {
    const p = window.ethereum;
    const name = p.isRabby ? 'Rabby' : p.isPhantom ? 'Phantom' : p.isCoinbaseWallet ? 'Coinbase Wallet' : p.isOkxWallet ? 'OKX Wallet' : p.isMetaMask ? 'MetaMask' : 'Browser Wallet';
    providers.set('injected', { info: { rdns: 'injected', name, icon: null }, provider: p });
  }
}

const toHex = (str) => `0x${[...new TextEncoder().encode(str)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;

function bind(provider, rdns, name) {
  if (state.wallet.provider === provider) return;
  state.wallet.provider = provider;
  state.wallet.name = name;
  localStorage.setItem(LAST, rdns);
  provider.on?.('accountsChanged', (accs) => {
    const a = accs?.[0]?.toLowerCase() || null;
    state.wallet.address = a;
    if (!a || (state.session && state.session.address !== a)) {
      setSession(null);
      state.user = null;
      emit('user', null);
    }
    emit('wallet', state.wallet);
  });
  provider.on?.('chainChanged', (cid) => {
    state.wallet.chainId = parseInt(cid, 16);
    emit('wallet', state.wallet);
  });
}

async function useProvider(rdns) {
  const entry = providers.get(rdns);
  if (!entry) throw new Error('Wallet not found');
  const { provider, info } = entry;
  const accs = await provider.request({ method: 'eth_requestAccounts' });
  if (!accs?.length) throw new Error('No account was shared');
  bind(provider, rdns, info.name);
  state.wallet.address = accs[0].toLowerCase();
  try { state.wallet.chainId = parseInt(await provider.request({ method: 'eth_chainId' }), 16); } catch { /* optional */ }
  if (state.session && state.session.address !== state.wallet.address) setSession(null);
  emit('wallet', state.wallet);
  return state.wallet.address;
}

/** Ask the wallet to switch to Robinhood Chain, adding it if unknown. */
export async function ensureChain() {
  const p = state.wallet.provider;
  if (!p) return false;
  if (state.wallet.chainId === CHAIN.id) return true;
  try {
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN.hex }] });
  } catch (e) {
    if (e?.code === 4902 || /unrecognized|not added|unknown chain/i.test(e?.message || '')) {
      await p.request({
        method: 'wallet_addEthereumChain',
        params: [{ chainId: CHAIN.hex, chainName: CHAIN.name, nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: [CHAIN.rpc], blockExplorerUrls: [CHAIN.explorer] }],
      });
    } else throw e;
  }
  try { state.wallet.chainId = parseInt(await p.request({ method: 'eth_chainId' }), 16); } catch { state.wallet.chainId = CHAIN.id; }
  emit('wallet', state.wallet);
  return state.wallet.chainId === CHAIN.id;
}

async function personalSign(message) {
  const p = state.wallet.provider;
  const a = state.wallet.address;
  if (!p || !a) throw new Error('Connect a wallet first');
  try {
    return await p.request({ method: 'personal_sign', params: [toHex(message), a] });
  } catch (e) {
    if (e?.code === 4001 || /reject|denied|cancel/i.test(e?.message || '')) throw new Error('Signature request was rejected in the wallet');
    throw e;
  }
}

/** EIP-191 sign-in. Creates a server session bound to the wallet. Concurrent calls share one request. */
let signingIn = null;
export function signIn() {
  if (!signingIn) signingIn = doSignIn().finally(() => { signingIn = null; });
  return signingIn;
}

async function doSignIn() {
  const address = state.wallet.address;
  if (!address) throw new Error('Connect a wallet first');
  const { message } = await api('/api/auth/nonce', { method: 'POST', body: { address } });
  const signature = await personalSign(message);
  const out = await api('/api/auth/verify', { method: 'POST', body: { address, message, signature } });
  setSession({ token: out.token, address: out.address });
  state.user = out.user;
  emit('user', out.user);
  toast('Wallet verified — signed in');
  return out.user;
}

/** Signed per-action message: "Oravis · <Action>\n<lines>\nAddress: 0x…\nTimestamp: <ms>". */
export async function signAction(action, lines = []) {
  if (!(await requireAuth())) throw new Error('Sign in with your wallet first');
  const message = [`Oravis · ${action}`, ...lines, `Address: ${state.session.address}`, `Timestamp: ${Date.now()}`].join('\n');
  const signature = await personalSign(message);
  return { message, signature };
}

export async function disconnect() {
  try { if (state.session) await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
  if (localStorage.getItem(LAST) === 'privy') {
    try { await privyCtl?.logout(); } catch { /* already logged out */ }
  } else {
    try { await state.wallet.provider?.request?.({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }); } catch { /* not supported everywhere */ }
  }
  setSession(null);
  state.user = null;
  state.wallet = { address: null, chainId: null, provider: null, name: null };
  localStorage.removeItem(LAST);
  emit('wallet', state.wallet);
  emit('user', null);
  toast('Wallet disconnected', 'info');
}

/** Ensure the visitor is connected and signed in. Opens the connect flow when needed. */
export async function requireAuth() {
  if (state.session && state.wallet.address === state.session.address) return true;
  if (!state.wallet.address) {
    const ok = await openConnect();
    if (!ok) return false;
  }
  if (state.session && state.wallet.address === state.session.address) return true;
  try {
    await signIn();
    return true;
  } catch (e) {
    if (!e?.shown) toastErr(e);
    return false;
  }
}

/** Connect Wallet. Uses Privy when configured, otherwise the built-in picker. Resolves true once connected. */
export async function openConnect() {
  if (privyAppId()) {
    let res;
    try { res = await connectWithPrivy(); } catch (e) { toastErr(e); return false; }
    if (res === true) { afterConnect(); return true; }
    if (res === null) return false;
  }
  return openPicker();
}

/** Built-in picker: lists discovered wallets, install links and mobile deep links. */
function openPicker() {
  discover();
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    const list = h('div.wallet-list');
    const found = [...providers.values()];
    const seen = new Set(found.map((f) => f.info.rdns));
    for (const { info } of found) {
      const b = h('button.wallet-item', { type: 'button' });
      b.innerHTML = `${info.icon ? `<img src="${esc(info.icon)}" alt="">` : `<span class="wi">${icon('wallet')}</span>`}<b>${esc(info.name)}</b><span class="st ok">Detected</span>`;
      b.addEventListener('click', async () => {
        b.classList.add('loading');
        try {
          await useProvider(info.rdns);
          done(true);
          m.close();
          afterConnect();
        } catch (e) {
          b.classList.remove('loading');
          toastErr(e);
        }
      });
      list.appendChild(b);
    }
    for (const k of KNOWN) {
      if (seen.has(k.rdns) || (seen.has('injected') && found[0]?.info.name === k.name)) continue;
      const href = isMobile() && k.deep ? k.deep(location.href) : k.url;
      const a = h('a.wallet-item', { href, target: '_blank', rel: 'noopener' });
      a.innerHTML = `<span class="wi">${icon('wallet')}</span><b>${esc(k.name)}</b><span class="st">${isMobile() && k.deep ? 'Open in app' : 'Install'} ↗</span>`;
      list.appendChild(a);
    }
    const body = h('div');
    body.appendChild(list);
    body.appendChild(h('p', { class: 'sub', style: { margin: '14px 0 0', lineHeight: '1.5' }, html: `Connecting is read-only. ${'Oravis'} asks for one free signature (EIP-191) to verify ownership — no transaction, no gas. Network: <b style="color:var(--text-2)">Robinhood Chain</b> · ID 4663.` }));
    if (!found.length) body.prepend(h('div', { class: 'notice', style: { marginBottom: '12px' }, html: `${icon('info')}<div>No browser wallet detected. Install one below${isMobile() ? ', or open this page inside your wallet app' : ''}.</div>` }));
    const m = modal({ title: 'Connect Wallet', icon: 'wallet', body, onClose: () => done(false) });
  });
}

/** Silently restore a previously connected wallet (no popup). */
export async function initWallet() {
  const last = localStorage.getItem(LAST);
  if (last === 'privy') {
    if (!state.status) await new Promise((r) => { const off = onState('status', () => { off?.(); r(); }); setTimeout(r, 6000); });
    const ctl = await loadPrivy();
    const w = ctl ? await ctl.restore().catch(() => null) : null;
    if (w) adoptPrivy(w);
    else if (ctl && state.session) { setSession(null); state.user = null; emit('user', null); }
    if (state.session) refreshUser();
    return;
  }
  discover();
  await sleep(350);
  discover();
  const entry = (last && providers.get(last)) || (state.session && [...providers.values()][0]);
  if (!entry) {
    if (state.session) refreshUser();
    return;
  }
  try {
    const accs = await entry.provider.request({ method: 'eth_accounts' });
    if (accs?.length) {
      bind(entry.provider, entry.info.rdns, entry.info.name);
      state.wallet.address = accs[0].toLowerCase();
      try { state.wallet.chainId = parseInt(await entry.provider.request({ method: 'eth_chainId' }), 16); } catch { /* optional */ }
      if (state.session && state.session.address !== state.wallet.address) setSession(null);
      emit('wallet', state.wallet);
    }
  } catch { /* wallet locked */ }
  if (state.session) refreshUser();
}

export const walletLabel = () => (state.user?.handle ? `@${state.user.handle}` : shortAddr(state.wallet.address || state.session?.address));
export { CHAIN };
