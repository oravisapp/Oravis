// Privy login, mounted on demand by public/js/core/wallet.js.
//
// The rest of the app is plain ES modules with no build step, so this file is the one React island.
// It is bundled by `npm run build:privy` into public/js/vendor/privy/ and only downloaded when a
// visitor opens Connect Wallet (or comes back with a Privy session to restore).
//
// Privy handles the login UI (external wallets, email with an embedded wallet). Ownership is still
// proven to the Oravis server the usual way: the wallet's EIP-1193 provider signs the EIP-191
// sign-in message, and the server recovers the address from the signature.
import { createRoot } from 'react-dom/client';
import { useEffect, useRef } from 'react';
import { PrivyProvider, usePrivy, useWallets, useLogin, useLogout } from '@privy-io/react-auth';

let bridge = null; // set by <Bridge/> on every render
let readyWaiters = [];
const listeners = new Set();

const lc = (a) => (a || '').toLowerCase();

function pickWallet(user, wallets) {
  const eth = wallets.filter((w) => w.type === 'ethereum' || !w.type);
  if (!eth.length) return null;
  const primary = lc(user?.wallet?.address);
  return eth.find((w) => lc(w.address) === primary) || eth.find((w) => w.walletClientType === 'privy') || eth[0];
}

async function describe(wallet) {
  const provider = await wallet.getEthereumProvider();
  return {
    address: lc(wallet.address),
    provider,
    name: wallet.walletClientType === 'privy' ? 'Privy wallet' : wallet.meta?.name || 'Wallet',
    embedded: wallet.walletClientType === 'privy',
  };
}

function Bridge() {
  const { ready, authenticated, user } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const pending = useRef(null); // { resolve, done }
  const { login } = useLogin({
    onError: () => {
      // The visitor closed the modal or the login failed: report "not connected".
      if (pending.current) { pending.current.resolve(null); pending.current = null; }
    },
  });
  const { logout } = useLogout();

  bridge = { ready, authenticated, user, wallets, walletsReady, login, logout, pending };

  useEffect(() => {
    if (ready && walletsReady) {
      const w = readyWaiters;
      readyWaiters = [];
      w.forEach((f) => f());
    }
  }, [ready, walletsReady]);

  // Resolve a pending connect() once Privy has an authenticated user and a usable wallet.
  useEffect(() => {
    if (!pending.current || !authenticated || !walletsReady) return;
    const w = pickWallet(user, wallets);
    if (!w) return;
    const p = pending.current;
    pending.current = null;
    describe(w).then(p.resolve, () => p.resolve(null));
  }, [authenticated, walletsReady, wallets, user]);

  // Tell the vanilla app when the active Privy wallet changes or the session ends.
  const last = useRef(undefined);
  useEffect(() => {
    if (!ready || !walletsReady) return;
    const w = authenticated ? pickWallet(user, wallets) : null;
    const addr = w ? lc(w.address) : null;
    if (last.current !== undefined && last.current !== addr) listeners.forEach((f) => f(addr));
    last.current = addr;
  }, [ready, walletsReady, authenticated, wallets, user]);

  return null;
}

const whenReady = () => new Promise((resolve) => {
  if (bridge?.ready && bridge?.walletsReady) resolve();
  else readyWaiters.push(resolve);
});

let mounted = null;

/**
 * Mount Privy once. Returns a small controller the vanilla app uses.
 * @param {{ appId: string, chain: { id: number, name: string, rpc: string, explorer: string }, logo?: string, brand?: string }} opts
 */
export function mountPrivy(opts) {
  if (mounted) return mounted;
  const chain = {
    id: opts.chain.id,
    name: opts.chain.name,
    network: 'robinhood-chain',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [opts.chain.rpc] } },
    blockExplorers: { default: { name: 'Blockscout', url: opts.chain.explorer } },
  };
  const host = document.createElement('div');
  host.id = 'privy-root';
  document.body.appendChild(host);
  createRoot(host).render(
    <PrivyProvider
      appId={opts.appId}
      config={{
        appearance: {
          theme: 'light',
          accentColor: '#07080f',
          logo: opts.logo ? <img src={opts.logo} alt={opts.brand || 'Oravis'} /> : undefined,
          landingHeader: `Connect to ${opts.brand || 'Oravis'}`,
          loginMessage: 'Use a wallet you already have, or sign in with email to get one.',
          showWalletLoginFirst: true,
          // Wallets already installed in the browser first, then the common ones (Robinhood Wallet fits the chain).
          walletList: ['detected_ethereum_wallets', 'metamask', 'robinhood_wallet', 'coinbase_wallet', 'rainbow', 'wallet_connect'],
        },
        loginMethods: ['wallet', 'email'],
        embeddedWallets: { ethereum: { createOnLogin: 'users-without-wallets' } },
        defaultChain: chain,
        supportedChains: [chain],
      }}
    >
      <Bridge />
    </PrivyProvider>,
  );

  mounted = {
    /** Opens the Privy modal. Resolves with { address, provider, name, embedded } or null if closed. */
    async connect() {
      await whenReady();
      return new Promise((resolve) => {
        bridge.pending.current = { resolve };
        if (bridge.authenticated) {
          // Already signed in to Privy: the effect above resolves with the current wallet.
          const w = pickWallet(bridge.user, bridge.wallets);
          if (w) { bridge.pending.current = null; describe(w).then(resolve, () => resolve(null)); return; }
        }
        bridge.login();
      });
    },
    /** Restores an existing Privy session without opening any UI. */
    async restore() {
      await whenReady();
      if (!bridge.authenticated) return null;
      const w = pickWallet(bridge.user, bridge.wallets);
      return w ? describe(w) : null;
    },
    async logout() {
      await whenReady();
      if (bridge.authenticated) await bridge.logout();
    },
    /** Called with the new active address (or null) when the Privy wallet changes. */
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  return mounted;
}
