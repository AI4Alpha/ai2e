// Pure client controller. No timers, browser globals, transport, decisions or UI effects.
// ingest() replaces the authoritative list (include terminal rows, not just pending).
// Animation callbacks use snapshot.token; submit callbacks use decideStart()'s token.
// Caller owns storage key scoping, storage-event forwarding and successful Host CAS.
const { isHumanReview } = require('./risk-view');
let controllerSequence = 0;

function text(value) { return typeof value === 'string' && value.length > 0; }
function identity(row) {
  const workspaceId = row && (row.workspaceId || (row.workspace && row.workspace.id));
  return row && text(workspaceId) && text(row.id) ? [workspaceId, row.id] : null;
}
function idKey(row) { return JSON.stringify([row.workspaceId, row.id]); }
function versionKey(row) { return JSON.stringify([row.workspaceId, row.id, row.contentRevision]); }
function compare(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
function timestamp(row) {
  const n = typeof row.updatedAt === 'number' ? row.updatedAt : Date.parse(row.updatedAt);
  return Number.isFinite(n) ? n : 0;
}
function order(a, b) { return timestamp(a) - timestamp(b) || compare(idKey(a), idKey(b)); }
function newer(a, b) {
  if (!b) return true;
  if (timestamp(a) !== timestamp(b)) return timestamp(a) > timestamp(b);
  if (a.round !== b.round) return a.round > b.round;
  if ((a.status === 'pending') !== (b.status === 'pending')) return a.status !== 'pending';
  return compare(JSON.stringify(a), JSON.stringify(b)) > 0;
}

// Only plain JSON data crosses into the view. Functions/accessors are never invoked;
// unknown JSON fields remain inert data and never become controller instructions.
function clone(value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (!value || typeof value !== 'object' || seen.has(value)) return undefined;
  seen.add(value);
  const output = Array.isArray(value) ? [] : {};
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (!descriptor.enumerable || !('value' in descriptor)) continue;
    const copied = clone(descriptor.value, seen);
    if (copied !== undefined) Object.defineProperty(output, key, { value: copied, enumerable: true, writable: true, configurable: true });
  }
  seen.delete(value);
  return output;
}
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function normalize(input) {
  const row = clone(input);
  const ids = identity(row);
  if (!ids || !text(row.contentRevision) || !Number.isInteger(row.round) || row.round < 1 || !text(row.status)) return null;
  row.workspaceId = ids[0];
  return freeze(row);
}
function readHistory(raw) {
  if (raw == null || raw === '') return { dismissed: [], snoozes: [] };
  const value = typeof raw === 'string' ? JSON.parse(raw) : clone(raw);
  if (!value || ![1, 2].includes(value.format) || !Array.isArray(value.dismissed) || (value.format === 2 && !Array.isArray(value.snoozes))) throw new Error('Invalid dismissal history');
  return { dismissed: value.dismissed.filter(item => Array.isArray(item) && item.length === 3 && item.every(text)), snoozes: (value.snoozes || []).filter(item => Array.isArray(item) && item.length === 4 && item.slice(0,3).every(text) && Number.isSafeInteger(item[3]) && item[3] >= 0) };
}

