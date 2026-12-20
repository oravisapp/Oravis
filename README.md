# Oravis: Agentic Prediction Markets on Robinhood Chain

Oravis is a full-stack prediction-market terminal. It streams live outcome order books, scans them for arbitrage,
composes multi-leg parlays, maps perp liquidation cliffs to hedge rails, and exposes everything to AI agents through
an MCP server. Wallet identity, posts, builder codes, action links, proposals, duels and season points are verified
with EIP-191 signatures and stored by the backend.

Everything on screen is live: no demo data and no mock numbers. Features that need smart contracts that are not
deployed yet (token staking, vault deposits, on-chain settlement, the dark pool, x402 payments) are clearly marked
**Coming soon**. The token contract address shows **CA: Coming soon** until you set `TOKEN_CA`.

## What's inside

| Area | Pages | Live data |
| --- | --- | --- |
| Landing | `/` | Blur-reveal hero, Ask box, floating live market cards, rolling ticker (books, 24h volume, top book, Robinhood Chain block) |
| Core | `/markets`, `/markets/:id`, `/feed`, `/stake`, `/agents`, `/vault`, `/portfolio` | Outcome books (cards, table, catalysts, trade tape, parlay recipes), market detail with live order book and price history, signed social feed, signal agents, wallet portfolio |
| Trading desks | `/hunt`, `/arbitrage`, `/range`, `/hedge`, `/duels`, `/precompiles` | Perp liquidation radar, Dutch-book partition scanner, range probability curves, perp hedge rails, 1v1 duels, plain-English Robinhood Chain RPC console |
| Ecosystem & build | `/builders`, `/profile`, `/trader/:address`, `/leaderboard`, `/makers`, `/points`, `/create`, `/mcp`, `/developers` | Builder codes and action links (`/x/:slug`), profiles, leaderboards, maker quote arena, Season 1 points, market proposals, MCP server, API reference |
| Coming soon | `/dark-pool`, `/zero-loss`, `/privacy` | Honest roadmap pages with the live context that already exists |

## Data sources

* **Robinhood Chain mainnet** (chain ID 4663, Arbitrum Orbit L2, ETH gas). Head block and gas are read from
  `https://rpc.mainnet.chain.robinhood.com`, and wallet balances and transaction counts come from the same RPC.
  The explorer is `https://robinhoodchain.blockscout.com`.
* **Outcome books:** Polymarket public APIs (Gamma for markets, CLOB for order books, Data API v2 for prices history,
  trades, leaderboards and positions).
* **Perps:** the Hyperliquid public info API (marks, contexts, positions, candles, leaderboard).
* **AI narration (optional):** Claude via the Anthropic API when `ANTHROPIC_API_KEY` is set. Without a key, the
  built-in "Oravis Engine" writes the answers from the same live data.

Oravis does not execute trades. Trade buttons open the market on its source venue, and combo slips are priced and
quoted live by three quote engines. On-chain settlement on Robinhood Chain is on the roadmap.

## Run locally

Requirements: Node.js 20.12 or newer (22 LTS recommended).

```bash
npm install
```

```bash
npm start
```

Open http://localhost:3000. The first page load shows live data within a few seconds while the pollers warm up.

For development with auto-restart:

```bash
npm run dev
```

## Configuration

Copy `.env.example` to `.env`. The server loads it automatically. Every setting is optional:

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port (default 3000) |
| `DATA_DIR` | Folder for the JSON database (default `./data`). Use a persistent disk in production. |
| `PUBLIC_URL` | Public base URL for absolute links in share cards |
| `TOKEN_CA` | $ORAVIS contract address. Empty shows "CA: Coming soon". |
| `X_URL`, `X_HANDLE` | Official X account. Empty hides the X links. |
| `ANTHROPIC_API_KEY` | Enables Claude narration in Ask Oravis |
| `AI_MODEL` | Claude model for narration (default `claude-opus-5-5`) |
| `RH_RPC` | Private Robinhood Chain RPC endpoint (defaults to the public mainnet RPC) |

## Deploy

Oravis is one Node process: it serves the static app, the REST/SSE API and the MCP endpoint, and runs the
background pollers. It needs a host that keeps a process running (not a serverless function) and, for the
social features, a persistent disk for `DATA_DIR`.

**Render:** push this folder to a Git repository and create a new Blueprint. `render.yaml` provisions a web service
with a 1 GB disk mounted at `/var/data`. Set `TOKEN_CA`, `X_URL`, `X_HANDLE` and `ANTHROPIC_API_KEY` in the dashboard
when you have them.

**Railway / Fly.io / any Docker host:**

```bash
docker build -t oravis .
```

```bash
docker run -d -p 3000:3000 -v oravis-data:/data --name oravis oravis
```

