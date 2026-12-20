// "Ask Oravis": routes a prompt to live-data tools, then narrates the result (Claude when configured, templates otherwise).
import Anthropic from '@anthropic-ai/sdk';
import { config, hasAI } from './config.js';
import { pm, searchMarkets, getTrades, getPositions } from './polymarket.js';
import { hl, whaleSummary, accountState } from './hyperliquid.js';
import { scanArbitrage, buildParlay, hedgeRails } from './analytics.js';
import { chainState, walletInfo } from './chain.js';
import { usd, cents, isAddress, shortAddr, logger } from './util.js';

const log = logger('agent');
let client = null;
const ai = () => {
  if (!hasAI()) return null;
  if (!client) client = new Anthropic({ apiKey: config.ai.apiKey });
  return client;
};

export const INTENTS = [
  { id: 'arbitrage', label: 'Scan live arbitrage', rx: /arb|dutch|mispric|dislocat|sum of|parity/i },
  { id: 'parlay', label: 'Build 3-leg parlay', rx: /parlay|multi.?leg|combo|slip|accumulator|\d-leg/i },
  { id: 'hedge', label: 'Hedge perp exposure', rx: /hedge|shield|protect|liquidat|cliff|perp/i },
  { id: 'books', label: 'Top liquid books', rx: /liquid|top book|deepest|volume|trending|hot|biggest/i },
  { id: 'whales', label: 'Whale tape', rx: /whale|sweep|large trade|big trade|tape|flow/i },
  { id: 'audit', label: 'Portfolio audit', rx: /audit|portfolio|my position|my wallet|exposure/i },
  { id: 'chain', label: 'Robinhood Chain status', rx: /robinhood|chain|block|gas|network/i },
];

export function detectIntent(prompt) {
  const p = String(prompt || '');
  if (isAddress(p.trim())) return 'audit';
  for (const it of INTENTS) if (it.rx.test(p)) return it.id;
  return 'search';
}

async function run(intent, prompt, address) {
  switch (intent) {
    case 'arbitrage': {
      const r = await scanArbitrage();
      const top = r.partitions.slice(0, 4);
      return {
        title: 'Live Dutch-book scan',
        facts: { scanned: r.scanned, actionable: r.actionable, bestBps: Math.round(r.bestBps), ms: r.ms },
        blocks: [{ type: 'arb', items: top }],
        fallback: top.length
          ? `Scanned ${r.scanned} mutually exclusive outcome sets in ${r.ms} ms. ${r.actionable ? `${r.actionable} show a positive taker edge right now.` : 'None clears a positive taker edge right now; books are priced within the spread.'} Tightest partition: ${top[0].title}, sum of asks ${top[0].sumAsk.toFixed(3)} (${Math.round(top[0].takerBps)} bps taker, ${Math.round(top[0].makerBps)} bps if you post at the bid).`
          : 'No complete multi-outcome partitions are available to scan right now.',
      };
    }
    case 'parlay': {
      const n = Math.min(5, Math.max(2, Number((prompt.match(/(\d)\s*-?\s*leg/i) || [])[1]) || 3));
      const p = buildParlay(n);
      return {
        title: `${p.n}-leg parlay from live books`,
        facts: { multiplier: +p.multiplier.toFixed(2), impliedProb: +(p.impliedProb * 100).toFixed(1) },
        blocks: [{ type: 'parlay', parlay: p }],
        fallback: p.n
          ? `Built a ${p.n}-leg slip across uncorrelated events: ${p.legs.map((l) => `${l.short} ${l.sideLabel} @ ${cents(l.ask)}`).join(', ')}. Combined multiplier ${p.multiplier.toFixed(2)}x at the asks; the books imply ${(p.impliedProb * 100).toFixed(1)}% that every leg lands.`
          : 'Not enough liquid, uncorrelated books are open to build a parlay right now.',
      };
    }
    case 'hedge': {
      let pos = null;
      if (isAddress(address)) {
        const acc = await accountState(address).catch(() => null);
        pos = acc?.positions?.sort((a, b) => b.notional - a.notional)[0] || null;
      }
      const coin = (prompt.match(/\b(BTC|ETH|SOL|XRP)\b/i) || [])[1]?.toUpperCase();
      if (!pos) pos = hl.whales.find((w) => (!coin || w.coin === coin) && ['BTC', 'ETH', 'SOL', 'XRP'].includes(w.coin)) || null;
      if (!pos) return { title: 'Perp hedge', blocks: [], fallback: 'No open perp position was found to hedge. Connect a wallet with Hyperliquid positions or open the Perp Hedger desk.' };
      const r = await hedgeRails(pos, 500);
      return {
        title: `Hedge rails · ${pos.coin} ${pos.side} ${pos.leverage}x`,
        facts: { coin: pos.coin, side: pos.side, notional: Math.round(pos.notional), liq: pos.liq, distancePct: +(pos.distance * 100).toFixed(2) },
        blocks: [{ type: 'hedge', position: pos, rails: r.rails }],
        fallback: `${shortAddr(pos.address)} is ${pos.side} ${pos.coin} ${pos.leverage}x with ${usd(pos.notional)} notional; liquidation sits at $${pos.liq?.toLocaleString()} (${(pos.distance * 100).toFixed(2)}% away). ${r.rails.length ? `Best rail: ${r.rails[0].name} on "${r.rails[0].event}" (${r.rails[0].side} @ ${cents(r.rails[0].price)}, ${r.rails[0].multiplier.toFixed(2)}x, a $500 shield returns ${usd(r.rails[0].payout)}).` : 'No matching outcome market is open for this asset right now.'}`,
      };
    }
    case 'whales': {
      const trades = (await getTrades()).filter((t) => t.notional >= 1000).slice(0, 8);
      const s = whaleSummary();
      return {
        title: 'Whale tape',
        facts: { prints: trades.length, perpCritical: s.critical },
        blocks: [{ type: 'trades', items: trades }, { type: 'whales', items: hl.whales.slice(0, 4) }],
        fallback: `${trades.length} prediction-market prints above $1K in the latest tape${trades[0] ? `; largest: ${usd(trades[0].notional)} ${trades[0].side} "${trades[0].outcome}" on ${trades[0].title}` : ''}. On perps, ${s.critical} tracked positions sit within 5% of liquidation.`,
      };
    }
    case 'audit': {
      const a = isAddress(prompt.trim()) ? prompt.trim() : address;
      if (!isAddress(a)) return { title: 'Portfolio audit', blocks: [], fallback: 'Connect your wallet (or paste a 0x address) to audit balances and positions across Robinhood Chain, outcome books and perps.' };
      const [w, pos, acc] = await Promise.all([walletInfo(a).catch(() => null), getPositions(a).catch(() => []), accountState(a).catch(() => null)]);
      const outcomeValue = pos.reduce((s, p) => s + p.value, 0);
      return {
        title: `Audit · ${shortAddr(a)}`,
        facts: { eth: w?.balanceEth, txs: w?.txCount, outcomePositions: pos.length, outcomeValue, perpPositions: acc?.positions?.length || 0, perpEquity: acc?.accountValue || 0 },
        blocks: [{ type: 'audit', wallet: w, positions: pos.slice(0, 6), perps: acc }],
        fallback: `${shortAddr(a)} holds ${(w?.balanceEth ?? 0).toFixed(4)} ETH on Robinhood Chain (${w?.txCount ?? 0} txs), ${pos.length} outcome positions worth ${usd(outcomeValue)}, and ${acc?.positions?.length || 0} perp positions on ${usd(acc?.accountValue || 0)} equity.`,
      };
    }
    case 'chain':
      return {
        title: 'Robinhood Chain',
        facts: { block: chainState.block, gasGwei: chainState.gasWei / 1e9 },
        blocks: [],
        fallback: `Robinhood Chain mainnet (chain ${config.chain.id}) is at block #${chainState.block.toLocaleString()} with gas at ${(chainState.gasWei / 1e9).toFixed(4)} gwei.`,
      };
    case 'books': {
      const top = pm.boards.slice(0, 6);
      return {
        title: 'Top liquid books',
        facts: { books: pm.stats.boards, vol24: Math.round(pm.stats.vol24) },
        blocks: [{ type: 'boards', items: top }],
        fallback: `${pm.stats.boards} live books, ${usd(pm.stats.vol24)} traded in 24h. Deepest right now: ${top.slice(0, 3).map((b) => `${b.title} (${usd(b.vol24)})`).join('; ')}.`,
      };
    }
    default: {
      const found = searchMarkets(prompt, 6, { loose: true });
      return {
        title: found.length ? `Books matching "${prompt.slice(0, 40)}"` : 'Market search',
        facts: { matches: found.length },
        blocks: [{ type: 'boards', items: found.length ? found : pm.boards.slice(0, 4) }],
        fallback: found.length
          ? `Found ${found.length} live books. ${found.slice(0, 3).map((b) => `${b.title}: ${b.markets[0].yesNo ? 'YES' : b.markets[0].outcomes[0]} ${cents(b.markets[0].prices[0])}`).join(' · ')}.`
          : `No live book matches "${prompt.slice(0, 40)}". Try a team, asset or topic, or ask me to scan arbitrage, build a parlay, or hedge a perp.`,
      };
    }
  }
}

