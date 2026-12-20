// Chain Studio (/precompiles): plain English in, read-only Robinhood Chain JSON-RPC out. The phrase is parsed in the
// browser, the JSON-RPC request goes through the server's read-only relay (/api/v1/rpc) to the RPC and the answer is
// decoded on the page: hex to decimal, wei to ETH, Unix seconds to UTC time. Nothing here signs or spends.
import { $, esc, on, copyText } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { state, sub } from '../core/store.js';
import { pageHead, stat, empty } from '../core/ui.js';
import { CHAIN } from '../core/wallet.js';
import { num, usd, usdFull, gwei, ago, shortAddr } from '../core/format.js';
import { setQuery } from '../core/router.js';
import { toast } from '../core/overlay.js';

export const title = 'Chain Studio';

const RPC = CHAIN.rpc;
// Reads go through the server's read-only relay: shared browser IPs would otherwise hit the public RPC's rate limit.
const RELAY = '/api/v1/rpc';
const EXP = CHAIN.explorer;
const HKEY = 'oravis.studio.history';
const STRIP = 6; // blocks shown in the live strip
const ARBSYS = '0x0000000000000000000000000000000000000064';
const ARBGAS = '0x000000000000000000000000000000000000006C';

// Public, active Robinhood Chain accounts used only as examples.
const EX_EOA = '0xb9d7843c8b951d7a1aeb242181224cf626264ecc';
const EX_CONTRACT = '0xa1018c1d9655292a2de0f7dea9a0f848eaa8ca83';

const METHODS = {
  eth_getBlockByNumber: ['Block by number or tag', [['block', 'BlockTag | Quantity'], ['fullTxs', 'Boolean']]],
  eth_getBlockByHash: ['Block by hash', [['hash', 'Hash32'], ['fullTxs', 'Boolean']]],
  eth_blockNumber: ['Head block number', []],
  eth_gasPrice: ['Current gas price in wei', []],
  eth_chainId: ['EIP-155 chain id', []],
  eth_getBalance: ['ETH balance in wei', [['address', 'Address'], ['block', 'BlockTag']]],
  eth_getTransactionCount: ['Nonce: transactions sent', [['address', 'Address'], ['block', 'BlockTag']]],
  eth_getCode: ['Bytecode deployed at an address', [['address', 'Address'], ['block', 'BlockTag']]],
  eth_getTransactionByHash: ['Signed transaction body', [['hash', 'Hash32']]],
  eth_getTransactionReceipt: ['Execution receipt', [['hash', 'Hash32']]],
  eth_call: ['Read-only contract call', [['call', 'CallObject'], ['block', 'BlockTag']]],
};

const PHRASES = [
  ['latest block', 'eth_getBlockByNumber'],
  ['block 142000000', 'eth_getBlockByNumber'],
  ['tx 0x…64 hex', 'eth_getTransactionByHash + receipt'],
  ['balance of 0x…', 'eth_getBalance'],
  ['tx count of 0x…', 'eth_getTransactionCount'],
  ['is 0x… a contract', 'eth_getCode'],
  ['0x… (any address)', 'balance + nonce + code'],
  ['gas price', 'eth_gasPrice'],
  ['chain id', 'eth_chainId'],
  ['block height', 'eth_blockNumber'],
  ['L1 base fee', 'eth_call · ArbGasInfo'],
  ['ArbOS version', 'eth_call · ArbSys'],
];

const TX_TYPES = { '0x0': 'Legacy', '0x1': 'EIP-2930', '0x2': 'EIP-1559', '0x3': 'EIP-4844 blob', '0x4': 'EIP-7702', '0x64': 'Arbitrum deposit', '0x65': 'Arbitrum unsigned', '0x66': 'Arbitrum contract', '0x68': 'Arbitrum retry', '0x69': 'Arbitrum retryable submit', '0x6a': 'ArbOS internal' };

