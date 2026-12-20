// Combo slip: 2–5 legs from different live markets, persisted locally and priced by the server.
import { emit, sub } from './store.js';
import { toast } from './overlay.js';

const KEY = 'oravis.slip';
let legs = load();

function load() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((l) => l && l.marketId).slice(0, 5) : [];
  } catch {
    return [];
  }
}
function persist() {
  localStorage.setItem(KEY, JSON.stringify(legs));
  emit('slip', legs);
}

export const slipLegs = () => legs;
export const inSlip = (marketId, side) => legs.some((l) => l.marketId === String(marketId) && (side === undefined || l.side === side));
export const onSlip = (fn) => sub('slip', fn);

/** Add or toggle a leg. One leg per event (board); a new side on the same board replaces the old one. */
export function toggleLeg({ marketId, side, boardId, label, price }) {
  marketId = String(marketId);
  const i = legs.findIndex((l) => l.marketId === marketId && l.side === side);
  if (i >= 0) {
    legs.splice(i, 1);
    persist();
    return false;
  }
  const j = legs.findIndex((l) => (boardId && l.boardId === String(boardId)) || l.marketId === marketId);
  if (j >= 0) legs.splice(j, 1);
  if (legs.length >= 5) {
    toast('A slip holds at most 5 legs', 'info');
    return false;
  }
  legs.push({ marketId, side, boardId: boardId ? String(boardId) : marketId, label, price });
  persist();
  return true;
}

export function setLegs(list) {
  legs = (list || []).slice(0, 5).map((l) => ({ ...l, marketId: String(l.marketId), boardId: String(l.boardId || l.marketId) }));
  persist();
}

export function clearSlip() {
  legs = [];
  persist();
}
