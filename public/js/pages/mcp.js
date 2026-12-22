// MCP Server: the live Streamable HTTP endpoint (protocol 2025-06-18). The page performs the real MCP handshake
// from the browser (initialize → notifications/initialized → tools/list), lists the live tool manifest, gives
// copyable client configs, and has a console that calls tools/call and shows the structured result.
import { $, esc, on, copyText } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, me } from '../core/store.js';
import { pageHead, stat, seg, setSeg, empty, skelRows } from '../core/ui.js';
import { toast } from '../core/overlay.js';
import { apiOrigin, apiIsLocal, HASH } from '../core/router.js';
import { loadOrvs, fmtOrvs } from '../core/orvs.js';

export const title = 'MCP Server';

const PROTOCOL = '2025-06-18';
const ENDPOINT = () => `${apiOrigin()}/mcp`;

/** Pretty JSON with light syntax colouring; input is escaped before highlighting. */
function hl(value, max = 9000) {
  let s = JSON.stringify(value, null, 2);
  if (s === undefined) s = 'undefined';
  const total = s.length;
  const cut = total > max;
  if (cut) s = s.slice(0, max);
  s = esc(s).replace(/(&quot;(?:[^&\\]|\\.|&(?!quot;))*?&quot;)(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b/g, (m, str, colon, n, kw) => {
    if (str) return colon ? `<span class="k">${str}</span>${colon}` : `<span class="s">${str}</span>`;
    if (n) return `<span class="n">${n}</span>`;
    return `<span class="c">${kw}</span>`;
  });
  return cut ? `${s}\n<span class="c">… truncated · ${(total / 1024).toFixed(1)} KB total</span>` : s;
}

const kb = (n) => (n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`);

/** One JSON-RPC POST to /mcp. Returns status, timing, session header and parsed body. */
async function post(body, sid, timeout = 60000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  if (sid) { headers['mcp-session-id'] = sid; headers['mcp-protocol-version'] = PROTOCOL; }
  const t0 = performance.now();
  try {
    const res = await fetch('/mcp', { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal });
    const text = res.status === 202 ? '' : await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
    return { status: res.status, ok: res.ok, ms: performance.now() - t0, sid: res.headers.get('mcp-session-id'), json, size: text.length };
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'MCP request timed out' : 'Network error reaching /mcp');
  } finally {
    clearTimeout(t);
  }
}

export default async function render(root, { query, isCurrent }) {
  let tab = ['playground', 'tools', 'setup'].includes(query.tab) ? query.tab : 'playground';
  let mode = 'rpc';
  let sess = null; // { id, ms, server, protocol, instructions }
  let tools = [];
  let toolErr = '';
  let sel = '';
  let frames = [];
  let rpcId = 1;
  let busy = false;
  const live = { marketId: '', token: '', whale: '' };

  const url = ENDPOINT();

  root.innerHTML = `<div class="page pc-page mcp">
    ${pageHead({
      icon: 'terminal',
      title: 'MCP Server',
      tabs: `<span id="mcpTabs">${seg([['playground', 'Live Playground'], ['tools', 'Tool Manifest', '—'], ['setup', 'Client Setup', 3]], tab)}</span>`,
      actions: `<span class="tag warn">x402 · Soon</span><button class="icon-btn" type="button" data-act="reconnect" aria-label="Re-run handshake" title="Re-run handshake">${icon('refresh')}</button>`,
      below: `<div class="pc-below">
        <span class="mono sub mcp-proto">Streamable HTTP MCP (<b>${PROTOCOL}</b>) · JSON-RPC 2.0 over POST</span>
        <span class="sp"></span>
        <button class="pc-chip" type="button" data-copy="${esc(url)}">${icon('copy')}Copy /mcp URL</button>
        <span class="pc-chip" id="mcpSrv">${icon('plug')}Connecting…</span>
      </div>`,
      stats: statsHTML(),
    })}
    ${HASH ? (apiIsLocal()
      ? `<div class="notice acc" style="margin-bottom:14px">${icon('info')}<div>This site is static, so the MCP server runs inside your browser and the playground answers from this page. There is no public MCP endpoint yet. To connect Claude Desktop or another agent, run the Node server from the repository (<code class="inl">npm start</code>) and use its <code class="inl">/mcp</code> URL.</div></div>`
      : `<div class="notice acc" style="margin-bottom:14px">${icon('info')}<div>This single-file copy runs the MCP server inside your browser, so the playground answers from this page. AI clients such as Claude Desktop connect to the deployed Node server's <code class="inl">/mcp</code> URL instead.</div></div>`) : ''}
    <div id="mcpLimits"></div>
    <div id="mcpBody"></div>
  </div>`;
  loadOrvs().then((i) => {
    const el = $('#mcpLimits', root);
    if (!el || !i.live) return;
    el.innerHTML = `<div class="notice" style="margin-bottom:14px">${icon('bolt')}<div><b>Rate limits.</b> An Oravis server answers ${i.mcpLimits.anon} tool calls a minute per caller, and ${i.mcpLimits.holder} for wallets holding ${fmtOrvs(i.holderMin)} $ORVS (held or staked). Sign in with the wallet (<code class="inl">POST /api/auth/nonce</code>, then <code class="inl">/api/auth/verify</code>) and send the session token as <code class="inl">Authorization: Bearer</code>.</div></div>`;
  });

  function statsHTML() {
    return stat('MCP transport', PROTOCOL, 'HTTP · JSON-RPC 2.0', { dot: true })
      + stat('Exposed MCP tools', tools.length ? `${tools.length} Tools` : '—', tools.length ? 'All read-only · free to call' : toolErr ? 'tools/list failed' : 'Listing…')
      + stat('x402 settlement', 'Coming soon', 'Pay-per-call is not live', { cls: 'warn' })
      + stat('Session', sess ? `<span title="${esc(sess.id)}">${esc(sess.id.slice(0, 8))}</span>` : '—', sess ? `Handshake ${Math.round(sess.ms)} ms · ${esc(sess.server)}` : 'Negotiating Mcp-Session-Id');
  }

  /* ---------------- example arguments, built from live ids where needed ---------------- */
  function example(t) {
    const ex = {
      list_markets: { category: 'Crypto', limit: 5 },
      search_markets: { query: 'bitcoin' },
      get_market: { id: live.marketId },
      get_orderbook: { token_id: live.token, depth: 5 },
      scan_arbitrage: {},
      build_parlay: { legs: 3 },
      whale_radar: { coin: 'BTC', limit: 5 },
      perp_xray: { address: live.whale },
      hedge_rails: { coin: 'BTC', budget: 500 },
      range_curve: { asset: 'BTC' },
      trade_tape: { min_notional: 1000 },
      leaderboard: { period: 'DAY', sort: 'VOLUME' },
      chain_status: {},
      wallet_balance: { address: me() || live.whale },
      ask_agent: { prompt: 'Scan live arbitrage' },
    }[t?.name];
    if (ex) return ex;
    const out = {};
    const props = t?.inputSchema?.properties || {};
    for (const k of t?.inputSchema?.required || []) {
      const p = props[k] || {};
      out[k] = p.enum ? p.enum[0] : p.type === 'integer' || p.type === 'number' ? (p.minimum ?? 1) : '';
    }
    return out;
  }

  /* ---------------- frames (wire inspector) ---------------- */
  function frame(f) {
    frames.unshift(f);
    if (frames.length > 24) frames.length = 24;
    paintWire();
  }

  function paintWire() {
    const el = $('#mcpWire', root);
    if (!el) return;
    const st = $('#mcpWireState', root);
    if (st) st.textContent = !frames.length ? 'Standby' : frames.some((f) => f.err) ? 'Error' : `${frames.length} frames`;
    if (!frames.length) { el.innerHTML = skelRows(3, 40); return; }
    el.innerHTML = frames.map((f) => `<div class="mcp-frame ${f.err ? 'err' : ''}">
      <div class="row mcp-fh"><span class="mcp-step">${esc(f.step)}</span><span class="mcp-dotsep">·</span><b class="ellipsis">${esc(f.title)}</b><span class="sp"></span><span class="tag ${f.err ? 'no' : f.status === 202 ? '' : 'acc'}">HTTP ${esc(f.status ?? 'ERR')}</span></div>
      <p class="mcp-fd">${f.desc}</p>
      ${f.req || f.res ? `<details${f.open ? ' open' : ''}><summary>${icon('chevR')}Request${f.res ? ' &amp; response' : ''}<span class="sp"></span><span class="mono dim">${f.ms != null ? `${Math.round(f.ms)} ms` : ''}${f.size ? ` · ${kb(f.size)}` : ''}</span></summary>
        ${f.req ? `<div class="lbl mt8">→ POST /mcp</div><pre class="code pc-json short">${hl(f.req, 3000)}</pre>` : ''}
        ${f.res ? `<div class="lbl mt8">← ${esc(f.status)}</div><pre class="code pc-json short">${hl(f.res, 4000)}</pre>` : ''}
      </details>` : ''}
    </div>`).join('');
  }

  /* ---------------- handshake ---------------- */
  async function handshake() {
    sess = null;
    tools = [];
    toolErr = '';
    frames = [];
    paintAll();
    const init = { jsonrpc: '2.0', id: rpcId++, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'oravis-web-console', title: 'Oravis MCP page', version: '1.0.0' } } };
    try {
      const t0 = performance.now();
      const r1 = await post(init);
      if (!isCurrent()) return;
      const sid = r1.sid;
      const info = r1.json?.result;
      frame({ step: 'STEP 01', title: 'initialize', status: r1.status, ms: r1.ms, size: r1.size, req: init, res: r1.json, err: !r1.ok || !info, desc: info ? `Server <code class="inl">${esc(info.serverInfo?.name)} ${esc(info.serverInfo?.version)}</code> agreed protocol <code class="inl">${esc(info.protocolVersion)}</code> and returned <code class="inl">Mcp-Session-Id: ${esc(sid ? `${sid.slice(0, 8)}…` : 'missing')}</code>.` : 'Initialize failed.' });
      if (!info) throw new Error(r1.json?.error?.message || `initialize returned HTTP ${r1.status}`);
      const note = { jsonrpc: '2.0', method: 'notifications/initialized' };
      const r2 = await post(note, sid);
      if (!isCurrent()) return;
      frame({ step: 'STEP 02', title: 'notifications/initialized', status: r2.status, ms: r2.ms, req: note, err: r2.status !== 202 && !r2.ok, desc: `Client confirms initialization on the session. Notifications carry no id, so the server answers <code class="inl">202 Accepted</code> with an empty body.` });
      const list = { jsonrpc: '2.0', id: rpcId++, method: 'tools/list' };
      const r3 = await post(list, sid);
      if (!isCurrent()) return;
      tools = r3.json?.result?.tools || [];
      sess = { id: sid || '', ms: performance.now() - t0, server: `${info.serverInfo?.name || 'mcp'} ${info.serverInfo?.version || ''}`.trim(), protocol: info.protocolVersion, instructions: info.instructions || '' };
      frame({ step: 'STEP 03', title: 'tools/list', status: r3.status, ms: r3.ms, size: r3.size, req: list, res: { jsonrpc: '2.0', id: list.id, result: { tools: tools.map((t) => ({ name: t.name, title: t.title })) } }, err: !tools.length, desc: tools.length ? `Manifest returned <b>${tools.length}</b> tools with JSON Schema inputs. The console below calls them with <code class="inl">tools/call</code>.` : 'tools/list returned no tools.' });
      if (!sel || !tools.some((t) => t.name === sel)) sel = (tools.find((t) => t.name === 'chain_status') || tools[0])?.name || '';
    } catch (e) {
      if (!isCurrent()) return;
      toolErr = e.message;
      frame({ step: 'ERROR', title: 'Handshake failed', status: null, err: true, desc: esc(e.message) });
    }
    paintAll();
  }

  async function callTool() {
    if (busy) return;
    const t = tools.find((x) => x.name === sel);
    if (!t) return toast('Pick a tool first', 'err');
    let args;
    try {
      const raw = $('#mcpArgs', root).value.trim();
      args = raw ? JSON.parse(raw) : {};
      if (typeof args !== 'object' || Array.isArray(args) || args === null) throw new Error('Arguments must be a JSON object');
    } catch (e) {
      toast(`Invalid JSON arguments: ${e.message}`, 'err');
      return;
    }
    if (!sess) await handshake();
    if (!sess) return;
    busy = true;
    const btn = $('[data-act="call"]', root);
    btn?.classList.add('loading');
    const out = $('#mcpOut', root);
    if (out) out.innerHTML = `<div class="mcp-res-h"><span class="dot v"></span><span class="mono sub">tools/call · ${esc(t.name)} · waiting…</span></div>${skelRows(4)}`;
    const req = { jsonrpc: '2.0', id: rpcId++, method: 'tools/call', params: { name: t.name, arguments: args } };
    try {
      const r = await post(req, sess.id);
      if (!isCurrent()) return;
      const res = r.json?.result;
      const isErr = !r.ok || !!r.json?.error || res?.isError;
      const text = res?.content?.[0]?.text;
      frame({ step: `CALL ${String(req.id).padStart(2, '0')}`, title: `tools/call · ${t.name}`, status: r.status, ms: r.ms, size: r.size, req, res: r.json, err: isErr, desc: isErr ? `Tool returned an error: ${esc(r.json?.error?.message || text || 'unknown')}` : `Structured result in ${Math.round(r.ms)} ms · ${kb(r.size)} over the wire.` });
      if (out) {
        out.innerHTML = `<div class="mcp-res-h"><span class="dot ${isErr ? 'off' : ''}"></span><span class="mono sub">${esc(t.name)} · ${isErr ? 'error' : 'ok'} · ${Math.round(r.ms)} ms · ${kb(r.size)}</span><span class="sp"></span><button class="btn xs" type="button" data-act="copyres">${icon('copy')} Copy JSON</button></div>
          ${isErr ? `<div class="notice warn">${icon('alert')}<div>${esc(r.json?.error?.message || text || 'Tool error')}</div></div>` : `<pre class="code pc-json">${hl(res?.structuredContent ?? res, 14000)}</pre>`}`;
        out.__json = res?.structuredContent ?? r.json;
      }
    } catch (e) {
      if (!isCurrent()) return;
      frame({ step: 'ERROR', title: `tools/call · ${t.name}`, status: null, err: true, desc: esc(e.message) });
      if (out) out.innerHTML = `<div class="notice warn">${icon('alert')}<div>${esc(e.message)}</div></div>`;
    } finally {
      busy = false;
      btn?.classList.remove('loading');
    }
  }

  /* ---------------- tab views ---------------- */
  function consoleHTML() {
    const t = tools.find((x) => x.name === sel);
    const props = Object.entries(t?.inputSchema?.properties || {});
    const req = new Set(t?.inputSchema?.required || []);
    const rpcView = `
      <div class="box mcp-presets"><span class="lbl">Quick picks</span><div class="row wrap gap4">${['chain_status', 'list_markets', 'build_parlay', 'whale_radar', 'range_curve', 'scan_arbitrage'].filter((n) => tools.some((x) => x.name === n)).map((n) => `<button class="btn xs ${n === sel ? 'acc' : ''}" type="button" data-pick="${esc(n)}">${esc(n)}</button>`).join('') || '<span class="sub">Waiting for tools/list…</span>'}</div></div>
      <div class="grid mcp-form">
        <div class="field"><label>Tool <small>${tools.length ? `${tools.length} available` : ''}</small></label>
          <select class="select mono" id="mcpSel" ${tools.length ? '' : 'disabled'}>${tools.map((x) => `<option value="${esc(x.name)}" ${x.name === sel ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
        <div class="field"><label>Schema</label><div class="mcp-schema">${props.length ? props.map(([k, p]) => `<span class="pc-chip sm" title="${esc(p.description || '')}">${esc(k)}${req.has(k) ? '<b class="warn">*</b>' : ''}<b>${esc(p.enum ? p.enum.join('|') : p.type || 'any')}</b></span>`).join('') : '<span class="sub">No arguments</span>'}</div></div>
      </div>
      ${t ? `<p class="sub" style="margin:0">${esc(t.description)}</p>` : ''}
      <div class="field"><label>Arguments <small>JSON object · tools/call params.arguments</small></label>
        <textarea class="textarea mono mcp-args" id="mcpArgs" spellcheck="false" rows="5">${esc(JSON.stringify(example(t), null, 2))}</textarea></div>
      <div class="row wrap gap4"><button class="btn white grow" type="button" data-act="call" ${tools.length ? '' : 'disabled'}>${icon('play')} Call ${t ? esc(t.name) : 'tool'}</button><button class="btn" type="button" data-act="reset">${icon('refresh')} Reset args</button></div>
      <div id="mcpOut" class="mcp-out">${empty('Pick a tool and press Call. The result is the live <code class="inl">structuredContent</code> from the server.', 'terminal')}</div>`;
    const x402 = `
      <div class="notice warn">${icon('clock')}<div><b>x402 pay-per-call is coming soon.</b> Every tool on this server is free to call today. When x402 ships, gated tools will answer <code class="inl">HTTP 402 Payment Required</code> with payment requirements, and a paid retry will carry the receipt. Nothing here charges or signs anything.</div></div>
      <div class="grid g2">
        <div class="field"><label>Payment asset</label><input class="input" disabled placeholder="Announced at launch"></div>
        <div class="field"><label>Price per call</label><input class="input" disabled placeholder="Not set"></div>
      </div>
      <div class="field"><label>Agent key <small>optional</small></label><input class="input mono" disabled placeholder="Not available yet"></div>
      <button class="btn lg block pc-off" type="button" disabled>${icon('lock')} x402 handshake coming soon</button>`;
    return `<div class="card mcp-console">
      <div class="ch"><span class="pc-ic acc">${icon('shieldCheck')}</span><div class="grow"><h3>Protocol Handshake Console</h3><div class="hint">Invoke live <code class="inl">/mcp</code> JSON-RPC tools from your browser on a real session.</div></div><span class="tag hide-s">JSON-RPC 2.0</span></div>
      <div class="cb col gap12">
        <div class="seg mcp-mode">${[['rpc', 'Direct MCP JSON-RPC'], ['x402', 'x402 pay-per-call']].map(([v, l]) => `<button type="button" data-mode="${v}" class="${mode === v ? 'on' : ''}">${l}${v === 'x402' ? '<span class="soon">SOON</span>' : ''}</button>`).join('')}</div>
        ${mode === 'rpc' ? rpcView : x402}
      </div>
    </div>`;
  }

  function wireHTML() {
    return `<div class="card mcp-wire">
      <div class="ch"><span class="pc-ic">${icon('terminal')}</span><div class="grow"><h3>Live Wire Inspector</h3><div class="hint">Every frame this page exchanged with <code class="inl">/mcp</code>, newest first.</div></div><span class="tag" id="mcpWireState">Standby</span></div>
      <div class="cb col gap12" id="mcpWire"></div>
      ${sess?.instructions ? `<div class="cf"><span class="sub">${icon('info')} ${esc(sess.instructions)}</span></div>` : ''}
    </div>`;
  }

  function manifestHTML() {
    if (!tools.length) return `<div class="card">${toolErr ? empty(`tools/list failed: ${esc(toolErr)}`, 'alert') : skelRows(6, 40)}</div>`;
    return `<div class="card">
      <div class="ch"><span class="pc-ic">${icon('list')}</span><div class="grow"><h3>Tool Manifest</h3><div class="hint">Live <code class="inl">tools/list</code> result · ${tools.length} tools · input schemas are enforced by the server</div></div><span class="pc-chip sm">${icon('check')}all free</span></div>
      <div class="cb"><div class="mcp-tools">${tools.map((t) => {
        const props = Object.entries(t.inputSchema?.properties || {});
        const req = new Set(t.inputSchema?.required || []);
        return `<div class="box mcp-tool">
          <div class="row"><code class="mcp-tname">${esc(t.name)}</code><span class="sp"></span><span class="tag acc">Free</span></div>
          <b>${esc(t.title || t.name)}</b>
          <p>${esc(t.description || '')}</p>
          <div class="row wrap gap4">${props.length ? props.map(([k, p]) => `<span class="pc-chip sm">${esc(k)}${req.has(k) ? '<b class="warn">*</b>' : ''}<b>${esc(p.enum ? p.enum.join('|') : p.type || 'any')}</b></span>`).join('') : '<span class="sub mono">no arguments</span>'}</div>
          <button class="btn sm" type="button" data-try="${esc(t.name)}">${icon('play')} Try in console</button>
        </div>`;
      }).join('')}</div></div>
    </div>`;
  }

  function setupHTML() {
    const snippets = [
      ['claude-code', 'Claude Code', 'One command in your terminal. Adds the server over Streamable HTTP.', `claude mcp add --transport http oravis ${url}`, 'bash'],
      ['claude-desktop', 'Claude Desktop', 'Add to claude_desktop_config.json (bridged with mcp-remote), or add the URL as a custom connector in Settings → Connectors.', JSON.stringify({ mcpServers: { oravis: { command: 'npx', args: ['-y', 'mcp-remote', url] } } }, null, 2), 'json'],
      ['generic', 'Any Streamable HTTP client', 'For clients that speak Streamable HTTP natively (Cursor, VS Code, custom agents).', JSON.stringify({ mcpServers: { oravis: { type: 'http', url } } }, null, 2), 'json'],
      ['curl', 'Raw handshake with curl', 'What the playground does, step by step. Copy the Mcp-Session-Id header from the first response.', `# 1 · initialize (read the Mcp-Session-Id response header)
curl -si ${url} -H 'content-type: application/json' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"${PROTOCOL}","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'

# 2 · confirm (expects 202 Accepted)
curl -s ${url} -H 'content-type: application/json' -H "Mcp-Session-Id: $SID" \\
  -d '{"jsonrpc":"2.0","method":"notifications/initialized"}'

# 3 · call a tool (tools/list works the same way)
curl -s ${url} -H 'content-type: application/json' -H "Mcp-Session-Id: $SID" \\
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"chain_status","arguments":{}}}'`, 'bash'],
    ];
    const paint = (code, lang) => (lang === 'json' ? hl(JSON.parse(code)) : esc(code).replace(/^(#.*)$/gm, '<span class="c">$1</span>').replace(/(https?:\/\/[^\s'"]+)/g, '<span class="s">$1</span>'));
    const card = ([id, h, d, code, lang]) => `<div class="card">
      <div class="ch"><span class="pc-ic">${icon(lang === 'bash' ? 'terminal' : 'codeBox')}</span><div class="grow"><h3>${esc(h)}</h3><div class="hint">${esc(d)}</div></div><button class="btn sm" type="button" data-copyid="${id}">${icon('copy')} Copy</button></div>
      <div class="cb"><pre class="code" data-code="${id}">${paint(code, lang)}</pre></div>
    </div>`;
    return `<div class="stack">
      <div class="card mcp-endpoint"><div class="cb row wrap gap12">
        <span class="pc-ic acc">${icon('plug')}</span>
        <div class="grow col" style="gap:2px"><span class="lbl">Endpoint</span><code class="mono mcp-url">${esc(url)}</code></div>
        <div class="col" style="gap:2px"><span class="lbl">Transport</span><span class="mono">Streamable HTTP · POST</span></div>
        <div class="col" style="gap:2px"><span class="lbl">Protocol</span><span class="mono">${PROTOCOL}</span></div>
        <div class="col" style="gap:2px"><span class="lbl">Auth</span><span class="mono">None · read-only</span></div>
        <button class="btn white" type="button" data-copy="${esc(url)}">${icon('copy')} Copy URL</button>
      </div></div>
      <div class="grid g2 mcp-setup"><div class="stack">${card(snippets[0])}${card(snippets[2])}</div><div class="stack">${card(snippets[1])}</div></div>
      ${card(snippets[3])}
    </div>`;
  }

  function paintBody() {
    const el = $('#mcpBody', root);
    if (!el) return;
    if (tab === 'tools') el.innerHTML = manifestHTML();
    else if (tab === 'setup') el.innerHTML = setupHTML();
    else {
      el.innerHTML = `<div class="grid mcp-play">${consoleHTML()}${wireHTML()}</div>`;
      paintWire();
    }
  }

  function paintAll() {
    const sg = $('.statgrid', root);
    if (sg) sg.innerHTML = statsHTML();
    const ct = $('#mcpTabs [data-tab="tools"] .ct', root);
    if (ct) ct.textContent = tools.length ? String(tools.length) : '—';
    const srv = $('#mcpSrv', root);
    if (srv) srv.innerHTML = sess ? `<span class="dot"></span>${esc(sess.server)}<b>${esc(sess.protocol)}</b>` : toolErr ? `<span class="dot off"></span>Handshake failed` : `${icon('plug')}Connecting…`;
    paintBody();
  }

  /* ---------------- live ids for examples ---------------- */
  async function loadLive() {
    const [b, w] = await Promise.all([api('boards?limit=3&sort=vol24').catch(() => null), api('whales?limit=1&sort=notional').catch(() => null)]);
    const m = b?.boards?.find((x) => x.markets?.[0]?.tokens?.[0])?.markets?.[0];
    if (m) { live.marketId = m.id; live.token = m.tokens[0]; }
    live.whale = w?.positions?.[0]?.address || '';
  }

  paintAll();
  await Promise.all([handshake(), loadLive()]);
  if (!isCurrent()) return undefined;
  paintAll();

  const offs = [
    on(root, 'click', '#mcpTabs [data-tab]', (e, b) => { tab = b.dataset.tab; setSeg($('#mcpTabs', root), 'data-tab', tab); paintBody(); }),
    on(root, 'click', '[data-mode]', (e, b) => { mode = b.dataset.mode; paintBody(); }),
    on(root, 'change', '#mcpSel', (e, s) => { sel = s.value; paintBody(); }),
    on(root, 'click', '[data-pick]', (e, b) => { sel = b.dataset.pick; paintBody(); }),
    on(root, 'click', '[data-try]', (e, b) => { sel = b.dataset.try; tab = 'playground'; mode = 'rpc'; setSeg($('#mcpTabs', root), 'data-tab', tab); paintBody(); window.scrollTo({ top: 0, behavior: 'smooth' }); }),
    on(root, 'click', '[data-act="call"]', () => callTool()),
    on(root, 'keydown', '#mcpArgs', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); callTool(); } }),
    on(root, 'click', '[data-act="reset"]', () => { const a = $('#mcpArgs', root); if (a) a.value = JSON.stringify(example(tools.find((x) => x.name === sel)), null, 2); }),
    on(root, 'click', '[data-act="reconnect"]', async (e, b) => { b.classList.add('loading'); await closeSession(); await handshake(); b.classList.remove('loading'); toast(sess ? 'New MCP session negotiated' : 'Handshake failed', sess ? 'ok' : 'err'); }),
    on(root, 'click', '[data-copy]', async (e, b) => { await copyText(b.dataset.copy); toast('Copied to clipboard'); }),
    on(root, 'click', '[data-copyid]', async (e, b) => { const pre = $(`[data-code="${b.dataset.copyid}"]`, root); if (pre) { await copyText(pre.textContent); toast('Snippet copied'); } }),
    on(root, 'click', '[data-act="copyres"]', async () => { const out = $('#mcpOut', root); if (out?.__json !== undefined) { await copyText(JSON.stringify(out.__json, null, 2)); toast('Result copied'); } }),
  ];

  async function closeSession() {
    const id = sess?.id;
    if (!id) return;
    try { await fetch('/mcp', { method: 'DELETE', headers: { 'mcp-session-id': id }, keepalive: true }); } catch { /* best effort */ }
  }

  return () => {
    offs.forEach((f) => f());
    closeSession();
  };
}

