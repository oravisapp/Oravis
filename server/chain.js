// Robinhood Chain (mainnet, chain id 4663) live head, gas and wallet reads over JSON-RPC.
import { config } from './config.js';
import { fetchJSON, logger, cached, isAddress } from './util.js';

const log = logger('chain');

export const chainState = {
  block: 0,
  blockTime: 0,
  gasWei: 0,
  updatedAt: 0,
  ok: false,
  error: null,
  history: [], // [{ n, t }] recent heads for block-time estimates
};

let rpcId = 1;
export async function rpc(method, params = []) {
  const res = await fetchJSON(config.chain.rpc, {
    method: 'POST',
    body: { jsonrpc: '2.0', id: rpcId++, method, params },
    timeout: 8000,
    retries: 1,
  });
  if (res.error) throw new Error(res.error.message || 'rpc error');
  return res.result;
}

async function pollHead() {
  try {
    const hex = await rpc('eth_blockNumber');
    const n = parseInt(hex, 16);
    if (n && n !== chainState.block) {
      chainState.block = n;
      chainState.blockTime = Date.now();
      chainState.history.push({ n, t: Date.now() });
      if (chainState.history.length > 60) chainState.history.shift();
    }
    chainState.ok = true;
    chainState.error = null;
    chainState.updatedAt = Date.now();
  } catch (e) {
    chainState.ok = false;
    chainState.error = e.message;
  }
}

async function pollGas() {
  try {
    chainState.gasWei = parseInt(await rpc('eth_gasPrice'), 16);
  } catch (e) {
    /* keep last */
  }
}

export function blocksPerSecond() {
  const h = chainState.history;
  if (h.length < 2) return 0;
  const a = h[0];
  const b = h[h.length - 1];
  const dt = (b.t - a.t) / 1000;
  return dt > 0 ? (b.n - a.n) / dt : 0;
}

export const walletInfo = cached(10000, async (address) => {
  if (!isAddress(address)) throw new Error('invalid address');
  const [bal, nonce, code] = await Promise.all([
    rpc('eth_getBalance', [address, 'latest']),
    rpc('eth_getTransactionCount', [address, 'latest']),
    rpc('eth_getCode', [address, 'latest']),
  ]);
  return {
    address,
    chainId: config.chain.id,
    balanceWei: BigInt(bal).toString(),
    balanceEth: Number(BigInt(bal)) / 1e18,
    txCount: parseInt(nonce, 16),
    isContract: code && code !== '0x',
    block: chainState.block,
  };
});

export function startChain() {
  pollHead();
  pollGas();
  setInterval(pollHead, config.light ? 4000 : 2000);
  setInterval(pollGas, 15000);
  log('polling', config.chain.rpc);
}
