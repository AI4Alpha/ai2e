// Read-request hook, inlined by plugin builds. No runtime imports.
// useLoad(load, deps, { cache: key }) returns status/value/error/reload plus:
// refreshing: a background request is pending with visible data; stale: the cache
// snapshot exceeds its TTL; updatedAt: snapshot.at (or successful uncached read time),
// null without data. Freshness is evaluated on render, not by an expiry timer.
// Cached/silent failures retain data with status ready AND expose error. A plain
// uncached reload retains the original loading/error behavior. reload returns outcome.
// Silent reload reuses this hook's pending request unless force is true.
// Only the latest-started request for a shared cache object/key may write; an
// unmounted/superseded request never writes, even if the newer request fails.
// Separate cache objects/tabs/bundles are independent; no transport cancellation.
export const LOAD_TIMEOUT_MS = 30000;

const loadCaches = new WeakMap();

export function createWbLoad(React, { cache, signature = JSON.stringify, timeoutMs = LOAD_TIMEOUT_MS }) {
  const { useCallback, useEffect, useRef, useState } = React;
  if (!loadCaches.has(cache)) loadCaches.set(cache, new Map());
  const keys = loadCaches.get(cache);
  const entryFor = (key) => {
    if (!keys.has(key)) keys.set(key, { latest: null, outcome: null, active: 0, listeners: new Set() });
    return keys.get(key);
  };
  const release = (key, entry) => {
    if (!entry.active && !entry.listeners.size && keys.get(key) === entry) keys.delete(key);
  };
  const unknown = { code: 'UNKNOWN', message: '' };
  return function useLoad(load, deps, options) {
    const cacheKey = options && options.cache ? options.cache : null;
    const snapshot = cacheKey ? cache.read(cacheKey) : null;
    const [state, setState] = useState(() => ({ status: snapshot ? 'ready' : 'loading', value: undefined, error: null, pending: false, updatedAt: null }));
    const [, rerender] = useState(0);
    const seq = useRef(0);
    const pending = useRef(null);
    const mounted = useRef(false);
    useEffect(() => {
      if (!cacheKey) return undefined;
      const entry = entryFor(cacheKey);
      const changed = () => rerender((n) => n + 1);
      entry.listeners.add(changed);
      const unsubscribe = cache.subscribe(cacheKey, changed);
      return () => { unsubscribe(); entry.listeners.delete(changed); release(cacheKey, entry); };
    }, [cacheKey]);
    const run = useCallback((runOptions) => {
      if (!mounted.current) return Promise.resolve(undefined);
      const silent = Boolean(runOptions && runOptions.silent === true);
      if (silent && !(runOptions && runOptions.force === true) && pending.current) return pending.current.promise;
      const current = ++seq.current;
      const entry = cacheKey ? entryFor(cacheKey) : null;
      const token = {};
      if (entry) {
        token.pending = true;
        entry.latest = token; entry.active += 1;
        for (const changed of entry.listeners) changed();
      }
      const hasSnapshot = Boolean(cacheKey && cache.read(cacheKey));
      setState((s) => ({ ...s, status: !silent && !hasSnapshot ? 'loading' : s.status, error: null, pending: true }));
      let timer;
      const limit = new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false, error: { code: 'TIMEOUT', message: '' } }), timeoutMs); });
      const request = Promise.resolve().then(load).catch((error) => ({ ok: false, error: { code: (error && error.code) || 'TRANSPORT', message: (error && error.message) || '' } }));
      const promise = Promise.race([request, limit]).then((outcome) => {
        clearTimeout(timer);
        if (entry) { entry.active -= 1; release(cacheKey, entry); }
        if (pending.current && pending.current.seq === current) pending.current = null;
        if (current !== seq.current || !mounted.current) return outcome;
        if (entry && entry.latest !== token) {
          setState((s) => ({ ...s, pending: false }));
          return outcome;
        }
        if (entry) {
          token.pending = false;
          entry.outcome = outcome && outcome.ok ? outcome : { ok: false, error: (outcome && outcome.error) || unknown };
          for (const changed of entry.listeners) changed();
        }
        if (outcome && outcome.ok) {
          if (cacheKey) {
            cache.write(cacheKey, outcome.value);
            // local-cache deliberately skips notifications for equal values, but
            // those writes still update freshness for every mounted hook.
            for (const changed of entry.listeners) changed();
          }
          setState((s) => ({ status: 'ready', value: cacheKey ? undefined : signature(s.value) === signature(outcome.value) ? s.value : outcome.value, error: null, pending: false, updatedAt: cacheKey ? null : Date.now() }));
        } else {
          const error = (outcome && outcome.error) || unknown;
          setState((s) => ((cacheKey && cache.read(cacheKey)) || (silent && s.status === 'ready')
            ? { ...s, error, pending: false }
            : { status: 'error', value: undefined, error, pending: false, updatedAt: null }));
        }
        return outcome;
      });
      pending.current = { seq: current, promise, entry, token };
      return promise;
    }, [cacheKey, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
      mounted.current = true;
      run();
      return () => {
        mounted.current = false; seq.current += 1;
        const request = pending.current;
        if (request && request.entry && request.entry.latest === request.token) {
          request.token.pending = false;
          for (const changed of request.entry.listeners) changed();
        }
        pending.current = null;
      };
    }, [run]);
    const shared = cacheKey ? keys.get(cacheKey) : null;
    const sharedPending = Boolean(shared && shared.latest && shared.latest.pending);
    const sharedError = shared && !sharedPending && shared.outcome && !shared.outcome.ok ? shared.outcome.error : null;
    const hasData = cacheKey ? Boolean(snapshot) : state.status === 'ready';
    return {
      status: hasData ? 'ready' : shared ? sharedError ? 'error' : 'loading' : state.status,
      value: cacheKey ? snapshot ? snapshot.value : undefined : state.value,
      error: shared ? sharedError : state.error,
      refreshing: Boolean((shared ? sharedPending : state.pending) && hasData),
      stale: Boolean(snapshot && snapshot.stale),
      updatedAt: cacheKey ? snapshot ? snapshot.at : null : state.updatedAt,
      reload: run,
    };
  };
}
