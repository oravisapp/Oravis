// Central configuration. Every value can be overridden with an environment variable (or a .env file).
// The single-file build has no process: it passes its settings in globalThis.ORAVIS_ENV instead, and so does the
// Cloudflare Worker in worker/ (which has a process object under nodejs_compat, so it is told apart by its user agent).
const isWorker = typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';
const isNode = !isWorker && typeof process !== 'undefined' && Boolean(process.versions?.node);
try {
  if (isNode) process.loadEnvFile?.();
} catch {
  /* no .env file: rely on the real environment */
}
const env = isNode ? process.env : globalThis.ORAVIS_ENV || {};

// The two addresses that switch the $ORVS utilities on. TOKEN_CA and STAKING_CA override them.
const ORVS_TOKEN = '0xe2e85fd7aa5125a8408288d079373f68bac79f4c';
const ORVS_STAKING = '0x44d4e2a5713f505b6466ebd1a99593f53b7ff3e9';

export const config = {
  port: Number(env.PORT || 3000),
  dataDir: env.DATA_DIR || (isNode ? new URL('../data/', import.meta.url).pathname : ''),
  publicUrl: env.PUBLIC_URL || '',

  // Optional Upstash Redis store, for hosts without a persistent disk (Render's free plan). Leave unset to use DATA_DIR.
  redis: {
    url: (env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, ''),
    token: (env.UPSTASH_REDIS_REST_TOKEN || '').trim(),
    key: env.STORE_KEY || 'oravis:db',
  },

  brand: {
    name: env.BRAND_NAME || 'Oravis',
    ticker: env.BRAND_TICKER || 'ORVS',
    tagline: 'Agentic Prediction Markets',
    // The $ORVS contract address shown in the header and footer (the same value as orvs.token below).
    contract: env.TOKEN_CA || ORVS_TOKEN,
    // Official X account. Set X_URL=off to hide the X links.
    xUrl: env.X_URL === 'off' ? '' : env.X_URL || 'https://x.com/oravisapp',
    xHandle: env.X_HANDLE || '@oravisapp',
  },

  // Privy app id for Connect Wallet (public, not a secret). PRIVY_APP_ID=off uses the built-in wallet picker.
  privy: { appId: env.PRIVY_APP_ID === 'off' ? '' : env.PRIVY_APP_ID || 'cmxwwkjpq009r0hlcstb524ol' },

  // $ORVS on Robinhood Chain. With both addresses set, every holder utility is on (server/orvs.js): the desk
  // unlocks, the tier ladder, staking, the proposal lock, the holder vote, holder agents and the duel pass.
  orvs: {
    token: (env.TOKEN_CA || ORVS_TOKEN).trim(),
    staking: (env.STAKING_CA || ORVS_STAKING).trim(),
  },

  chain: {
    name: 'Robinhood Chain',
    id: 4663,
    hexId: '0x1237',
    rpc: env.RH_RPC || 'https://rpc.mainnet.chain.robinhood.com',
    publicRpc: 'https://rpc.mainnet.chain.robinhood.com',
    explorer: env.RH_EXPLORER || 'https://robinhoodchain.blockscout.com',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    stack: 'Arbitrum Orbit L2',
  },

  upstream: {
    gamma: 'https://gamma-api.polymarket.com',
    clob: 'https://clob.polymarket.com',
    data: 'https://data-api.polymarket.com',
    hl: 'https://api.hyperliquid.xyz/info',
    hlStats: 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard',
  },

  // The single-file build runs this engine in every visitor's browser, so it polls upstream APIs more gently.
  light: !isNode,
  // The Cloudflare Worker serves only the social routes. It polls nothing and reads markets upstream one at a time.
  worker: isWorker,

  ai: {
    apiKey: env.ANTHROPIC_API_KEY || '',
    model: env.AI_MODEL || 'claude-opus-5-5',
  },
};

export const hasAI = () => Boolean(config.ai.apiKey);