// ---------- number helpers ----------
const big = (h) => { try { return h === null || h === undefined || h === '0x' ? null : BigInt(h); } catch { return null; } };
const dec = (h) => { const b = big(h); return b === null ? '—' : b.toLocaleString('en-US'); };
const n = (h) => { const b = big(h); return b === null ? null : Number(b); };
function ethStr(wei) {
  if (wei === null) return '—';
  const neg = wei < 0n;
  const a = neg ? -wei : wei;
  const d = a > 0n && a < 10n ** 12n ? 12 : 6;
  const whole = a / 10n ** 18n;
  const frac = (a % 10n ** 18n).toString().padStart(18, '0').slice(0, d).replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole.toLocaleString('en-US')}${frac ? `.${frac}` : ''}`;
}
const ethPx = () => state.live?.perps?.ETH?.px || null;
const usdOf = (wei) => (wei !== null && ethPx() ? usd((Number(wei) / 1e18) * ethPx()) : null);
const gweiOf = (wei) => { if (wei === null) return '—'; const g = Number(wei) / 1e9; return g > 0 && g < 0.01 ? `${g.toPrecision(3)} gwei` : gwei(g); };
// All absolute times are UTC and labelled as such.
const utcTime = (sec) => `${new Date(sec * 1000).toLocaleString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })} UTC`;
const clock = (sec) => `${new Date(sec * 1000).toISOString().slice(11, 19)} UTC`;
const kb = (b) => (b >= 1024 ? `${(b / 1024).toFixed(1)} KB` : `${b} B`);
function ascii(hex) {
  // Trailing printable bytes after the last zero byte, e.g. the sequencer address spells "sequencer".
  const bytes = ((hex || '').replace(/^0x/, '').match(/../g) || []).map((x) => parseInt(x, 16));
  const tail = bytes.slice(bytes.lastIndexOf(0) + 1);
  return tail.length >= 4 && tail.every((c) => c >= 32 && c <= 126) ? String.fromCharCode(...tail) : '';
}

function hl(value, max = 12000) {
  let s = JSON.stringify(value, null, 2);
  if (s === undefined) s = 'undefined';
  const total = s.length;
  const cut = total > max;
  if (cut) s = s.slice(0, max);
  s = esc(s).replace(/(&quot;(?:[^&\\]|\\.|&(?!quot;))*?&quot;)(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b/g, (m, str, colon, num_, kw) => {
    if (str) return colon ? `<span class="k">${str}</span>${colon}` : `<span class="s">${str}</span>`;
    if (num_) return `<span class="n">${num_}</span>`;
    return `<span class="c">${kw}</span>`;
  });
  return cut ? `${s}\n<span class="c">… truncated · ${(total / 1024).toFixed(1)} KB total</span>` : s;
}

// ---------- JSON-RPC transport (browser → read-only relay → RPC) ----------
let rpcId = 0;
const lat = [];
async function rpc(calls, { timeout = 15000, retry = false } = {}) {
  const reqs = calls.map(([method, params]) => ({ jsonrpc: '2.0', id: ++rpcId, method, params }));
  const body = reqs.length === 1 ? reqs[0] : reqs;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  let t0 = performance.now();
  try {
    let r;
    try {
      r = await fetch(RELAY, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
    } catch (e) {
      // Network hiccup: a user query gets one retry after a pause; the block poll just backs off instead.
      if (e.name === 'AbortError' || !retry) throw e;
      await new Promise((ok) => setTimeout(ok, 1500));
      t0 = performance.now();
      r = await fetch(RELAY, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
    }
    const text = await r.text();
    const ms = Math.round(performance.now() - t0);
    lat.push(ms); if (lat.length > 12) lat.shift();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    if (!json) return { ok: false, ms, bytes: text.length, status: r.status, body, json: null, err: `HTTP ${r.status}: not a JSON-RPC response` };
    if (!Array.isArray(json) && json.error && reqs.length > 1) return { ok: false, ms, bytes: text.length, status: r.status, body, json, err: json.error.code === 429 ? json.error.message : json.error.message, limited: json.error.code === 429 };
    const arr = Array.isArray(json) ? json : [json];
    const byId = new Map(arr.map((x) => [x.id, x]));
    const res = reqs.map((q) => byId.get(q.id) || { error: { message: 'Missing response' } });
    const firstErr = res.find((x) => x.error)?.error;
    return { ok: !firstErr, ms, bytes: text.length, status: r.status, body, json, res, results: res.map((x) => x.result), err: firstErr ? firstErr.message : '', limited: firstErr?.code === 429 };
  } catch (e) {
    return { ok: false, ms: Math.round(performance.now() - t0), bytes: 0, status: 0, body, json: null, err: e.name === 'AbortError' ? 'The RPC did not answer within 15 seconds.' : 'The request did not reach the RPC. Check your connection and run it again.', limited: e.name !== 'AbortError' };
  } finally { clearTimeout(t); }
}

// ---------- plain-English parser ----------
const RX_HASH = /0x[0-9a-f]{64}(?![0-9a-f])/i;
const RX_ADDR = /0x[0-9a-f]{40}(?![0-9a-f])/i;

/** Returns an intent: what we understood, which words carried it and the JSON-RPC calls to send. */
function parse(raw) {
  const q = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!q) return null;
  const l = q.toLowerCase();
  const hash = q.match(RX_HASH)?.[0];
  const addr = hash ? null : q.match(RX_ADDR)?.[0];
  const ent = (type, value) => ({ type, value });

  if (hash && /\bblock\b/.test(l)) {
    return { kind: 'block', title: 'Block by hash', say: 'Read the block with this hash', kw: /\bblock\b/i, ent: ent('block hash', hash), calls: [['eth_getBlockByHash', [hash, false]]], link: `${EXP}/block/${hash}` };
  }
  if (hash) {
    return { kind: 'tx', title: 'Transaction', say: 'Read the transaction and its receipt', kw: /\b(?:tx|txn|transaction|receipt|hash)\b/i, ent: ent('tx hash', hash), calls: [['eth_getTransactionByHash', [hash]], ['eth_getTransactionReceipt', [hash]]], link: `${EXP}/tx/${hash}` };
  }
  if (addr) {
    const a = addr.toLowerCase();
    const link = `${EXP}/address/${a}`;
    if (/contract|bytecode|\bcode\b|deployed|smart/.test(l)) return { kind: 'code', title: 'Contract check', say: 'Check whether code is deployed at this address', kw: /contract|bytecode|\bcode\b|deployed|smart/i, ent: ent('address', addr), calls: [['eth_getCode', [a, 'latest']]], link };
    if (/count|nonce|how many|txs|transactions|sent/.test(l)) return { kind: 'nonce', title: 'Transaction count', say: 'Count the transactions this address has sent', kw: /tx count|transaction count|count|nonce|how many|txs|transactions|sent/i, ent: ent('address', addr), calls: [['eth_getTransactionCount', [a, 'latest']]], link };
    if (/balance|how much|\beth\b|holds?|worth|funds/.test(l)) return { kind: 'balance', title: 'ETH balance', say: 'Read the ETH balance at the latest block', kw: /balance|how much|\beth\b|holds?|worth|funds/i, ent: ent('address', addr), calls: [['eth_getBalance', [a, 'latest']]], link };
    return { kind: 'account', title: 'Account overview', say: 'Read balance, nonce and code for this address in one batch', kw: null, ent: ent('address', addr), calls: [['eth_getBalance', [a, 'latest']], ['eth_getTransactionCount', [a, 'latest']], ['eth_getCode', [a, 'latest']]], link };
  }
  if (/chain ?id|network id|which (chain|network)/.test(l)) return { kind: 'chainId', title: 'Chain id', say: 'Ask the RPC which chain it serves', kw: /chain ?id|network id|which (chain|network)/i, calls: [['eth_chainId', []]] };
  if (/arb ?os/.test(l)) return { kind: 'arbos', title: 'ArbOS version', say: 'Call arbOSVersion() on the ArbSys precompile', kw: /arb ?os( version)?/i, calls: [['eth_call', [{ to: ARBSYS, data: '0x051038f2' }, 'latest']]], pre: ['ArbSys', 'arbOSVersion()'], link: `${EXP}/address/${ARBSYS}` };
  if (/\bl1\b.*(fee|gas|price)|(fee|gas|price).*\bl1\b|ethereum (base )?fee/.test(l)) return { kind: 'l1fee', title: 'L1 base fee estimate', say: 'Call getL1BaseFeeEstimate() on the ArbGasInfo precompile', kw: /\bl1\b|base fee|ethereum/i, calls: [['eth_call', [{ to: ARBGAS, data: '0xf5d6ded7' }, 'latest']]], pre: ['ArbGasInfo', 'getL1BaseFeeEstimate()'], link: `${EXP}/address/${ARBGAS}` };
  if (/gas|fee/.test(l) && !/\bblock\b\s*#?\d/.test(l)) return { kind: 'gas', title: 'Gas price', say: 'Read the current gas price', kw: /gas price|gas|fees?/i, calls: [['eth_gasPrice', []]] };
  const bn = l.match(/(?:\bblock\b|\bblk\b)\s*(?:number\s*|no\.?\s*)?#?\s*(\d[\d,_]*)/) || l.match(/^#?(\d[\d,_]{0,14})$/);
  if (bn) {
    const v = Number(bn[1].replace(/[,_]/g, ''));
    if (Number.isSafeInteger(v)) return { kind: 'block', title: `Block #${num(v)}`, say: `Read block ${num(v)}`, kw: /\bblock\b|\bblk\b/i, ent: ent('block number', bn[1]), calls: [['eth_getBlockByNumber', [`0x${v.toString(16)}`, false]]], link: `${EXP}/block/${v}` };
  }
  if (/height|block ?number|how many blocks/.test(l)) return { kind: 'height', title: 'Block height', say: 'Read the head block number', kw: /height|block ?number|how many blocks/i, calls: [['eth_blockNumber', []]] };
  if (/\bblock\b|latest|newest|head|current|last block/.test(l)) return { kind: 'block', title: 'Latest block', say: 'Read the newest block the sequencer has produced', kw: /latest|newest|head|current|last|\bblock\b/i, calls: [['eth_getBlockByNumber', ['latest', false]]], latest: true };
  return null;
}