function createPopupQueue({ storage, key = 'review.popup-dismissals.v1', now = Date.now, eventId = () => globalThis.crypto?.randomUUID?.() || String(Math.random()).slice(2) + String(Math.random()).slice(2) } = {}) {
  const prefix = 'popup:' + (++controllerSequence) + ':';
  let sequence = 0;
  let disposed = false;
  let phase = 'idle';
  let current = null;
  let token = null;
  let stale = false;
  let busy = false;
  let latest = new Map();
  const history = new Map();
  const snoozes = new Map();
  const operations = new Map();
  const listeners = new Set();
  let persistenceError = null;
  let snapshot;
  let signature;

  function merge(entries) {
    for (const item of entries) {
      const k = JSON.stringify(item);
      history.delete(k);
      history.set(k, item);
    }
  }
  function storageError(code) { persistenceError = freeze({ code }); }
  function load(raw) {
    try {
      if (raw === undefined) {
        if (!storage || typeof storage.getItem !== 'function') { storageError('STORAGE_UNAVAILABLE'); return false; }
        raw = storage.getItem(key);
      }
      const entries = readHistory(raw);
      const persisted = new Set(entries.dismissed.map(item => JSON.stringify(item)));
      const savedEvents = new Set(entries.snoozes.map(item => JSON.stringify(item)));
      const pageOnly = [...history.keys()].some(item => !persisted.has(item)) || [...snoozes.values()].some(item => !savedEvents.has(JSON.stringify(item)));
      merge(entries.dismissed);
      for (const item of entries.snoozes) { const key = JSON.stringify(item.slice(0,3)); const old = snoozes.get(key); if (!old || item[3] > old[3]) snoozes.set(key,item); }
      // A successful read is not a receipt for earlier failed writes. Keep the
      // degradation warning until all page-only consumptions have been saved.
      if (!pageOnly) persistenceError = null;
      return true;
    } catch (_) { storageError('STORAGE_READ_FAILED'); return false; }
  }
  load();

  function cooling(row) {
    const events = [...snoozes.values()].filter(item => item[0] === row.workspaceId && item[1] === row.id).sort((a,b) => a[3]-b[3] || compare(a[2],b[2]));
    return events.length > 0 && now() < events.at(-1)[3] + Math.min(60, 15 * 2 ** Math.min(2,events.length-1)) * 60000;
  }
  function pending() {
    return [...latest.values()].filter((row) => row.status === 'pending' && isHumanReview(row) && !cooling(row) && !history.has(versionKey(row)) && (!current || idKey(row) !== idKey(current) || (stale && versionKey(row) !== versionKey(current)))).sort(order);
  }
  function publish() {
    const next = { phase, current, token, stale, busy, queue: pending(), persistenceError };
    const nextSignature = JSON.stringify(next);
    if (nextSignature === signature) return;
    signature = nextSignature;
    snapshot = freeze(next);
    for (const listener of [...listeners]) listener();
  }
  function enterNext() {
    if (current || disposed) return;
    current = pending()[0] || null;
    phase = current ? 'entering' : 'idle';
    token = current ? prefix + (++sequence) : null;
    stale = false;
    busy = false;
  }
  function exit(isStale) {
    if (!current) return;
    stale = stale || isStale;
    busy = false;
    if (phase !== 'exiting') { phase = 'exiting'; token = prefix + (++sequence); }
  }
  function reconcile() {
    if (current) {
      const row = latest.get(idKey(current));
      if (!row || row.status !== 'pending' || !isHumanReview(row) || versionKey(row) !== versionKey(current) || history.has(versionKey(current)) || cooling(current)) exit(true);
    } else enterNext();
  }
  function isCurrent(candidate) {
    const operation = operations.get(candidate);
    return !disposed && !!current && !stale && phase !== 'exiting' && (candidate === token || !!operation && operation.displayToken === token);
  }
  function consume(row, snooze = false) {
    // Merge before writing so independent windows do not casually overwrite history.
    // localStorage has no atomic CAS; forwarding storage events remains caller-owned.
    let canWrite = load();
    merge([[row.workspaceId, row.id, row.contentRevision]]);
    if (snooze) { const item=[row.workspaceId,row.id,prefix+eventId()+':'+(++sequence),now()];snoozes.set(JSON.stringify(item.slice(0,3)),item); }
    // Never silently evict a consumed pending version: actual storage quota
    // failure explicitly degrades to page-lifetime suppression below.
    if (canWrite) {
      try {
        if (!storage || typeof storage.setItem !== 'function') throw new Error('No storage');
        storage.setItem(key, JSON.stringify({ format: 2, dismissed: [...history.values()], snoozes: [...snoozes.values()] }));
        persistenceError = null;
      } catch (_) { canWrite = false; storageError('STORAGE_WRITE_FAILED'); }
    }
    return { ok: true, persisted: canWrite, error: persistenceError };
  }
  publish();

  return Object.freeze({
    getSnapshot: () => snapshot,
    tick() { if (disposed) return false; reconcile(); publish(); return true; },
    subscribe(listener) {
      if (disposed || typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    ingest(rows) {
      if (disposed || !Array.isArray(rows)) return false;
      const next = new Map();
      for (const input of rows) {
        const row = normalize(input);
        if (!row) continue;
        const previous = next.get(idKey(row));
        // Stable duplicate resolution independent of feed order. Newest timestamp,
        // then round; conflicting equal revisions favor terminal status.
        if (newer(row, previous)) next.set(idKey(row), row);
      }
      latest = next;
      reconcile();
      publish();
      return true;
    },
    enterComplete(candidate) {
      if (disposed || candidate !== token || phase !== 'entering') return false;
      phase = 'visible';
      publish();
      return true;
    },
    exitComplete(candidate) {
      if (disposed || candidate !== token || phase !== 'exiting') return false;
      current = null;
      enterNext();
      publish();
      return true;
    },
    dismiss(candidate) {
      if (!isCurrent(candidate) || busy) return { ok: false, persisted: false, error: null };
      const result = consume(current, true);
      exit(false);
      publish();
      return result;
    },
    decideStart(candidate) {
      if (!isCurrent(candidate) || busy) return null;
      const operationToken = prefix + 'decision:' + (++sequence);
      operations.set(operationToken, { row: current, displayToken: token });
      busy = true;
      publish();
      return operationToken;
    },
    decideSuccess(candidate, { decision } = {}) {
      const operation = operations.get(candidate);
      if (disposed || !operation) return { ok: false, persisted: false, error: null };
      const active = isCurrent(candidate);
      operations.delete(candidate);
      const latestRow = latest.get(idKey(operation.row));
      if (latestRow && !isHumanReview(latestRow)) return { ok: false, persisted: false, error: null };
      const result = consume(operation.row, decision === 'rejected' && active);
      if (current && versionKey(current) === versionKey(operation.row)) exit(false);
      reconcile();
      publish();
      return result;
    },
    decideFailure(candidate) {
      const operation = operations.get(candidate);
      if (disposed || !operation) return false;
      const active = isCurrent(candidate);
      operations.delete(candidate);
      if (active) busy = false;
      publish();
      return active;
    },
    isCurrent,
    ingestDismissals(raw) {
      if (disposed) return false;
      const ok = load(raw);
      if (ok && load()) {
        try {
          const saved = readHistory(storage.getItem(key));
          const versions = new Set(saved.dismissed.map(item => JSON.stringify(item)));
          const events = new Set(saved.snoozes.map(item => JSON.stringify(item)));
          if ([...history.keys()].some(item => !versions.has(item)) || [...snoozes.values()].some(item => !events.has(JSON.stringify(item)))) {
            storage.setItem(key, JSON.stringify({format:2,dismissed:[...history.values()],snoozes:[...snoozes.values()]}));
            persistenceError = null;
          }
        } catch (_) { storageError('STORAGE_WRITE_FAILED'); }
      }
      reconcile();
      publish();
      return ok;
    },
    destroy() {
      disposed = true;
      listeners.clear();
      operations.clear();
    },
  });
}

module.exports = { createPopupQueue };
