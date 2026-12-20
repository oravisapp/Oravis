// Small DOM helpers. Pages build markup with template strings + esc(), then wire events by delegation.
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => (s === null || s === undefined ? '' : String(s).replace(/[&<>"']/g, (c) => ESC[c]));

/** Build an element: h('div.card.pad', { onclick }, 'text', child) */
export function h(tag, props, ...kids) {
  const m = tag.match(/^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i);
  const el = document.createElement((m && m[1]) || 'div');
  if (m && m[2]) for (const part of m[2].match(/[.#][\w-]+/g)) part[0] === '.' ? el.classList.add(part.slice(1)) : (el.id = part.slice(1));
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, kids);
  return el;
}

function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

/** Parse trusted markup into a single element (first element child). */
export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function setHTML(node, html) {
  if (node && node.__html !== html) { node.innerHTML = html; node.__html = html; }
  return node;
}

/** Delegate events: on(root, 'click', '[data-act]', (e, target) => …) */
export function on(root, type, sel, fn, opts) {
  const handler = (e) => {
    const t = e.target.closest?.(sel);
    if (t && root.contains(t)) fn(e, t);
  };
  root.addEventListener(type, handler, opts);
  return () => root.removeEventListener(type, handler, opts);
}

export const debounce = (fn, ms = 250) => {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Copy text and flash feedback on a button. */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } }, text);
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

/** Run fn every ms while the page is visible; returns a stop function. */
export function every(ms, fn, immediate = true) {
  let stopped = false;
  let timer;
  const tick = async () => {
    if (stopped) return;
    if (!document.hidden) {
      try { await fn(); } catch (e) { console.warn('[poll]', e.message); }
    }
    if (!stopped) timer = setTimeout(tick, ms);
  };
  if (immediate) tick(); else timer = setTimeout(tick, ms);
  return () => { stopped = true; clearTimeout(timer); };
}

/** Stable cool-grey gradient avatar from an address, in the logo's lavender white to grey range. */
export function avatarStyle(seed = '') {
  let x = 0;
  for (const c of String(seed).toLowerCase()) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  const angle = x % 360;
  const l1 = 80 + ((x >> 8) % 13);
  const l2 = 52 + ((x >> 16) % 18);
  return `background:linear-gradient(${angle}deg,hsl(229 30% ${l1}%),hsl(229 14% ${l2}%))`;
}

export function avatar(address, label, size = '') {
  const txt = (label || address || '?').replace(/^@/, '').replace(/^0x/i, '').slice(0, 2).toUpperCase();
  return `<span class="avatar ${size}" style="${avatarStyle(address || label)}">${esc(txt)}</span>`;
}
