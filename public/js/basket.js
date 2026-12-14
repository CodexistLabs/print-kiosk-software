// Basket kept in sessionStorage per capture session, so a refresh keeps the order
// but a new client (new session) always starts empty.
const KEY_PREFIX = 'kiosk.basket.';
const MAX_QTY = 99;

// crypto.randomUUID needs a secure context, which a tablet on plain LAN HTTP is not.
function newKey() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// The fields the server needs to price a line. Empty choices are left out.
export function toQuoteItem({ photoId, productId, custom, substrateId, frameId, extraIds, filter, fit, quantity }) {
  return {
    photoId, productId: productId ?? undefined, custom: custom ?? undefined, substrateId,
    frameId: frameId ?? undefined, extraIds: extraIds ?? [], filter, fit, quantity,
  };
}

export function createBasket(onChange) {
  let sessionId = null;
  let lines = [];

  function save() {
    if (sessionId !== null) sessionStorage.setItem(KEY_PREFIX + sessionId, JSON.stringify(lines));
    onChange(lines);
  }

  function sameSpec(a, b) {
    return a.photoId === b.photoId && (a.productId ?? null) === (b.productId ?? null) && a.substrateId === b.substrateId
      && a.filter === b.filter && a.fit === b.fit && (a.frameId ?? null) === (b.frameId ?? null)
      && (a.custom?.widthMm ?? null) === (b.custom?.widthMm ?? null) && (a.custom?.heightMm ?? null) === (b.custom?.heightMm ?? null)
      && (a.extraIds ?? []).join(',') === (b.extraIds ?? []).join(',');
  }

  return {
    get lines() {
      return lines;
    },
    useSession(id) {
      if (id === sessionId) return;
      // Drop baskets from older sessions.
      for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
        const k = sessionStorage.key(i);
        if (k?.startsWith(KEY_PREFIX) && k !== KEY_PREFIX + id) sessionStorage.removeItem(k);
      }
      sessionId = id;
      try {
        const stored = id === null ? [] : JSON.parse(sessionStorage.getItem(KEY_PREFIX + id) ?? '[]');
        lines = Array.isArray(stored) ? stored : [];
      } catch {
        lines = [];
      }
      onChange(lines);
    },
    keepOnly(photoIds) {
      const before = lines.length;
      lines = lines.filter((l) => photoIds.has(l.photoId));
      if (lines.length !== before) save();
    },
    add(spec) {
      const existing = lines.find((l) => sameSpec(l, spec));
      if (existing) existing.quantity = Math.min(MAX_QTY, existing.quantity + spec.quantity);
      else lines.push({ ...spec, key: newKey() });
      save();
    },
    setQuantity(key, quantity) {
      const line = lines.find((l) => l.key === key);
      if (!line) return;
      if (quantity < 1) lines = lines.filter((l) => l.key !== key);
      else line.quantity = Math.min(MAX_QTY, quantity);
      save();
    },
    clear() {
      lines = [];
      save();
    },
    remove(key) {
      lines = lines.filter((l) => l.key !== key);
      save();
    },
  };
}
