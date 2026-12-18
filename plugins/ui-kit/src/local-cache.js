// Shared local cache for Workbench plugin pages (A4A-2252). ES module without imports: a plugin build inlines it
// (a require of ui-kit/src/local-cache.js, or the build's MODULE marker for ui-kit/src/local-cache.js).
// Contract: a page only READS a snapshot and SUBSCRIBES to changes; the background refresh is the only writer.
// Entries live in memory and in localStorage under wb-cache:<namespace>:v<version>:<key>. Anything that goes wrong
// (no storage, corrupt entry, quota, oversize, unserializable value) degrades to memory or to "no snapshot"; it never throws.
// A snapshot older than ttlMs is returned with stale: true (still shown); older than expireMs it is dropped.
// Do not cache sensitive fields: pass sanitize(key, value) to drop anything that must not be kept in the browser.
const PREFIX = 'wb-cache';

export function createLocalCache(options = {}) {
  const namespace = String(options.namespace || 'default');
  const version = Number.isInteger(options.version) ? options.version : 1;
  const maxBytes = Number.isFinite(options.maxBytes) ? options.maxBytes : 400000;
  const ttlMs = Number.isFinite(options.ttlMs) ? options.ttlMs : 60000;
  const expireMs = Number.isFinite(options.expireMs) ? options.expireMs : 7 * 24 * 3600 * 1000;
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const sanitize = typeof options.sanitize === 'function' ? options.sanitize : null;
  const memory = new Map();
  const listeners = new Map();
  const base = PREFIX + ':' + namespace + ':v' + version + ':';
  let watching = false;

  const storage = () => {
    if (options.storage !== undefined) return options.storage;
    try { return globalThis.localStorage || null; } catch (_error) { return null; }
  };
  const notify = (key) => {
    const set = listeners.get(key);
    if (!set) return;
    for (const fn of [...set]) { try { fn(); } catch (_error) { /* a subscriber must not break the writer */ } }
  };
  const load = (key) => {
    if (memory.has(key)) return memory.get(key);
    const store = storage();
    if (!store) return null;
    try {
      const raw = store.getItem(base + key);
      if (!raw) return null;
      const entry = JSON.parse(raw);
      if (!entry || entry.v !== version || !Number.isFinite(entry.at) || !('value' in entry)) { store.removeItem(base + key); return null; }
      entry.sig = JSON.stringify(entry.value);
      memory.set(key, entry);
      return entry;
    } catch (_error) { return null; }
  };
  const watch = () => {
    if (watching || typeof globalThis.addEventListener !== 'function') return;
    watching = true;
    // Another tab wrote this key: drop the memory copy so the next read sees it, and tell our subscribers.
    globalThis.addEventListener('storage', (event) => {
      if (!event || typeof event.key !== 'string' || !event.key.startsWith(base)) return;
      const key = event.key.slice(base.length);
      memory.delete(key);
      notify(key);
    });
  };

  function remove(key) {
    memory.delete(key);
    const store = storage();
    if (store) { try { store.removeItem(base + key); } catch (_error) { /* ignore */ } }
    notify(key);
  }
  function read(key) {
    const entry = load(key);
    if (!entry) return null;
    const age = now() - entry.at;
    if (age > expireMs) { remove(key); return null; }
    return { value: entry.value, at: entry.at, stale: age > ttlMs };
  }
  function write(key, value) {
    let kept;
    let sig;
    try { kept = sanitize ? sanitize(key, value) : value; sig = JSON.stringify(kept); } catch (_error) { return { ok: false, persisted: false, reason: 'unserializable' }; }
    if (sig === undefined) return { ok: false, persisted: false, reason: 'unserializable' };
    const previous = memory.get(key);
    const entry = { v: version, at: now(), value: JSON.parse(sig), sig };
    memory.set(key, entry);
    let persisted = false;
    let reason;
    const store = storage();
    if (!store) reason = 'no-storage';
    else if (sig.length > maxBytes) { reason = 'oversize'; try { store.removeItem(base + key); } catch (_error) { /* ignore */ } }
    else {
      try { store.setItem(base + key, JSON.stringify({ v: version, at: entry.at, value: entry.value })); persisted = true; } catch (_error) { reason = 'write-failed'; }
    }
    if (!previous || previous.sig !== sig) notify(key);
    return { ok: true, persisted, ...(reason ? { reason } : {}) };
  }
  function subscribe(key, fn) {
    watch();
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key).add(fn);
    return () => { const set = listeners.get(key); if (set) { set.delete(fn); if (!set.size) listeners.delete(key); } };
  }
  function clear() {
    const keys = new Set(memory.keys());
    const store = storage();
    if (store) {
      try { for (let i = store.length - 1; i >= 0; i--) { const name = store.key(i); if (name && name.startsWith(base)) keys.add(name.slice(base.length)); } } catch (_error) { /* ignore */ }
    }
    for (const key of keys) remove(key);
  }
  return { read, write, remove, subscribe, clear, namespace, version };
}