/** The phrase with the keyword and entity that carried the intent highlighted. */
function marked(q, it) {
  const ranges = [];
  const add = (rx, cls) => { if (!rx) return; const m = q.match(new RegExp(rx.source, 'i')); if (m && m.index !== undefined) ranges.push([m.index, m.index + m[0].length, cls]); };
  if (it?.ent) { const i = q.toLowerCase().indexOf(String(it.ent.value).toLowerCase()); if (i >= 0) ranges.push([i, i + String(it.ent.value).length, 'ent']); }
  add(it?.kw, 'kw');
  ranges.sort((a, b) => a[0] - b[0]);
  let out = '';
  let at = 0;
  for (const [s, e, cls] of ranges) {
    if (s < at) continue;
    out += esc(q.slice(at, s)) + `<mark class="cs-${cls}">${esc(q.slice(s, e))}</mark>`;
    at = e;
  }
  return out + esc(q.slice(at));
}

// ---------- decoders: rows of [label, decoded HTML, raw value] ----------
const act = (q, label) => `<button type="button" class="cs-act" data-q="${esc(q)}">${label}</button>`;
const addrBtn = (a) => (a ? act(`${a}`, `<span class="mono">${esc(shortAddr(a, 6))}</span>`) : '—');

function decode(it, results) {
  const [r0, r1, r2] = results;
  if (it.kind === 'block') {
    const b = r0;
    if (!b) return { head: 'Not found', sub: 'This block has not been produced yet, or the hash is unknown.', rows: [], miss: true };
    const ts = n(b.timestamp);
    const txs = b.transactions || [];
    const seq = ascii(b.miner);
    return {
      head: `#${dec(b.number)}`,
      sub: `${utcTime(ts)} · ${ago(ts * 1000)} · ${num(txs.length)} transaction${txs.length === 1 ? '' : 's'}`,
      link: `${EXP}/block/${n(b.number)}`,
      rows: [
        ['Number', `#${dec(b.number)}`, b.number],
        ['Time', esc(utcTime(ts)), b.timestamp],
        ['Transactions', `${num(txs.length)}${txs.length ? ' <span class="dim">· index 0 is the ArbOS start-block tx</span>' : ''}`, ''],
        ['Gas used', `${dec(b.gasUsed)} gas`, b.gasUsed],
        ['Base fee', gweiOf(big(b.baseFeePerGas)), b.baseFeePerGas],
        ['L1 block', b.l1BlockNumber ? `Ethereum #${dec(b.l1BlockNumber)}` : '—', b.l1BlockNumber],
        ['L2 → L1 sends', b.sendCount ? dec(b.sendCount) : '—', b.sendCount],
        ['Sequencer', `<span class="mono">${esc(shortAddr(b.miner, 6))}</span>${seq ? ` <span class="dim">· encodes "${esc(seq)}"</span>` : ''}`, ''],
        ['Size', kb(n(b.size) || 0), b.size],
        ['Hash', `<span class="mono cs-break">${esc(b.hash)}</span>`, ''],
        ['Parent', act(`block ${b.parentHash}`, `<span class="mono">${esc(shortAddr(b.parentHash, 8))}</span>`), ''],
      ],
      list: txs.slice(0, 8).map((h, i) => [h, i === 0 ? 'system' : `#${i}`]),
      more: Math.max(0, txs.length - 8),
    };
  }
  if (it.kind === 'tx') {
    const tx = r0;
    const rc = r1;
    if (!tx) return { head: 'Not found', sub: 'No transaction with this hash on Robinhood Chain. If it is a block hash, ask for "block 0x…".', rows: [], miss: true, retry: `block ${it.ent.value}` };
    const status = rc ? (rc.status === '0x1' ? '<span class="tag acc">Success</span>' : '<span class="tag no">Reverted</span>') : '<span class="tag warn">Pending</span>';
    const value = big(tx.value) ?? 0n;
    const used = big(rc?.gasUsed);
    const egp = big(rc?.effectiveGasPrice ?? tx.gasPrice);
    const fee = used !== null && egp !== null ? used * egp : null;
    const limit = big(tx.gas);
    const input = tx.input || '0x';
    const bytes = Math.max(0, (input.length - 2) / 2);
    const ts = n(tx.blockTimestamp);
    return {
      head: rc ? (rc.status === '0x1' ? 'Success' : 'Reverted') : 'Pending',
      headCls: rc ? (rc.status === '0x1' ? 'up' : 'down') : 'warn',
      sub: `${TX_TYPES[tx.type] || `Type ${tx.type}`} · ${ethStr(value)} ETH${ts ? ` · ${ago(ts * 1000)}` : ''}`,
      link: `${EXP}/tx/${tx.hash}`,
      rows: [
        ['Status', status, rc?.status],
        ['Block', tx.blockNumber ? act(`block ${n(tx.blockNumber)}`, `#${dec(tx.blockNumber)}`) : 'Pending', tx.blockNumber],
        ...(ts ? [['Time', esc(utcTime(ts)), tx.blockTimestamp]] : []),
        ['From', addrBtn(tx.from), ''],
        ['To', tx.to ? addrBtn(tx.to) : `Contract creation${rc?.contractAddress ? ` → ${addrBtn(rc.contractAddress)}` : ''}`, ''],
        ['Value', `${ethStr(value)} ETH${usdOf(value) ? ` <span class="dim">≈ ${usdOf(value)}</span>` : ''}`, tx.value],
        ['Fee paid', fee !== null ? `${ethStr(fee)} ETH${usdOf(fee) ? ` <span class="dim">≈ ${usdOf(fee)}</span>` : ''}` : '—', ''],
        ['Gas used', used !== null ? `${used.toLocaleString('en-US')}${limit ? ` <span class="dim">of ${limit.toLocaleString('en-US')} limit</span>` : ''}` : '—', rc?.gasUsed],
        ['Gas price', `${gweiOf(egp)}${tx.maxFeePerGas ? ` <span class="dim">· max ${gweiOf(big(tx.maxFeePerGas))}</span>` : ''}`, rc?.effectiveGasPrice ?? tx.gasPrice],
        ...(rc?.gasUsedForL1 ? [['L1 data gas', `${dec(rc.gasUsedForL1)} <span class="dim">of the gas used paid for posting to Ethereum</span>`, rc.gasUsedForL1]] : []),
        ['Type', esc(TX_TYPES[tx.type] || tx.type), tx.type],
        ['Nonce', dec(tx.nonce), tx.nonce],
        ['Input', bytes ? `${num(bytes)} bytes · selector <span class="mono">${esc(input.slice(0, 10))}</span>` : 'None · plain ETH transfer', ''],
        ['Events', rc ? num((rc.logs || []).length) : '—', ''],
      ],
    };
  }
  if (it.kind === 'balance' || it.kind === 'account') {
    const wei = big(r0) ?? 0n;
    const u = usdOf(wei);
    const rows = [
      ['Balance', `${ethStr(wei)} ETH`, r0],
      ['USD value', u ? `${u} <span class="dim">at ETH ${usdFull(ethPx())} (live perp mark)</span>` : '—', ''],
      ['Wei', wei.toLocaleString('en-US'), ''],
    ];
    if (it.kind === 'account') {
      const code = r2 || '0x';
      rows.push(['Transactions sent', dec(r1), r1]);
      rows.push(['Account type', codeKind(code), '']);
    }
    return { head: `${ethStr(wei)} ETH`, sub: `${shortAddr(it.ent.value, 6)}${u ? ` · ≈ ${u}` : ''}`, link: it.link, rows, priv: true };
  }
  if (it.kind === 'nonce') {
    return { head: dec(r0), sub: `transactions sent by ${shortAddr(it.ent.value, 6)}`, link: it.link, rows: [['Transactions sent', dec(r0), r0], ['Next nonce', dec(r0), ''], ['Counted at', 'latest block', '']] };
  }
  if (it.kind === 'code') {
    const code = r0 || '0x';
    const bytes = Math.max(0, (code.length - 2) / 2);
    const isContract = bytes > 0 && !code.startsWith('0xef0100');
    return {
      head: isContract ? 'Contract' : bytes ? 'Delegated EOA' : 'Not a contract',
      headCls: isContract ? 'up' : '',
      sub: `${shortAddr(it.ent.value, 6)} · ${num(bytes)} bytes of code`,
      link: it.link,
      rows: [
        ['Account type', codeKind(code), ''],
        ['Bytecode size', `${num(bytes)} bytes`, ''],
        ['First bytes', bytes ? `<span class="mono cs-break">${esc(code.slice(0, 66))}${code.length > 66 ? '…' : ''}</span>` : '—', ''],
      ],
    };
  }
  if (it.kind === 'gas') {
    const wei = big(r0);
    const t = wei !== null ? wei * 21000n : null;
    return {
      head: gweiOf(wei),
      sub: 'eth_gasPrice · L2 execution price',
      rows: [
        ['Gas price', gweiOf(wei), r0],
        ['Wei per gas', wei !== null ? wei.toLocaleString('en-US') : '—', ''],
        ['21,000-gas transfer', t !== null ? `${ethStr(t)} ETH${usdOf(t) ? ` <span class="dim">≈ ${usdOf(t)}</span>` : ''} <span class="dim">· L2 part only, L1 data cost is added per tx</span>` : '—', ''],
      ],
    };
  }
  if (it.kind === 'chainId') {
    const id = n(r0);
    const okc = id === CHAIN.id;
    return { head: String(id), headCls: okc ? 'up' : 'warn', sub: okc ? 'Robinhood Chain mainnet' : 'Unexpected chain id', rows: [['Chain id', String(id), r0], ['Expected', `${CHAIN.id} <span class="dim">(${CHAIN.hex})</span>`, ''], ['Match', okc ? '<span class="tag acc">Verified</span>' : '<span class="tag warn">Mismatch</span>', '']] };
  }
  if (it.kind === 'height') {
    return { head: `#${dec(r0)}`, sub: 'eth_blockNumber', rows: [['Head block', `#${dec(r0)}`, r0]], link: `${EXP}/block/${n(r0)}` };
  }
  if (it.kind === 'arbos') {
    const v = n(r0);
    return { head: v !== null ? `ArbOS ${v - 55}` : '—', sub: 'ArbSys precompile at 0x…64', link: it.link, rows: [['ArbOS version', v !== null ? `${v - 55}` : '—', ''], ['Raw return', `${num(v)} <span class="dim">· ArbSys reports 55 + version</span>`, r0 ? `0x…${r0.replace(/^0x0*/, '')}` : ''], ['Precompile', `<span class="mono">${ARBSYS}</span>`, '']] };
  }
  if (it.kind === 'l1fee') {
    const wei = big(r0);
    return { head: gweiOf(wei), sub: 'ArbGasInfo precompile at 0x…6C', link: it.link, rows: [['L1 base fee estimate', gweiOf(wei), ''], ['Wei', wei !== null ? wei.toLocaleString('en-US') : '—', r0 ? `0x…${r0.replace(/^0x0*/, '')}` : ''], ['Precompile', `<span class="mono">${ARBGAS}</span>`, '']] };
  }
  return { head: '—', rows: [] };
}

