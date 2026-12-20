// Toasts, modals and side drawers.
import { h, esc } from './dom.js';
import { icon } from './icons.js';

let toastRoot;
export function toast(message, kind = 'ok', ms = 4200) {
  if (!toastRoot) toastRoot = document.body.appendChild(h('div.toasts', { role: 'status', 'aria-live': 'polite' }));
  const t = h('div', { class: `toast ${kind}`, html: `${icon(kind === 'err' ? 'alert' : kind === 'info' ? 'info' : 'check')}<div>${esc(message)}</div>` });
  toastRoot.appendChild(t);
  const kill = () => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 300);
  };
  t.addEventListener('click', kill);
  setTimeout(kill, ms);
}

export const toastErr = (e) => toast(e?.message || String(e), 'err', 6000);

const stack = [];
function lock() { document.body.classList.toggle('lock', stack.length > 0); }

function overlay(panel, { onClose, closeOnScrim = true } = {}) {
  const scrim = h('div.scrim');
  document.body.append(scrim, panel);
  requestAnimationFrame(() => { scrim.classList.add('open'); panel.classList.add('open'); });
  const entry = { panel, scrim, onClose };
  const close = () => {
    const i = stack.indexOf(entry);
    if (i < 0) return;
    stack.splice(i, 1);
    scrim.classList.remove('open');
    panel.classList.remove('open');
    setTimeout(() => { scrim.remove(); panel.remove(); }, 320);
    lock();
    onClose?.();
  };
  entry.close = close;
  if (closeOnScrim) scrim.addEventListener('click', close);
  panel.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  stack.push(entry);
  lock();
  return close;
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && stack.length) stack[stack.length - 1].close();
});

/** Centered modal. body may be an element or trusted HTML. Returns { el, close }. */
export function modal({ title, body, icon: ic, width, onClose }) {
  const el = h('div.modal', { role: 'dialog', 'aria-modal': 'true', style: width ? { width: `min(${width}px, calc(100vw - 24px))` } : null });
  el.innerHTML = `<div class="mh">${ic ? `<span class="ic">${icon(ic)}</span>` : ''}<h3>${esc(title || '')}</h3><span class="sp"></span><button class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div><div class="mb"></div>`;
  const mb = el.querySelector('.mb');
  if (body instanceof Node) mb.appendChild(body);
  else mb.innerHTML = body || '';
  const close = overlay(el, { onClose });
  return { el, body: mb, close };
}

/** Right-hand drawer (bottom sheet on phones). */
export function drawer({ title, iconName = 'sparkle', body, foot, onClose, cls = '' }) {
  const el = h('div', { class: `drawer ${cls}`, role: 'dialog', 'aria-modal': 'true' });
  el.innerHTML = `<div class="dh"><span class="violet" style="display:grid;width:18px">${icon(iconName)}</span><h3>${esc(title)}</h3><span class="sp"></span><button class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div><div class="db"></div>${foot ? '<div class="df"></div>' : ''}`;
  const db = el.querySelector('.db');
  if (body instanceof Node) db.appendChild(body);
  else if (body) db.innerHTML = body;
  if (foot) el.querySelector('.df').appendChild(foot);
  const close = overlay(el, { onClose });
  return { el, body: db, close };
}

/** Confirm dialog that resolves true/false. */
export function confirmBox(title, text, okLabel = 'Confirm') {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title,
      body: `<p class="muted" style="margin:0 0 16px">${esc(text)}</p><div class="row" style="justify-content:flex-end"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>${esc(okLabel)}</button></div>`,
      onClose: () => { if (!done) resolve(false); },
    });
    m.el.querySelector('[data-ok]').addEventListener('click', () => { done = true; resolve(true); m.close(); });
  });
}