**VPS (Ubuntu) with a process manager:**

```bash
npm ci --omit=dev
```

```bash
PORT=3000 DATA_DIR=/var/lib/oravis npx pm2 start server/index.js --name oravis
```

Put Nginx or Caddy in front for HTTPS. For the live stream (`/api/v1/stream`), turn off proxy buffering
(`proxy_buffering off;` in Nginx). Caddy handles server-sent events out of the box.

## Single-file HTML build

`npm run build:html` writes `dist/oravis.html`: the whole site in one file (app, styles, fonts, logo and the
server engine). Open it straight from disk or upload it to any static host. The engine runs inside the page and
reads live data directly from Polymarket, Hyperliquid and Robinhood Chain (all three allow browser access), and
polls them more gently than the Node server because it runs once per visitor.

What differs from the Node deployment:

- Pages use hash URLs (`oravis.html#/markets`), since a file on disk cannot rewrite its path.
- Wallet-signed data (posts, follows, points, duels, builder codes, action links) is verified the same way but
  stored in that browser's localStorage, so it is not shared between visitors. Use the Node server for a shared
  community.
- The REST, SSE and MCP endpoints answer the page itself; outside apps and AI agents need the Node server.
- No Claude narration: an API key never goes into a public file. Ask Oravis uses its built-in engine.
- Browser wallets such as MetaMask usually do not run on `file://` pages. Host the file (any static host over HTTPS)
  to connect a wallet.

Non-secret settings can be baked in at build time: `TOKEN_CA`, `X_URL`, `X_HANDLE`, `PUBLIC_URL`, `RH_RPC`.

```bash
TOKEN_CA=0x... X_URL=https://x.com/yourhandle npm run build:html
```

## API overview

* `GET /api/v1/status`: brand, chain, engine and a full live snapshot
* `GET /api/v1/stream`: server-sent events, a `tick` snapshot every 2 seconds
* `GET /api/v1/boards`, `/markets/:id`, `/book/:token`, `/history/:token`, `/search`, `/trades`
* `GET /api/v1/arbitrage`, `/parlay`, `POST /parlay/price`, `POST /parlay/quote`, `/makers/roster`, `/range`, `/hedge`
* `GET /api/v1/whales`, `/perps/markets`, `/perps/candles/:coin`, `/perps/xray/:address`
* `POST /api/v1/rpc`: read-only Robinhood Chain JSON-RPC relay (eth_* reads only)
* `GET /api/v1/chain`, `/chain/wallet/:address`, `/portfolio/:address`, `/leaderboard/outcomes`, `/leaderboard/perps`
* `POST /api/v1/agent`: Ask Oravis
* Wallet-signed social endpoints under `/api` (`auth/*`, `v1/feed`, `v1/posts`, `v1/profile`, `v1/builders`, `v1/links`,
  `v1/proposals`, `v1/duels`, `v1/points`, `v1/checkin`)
* `POST /mcp`: Model Context Protocol (Streamable HTTP, protocol 2025-06-18) with 15 live tools

The in-app `/developers` page documents every endpoint with live "Try it" buttons.

### Connect an AI agent over MCP

```bash
claude mcp add --transport http oravis https://YOUR-DOMAIN/mcp
```

## Security model

* Sign-in is a SIWE-style EIP-191 message (`Chain ID: 4663`, a one-time nonce and a 10-minute expiry), verified
  server-side with secp256k1 public-key recovery. It never triggers a transaction or gas.
* Every write action (post, profile, builder code, action link, proposal, duel, check-in) carries its own signed
  message, which names the action, the wallet and a fresh timestamp. The server re-verifies the signature.
* Sessions are random bearer tokens that expire after 14 days. Per-IP rate limits protect the write routes.

## Project layout

```
server/            Express app, live-data pollers, analytics, auth, social store, MCP server
  index.js         entry point (static files, API, MCP, SPA fallback with share-card meta)
  polymarket.js    outcome books, order books, history, trades, leaderboards
  hyperliquid.js   perp marks, whale positions, liquidation cliffs, volatility
  chain.js         Robinhood Chain RPC (head block, gas, wallets)
  analytics.js     arbitrage, parlays, range curves, hedge rails, maker quotes
  agent.js         Ask Oravis (intent routing + optional Claude narration)
  social.js        wallet-signed social, builders, links, proposals, duels, points
  persist.js       disk persistence for the JSON store
public/            single-page app (no build step)
  js/core/         router, store/SSE, wallet, UI shell, charts, dot-matrix background
  js/pages/        one module per page
  css/             design system and page styles
standalone/        single-file build: in-page engine, browser shims (express, crypto, localStorage), build script
```
