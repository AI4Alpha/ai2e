import test from 'node:test';
import assert from 'node:assert/strict';
import { ApprovalChannels } from '../maintenance/approval-channel.mjs';
function setup(overrides = {}, settings = {}) {
  let now = 0, timeout, cap, closes = 0;
  const events = [], abort = new AbortController();
  const request = Object.freeze({ agent: Object.freeze({ id: 'agent' }), signal: abort.signal, toolName: 'test' });
  const channels = new ApprovalChannels({ clock: () => now, schedule: fn => { timeout = fn; return 1; }, cancel: () => {}, ...settings });
  const registration = channels.registerExternalAnswerer({ matches: () => true, open: (req, capability) => { assert.equal(req, request); cap = capability; } });
  const options = { askedID: 'asked', owner: registration.owner, expiresAt: 100, valid: () => true, verify: input => input.proof === true, commit: event => { events.push(event); return event; }, closePresentation: () => { closes++; }, ...overrides };
  const run = channels.request(request, options);
  return { channels, registration, request, abort, options, run, events, get cap() { return cap ?? run.capability; }, get closes() { return closes; }, expire: () => { now = 100; timeout(); } };
}
const approve = { outcome: 'allowed-once', proof: true };
for (const kind of ['undefined', 'wrong-id', 'wrong-outcome']) test('invalid audit receipt ' + kind + ' fails closed without retry or falsifying log', async () => {
  const log = []; const f = setup({ commit: event => {
    const written = kind === 'wrong-id' ? { ...event, askedID: 'different' } : kind === 'wrong-outcome' ? { ...event, outcome: 'rejected' } : event;
    log.push(written); return kind === 'undefined' ? undefined : written;
  } });
  const receipt = f.cap.settle(approve); assert.equal(receipt.accepted, false); assert.equal(receipt.reason, 'audit-contract-violation');
  assert.equal(await f.run.outcome, 'unavailable'); assert.equal(f.cap.settle(approve).accepted, false); assert.equal(log.length, 1);
  if (kind === 'wrong-outcome') { assert.equal(log[0].outcome, 'rejected'); assert.deepEqual(receipt.observedAudit, { askedIDMatches: true, outcome: 'rejected' }); }
});
test('owner token is opaque; unregister removes owner; bounded tombstones never permit ID reuse', async () => {
  const f = setup({}, { maxEntries: 1 }); assert.equal(Object.isFrozen(f.registration.owner), true); assert.deepEqual(Object.keys(f.registration.owner), []);
  f.cap.settle(approve); await f.run.outcome; assert.deepEqual(f.channels.counts, { entries: 1, owners: 1 });
  assert.throws(() => f.channels.request(f.request, { ...f.options, askedID: 'next' }), /capacity/);
  assert.throws(() => f.channels.request(f.request, f.options), /duplicate/);
  f.registration.unregister(); assert.deepEqual(f.channels.counts, { entries: 1, owners: 0 });
  f.channels.dispose(); assert.deepEqual(f.channels.counts, { entries: 0, owners: 0 });
  assert.throws(() => f.channels.request(f.request, f.options), /inactive/);
});
test('close timeout is bounded and late close success cannot flip failure receipt', async () => {
  const gate = Promise.withResolvers(); const f = setup({ closePresentation: () => gate.promise }, { closeTimeoutMs: 5 });
  assert.equal(f.cap.settle(approve).accepted, true); assert.equal(await f.run.outcome, 'allowed-once');
  const result = await f.cap.presentation; assert.deepEqual(result, { closed: false, reason: 'close-timeout' });
  gate.resolve(); await Promise.resolve(); assert.equal(await f.cap.presentation, result);
});
test('bounds reject invalid limits and postcommit dispose fully releases retained entries', async () => {
  for (const maxEntries of [0, 1.5, 100001]) assert.throws(() => new ApprovalChannels({ maxEntries }), /bounds/);
  for (const closeTimeoutMs of [0, Infinity, 60001]) assert.throws(() => new ApprovalChannels({ closeTimeoutMs }), /bounds/);
  let f; f = setup({ commit: event => { f.channels.dispose(); return event; } });
  assert.equal(f.cap.settle(approve).accepted, true); assert.equal(await f.run.outcome, 'allowed-once'); assert.deepEqual(f.channels.counts, { entries: 0, owners: 0 });
});
test('borrowed identity stays intact; invalid first does not claim CAS; exactly one audit precedes receipt', async () => {
  const f = setup(); assert.equal(f.cap.settle({ ...approve, proof: false }).accepted, false);
  assert.equal(f.events.length, 0); const receipt = f.cap.settle(approve);
  assert.equal(receipt.accepted, true); assert.equal(f.events.length, 1); assert.equal(await f.run.outcome, 'allowed-once');
  assert.equal(f.request.signal, f.abort.signal); assert.equal(f.abort.signal.aborted, false); assert.equal(f.closes, 1);
  assert.equal(f.cap.settle({ outcome: 'rejected', proof: true }).accepted, false); assert.equal(f.events.length, 1);
  assert.throws(() => f.channels.request(f.request, f.options), /duplicate/);
  assert.equal(Object.hasOwn(f.request, 'settle'), false); assert.equal(Object.hasOwn(f.events[0], 'capability'), false);
});
for (const cause of ['abort', 'expiry', 'unregister', 'dispose', 'invalidate']) test(cause + ' terminates failclosed and rejects late reply', async () => {
  const f = setup();
  if (cause === 'abort') f.abort.abort();
  if (cause === 'expiry') f.expire();
  if (cause === 'unregister') f.registration.unregister();
  if (cause === 'dispose') f.channels.dispose();
  if (cause === 'invalidate') f.cap.invalidate();
  assert.notEqual(await f.run.outcome, 'allowed-once'); assert.equal(f.cap.settle(approve).accepted, false);
  assert.equal(f.events.length, 1); assert.equal(f.closes, 1);
});
for (const commit of [() => { throw Error('failure'); }, () => Promise.reject(Error('async failure'))]) test('failed or async commit never grants or retries', async () => {
  let count = 0; const f = setup({ commit: event => { count++; return commit(event); } });
  assert.equal(f.cap.settle(approve).accepted, false); assert.equal(await f.run.outcome, 'unavailable');
  assert.equal(f.cap.settle(approve).accepted, false); assert.equal(count, 1); await Promise.resolve();
});
test('committing CAS contains reentry; postcommit dispose cannot rewrite audit', async () => {
  let f; f = setup({ commit: event => {
    assert.equal(f.cap.settle({ outcome: 'rejected', proof: true }).state, 'committing');
    f.channels.dispose(); f.events.push(event); return event;
  } });
  assert.equal(f.cap.settle(approve).accepted, true); assert.equal(await f.run.outcome, 'allowed-once'); assert.equal(f.events[0].outcome, 'allowed-once');
});
test('close failure is independent from committed audit and is not retried', async () => {
  let count = 0; const f = setup({ closePresentation: () => { count++; throw Error('close failure'); } });
  assert.equal(f.cap.settle(approve).accepted, true); assert.equal(await f.run.outcome, 'allowed-once');
  assert.deepEqual(await f.cap.presentation, { closed: false, reason: 'close-failed' }); f.cap.invalidate(); assert.equal(count, 1);
});
test('strict valid and verifier do not trust authority strings', async () => {
  const f = setup({ valid: () => false }); assert.equal(await f.run.outcome, 'unavailable');
  const g = setup(); assert.equal(g.cap.settle({ outcome: 'allowed-once', authority: 'linear-owner' }).accepted, false);
  g.channels.dispose(); await g.run.outcome;
});
test('commit and close capabilities are explicit and registration is required', () => {
  const f = setup(); assert.throws(() => f.channels.request(f.request, { ...f.options, askedID: 'other', commit: undefined }), /explicit/);
  assert.throws(() => f.channels.request(f.request, { ...f.options, askedID: 'other', owner: { active: true } }), /inactive/); f.channels.dispose();
});
