<p align="center">
  <img src="docs/images/banner.png" alt="Oravis. Command live outcomes. Built on Robinhood Chain." width="100%">
</p>

<p align="center">
  <a href="https://useoravis.app">useoravis.app</a> ·
  <a href="https://x.com/oravisapp">@oravisapp</a> ·
  <a href="#mcp-server">MCP endpoint</a> ·
  <a href="#hosting">Deploy your own</a>
</p>

# Oravis

Oravis is a terminal for prediction markets. It pulls live outcome order books, perp positions and Robinhood
Chain state into one place, then does the arithmetic people usually do in a spreadsheet: whether a set of
mutually exclusive outcomes is mispriced, what a three-leg parlay really pays at the asks, how close a large perp
position is to liquidation and what an outcome market would pay if it got there.

Everything you see is computed from public data at the moment you look at it. There is no demo mode and no
seeded numbers. Where a feature needs a smart contract that does not exist yet (vault deposits, on-chain
settlement), the page says **Coming soon** and shows the parts that are already real.

The same numbers are exposed three ways: the web app, a plain JSON API with a server-sent event stream, and an
MCP server so Claude or any other agent can ask the same questions the UI does.

For now, useoravis.app is the static build on GitHub Pages. The app and its live data work in full there. The
shared social feed (sign-ins, posts, profiles, points, duels) comes from a small Cloudflare Worker, live at
`oravis.oravisapp.workers.dev`, so every visitor sees the same posts and standings; the public API and the MCP endpoint need the Node server, which you can run yourself in a minute (see
[Hosting](#hosting)).

<p align="center">
  <img src="docs/images/home.png" alt="Oravis home page with the Ask box and live market cards" width="100%">
</p>

## Contents

- [A tour of the app](#a-tour-of-the-app)
- [How it is put together](#how-it-is-put-together)
- [Where the numbers come from](#where-the-numbers-come-from)
- [The math, briefly](#the-math-briefly)
- [Wallets and identity](#wallets-and-identity)
- [$ORVS](#orvs)
- [What is not live yet](#what-is-not-live-yet)
- [Running it locally](#running-it-locally)
- [Configuration](#configuration)
- [Hosting](#hosting)
- [Single-file build](#single-file-build)
- [API](#api)
- [MCP server](#mcp-server)
- [Project layout](#project-layout)
- [Rough edges](#rough-edges)

## A tour of the app

### Markets

The market board lists every live outcome book we track, sorted by 24-hour volume by default. Cards, a dense
table, a catalyst calendar (what resolves soon), the live trade tape and ready-made parlay recipes are tabs on the
same page. The right column keeps a running summary of volume, liquidity and open interest across all books, and
a combo slip you can add legs to from anywhere in the app.

<img src="docs/images/markets.png" alt="Markets board" width="100%">

### A single market

Each market page shows the price history (1H to 1M), the full order book with depth bars, every outcome in the
event and the spread you would actually cross. Clicking an outcome swaps the chart and the book to that outcome.
The trade button opens the market on its source venue; Oravis itself does not place orders.

<img src="docs/images/market-detail.png" alt="Market detail with chart and order book" width="100%">

### Whale Hunt

Whale Hunt scans large Hyperliquid perp accounts and ranks open positions by how close they sit to their
liquidation price. For each one it estimates the chance the mark touches that price within 24 hours, using the
coin's own recent volatility. "Harpoon" is the payout multiple if it does, "Shield" the multiple if it does not.
You can paste any address to see its positions.

<img src="docs/images/hunt.png" alt="Whale Hunt liquidation radar" width="100%">

### Perp Hedger

Pick a position (yours, or one of the whales above) and the hedger looks for outcome markets that pay when that
position is in trouble: touch markets on the same asset, settlement strikes, and range buckets on the far side
of the liquidation price. It sizes the hedge from a budget you set and shows what the hedge returns if the cliff
is hit, next to what it costs if it is not.

<img src="docs/images/hedge.png" alt="Perp Hedger with cliff shield ticket" width="100%">

### Arbitrage

Some events are partitions: exactly one outcome will pay $1. If you can buy every YES for less than $1 in total,
the set is a guaranteed profit before fees; if the bids add up to more than $1, the opposite trade works. The
scanner rechecks up to 18 such partitions every 20 seconds and shows the taker edge, the maker edge (posting one
tick inside the spread) and how many sets the top of each book can actually fill. Most of the time the honest
answer is "no edge right now", and the page says so.

<img src="docs/images/arbitrage.png" alt="Dutch-book arbitrage scanner" width="100%">

### Range Curves

Crypto price buckets ("BTC between $44,000 and $46,000 on December 21") are stitched into one implied
distribution for BTC, ETH, SOL and XRP. You can select a corridor of buckets and see what it costs, the implied
probability, the mean and the mode, against the live perp mark.

<img src="docs/images/range.png" alt="Range Curves for BTC" width="100%">

### Maker Arena

When you build a combo slip, three quote engines price it from the live books: a mid-price fair value, a
top-of-book taker price and a depth-walked VWAP for your actual stake. The arena shows which one wins and by how
much, and the roster on the left ranks the books with the deepest liquidity near the mid.

<img src="docs/images/makers.png" alt="Maker Arena with quote auction" width="100%">

### Agents

Two rule-based agents read the live books every five minutes. One rides 24-hour momentum, the other backs liquid
favorites. Every call is logged with its entry price, marked to market while it is open and settled when the
market resolves, so the win rate on the page is a real track record and not a backtest. The console on the same
page runs the Oravis engine directly.

<img src="docs/images/agents.png" alt="Agents page with engine console" width="100%">

### Season 1 Points

Points are earned for wallet-signed actions: a daily check-in, claiming a handle, posting, registering a builder
code, proposing a market, winning a duel. Each rule has a daily cap, and every award is stored next to the signed
message that earned it. Tiers run from Initiate (250 points) to Sovereign (50,000).

<img src="docs/images/points.png" alt="Season 1 Points" width="100%">

### Chain Studio

Type a question in plain English ("latest block", "balance of 0x...", "is 0x... a contract") and Chain Studio
turns it into the JSON-RPC request, sends it to Robinhood Chain and decodes the answer. It shows the request it
sent, so it doubles as a way to learn the RPC.

<img src="docs/images/chain-studio.png" alt="Chain Studio" width="100%">

### Developers and MCP

The developers page documents every endpoint with a "Try it" button that calls the live API. The MCP page is a
small console for the MCP server: pick a tool, edit the arguments, and watch the actual JSON-RPC frames go back
and forth.

<img src="docs/images/developers.png" alt="Developers reference" width="100%">

<img src="docs/images/mcp.png" alt="MCP server playground" width="100%">

### On a phone

The layout is built for phones as well. Every page works at 390 px wide without sideways scrolling, and the
menu collapses into a sheet.

<img src="docs/images/mobile.png" alt="Oravis on a phone: home, markets, Whale Hunt and MCP" width="100%">

## How it is put together

<img src="docs/images/architecture.png" alt="Architecture: upstream APIs, one Node process, browser and agents" width="100%">

Oravis is one Node process. It polls the upstream APIs on fixed timers, keeps the current state in memory,
computes the analytics on top of it and serves everything from the same port: the static app, `/api/v1`, the
`/api/v1/stream` event stream and `/mcp`.

A few decisions that shape the code:

- **One poller per source, shared by everyone.** A thousand visitors do not mean a thousand calls to
  Hyperliquid. The server fetches once and fans the result out over SSE every two seconds. This matters because
  the upstream limits are per IP (Hyperliquid allows roughly 1,200 request weight per minute).
- **No front-end build step.** `public/` is plain ES modules served as they are. You can open any file and read
  exactly what runs in the browser. The one exception is the Privy login, which is a React component and is
  bundled once into `public/js/vendor/privy/` (see [Rebuilding the Privy bundle](#rebuilding-the-privy-bundle)).
- **A JSON file instead of a database.** Social data (posts, follows, points, duels, builder codes) is small,
  and every write is already rate limited and signature checked. It lives in one file under `DATA_DIR`,
  written to a temporary file and renamed, so a crash cannot leave half a file behind. If the community
  outgrows that, `server/store.js` is the only module that needs to change.
- **Signatures, not passwords.** Every write is tied to a wallet by an EIP-191 signature that the server
  verifies itself. There is no user table to leak.

## Where the numbers come from

| Source | What we read | How often |
| --- | --- | --- |
| Polymarket Gamma API | Markets, events, tags, outcome prices | every 20 s (tags every 60 s) |
| Polymarket CLOB | Order books, in batches via `POST /books` | on demand, cached briefly |
| Polymarket Data API v2 | Price history, trades, leaderboards, positions | on demand |
| Hyperliquid info API | Mid prices | every 3 s |
| | Asset contexts (funding, open interest, 24h change) | every 15 s |
| | Whale accounts and their positions | every 15 s, in batches |
| | Hourly candles for volatility | every 15 min |
| Hyperliquid stats | Perp leaderboard | every 6 h |
| Robinhood Chain RPC | Head block | every 2 s |
| | Gas price | every 15 s |
| Anthropic API (optional) | Claude narration for Ask Oravis | per question |

Robinhood Chain is an Arbitrum Orbit L2 with chain ID 4663 (`0x1237`) and ETH for gas. The public RPC is
`https://rpc.mainnet.chain.robinhood.com` and the explorer is `https://robinhoodchain.blockscout.com`.

## The math, briefly

None of this is novel, but it helps to know exactly what the screens compute.

**Partition arbitrage.** For an event where exactly one of *n* outcomes resolves YES:

```
taker edge = 1 - Σ best_ask(YES_i)        buy one of every YES, one of them pays $1
sell edge  = Σ best_bid(YES_i) - 1        sell one of every YES
maker edge = 1 - Σ min(best_bid_i + tick, best_ask_i)
```

Edges are shown in basis points. The fillable size is the smallest top-of-book size across the legs, because one
thin leg caps the whole set.

**Parlays.** Legs are picked from binary or match books with at least $15,000 of liquidity, never two from the
same event, and at most half of them (rounded up) from one category, so the legs are not obviously correlated. The price is the
product of the leg prices and the multiplier is its inverse. The three quote engines differ only in which price
they use per leg: the mid, the best ask, or the volume-weighted price of walking the asks for your stake.

**Touch probability.** For a perp position at distance *d* (as a log return) from its liquidation price, with
hourly volatility σ measured from the coin's recent candles, the chance of touching within *h* hours uses the
reflection principle:

```
P(touch) = 2 · (1 - Φ(d / (σ · √h)))
harpoon  = 1 / P(touch)        shield = 1 / (1 - P(touch))
```

This is a model, not a market price. The UI labels it "model odds" and says so next to every ticket.

**Range curves.** Bucket markets for the same asset and settlement date are sorted by strike and normalised
into a probability mass function. The mean, mode and the "book overround" (how far the mids sum above 100%) come
from that.

## Wallets and identity

Connect Wallet opens [Privy](https://privy.io). Visitors can use a browser wallet (MetaMask, Rabby and anything
else that announces itself through EIP-6963), Robinhood Wallet, Coinbase Wallet, WalletConnect, or sign in with
email and get an embedded wallet. Robinhood Chain is configured as the default chain.

Privy only handles the login. Ownership is then proven to Oravis directly: the wallet signs a sign-in message,
and the server recovers the address from the signature with secp256k1 and compares it. The message looks like
this:

```
useoravis.app wants you to sign in with your Ethereum account:
0x1f2e...c0de

Sign in to Oravis. This request will not trigger a blockchain transaction or cost any gas fees.

URI: https://useoravis.app
Version: 1
Chain ID: 4663
Nonce: d15e0d14d9cb27bde0a6394c
Issued At: 2026-12-21T06:55:12.031Z
```

The nonce is single use and expires after 10 minutes. A successful sign-in returns a random bearer token that
lasts 14 days. Each write after that (a post, a follow, a duel, a check-in) carries its own signed message naming
the action, the wallet and a timestamp, and the server verifies that signature too. Write routes are limited to
30 requests per minute per IP.

If the Privy bundle cannot load (an ad blocker, no network to Privy, the single-file build), Connect Wallet falls
back to a built-in picker that talks to browser wallets directly. Set `PRIVY_APP_ID=off` to always use it.

## $ORVS

$ORVS is the Oravis token on Robinhood Chain (chain 4663).

| | Address |
|---|---|
| $ORVS token | [`0xe2e85fd7aa5125a8408288d079373f68bac79f4c`](https://robinhoodchain.blockscout.com/token/0xe2e85fd7aa5125a8408288d079373f68bac79f4c) |
| Staking contract | [`0x44d4e2a5713f505b6466ebd1a99593f53b7ff3e9`](https://robinhoodchain.blockscout.com/address/0x44d4e2a5713f505b6466ebd1a99593f53b7ff3e9) |

Supply is 1,000,000,000 with 18 decimals. A wallet's $ORVS is what it holds plus what it has staked; tokens
cooling after an unstake request do not count. Balances are read straight from the chain (`balanceOf` on the
token, `stakedOf` on the staking contract). What $ORVS does on Oravis:

1. **Unlock the desk.** Wallets with 10,000 $ORVS see agent calls the moment they fire (everyone else sees
   them 15 minutes later), can switch on Whale Hunt alerts, get the full arbitrage scanner (others see the top
   three sets) and get higher API and MCP limits.
2. **Tier boost.** Holdings count toward the Season 1 ladder. You hold the higher of your points tier and your
   $ORVS tier: Initiate at 10,000 (1.05x), Strategist at 100,000 (1.10x), Architect at 500,000 (1.25x),
   Sovereign at 1,000,000 (1.50x). The boost applies to every point you earn.
3. **Staking.** Stake from your own wallet on `/stake`. Staked tokens count toward the same tiers. Unstaking has
   a 7-day cooldown, then you withdraw. The contract pays nothing: there is no yield and no revenue share.
4. **Builder lock.** Proposing a market or registering a builder code needs 10,000 $ORVS staked. It is a lock,
   not a fee: unstake whenever you are done.
5. **Holder vote.** One wallet, one signed vote, weighted by the $ORVS it holds and stakes. Weights are re-read
   from the chain every few minutes and once more at close. The first vote picks the next desk: Dark Pool or
   Zero-Loss Parlays (`/vote`).
6. **Holder agents and duel pass.** Holders publish their own signal agent (strategy, category, liquidity floor,
   price band) to the same public ledger as the house agents. Opening or accepting a duel needs the holder
   minimum. $ORVS is a pass, never a wager: duels still settle for points only.

Limits for calls from outside the site: 120 REST requests and 60 MCP tool calls a minute, or 1,200 and 600 for a
signed-in wallet with 10,000 $ORVS. The site itself is not limited. The staking contract source, tests and build
are in [`contracts/`](contracts/); the owner deploys it from their own wallet at `/deploy/staking.html`.

## What is not live yet

Being specific about this is part of the product:

- **The vault** shows its planned rules and the live data it will use, but deposits are disabled because its
  contract is not deployed.
- **Trading** happens on the source venue. Oravis prices and quotes; it does not hold funds or route orders.
- **Dark Pool, Zero-Loss Parlays, Privacy (shielded balances) and x402 pay-per-call** are roadmap pages.
- **Duels** settle for reputation points when the market resolves. No money moves.

## Running it locally

You need Node.js 20.12 or newer. Node 22 is what we run in production.

```bash
git clone https://github.com/oravisapp/oravis.git
```

```bash
cd oravis && npm install
```

```bash
npm start
```

Open http://localhost:3000. The first page load shows data within a few seconds while the pollers warm up.
`npm run dev` restarts the server when a file in `server/` changes.

Social data is written to `./data/db.json`. Delete the file to start over.

## Configuration

Copy `.env.example` to `.env`; the server reads it on start. Everything is optional.

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `DATA_DIR` | `./data` | Where `db.json` lives. Put it on a persistent disk in production, or use Upstash. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | empty | Keep the store in Upstash Redis instead of `DATA_DIR`, for hosts without a disk |
| `STORE_KEY` | `oravis:db` | Redis key the store is saved under |
| `PUBLIC_URL` | request host | Absolute base URL used in share cards and the sign-in message |
| `PRIVY_APP_ID` | the Oravis app | Privy app for Connect Wallet. `off` uses the built-in picker. |
| `TOKEN_CA` | the $ORVS token | $ORVS contract address on Robinhood Chain |
| `STAKING_CA` | the staking contract | OravisStaking address; holder features switch on when both are set |
| `X_URL`, `X_HANDLE` | `https://x.com/oravisapp`, `@oravisapp` | X links in the header and footer. `X_URL=off` hides them. |
| `ANTHROPIC_API_KEY` | empty | Lets Claude write the Ask Oravis answers. Without it the built-in engine answers. |
| `AI_MODEL` | `claude-opus-5-5` | Claude model used for those answers |
| `RH_RPC` | public RPC | A private Robinhood Chain RPC, if you have one |
| `RH_EXPLORER` | Blockscout | Explorer used for links |

The Privy app id is public by design (it ships to every browser). The Anthropic key and the Upstash token are not:
keep them in the host's secret settings, never in the repository.

## Hosting

There are two ways to put Oravis online, and useoravis.app is meant to use both in turn: GitHub Pages now,
Render once the full server is wanted. They build from the same repository, so moving from one to the other is a
DNS change, not a code change.

| | GitHub Pages | Render |
| --- | --- | --- |
| What runs | The static build, with the engine inside each visitor's browser | The Node server |
| Live markets, perps, chain data | Yes | Yes |
| Connect Wallet through Privy | Yes | Yes |
| Posts, points and duels shared between visitors | With the [social API Worker](#social-api-on-cloudflare-workers); without it each browser keeps its own | Yes |
| Public REST API and MCP endpoint | No | Yes |
| Claude answers in Ask Oravis | No | Yes, with an API key |
| URLs | `useoravis.app/#/markets` | `useoravis.app/markets` |
| Cost | Free | Free plan, with the data in Upstash Redis (also free) |

### GitHub Pages (what useoravis.app runs now)

```bash
npm run build:pages
```

This writes `dist/site/`: the [single-file build](#single-file-build) as `index.html`, with Privy turned on, plus the
Privy login bundle, icons, the share image, a `CNAME` for the domain and a `404.html` that sends old path links
such as `/markets` to `/#/markets`. The workflow in `.github/workflows/pages.yml` builds it and publishes it on
every push to `main`.

Because there is no server behind the static site, its Developers and MCP pages say so and point their example
URLs at `http://localhost:3000`, a Node server you run yourself. `API_ORIGIN`, `PAGES_DOMAIN` and `PRIVY_APP_ID`
change those defaults at build time.

One-time setup in the repository, under **Settings > Pages**:

1. Build and deployment, Source: **GitHub Actions**. The next push (or a manual run of the Pages workflow) publishes
   the site.
2. Custom domain: `useoravis.app`, then **Save**.
3. Once GitHub has issued the certificate, tick **Enforce HTTPS**. Until then the site may not open at all, because
   `.app` domains only work over HTTPS.

DNS records for useoravis.app:

| Type | Name | Value |
| --- | --- | --- |
| `A` | `@` | `185.199.108.153` |
| `A` | `@` | `185.199.109.153` |
| `A` | `@` | `185.199.110.153` |
| `A` | `@` | `185.199.111.153` |
| `CNAME` | `www` | `oravisapp.github.io` |

Remove any other `A`, `AAAA` or `CNAME` records on `@` and `www` first. GitHub then redirects `www` to the root.

In the Privy dashboard, add `https://useoravis.app` and `https://www.useoravis.app` under **Allowed domains**. Privy
refuses logins from any origin not on that list once it has entries, so add `http://localhost:3000` too if you
develop locally.

### Social API on Cloudflare Workers

The static site keeps sign-ins, posts, profiles, builder codes, action links, proposals, duels, points and the
signal agents' calls in each visitor's browser unless it is built with `SOCIAL_API`. Point that at the Worker in
`worker/` and every visitor shares one feed, one points table and one agent track record, while markets, analytics
and the agent desk keep running in the page.

The Worker is one entry script plus one Durable Object that owns the data. It runs the same routes as the Node
server (`server/social.js`) and keeps the store in Upstash Redis, in the same format and under the same key as the
Node server, so either can take over the data later. Changes are written at most once every 10 seconds; sign-in
requests are kept in the Durable Object's own storage so they survive a restart. It fits the Workers Free plan
(100,000 requests a day) and Upstash's free plan.

A Cron Trigger runs every 5 minutes. Each run reads the 40 most-traded books with at least $20K resting liquidity
from Polymarket in one call, lets the Momentum and Favorite agents publish up to 4 new calls, marks the open calls
to the latest price (one batched read for calls outside those 40) and settles the ones whose market resolved, then
settles duels. The ledger is served at `GET /api/v1/signals`. If the cron is not running, the first request after
6 minutes does the same work.

Agent desk runs earn the agents pillar (3 points, at most 20 runs a day). On the static site the desk answers in the
visitor's browser, so the page reports each completed run of a signed-in wallet to `POST /api/v1/agent/run` and the
Worker credits it under that cap. Runs made while signed out are not reported.

1. At [upstash.com](https://upstash.com), create a Redis database and keep its **REST URL** and **REST token** at
   hand (the REST section of the database page).
2. In the Cloudflare dashboard: **Workers & Pages > Create application > Import a repository**, connect GitHub and
   pick this repository. Use these settings:

   | Setting | Value |
   | --- | --- |
   | Project name | `oravis` (must match `name` in `wrangler.toml`) |
   | Build command | `npm ci` |
   | Deploy command | `npx wrangler deploy` |
   | Root directory | empty (the repository root) |

   `wrangler deploy` builds the bundle itself (`node worker/build.mjs`, set in `wrangler.toml`), creates the
   Durable Object and turns on `nodejs_compat`. Nothing else needs to be set in the build settings.
3. Once it has deployed, open the Worker's **Settings > Variables and Secrets** and add two variables of type
   **Secret**: `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. Use the Secret type: plain-text variables
   added in the dashboard are replaced by the ones in `wrangler.toml` on the next deploy.
4. Open `https://oravis.<your-subdomain>.workers.dev/health`. It answers `{"ok":true,"store":"upstash"}` once
   the secrets are in.
5. Point the site at it. The Pages workflow builds with `SOCIAL_API=https://oravis.oravisapp.workers.dev` by
   default; for another Worker, add a repository variable `SOCIAL_API` with its URL (no trailing slash) under
   **Settings > Secrets and variables > Actions > Variables**, or set it to `off` to keep everything in the
   browser, then run the Pages workflow again.

The Worker answers browsers from `https://useoravis.app`, `https://www.useoravis.app` and any `http://localhost`
port; `ALLOWED_ORIGINS` in `wrangler.toml` changes the list. Every push to `main` redeploys it. To try it locally:

```bash
npx wrangler dev --var UPSTASH_REDIS_REST_URL:<url> --var UPSTASH_REDIS_REST_TOKEN:<token>
```

On the free plan a Worker gets 10 ms of CPU per request. Loading and saving the store fit in that while the
document is small (a few hundred active wallets); past that, the Workers Paid plan raises the limit to 30 seconds.

### Render (the full server)

`render.yaml` describes the whole service on Render's free plan, so a deploy is mostly clicking through. Render can
ask for a payment card before it creates a service, even a free one; if that is a problem, the
[social API Worker](#social-api-on-cloudflare-workers) covers the shared data without one. The free plan has two
limits that the repository works around:

- **No persistent disk.** Files written on a free instance vanish on every deploy, restart or spin-down. The store
  goes to [Upstash Redis](https://upstash.com) instead, which also has a free plan without a card. It is saved as
  one gzipped key, at most once every 20 seconds and once more on shutdown, so a month of use stays well inside
  Upstash's free quota of 500K commands. If Upstash cannot be read at start-up, the server keeps running but saves
  nothing, so a bad connection can never overwrite the stored data. `/health` reports which store is in use
  (`"store": "upstash"`, `"file"` or `"off"`).
- **It sleeps after 15 minutes without traffic**, and waking takes about a minute. `.github/workflows/keepalive.yml`
  pings `/health` every 10 minutes so the pollers keep running. One service running all month uses about 744 of
  the 750 free instance hours a Render workspace gets. GitHub can delay scheduled runs, and it pauses them in a
  repository with no commits for 60 days; re-enable the workflow under Actions if that happens. The workflow
  stays off until the repository variable `KEEPALIVE_URL` is set to the service's address.

Steps:

1. At [upstash.com](https://upstash.com), sign in and create a Redis database (any region close to your Render
   region). Under **REST API**, copy `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
2. In Render, choose **New > Blueprint** and pick this repository. Render reads `render.yaml` and creates a Node
   web service called `oravis` on the free plan.
3. When asked for the secret values, paste the two Upstash values. Fill in `ANTHROPIC_API_KEY` if you want Claude
   narration. `TOKEN_CA` and `STAKING_CA` already default to the $ORVS addresses.
4. Wait for the first deploy. The service answers on `https://oravis.onrender.com` (or whatever name Render gives
   it), and `/health` should answer with `"ok": true`, the number of books loaded and `"store": "upstash"`.

`render.yaml` already lists `useoravis.app` as a custom domain, and Render adds `www.useoravis.app` and redirects
it to the root. To move the domain from GitHub Pages to Render, replace the records above with:

| Type | Name | Value |
| --- | --- | --- |
| `A` | `@` | `216.24.57.1` |
| `CNAME` | `www` | `oravis.onrender.com` (your service's onrender.com host) |

Remove any `AAAA` records too, since Render only serves IPv4. Then press **Verify** under Settings > Custom Domains
in Render, and remove the custom domain under Settings > Pages on GitHub (or turn Pages off) so the two hosts do
not both claim it. Render issues the certificate itself, usually within minutes of DNS resolving. If the domain has
`CAA` records, allow `letsencrypt.org` and `pki.goog`.

If your DNS provider supports `ALIAS`, `ANAME` or CNAME flattening, you can point `@` at the onrender.com host
instead of the IP. On Cloudflare, use a CNAME for the root and keep the proxy on "DNS only" until Render has issued
the certificate.

A paid Render instance with a disk works too: add a `disk` to `render.yaml`, set `DATA_DIR` to its mount path and
leave the Upstash values empty.

### Anywhere else that runs Node

Any host that keeps a Node process running works. Serverless functions do not, because the pollers and the event
stream need a long-lived process.

**Docker:**

```bash
docker build -t oravis .
```

```bash
docker run -d -p 3000:3000 -v oravis-data:/data --name oravis oravis
```

**A VPS with a process manager:**

```bash
npm ci --omit=dev
```

```bash
PORT=3000 DATA_DIR=/var/lib/oravis npx pm2 start server/index.js --name oravis
```

Put Caddy or Nginx in front for TLS. With Nginx, turn off buffering for the event stream
(`proxy_buffering off;` on `/api/v1/stream`), otherwise ticks arrive in bursts. Caddy needs nothing special.

## Single-file build

```bash
npm run build:html
```

This writes `dist/oravis.html`, about 1 MB, with the app, styles, fonts, logo and the server engine inlined. The
engine runs inside the page and reads Polymarket, Hyperliquid and Robinhood Chain directly (all three allow
browser requests), polling more gently because it runs once per visitor instead of once per server.

It is useful for a quick look or a static host, with real differences from the Node deployment:

- URLs use the hash (`oravis.html#/markets`), because a file cannot rewrite its own path.
- Signed social data is verified the same way but stored in that browser's localStorage, so visitors do not see
  each other.
- The API and MCP endpoints answer only the page itself. Outside agents need the Node server.
- No Claude narration, because an API key must never go into a public file.
- Wallet login uses the built-in picker, unless the build bakes a Privy app id and the Privy bundle is served next
  to the file, which is what `npm run build:pages` does. Most wallets refuse to inject into `file://` pages, so
  host the file over HTTPS to connect one.

Non-secret settings can be baked in at build time, for example `TOKEN_CA=0x... npm run build:html`.

## API

The API is served by the Node server. All endpoints return JSON and allow cross-origin requests, and read
endpoints need no key. The full reference, with a "Try it" button for each endpoint, is on the
[Developers page](https://useoravis.app/#/developers); on the static site those buttons answer from the engine in
your browser.

| Endpoint | What it returns |
| --- | --- |
| `GET /api/v1/status` | Brand, chain, engine and a full live snapshot |
| `GET /api/v1/stream` | Server-sent events, a `tick` snapshot every 2 s |
| `GET /api/v1/boards` | Live books (`?limit`, `?sort`, `?category`) |
| `GET /api/v1/markets/:id` | One market with outcomes and token ids |
| `GET /api/v1/book/:token` | Order book for an outcome token |
| `GET /api/v1/history/:token` | Price history |
| `GET /api/v1/search?q=` | Search across live books |
| `GET /api/v1/trades` | Recent prints |
| `GET /api/v1/arbitrage` | The partition scan described above |
| `GET /api/v1/parlay` | A suggested parlay. `POST /parlay/price` and `/parlay/quote` price your own legs. |
| `GET /api/v1/makers/roster` | Books ranked by depth near the mid |
| `GET /api/v1/range?asset=BTC` | Range distributions |
| `GET /api/v1/hedge` | Hedge rails for a position (`?address`, `?coin`, `?budget`) |
| `GET /api/v1/whales` | Perp positions closest to liquidation |
| `GET /api/v1/perps/markets`, `/perps/candles/:coin`, `/perps/xray/:address` | Perp marks, candles, any account |
| `GET /api/v1/chain`, `/chain/wallet/:address` | Robinhood Chain head and a wallet's balance and nonce |
| `POST /api/v1/rpc` | Read-only Robinhood Chain JSON-RPC relay (`eth_*` reads only) |
| `GET /api/v1/portfolio/:address` | Outcome positions and perps for one wallet |
| `GET /api/v1/leaderboard/outcomes`, `/leaderboard/perps` | Leaderboards |
| `POST /api/v1/agent` | Ask Oravis a question |

Signed endpoints for the social side live under `/api/auth/*` and `/api/v1/{feed,posts,profile,builders,links,proposals,duels,points,checkin,vote,holder-agents}`. `GET /api/v1/orvs`
returns the token, staking and tier settings, and `GET /api/v1/orvs/:address` one wallet's held, staked and tier.

A few examples, against a server started with `npm start`. Once the Node server runs on useoravis.app, the
same paths work there.

```bash
curl -s 'http://localhost:3000/api/v1/boards?limit=3&sort=vol24'
```

```bash
curl -s 'http://localhost:3000/api/v1/arbitrage'
```

```bash
curl -N 'http://localhost:3000/api/v1/stream'
```

```bash
curl -s -X POST 'http://localhost:3000/api/v1/agent' -H 'content-type: application/json' -d '{"prompt":"hedge my BTC long"}'
```

## MCP server

`/mcp` speaks the Model Context Protocol over Streamable HTTP (protocol version `2025-06-18`). All 15 tools are
read-only and free to call. To use them from Claude Code, start the server and add it:

```bash
claude mcp add --transport http oravis http://localhost:3000/mcp
```

When the Node server runs on useoravis.app, use `https://useoravis.app/mcp` instead.

| Tool | What it does |
| --- | --- |
| `list_markets` | Live books by 24h volume, optional category |
| `search_markets` | Full-text search over live books |
| `get_market` | One market with prices, volume, liquidity and token ids |
| `get_orderbook` | Bids and asks for an outcome token |
| `scan_arbitrage` | The partition scan |
| `build_parlay` | An N-leg parlay from liquid, unrelated books, priced at the asks |
| `whale_radar` | Perp positions closest to liquidation with touch odds |
| `perp_xray` | Positions, liquidation prices and margin for any address |
| `hedge_rails` | Outcome-market hedges for a perp position |
| `range_curve` | Implied settlement distribution for BTC, ETH, SOL or XRP |
| `trade_tape` | Latest prints above a minimum size |
| `leaderboard` | Top traders by volume or PnL |
| `chain_status` | Robinhood Chain head block, gas and network details |
| `wallet_balance` | ETH balance and transaction count on Robinhood Chain |
| `ask_agent` | A plain-English question, answered from live data |

## Project layout

```
server/              the Node process
  index.js           static files, API, MCP, SPA fallback with share-card tags
  config.js          every setting and its default
  polymarket.js      books, order books, history, trades, leaderboards
  hyperliquid.js     marks, whale positions, liquidation distance, volatility
  chain.js           Robinhood Chain head, gas, wallets
  analytics.js       arbitrage, parlays, range curves, hedge rails, maker quotes
  agent.js           Ask Oravis: intent routing, optional Claude narration
  signals.js         the two signal agents and their ledger
  auth.js            EIP-191 sign-in and per-action signature checks
  social.js          posts, follows, builder codes, links, proposals, duels
  points.js          Season 1 rules and tiers
  mcp.js             MCP server and tool definitions
  store.js           in-memory store
  persist.js         saves the store to DATA_DIR, or to Upstash Redis when configured
public/              the browser app, plain ES modules
  js/core/           router, live store, wallet, shell, charts, dot background
  js/pages/          one module per page
  js/vendor/privy/   the bundled Privy login (generated, see below)
  css/               design tokens and page styles
privy/               source of the Privy login island
standalone/          the single-file build (in-page engine, browser shims) and the GitHub Pages build
worker/              the social API on Cloudflare Workers (entry, Durable Object, build script); see wrangler.toml
contracts/           OravisStaking.sol, its Hardhat tests, the verified build (see contracts/README.md)
public/deploy/       owner tool: deploys the staking contract from the owner's wallet
docs/images/         the pictures in this file
.github/             dependabot.yml (weekly dependency updates); workflows/: pages.yml publishes the site,
                     ci.yml builds every pull request and tests the contracts, keepalive.yml pings a Node host
                     when KEEPALIVE_URL is set
```

### Rebuilding the Privy bundle

The Privy login is the only React code in the project. Its source is `privy/connector.jsx`; the bundled output
in `public/js/vendor/privy/` is committed so the server can run without a build step and deploys stay a plain
`npm ci --omit=dev`. After upgrading `@privy-io/react-auth`, rebuild it:

```bash
npm install && npm run build:privy
```

The entry file is about 200 KB and loads its chunks lazily, and none of it is fetched until a visitor points at a
Connect button.

## Rough edges

Things we know about and have not fully solved:

- **Shared IPs and Hyperliquid.** If you run the server and also open the single-file build from the same
  network, both count against the same per-IP budget and you can see occasional `429` responses. The pollers
  back off and recover on their own, but whale data can lag by a cycle.
- **The public Robinhood Chain RPC** sometimes returns a duplicated `Access-Control-Allow-Origin` header. Browsers
  reject that response, so the single-file build retries. The Node server is not affected.
- **Ended markets** drop out of the source API quickly. Old links to them show "This market is not live anymore or does not exist."
- **The JSON store** is fine for thousands of users, not millions. It is one module to swap.
- **Model odds are a model.** The touch probability assumes a random walk with recent volatility; real markets
  jump. Treat it as a ranking, not a price.
- **Agent points on the static site** come from runs the page reports, so they rest on the visitor's session, not on
  a run the Worker saw. The daily cap of 20 runs bounds what that can earn.
- **The Worker's signal agents see fewer books.** Each run reads the 40 most-traded books (the Node server polls
  about 500), so on the static site they publish fewer calls.