async function narrate(prompt, out) {
  const c = ai();
  if (!c) return null;
  const compact = JSON.stringify({ facts: out.facts, blocks: out.blocks }, (k, v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v)).slice(0, 12000);
  try {
    const res = await c.beta.messages.create({
      model: config.ai.model,
      max_tokens: 1200,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: `You are ${config.brand.name}, a prediction-market analyst on Robinhood Chain. Answer in English in 2-4 short sentences of plain text (no markdown, no lists). Use only the live data provided; quote prices in cents and sizes in dollars. Never invent numbers. Not financial advice, so avoid telling the user to buy or sell.`,
      messages: [{ role: 'user', content: `Question: ${prompt}\n\nLive data (${out.title}):\n${compact}` }],
    });
    if (res.stop_reason === 'refusal') return null;
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
    return text || null;
  } catch (e) {
    log('narration failed', e.status || '', e.message);
    return null;
  }
}

export async function ask({ prompt = '', intent, address } = {}) {
  const t0 = Date.now();
  const p = String(prompt).slice(0, 500);
  const it = intent && INTENTS.some((x) => x.id === intent) ? intent : detectIntent(p);
  const out = await run(it, p || INTENTS.find((x) => x.id === it)?.label || '', address);
  const narrated = await narrate(p || out.title, out);
  return {
    intent: it,
    title: out.title,
    answer: narrated || out.fallback,
    engine: narrated ? engineLabel() : `${config.brand.name} Engine`,
    blocks: out.blocks,
    ms: Date.now() - t0,
    at: Date.now(),
  };
}

// "claude-opus-5-5" -> "Claude Opus 5.5"
const modelLabel = (id) => String(id).replace(/^claude-/, '').split('-').reduce((acc, part) => (/^\d+$/.test(part) ? (/\d$/.test(acc) ? `${acc}.${part}` : `${acc} ${part}`) : `${acc} ${part[0].toUpperCase()}${part.slice(1)}`), 'Claude');
export const engineLabel = () => (hasAI() ? modelLabel(config.ai.model) : `${config.brand.name} Engine`);