function codeKind(code) {
  if (!code || code === '0x') return 'Externally owned account <span class="dim">· no code</span>';
  if (code.startsWith('0xef0100') && code.length === 48) return `EOA with EIP-7702 delegation → ${addrBtn(`0x${code.slice(8)}`)}`;
  return '<span class="tag acc">Contract</span>';
}

// ---------- request "AST" ----------
function ast(it) {
  const node = (k, v, ty, cls = '') => `<li><span class="cs-k">${k}</span><span class="cs-v ${cls}">${v}</span>${ty ? `<span class="cs-ty">${esc(ty)}</span>` : ''}</li>`;
  const call = ([method, params], i, batch) => {
    const [desc, spec] = METHODS[method] || ['', []];
    const ps = params.map((p, j) => {
      const [name, ty] = spec[j] || [`[${j}]`, typeof p];
      if (p && typeof p === 'object') {
        const label = it.pre ? `${it.pre[0]} precompile` : '';
        return `<li><span class="cs-k">${esc(name)}</span><span class="cs-ty">${esc(ty)}</span><ul>${node('to', `"${esc(p.to)}"`, label || 'Address', 's')}${node('data', `"${esc(p.data)}"`, it.pre ? `selector · ${it.pre[1]}` : 'Bytes', 's')}</ul></li>`;
      }
      const v = typeof p === 'string' ? `"${esc(p)}"` : esc(String(p));
      let note = ty;
      if (typeof p === 'string' && /^0x[0-9a-f]+$/i.test(p) && p.length < 20) note = `${ty} · ${num(parseInt(p, 16))}`;
      return node(esc(name), v, note, typeof p === 'string' ? 's' : 'c');
    }).join('');
    return `<li class="cs-call"><span class="cs-k">${batch ? `[${i}]` : 'method'}</span><span class="cs-fn">${esc(method)}</span><span class="cs-ty">${esc(desc)}</span>
      <ul>${node('params', ps ? '' : '[]', ps ? `${params.length} item${params.length === 1 ? '' : 's'}` : 'none', 'c')}${ps ? `<ul class="cs-sub">${ps}</ul>` : ''}</ul></li>`;
  };
  const batch = it.calls.length > 1;
  return `<div class="cs-ast">
    <div class="cs-root"><span class="cs-fn">POST</span><span class="mono">${esc(RPC.replace('https://', ''))}</span>${batch ? `<span class="tag v">batch · ${it.calls.length}</span>` : ''}</div>
    <ul class="cs-tree">${node('jsonrpc', '"2.0"', 'JSON-RPC version', 's')}${it.calls.map((c, i) => call(c, i, batch)).join('')}</ul>
  </div>`;
}

