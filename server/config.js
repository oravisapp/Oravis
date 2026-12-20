// Central configuration. Every value can be overridden with an environment variable (or a .env file).
try {
  process.loadEnvFile?.();
} catch {
  /* no .env file: rely on the real environment */
}

export const config = {
  port: Number(process.env.PORT || 3000),
  dataDir: process.env.DATA_DIR || new URL('../data/', import.meta.url).pathname,
  publicUrl: process.env.PUBLIC_URL || '',

  brand: {
    name: process.env.BRAND_NAME || 'Oravis',
    ticker: process.env.BRAND_TICKER || 'ORAVIS',
    tagline: 'Agentic Prediction Markets',
    // Contract address is not live yet. Set TOKEN_CA once the token is deployed.
    contract: process.env.TOKEN_CA || '',
    xUrl: process.env.X_URL || '',
    xHandle: process.env.X_HANDLE || '',
  },

  chain: {
    name: 'Robinhood Chain',
    id: 4663,
    hexId: '0x1237',
    rpc: process.env.RH_RPC || 'https://rpc.mainnet.chain.robinhood.com',
    publicRpc: 'https://rpc.mainnet.chain.robinhood.com',
    explorer: process.env.RH_EXPLORER || 'https://robinhoodchain.blockscout.com',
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

  ai: {
    apiKey: process.env.ANTHROPIC_API_KEY || '',
    model: process.env.AI_MODEL || 'claude-opus-5-5',
  },
};

export const hasAI = () => Boolean(config.ai.apiKey);
