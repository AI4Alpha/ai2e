/** Host-only arbitration primitive. Not an installed DSH integration or authentication provider. */
export class ApprovalChannels {
  #entries = new Map();
  #disposed = false;
  #owners = new Map();
  constructor({ clock = Date.now, schedule = setTimeout, cancel = clearTimeout, maxEntries = 1024, closeTimeoutMs = 1000 } = {}) {
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 100000 || !Number.isSafeInteger(closeTimeoutMs) || closeTimeoutMs < 1 || closeTimeoutMs > 60000) throw new TypeError('positive bounds required');
    Object.defineProperties(this, { maxEntries: { value: maxEntries }, closeTimeoutMs: { value: closeTimeoutMs } });
    this.clock = clock; this.schedule = schedule; this.cancel = cancel;
  }
  registerExternalAnswerer({ matches, open }) {
    if (this.#disposed) throw new Error('channels disposed');
    if (this.#owners.size >= this.maxEntries) throw new Error('owner capacity exhausted');
    if (typeof matches !== 'function' || typeof open !== 'function') throw new TypeError('callbacks required');
    const owner = { active: true, matches, open, pending: new Set() };
    const token = Object.freeze({});
    this.#owners.set(token, owner);
    return Object.freeze({
      owner: token,
      unregister: () => {
        if (!owner.active) return;
        owner.active = false;
        this.#owners.delete(token);
        for (const stop of [...owner.pending]) stop();
      },
    });
  }
  /**
   * verify is trusted in-process verification, never a caller-supplied authority string.
   * commit must synchronously return { askedID, outcome } from its accepted log event.
   * An invalid receipt is an adapter contract violation: the log may already contain
   * an event, but no grant is released, no retry is made, and no log rewrite is claimed.
   * Terminal IDs retain bounded tombstones until dispose; capacity exhaustion fails closed.
   */
  request(request, { askedID, owner, expiresAt, valid, verify, commit, closePresentation }) {
    if (typeof askedID !== 'string' || !askedID || !Number.isFinite(expiresAt)) throw new TypeError('binding required');
    for (const fn of [valid, verify, commit, closePresentation]) if (typeof fn !== 'function') throw new TypeError('explicit callbacks required');
    if (this.#entries.has(askedID)) throw new Error('duplicate askedID');
    owner = this.#owners.get(owner);
    if (this.#disposed || !owner?.active) throw new Error('inactive owner');
    if (this.#entries.size >= this.maxEntries) throw new Error('askedID capacity exhausted');
    const completion = Promise.withResolvers();
    const closed = Promise.withResolvers();
    const presentation = Promise.withResolvers();
    const entry = { state: 'pending', terminal: null };
    this.#entries.set(askedID, entry);
    let timer, presentationClosed = false;
    const close = () => {
      if (presentationClosed) return;
      presentationClosed = true;
      let settled = false;
      const report = result => { if (settled) return; settled = true; clearTimeout(deadline); presentation.resolve(Object.freeze(result)); };
      const deadline = setTimeout(() => report({ closed: false, reason: 'close-timeout' }), this.closeTimeoutMs);
      try {
        Promise.resolve(closePresentation()).then(
          () => report({ closed: true }),
          () => report({ closed: false, reason: 'close-failed' }),
        );
      } catch { report({ closed: false, reason: 'close-failed' }); }
    };
    const current = () => {
      try { return !this.#disposed && owner.active && valid(request) === true; } catch { return false; }
    };
    const finish = (outcome, reason, evidence) => {
      if (entry.state !== 'pending') return { accepted: false, state: entry.state };
      if (request.signal?.aborted) { outcome = 'cancelled'; reason = 'abort'; }
      else if (this.clock() >= expiresAt) { outcome = 'cancelled'; reason = 'expired'; }
      else if (!current()) { outcome = 'unavailable'; reason = 'invalidated'; }
      // A trusted validator may synchronously reenter; never overwrite its winner.
      if (entry.state !== 'pending') return { accepted: false, state: entry.state };
      entry.state = 'committing';
      let committed = false, observedAudit;
      try {
        const event = commit(Object.freeze({ askedID, outcome, reason, evidence }));
        if (event && typeof event.then === 'function') { Promise.resolve(event).catch(() => {}); throw new Error('synchronous commit required'); }
        if (!event || event.askedID !== askedID || event.outcome !== outcome) {
          if (event && ['allowed-once', 'rejected', 'cancelled', 'unavailable'].includes(event.outcome)) observedAudit = Object.freeze({ askedIDMatches: event.askedID === askedID, outcome: event.outcome });
          outcome = 'unavailable'; reason = 'audit-contract-violation';
        } else committed = true;
      } catch { outcome = 'unavailable'; reason = 'audit-commit-failed'; }
      // The synchronous commit is the linearization point. Postcommit invalidation cannot rewrite it.
      entry.state = 'terminal';
      delete entry.invalidate;
      entry.terminal = Object.freeze({ accepted: committed, committed, askedID, outcome, reason, ...(observedAudit ? { observedAudit } : {}) });
      if (!this.#disposed) this.#entries.set(askedID, Object.freeze({ state: 'terminal' }));
      this.cancel(timer); request.signal?.removeEventListener('abort', abort); owner.pending.delete(unload);
      closed.resolve(entry.terminal); completion.resolve(outcome); close();
      return entry.terminal;
    };
    const abort = () => finish('cancelled', 'abort');
    const unload = () => finish('unavailable', 'unregistered');
    const capability = Object.freeze({
      askedID,
      closed: closed.promise,
      presentation: presentation.promise,
      settle: input => {
        if (entry.state !== 'pending') return { accepted: false, state: entry.state };
        if (!input || !['allowed-once', 'rejected'].includes(input.outcome)) return { accepted: false, reason: 'invalid-decision' };
        let verified = false;
        try { verified = verify(input, request) === true; } catch { /* invalid evidence does not claim CAS */ }
        if (!verified) return { accepted: false, reason: 'unverified' };
        const receipt = finish(input.outcome, 'decision', input.evidence);
        return receipt.outcome === input.outcome ? receipt : { ...receipt, accepted: false };
      },
      invalidate: () => finish('unavailable', 'invalidated'),
    });
    entry.invalidate = capability.invalidate;
    owner.pending.add(unload); request.signal?.addEventListener('abort', abort, { once: true });
    timer = this.schedule(() => finish('cancelled', 'expired'), Math.max(0, expiresAt - this.clock()));
    if (request.signal?.aborted || !current() || this.clock() >= expiresAt) finish('unavailable', 'invalidated');
    else {
      try {
        if (owner.matches(request) !== true) finish('unavailable', 'owner-mismatch');
        else Promise.resolve(owner.open(request, capability)).catch(() => finish('unavailable', 'open-failed'));
      } catch { finish('unavailable', 'open-failed'); }
    }
    return Object.freeze({ outcome: completion.promise, capability });
  }
  /** Bounded non-sensitive lifecycle diagnostics. */
  get counts() { return Object.freeze({ entries: this.#entries.size, owners: this.#owners.size }); }
  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    // Pending invalidation closures are retained only for live requests.
    for (const entry of this.#entries.values()) entry.invalidate?.();
    this.#entries.clear(); this.#owners.clear();
  }
}