const curlOf = (body) => `curl -s ${RPC} \\\n  -H 'content-type: application/json' \\\n  -d '${JSON.stringify(body)}'`;

// ---------- page ----------
export default async function render(root, { query, isCurrent }) {
  let history = [];
  try { history = JSON.parse(localStorage.getItem(HKEY) || '[]').filter((x) => x && typeof x.q === 'string').slice(0, 14); } catch { history = []; }
  let strip = []; // head block at each poll, newest first
  let head = null;
  let gasWei = null;
  let chainOk = null;
  let paused = false;
  let dead = false;
  let delay = 3000;
  let timer = 0;
  let runSeq = 0;
  let last = null; // last finished run: { it, r, q }
  let current = null; // intent being shown
  let shown = new Set();
  let firstSeen = null; // [blockNumber, ms] for a session-measured block rate
  let recall = -1;
  let polls = 0;

  root.innerHTML = `<div class="page pc-page cs">
    ${pageHead({
      icon: 'cpu',
      title: 'Chain Studio',
      desc: 'Ask Robinhood Chain a question in plain English. Your browser turns it into a read-only JSON-RPC call, relays it to the Robinhood Chain RPC and decodes the answer.',
      actions: `<a class="btn sm" href="/developers">${icon('book')} RPC reference</a><a class="btn sm" href="${EXP}" target="_blank" rel="noopener">${icon('ext')} Explorer</a>`,
      below: `<div class="pc-below">
        <button type="button" class="pc-chip" data-copy="${esc(RPC)}" title="Copy RPC URL">${icon('globe')}<b>RPC</b>${esc(RPC.replace('https://', ''))}${icon('copy')}</button>
        <span class="pc-chip">${icon('lock')}Read-only · no wallet · no gas</span>
        <span class="pc-chip" id="csNet"><span class="dot"></span>Chain ${CHAIN.id} · Arbitrum Orbit L2</span>
      </div>`,
      stats: statsHTML(),
    })}

    <section class="card cs-strip">
      <div class="ch"><span class="pc-ic acc">${icon('blocks')}</span><div class="grow"><h3>Live blocks</h3><div class="hint">The head block at each 3-second poll, read by your browser · +N counts the blocks in between · click to decode</div></div>
        <span class="pc-chip sm" id="csRate">—</span>
        <button type="button" class="btn xs" data-act="pause">${icon('pause')} Pause</button></div>
      <div class="cs-tiles" id="csTiles">${Array.from({ length: STRIP }, () => '<div class="cs-tile is-skel"><div class="skel" style="height:14px;width:70%"></div><div class="skel" style="height:10px;width:50%"></div><div class="skel" style="height:4px;width:100%"></div></div>').join('')}</div>
    </section>

    <div class="cs-grid">
      <section class="card cs-console">
        <div class="ch"><span class="pc-ic v">${icon('terminal')}</span><div class="grow"><h3>Ask the chain</h3><div class="hint">Parsed in your browser · relayed read-only to the RPC · decoded on this page</div></div></div>
        <form class="cs-ask" id="csForm" autocomplete="off">
          <span class="cs-prompt">${icon('chevR')}</span>
          <input class="input" id="csIn" spellcheck="false" placeholder="e.g. balance of 0x… · latest block · gas price" maxlength="200" aria-label="Ask the chain">
          <button class="btn acc" type="submit">${icon('play')} Run</button>
        </form>
        <div class="cs-ex" id="csEx">${exampleChips()}</div>
        <div id="csOut" class="cs-out">${empty('Ask something above, or pick an example.', 'cpu')}</div>
      </section>

      <aside class="cs-side">
        <section class="card">
          <div class="ch"><span class="pc-ic">${icon('clock')}</span><div class="grow"><h3>History</h3><div class="hint">Saved in this browser only</div></div><button type="button" class="btn xs ghost" data-act="clear">${icon('trash')} Clear</button></div>
          <div id="csHist" class="cs-hist"></div>
        </section>
        <section class="card">
          <div class="ch"><span class="pc-ic">${icon('book')}</span><div class="grow"><h3>Phrasebook</h3><div class="hint">What the parser understands</div></div></div>
          <div class="cs-phr">${PHRASES.map(([p, m], i) => `<button type="button" class="cs-ph" data-ph="${i}"><span>${esc(p)}</span><code>${esc(m)}</code></button>`).join('')}</div>
        </section>
        <section class="card">
          <div class="ch"><span class="pc-ic">${icon('shield')}</span><div class="grow"><h3>How it works</h3></div></div>
          <div class="cs-how">
            <div><span class="cs-n">1</span><div><b>Parse</b><p>A small rule set in this page maps your words to an intent and pulls out the address, hash or block number. Nothing is sent to Oravis.</p></div></div>
            <div><span class="cs-n">2</span><div><b>Request</b><p>The intent becomes a JSON-RPC 2.0 call (a batch when it needs several reads) posted from your browser to the public Robinhood Chain RPC.</p></div></div>
            <div><span class="cs-n">3</span><div><b>Decode</b><p>Hex becomes decimal, wei becomes ETH, and block times are shown in UTC. Raw values stay next to each line.</p></div></div>
          </div>
        </section>
      </aside>
    </div>
  </div>`;

  const input = $('#csIn', root);

  function statsHTML() {
    const lt = lat.length ? [...lat].sort((a, b) => a - b)[Math.floor(lat.length / 2)] : null;
    const hb = strip[0] || null;
    return [
      stat('Head block', head ? `#${num(head)}` : '—', hb ? `${esc(clock(n(hb.timestamp)))} · ${num(blockRate(), 2)} blocks/s` : 'reading the chain…', { dot: true }),
      stat('Gas price', gasWei !== null ? gweiOf(gasWei) : '—', hb ? `base fee ${gweiOf(big(hb.baseFeePerGas))}` : 'eth_gasPrice'),
      stat('Chain id', chainOk === null ? '—' : String(CHAIN.id), chainOk === null ? 'eth_chainId' : chainOk ? `${icon('check')} verified by eth_chainId` : 'eth_chainId mismatch', { cls: chainOk === false ? 'warn' : '' }),
      stat('RPC latency', lt !== null ? `${lt} ms` : '—', 'median, browser → RPC'),
    ].join('');
  }
  const paintStats = () => { const g = $('.statgrid', root); if (g) g.innerHTML = statsHTML(); };

  function blockRate() {
    const b = state.live?.chain?.bps;
    if (b) return b;
    if (firstSeen && head && head > firstSeen[0]) return (head - firstSeen[0]) / ((Date.now() - firstSeen[1]) / 1000);
    return null;
  }

  function exampleChips() {
    const ex = [['latest block', 'latest block'], ['gas price', 'gas price'], ['chain id', 'chain id']];
    if (head) ex.push([`block ${num(head - 1000)}`, `block ${head - 1000}`]);
    ex.push([`balance of ${shortAddr(EX_EOA)}`, `balance of ${EX_EOA}`], [`tx count of ${shortAddr(EX_EOA)}`, `tx count of ${EX_EOA}`], [`is ${shortAddr(EX_CONTRACT)} a contract`, `is ${EX_CONTRACT} a contract`]);
    const userTx = recentUserTx();
    if (userTx) ex.push([`tx ${shortAddr(userTx, 5)}`, `tx ${userTx}`]);
    ex.push(['L1 base fee', 'L1 base fee'], ['ArbOS version', 'ArbOS version']);
    return ex.map(([label, q]) => `<button type="button" class="pc-chip sm" data-q="${esc(q)}">${esc(label)}</button>`).join('');
  }

  function recentUserTx() {
    for (const b of strip) { const t = b.transactions || []; if (t.length > 1) return t[1]; }
    return null;
  }

  // ----- history -----
  function paintHist() {
    const el = $('#csHist', root);
    if (!history.length) { el.innerHTML = `<div class="cs-none">Your queries will appear here.</div>`; return; }
    el.innerHTML = history.map((h, i) => `<button type="button" class="cs-hrow" data-hist="${i}">
      <span class="dot ${h.ok ? '' : 'off'}"></span>
      <span class="cs-hq">${esc(h.q)}</span>
      <code>${esc(h.m || '')}</code>
      <span class="cs-ht">${h.ms ? `${h.ms} ms · ` : ''}${esc(ago(h.at))}</span>
    </button>`).join('');
  }
  function remember(q, it, r) {
    history = [{ q, m: it ? it.calls.map((c) => c[0]).join(' + ') : 'not understood', ms: r?.ms || 0, ok: !!r?.ok, at: Date.now() }, ...history.filter((h) => h.q !== q)].slice(0, 14);
    try { localStorage.setItem(HKEY, JSON.stringify(history)); } catch { /* storage full or blocked */ }
    paintHist();
  }

  // ----- console -----
  async function run(raw, { auto = false } = {}) {
    const q = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 200);
    if (!q) return;
    input.value = q;
    recall = -1;
    const seq = ++runSeq;
    const it = parse(q);
    current = it;
    setQuery({ q });
    const out = $('#csOut', root);
    if (!it) {
      out.innerHTML = `<div class="cs-steps">
        <div class="cs-pane"><div class="cs-ph-h"><span class="cs-n">1</span>Intent</div>
          <div class="cs-said">${esc(q)}</div>
          <div class="cs-miss">${icon('alert')}<div><b>Not a read I can map yet.</b> Try one of the phrasebook patterns, for example <button type="button" class="cs-act" data-q="latest block">latest block</button>, <button type="button" class="cs-act" data-q="gas price">gas price</button> or an address.</div></div>
        </div></div>`;
      remember(q, null, null);
      return;
    }
    out.innerHTML = `<div class="cs-steps">
      <div class="cs-pane"><div class="cs-ph-h"><span class="cs-n">1</span>Intent<span class="sp"></span><span class="tag acc">${esc(it.title)}</span></div>
        <div class="cs-said">${marked(q, it)}</div>
        <div class="cs-intent">
          <div class="kv"><span>Meaning</span><span>${esc(it.say)}</span></div>
          ${it.ent ? `<div class="kv"><span>${esc(it.ent.type)}</span><span class="cs-break">${esc(it.ent.value)}</span></div>` : ''}
          <div class="kv"><span>Calls</span><span>${it.calls.length} · read-only</span></div>
        </div>
      </div>
      <div class="cs-pane"><div class="cs-ph-h"><span class="cs-n">2</span>Request<span class="sp"></span><button type="button" class="btn xs" data-act="curl">${icon('copy')} curl</button></div>${ast(it)}</div>
      <div class="cs-pane cs-res" id="csRes"><div class="cs-ph-h"><span class="cs-n">3</span>Result<span class="sp"></span><span class="dim mono" style="font-size:11.5px">sending…</span></div><div class="cs-load">${Array.from({ length: 4 }, () => '<div class="skel" style="height:16px"></div>').join('')}</div></div>
    </div>`;
    const r = await rpc(it.calls, { retry: true });
    if (dead || seq !== runSeq || !isCurrent()) return;
    last = { it, r, q };
    paintResult(it, r);
    remember(q, it, r);
    if (!auto && window.innerWidth < 900) { const el = $('#csRes', root); if (el && el.getBoundingClientRect().top > window.innerHeight) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  }

  function paintResult(it, r) {
    const el = $('#csRes', root);
    if (!el) return;
    const meta = `<span class="dot ${r.ok ? '' : 'off'}"></span><span class="mono">${r.status || 'ERR'} · ${r.ms} ms · ${kb(r.bytes)}</span>`;
    if (!r.ok) {
      el.innerHTML = `<div class="cs-ph-h"><span class="cs-n">3</span>Result<span class="sp"></span>${meta}</div>
        <div class="cs-miss err">${icon('alert')}<div><b>${esc(r.err || 'Request failed')}</b>${r.json ? '' : '<br><span class="dim">Nothing was decoded.</span>'} <button type="button" class="cs-act" data-act="again">Run again</button></div></div>
        ${r.json ? `<details class="cs-raw"><summary>${icon('chevR')} Raw response</summary><pre class="code pc-json short">${hl(r.json)}</pre></details>` : ''}`;
      return;
    }
    const d = decode(it, r.results);
    el.innerHTML = `<div class="cs-ph-h"><span class="cs-n">3</span>Result<span class="sp"></span>${meta}</div>
      <div class="cs-hero">
        <div class="grow"><div class="cs-big ${d.headCls || ''} ${d.priv ? 'priv' : ''}">${esc(d.head)}</div>${d.sub && !d.miss ? `<div class="cs-subl ${d.priv ? 'priv' : ''}">${esc(d.sub)}</div>` : ''}</div>
        <div class="cs-acts">
          ${d.link ? `<a class="btn xs" href="${esc(d.link)}" target="_blank" rel="noopener">${icon('ext')} Explorer</a>` : ''}
          <button type="button" class="btn xs" data-act="json">${icon('copy')} JSON</button>
        </div>
      </div>
      ${d.miss ? `<div class="cs-miss">${icon('info')}<div>${esc(d.sub || '')}${d.retry ? ` <button type="button" class="cs-act" data-q="${esc(d.retry)}">Try it as a block hash</button>` : ''}</div></div>` : ''}
      ${d.rows.length ? `<div class="cs-rows">${d.rows.map(([k, v, raw]) => `<div class="cs-row"><span class="cs-rk">${esc(k)}</span><span class="cs-rv ${d.priv && /Balance|USD|Wei/.test(k) ? 'priv' : ''}">${v}</span>${raw ? `<code class="cs-rr" title="${esc(raw)}">${esc(raw.length > 22 ? `${raw.slice(0, 20)}…` : raw)}</code>` : '<span></span>'}</div>`).join('')}</div>` : ''}
      ${d.list?.length ? `<div class="cs-txs"><div class="lbl">Transactions in this block</div><div class="cs-txl">${d.list.map(([h, tagx]) => `<button type="button" class="cs-tx" data-q="tx ${esc(h)}"><span class="tag ${tagx === 'system' ? 'v' : ''}">${esc(tagx)}</span><span class="mono">${esc(shortAddr(h, 10))}</span>${icon('chevR')}</button>`).join('')}${d.more ? `<a class="cs-tx more" href="${esc(d.link)}" target="_blank" rel="noopener">+${num(d.more)} more on the explorer ${icon('ext')}</a>` : ''}</div></div>` : ''}
      <details class="cs-raw"><summary>${icon('chevR')} Raw JSON-RPC response</summary><pre class="code pc-json short">${hl(r.json)}</pre></details>`;
  }

  // ----- live block strip -----
  async function pollStrip() {
    const calls = [['eth_getBlockByNumber', ['latest', false]]];
    const withGas = polls % 4 === 0;
    if (withGas) calls.push(['eth_gasPrice', []]);
    if (chainOk === null) calls.push(['eth_chainId', []]);
    polls += 1;
    const r = await rpc(calls);
    if (dead) return;
    if (!r.ok || !r.results?.[0]) { delay = Math.min(12000, delay * 2); stripState(r.limited ? 'Rate limited · backing off' : 'RPC unreachable · retrying', true); return; }
    delay = 3000;
    const b = r.results[0];
    const h = n(b.number);
    if (withGas) gasWei = big(r.results[1]);
    const cid = r.results[withGas ? 2 : 1];
    if (cid) chainOk = n(cid) === CHAIN.id;
    const hadHead = head;
    if (!firstSeen) firstSeen = [h, Date.now()];
    if (!strip.length || h > n(strip[0].number)) strip.unshift(b);
    head = n(strip[0].number);
    if (!hadHead) {
      // Backfill the strip once with blocks spaced like the poll interval, so it starts full.
      const gap = Math.max(1, Math.round((blockRate() || 8) * 3));
      const want = Array.from({ length: STRIP - 1 }, (_, i) => head - gap * (i + 1)).filter((x) => x > 0);
      const r2 = await rpc(want.map((x) => ['eth_getBlockByNumber', [`0x${x.toString(16)}`, false]]));
      if (dead) return;
      if (r2.ok) strip.push(...r2.results.filter(Boolean));
    }
    strip = strip.slice(0, STRIP);
    paintStrip();
    paintStats();
    stripState(`${num(blockRate(), 1)} blocks/s`);
    if (!hadHead) $('#csEx', root).innerHTML = exampleChips();
  }

  function stripState(text, bad = false) {
    const el = $('#csRate', root);
    if (el) { el.textContent = text; el.classList.toggle('warn', bad); }
    const net = $('#csNet .dot', root);
    if (net) net.classList.toggle('off', bad);
  }

  function paintStrip() {
    if (!strip.length) return;
    const maxGas = Math.max(1, ...strip.map((b) => n(b.gasUsed) || 0));
    const next = new Set(strip.map((b) => n(b.number)));
    $('#csTiles', root).innerHTML = strip.map((b, i) => {
      const k = n(b.number);
      const g = n(b.gasUsed) || 0;
      const tx = (b.transactions || []).length;
      const gap = strip[i + 1] ? k - n(strip[i + 1].number) : 0;
      return `<button type="button" class="cs-tile ${i === 0 ? 'head' : ''} ${shown.size && !shown.has(k) ? 'fresh' : ''}" data-q="block ${k}" title="Decode block ${num(k)}">
        <span class="cs-tt"><span class="cs-tn">#${num(k)}</span>${gap ? `<span class="cs-gap" title="${num(gap)} blocks since the previous tile">+${num(gap)}</span>` : ''}</span>
        <span class="cs-tm">${esc(clock(n(b.timestamp)))}${i === 0 ? ' · head' : ''}</span>
        <span class="cs-tr"><span>${num(tx)} tx</span><span>${num(g)} gas</span></span>
        <span class="cs-bar"><i style="width:${Math.max(3, (g / maxGas) * 100).toFixed(1)}%"></i></span>
      </button>`;
    }).join('');
    shown = next;
  }

  const loop = async () => {
    if (dead) return;
    if (!document.hidden && !paused) { try { await pollStrip(); } catch { delay = Math.min(12000, delay * 2); } }
    if (!dead) timer = setTimeout(loop, delay);
  };

  // ----- events -----
  const offs = [
    on(root, 'submit', '#csForm', (e) => { e.preventDefault(); run(input.value); }),
    on(root, 'click', '[data-q]', (e, el) => { run(el.dataset.q); }),
    on(root, 'click', '[data-ph]', (e, el) => {
      const p = PHRASES[Number(el.dataset.ph)]?.[0] || '';
      if (p.startsWith('tx 0x')) { const t = recentUserTx(); if (t) run(`tx ${t}`); else { input.value = 'tx '; input.focus(); } return; }
      run(p.replace('0x… (any address)', EX_EOA).replace('is 0x… a contract', `is ${EX_CONTRACT} a contract`).replace(/0x…$/, EX_EOA));
    }),
    on(root, 'click', '[data-hist]', (e, el) => { const h = history[Number(el.dataset.hist)]; if (h) run(h.q); }),
    on(root, 'click', '[data-copy]', async (e, el) => { if (await copyText(el.dataset.copy)) toast('Copied'); }),
    on(root, 'click', '[data-act]', async (e, el) => {
      const a = el.dataset.act;
      if (a === 'pause') {
        paused = !paused;
        el.innerHTML = paused ? `${icon('play')} Resume` : `${icon('pause')} Pause`;
        stripState(paused ? 'Paused' : 'Resuming…');
        if (!paused) { clearTimeout(timer); loop(); }
      } else if (a === 'clear') {
        history = [];
        try { localStorage.removeItem(HKEY); } catch { /* blocked */ }
        paintHist();
      } else if (a === 'curl' && current) {
        const reqs = current.calls.map(([method, params], i) => ({ jsonrpc: '2.0', id: i + 1, method, params }));
        if (await copyText(curlOf(reqs.length === 1 ? reqs[0] : reqs))) toast('curl command copied');
      } else if (a === 'json' && last?.r?.json) {
        if (await copyText(JSON.stringify(last.r.json, null, 2))) toast('JSON copied');
      } else if (a === 'again' && last?.q) run(last.q);
    }),
    on(root, 'keydown', '#csIn', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      if (!history.length) return;
      e.preventDefault();
      recall = e.key === 'ArrowUp' ? Math.min(history.length - 1, recall + 1) : Math.max(-1, recall - 1);
      input.value = recall < 0 ? '' : history[recall].q;
    }),
  ];
  const offTick = sub('tick', () => { if (head) paintStats(); });

  paintHist();
  run(query.q || 'latest block', { auto: true });
  timer = setTimeout(loop, 600);

  return () => {
    dead = true;
    clearTimeout(timer);
    offTick();
    offs.forEach((off) => off());
  };
}
