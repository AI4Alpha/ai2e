import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { createPopupQueue } = require('../client/src/popup-queue.js');
const KEY = 'test-owner.popup';
const review = (id = 'a', extra = {}) => ({ workspaceId: 'w', id, round: 1, contentRevision: 'v1', updatedAt: '2026-01-01T00:00:00Z', status: 'pending', title: id, ...extra });
function memory() {
  const data = new Map();
  return { data, writes: 0, getItem(key) { return data.get(key) ?? null; }, setItem(key, value) { this.writes++; data.set(key, value); } };
}
const queue = (storage = memory(), options = {}) => createPopupQueue({ storage, key: KEY, ...options });
const visible = (q) => { assert.equal(q.enterComplete(q.getSnapshot().token), true); return q.getSnapshot().token; };
const exited = (q) => { assert.equal(q.exitComplete(q.getSnapshot().token), true); };

test('dependency-free core has no browser, network, timer or motion requirement', () => {
  const source = readFileSync(new URL('../client/src/popup-queue.js', import.meta.url), 'utf8');
  const module = { exports: {} };
  vm.runInNewContext(source, { module, require(id) { if (id === './risk-view') return require('../client/src/risk-view.js'); throw Error('Unexpected dependency'); }, setTimeout() { throw Error('No timers'); }, matchMedia() { throw Error('UI owns reduced motion'); } });
  const q = module.exports.createPopupQueue({ storage: memory() });
  q.ingest([review()]);
  assert.equal(q.getSnapshot().phase, 'entering');
  visible(q);
  assert.equal(q.getSnapshot().phase, 'visible');
});

test('full feed sorted oldest first with deterministic composite workspace/id ties', () => {
  const rows = [review('b'), review('a', { workspaceId: 'z' }), review('a'), review('old', { updatedAt: '2025-01-01T00:00:00Z' })];
  for (const input of [rows, [...rows].reverse()]) {
    const q = queue(); q.ingest(input);
    assert.equal(q.getSnapshot().current.id, 'old');
    assert.deepEqual(q.getSnapshot().queue.map((r) => [r.workspaceId, r.id]), [['w', 'a'], ['w', 'b'], ['z', 'a']]);
  }
});

test('status, version, round and composite identity required; workspace.id normalizes', () => {
  const q = queue();
  q.ingest([null, {}, review('missing', { status: undefined }), review('future', { status: 'future-status' }), review('approved', { status: 'approved' }), review('revision', { contentRevision: undefined }), review('round', { round: 0 }), review('work', { workspaceId: undefined }), review('nested', { workspaceId: undefined, workspace: { id: 'nested-w', title: 'Workspace' } })]);
  assert.equal(q.getSnapshot().current.id, 'nested');
  assert.equal(q.getSnapshot().current.workspaceId, 'nested-w');
  assert.equal(q.getSnapshot().queue.length, 0);
});

test('React external-store snapshot stable across get and duplicate ingestion', () => {
  const q = queue(); let changes = 0;
  const unsubscribe = q.subscribe(() => changes++);
  q.ingest([review(), review(), review('b')]);
  const s = q.getSnapshot();
  assert.strictEqual(q.getSnapshot(), s);
  q.ingest([review('b'), review(), review()]);
  assert.strictEqual(q.getSnapshot(), s);
  assert.equal(changes, 1);
  unsubscribe(); visible(q);
  assert.equal(changes, 1);
  let remounted = 0; q.subscribe(() => remounted++);
  q.dismiss(s.token);
  assert.equal(remounted, 1);
});

test('display is deeply frozen clone; same-version polling cannot mutate visible content', () => {
  const q = queue();
  const row = review('a', { unknown: { command: '<script>not executed</script>', nested: ['text'] } });
  Object.defineProperty(row, 'exploit', { enumerable: true, get() { throw Error('must not run getter'); } });
  q.ingest([row]);
  const s = q.getSnapshot();
  row.unknown.nested.push('changed'); row.title = 'changed';
  assert.deepEqual(s.current.unknown.nested, ['text']);
  assert.equal(s.current.title, 'a');
  assert.equal(s.current.exploit, undefined);
  assert.ok(Object.isFrozen(s)); assert.ok(Object.isFrozen(s.queue)); assert.ok(Object.isFrozen(s.current.unknown.nested));
  assert.throws(() => { s.current.title = 'mutated'; }, TypeError);
  q.ingest([review('a', { title: 'new same revision', updatedAt: '2026-03-01' })]);
  assert.strictEqual(q.getSnapshot().current, s.current);
  assert.strictEqual(q.getSnapshot(), s);
});

test('entry/exit only complete explicitly and stale completion generations are ignored', () => {
  const q = queue(); q.ingest([review(), review('b')]);
  const entering = q.getSnapshot().token;
  assert.equal(q.exitComplete(entering), false);
  visible(q); q.dismiss(entering);
  const exitToken = q.getSnapshot().token;
  assert.notEqual(exitToken, entering);
  assert.equal(q.getSnapshot().phase, 'exiting');
  assert.equal(q.enterComplete(entering), false);
  assert.equal(q.exitComplete(entering), false);
  assert.equal(q.getSnapshot().current.id, 'a');
  exited(q);
  assert.equal(q.getSnapshot().phase, 'entering');
  assert.equal(q.getSnapshot().current.id, 'b');
  assert.equal(q.exitComplete(exitToken), false);
  visible(q); q.dismiss(q.getSnapshot().token); exited(q);
  assert.equal(q.getSnapshot().phase, 'idle');
  assert.equal(q.getSnapshot().token, null);
});

test('close consumes only workspace/id/version persistently, with no backend decision', () => {
  let time=0; const storage = memory(); const q = queue(storage,{now:()=>time});
  q.ingest([review('a', { secret: 'never store', action: { argv: ['do-not-run'] } })]);
  const result = q.dismiss(q.getSnapshot().token);
  assert.deepEqual(result, { ok: true, persisted: true, error: null });
  const stored = storage.getItem(KEY);
  const saved=JSON.parse(stored);assert.equal(saved.format,2);assert.deepEqual(saved.dismissed,[['w','a','v1']]);assert.equal(saved.snoozes.length,1);assert.equal(saved.snoozes[0][3],0);
  assert.equal(stored.includes('secret'), false);
  const reload = queue(storage,{now:()=>time}); reload.ingest([review(), review('a', { workspaceId: 'another' })]);
  assert.equal(reload.getSnapshot().current.workspaceId, 'another');
  reload.ingest([review('a', { contentRevision: 'v2' })]);
  exited(reload);assert.equal(reload.getSnapshot().current,null);
  time=15*60000;reload.tick();assert.equal(reload.getSnapshot().current.contentRevision, 'v2');
});

test('approve/reject lifecycle only consumes on authoritative success; failure preserves draft version', () => {
  for (const decision of ['approved', 'rejected']) {
    const storage = memory(); const q = queue(storage); q.ingest([review()]); const token = visible(q);
    const draft = { comment: decision + ' user draft' };
    const operation = q.decideStart(token);
    assert.equal(q.isCurrent(operation), true);
    assert.equal(q.getSnapshot().busy, true);
    assert.equal(q.decideStart(token), null);
    assert.equal(q.dismiss(token).ok, false);
    assert.equal(storage.writes, 0);
    const before = q.getSnapshot().current;
    assert.equal(q.decideFailure(operation), true);
    assert.equal(q.isCurrent(token), true);
    assert.strictEqual(q.getSnapshot().current, before);
    assert.equal(draft.comment, decision + ' user draft');
    assert.equal(q.getSnapshot().busy, false);
    assert.equal(q.getSnapshot().phase, 'visible');
    assert.equal(storage.writes, 0);
    const retry = q.decideStart(token);
    assert.notEqual(retry, operation);
    assert.equal(q.decideSuccess(operation).ok, false);
    assert.equal(q.decideSuccess(retry).persisted, true);
    assert.equal(q.getSnapshot().phase, 'exiting');
    assert.equal(q.decideSuccess(retry).ok, false);
    const reload = queue(storage); reload.ingest([review()]);
    assert.equal(reload.getSnapshot().phase, 'idle');
  }
});

test('content update mid-submit exits stale immutable view then enters only newest version', () => {
  const storage = memory(); const q = queue(storage); q.ingest([review()]); const old = visible(q);
  const original = q.getSnapshot().current; const operation = q.decideStart(old);
  q.ingest([review('a', { contentRevision: 'v2', round: 2 })]);
  const exitToken = q.getSnapshot().token;
  assert.equal(q.getSnapshot().phase, 'exiting');
  assert.equal(q.getSnapshot().stale, true);
  assert.strictEqual(q.getSnapshot().current, original);
  assert.equal(q.isCurrent(old), false); assert.equal(q.isCurrent(operation), false);
  assert.equal(q.enterComplete(old), false);
  q.ingest([review('a', { contentRevision: 'v3', round: 3 })]);
  q.ingest([review('a', { contentRevision: 'v4', round: 4 })]);
  assert.equal(q.getSnapshot().token, exitToken);
  assert.deepEqual(q.getSnapshot().queue.map((r) => r.contentRevision), ['v4']);
  exited(q); const next = visible(q);
  assert.equal(q.getSnapshot().current.contentRevision, 'v4');
  assert.equal(q.decideSuccess(operation).ok, true);
  assert.equal(q.getSnapshot().phase, 'visible'); assert.equal(q.isCurrent(next), true);
  assert.deepEqual(JSON.parse(storage.getItem(KEY)).dismissed, [['w', 'a', 'v1']]);
});

test('late success during exit never consumes replacement; stale failure cannot clear newer busy state', () => {
  const q = queue(); q.ingest([review()]); const old = q.decideStart(visible(q));
  q.ingest([review('a', { contentRevision: 'v2' })]);
  assert.equal(q.decideSuccess(old).ok, true); exited(q);
  assert.equal(q.getSnapshot().current.contentRevision, 'v2');
  const next = q.decideStart(visible(q));
  assert.equal(q.decideFailure(old), false);
  assert.equal(q.getSnapshot().busy, true);
  assert.equal(q.decideFailure(next), true);
});

test('multiple updates after close wait for same exit and requeue only newest version', () => {
  let time=0;const q = queue(memory(),{now:()=>time}); q.ingest([review()]); q.dismiss(visible(q)); const exitToken = q.getSnapshot().token;
  for (const version of ['v2', 'v3', 'v4']) q.ingest([review('a', { contentRevision: version })]);
  assert.equal(q.getSnapshot().token, exitToken);
  assert.equal(q.getSnapshot().current.contentRevision, 'v1');
  exited(q);assert.equal(q.getSnapshot().current,null);
  time=15*60000;q.tick();assert.equal(q.getSnapshot().current.contentRevision, 'v4');
  assert.equal(q.getSnapshot().queue.length, 0);
});

test('external terminal/missing row removes queue and forces current exit without persistence', () => {
  for (const status of ['approved', 'rejected', 'executed', 'withdrawn', 'unknown-terminal']) {
    const storage = memory(); const q = queue(storage); q.ingest([review(), review('b'), review('c')]); const old = visible(q);
    q.ingest([review('a', { status }), review('b', { status }), review('c')]);
    assert.equal(q.getSnapshot().phase, 'exiting'); assert.equal(q.getSnapshot().stale, true);
    assert.deepEqual(q.getSnapshot().queue.map((r) => r.id), ['c']);
    assert.equal(q.isCurrent(old), false); assert.equal(storage.writes, 0);
    exited(q); assert.equal(q.getSnapshot().current.id, 'c');
    q.ingest([]); assert.equal(q.getSnapshot().phase, 'exiting'); exited(q);
    assert.equal(q.getSnapshot().phase, 'idle');
  }
});

test('duplicate versions choose newest timestamp/round deterministically; terminal wins equal identity', () => {
  const rows = [review('a', { contentRevision: 'v1', updatedAt: 1 }), review('a', { contentRevision: 'v2', updatedAt: 2 }), review('a', { contentRevision: 'v3', updatedAt: 2, round: 2 })];
  for (const data of [rows, [...rows].reverse()]) { const q = queue(); q.ingest(data); assert.equal(q.getSnapshot().current.contentRevision, 'v3'); }
  for (const data of [[review(), review('a', { status: 'approved' })], [review('a', { status: 'approved' }), review()]]) {
    const q = queue(); q.ingest(data); assert.equal(q.getSnapshot().phase, 'idle');
  }
});

test('storage event forwarding coheres instances and merge-before-write preserves both histories', () => {
  const storage = memory(); const a = queue(storage); const b = queue(storage);
  a.ingest([review(), review('b')]); b.ingest([review(), review('b')]);
  a.dismiss(visible(a));
  assert.equal(b.ingestDismissals(storage.getItem(KEY)), true);
  assert.equal(b.getSnapshot().phase, 'exiting'); exited(b);
  assert.equal(b.getSnapshot().current.id, 'b'); b.dismiss(visible(b));
  assert.deepEqual(JSON.parse(storage.getItem(KEY)).dismissed, [['w', 'a', 'v1'], ['w', 'b', 'v1']]);
  a.ingestDismissals(); exited(a); assert.equal(a.getSnapshot().phase, 'idle');
  b.ingestDismissals(null); // Removal event does not resurrect session-local dismissals.
  exited(b); assert.equal(b.getSnapshot().phase, 'idle');
});

test('read, write, malformed and unavailable storage errors never claim persistent dismissal', () => {
  const variants = [undefined, { getItem() { throw Error('SECRET'); }, setItem() { throw Error('SECRET'); } }, { getItem() { return null; }, setItem() { throw Error('quota SECRET'); } }, { getItem() { return '{bad'; }, setItem() { throw Error('must not overwrite corrupt history'); } }];
  for (const storage of variants) {
    const q = createPopupQueue({ storage, key: KEY }); q.ingest([review()]);
    const result = q.dismiss(visible(q));
    assert.equal(result.ok, true); assert.equal(result.persisted, false);
    assert.ok(result.error.code.startsWith('STORAGE_'));
    assert.equal(JSON.stringify(q.getSnapshot()).includes('SECRET'), false);
    exited(q); q.ingest([review()]); assert.equal(q.getSnapshot().phase, 'idle');
  }
});

test('page fallback persists on later successful write; authoritative success survives write error', () => {
  const storage = memory(); const write = storage.setItem; storage.setItem = () => { throw Error('quota'); };
  const q = queue(storage); q.ingest([review(), review('b')]);
  assert.equal(q.dismiss(visible(q)).persisted, false); exited(q);
  storage.setItem = write;
  assert.equal(q.decideSuccess(q.decideStart(visible(q))).persisted, true);
  const reload = queue(storage); reload.ingest([review(), review('b')]); assert.equal(reload.getSnapshot().phase, 'idle');
  const failed = queue({ getItem() { return null; }, setItem() { throw Error('quota'); } }); failed.ingest([review()]);
  assert.equal(failed.decideSuccess(failed.decideStart(visible(failed))).persisted, false);
  assert.equal(failed.getSnapshot().phase, 'exiting');
});

test('history beyond300 never silently evicts still-pending consumed versions across reload', () => {
  const storage = memory(); const q = queue(storage);
  for (let i = 0; i < 310; i++) {
    q.ingest([review('r' + i)]);
    assert.equal(q.dismiss(q.getSnapshot().token).persisted, true);
    exited(q);
  }
  const history = JSON.parse(storage.getItem(KEY));
  assert.equal(history.dismissed.length, 310);
  assert.deepEqual(history.dismissed[0], ['w', 'r0', 'v1']);
  assert.deepEqual(history.dismissed.at(-1), ['w', 'r309', 'v1']);
  q.ingest([review('r0'), review('r309')]); assert.equal(q.getSnapshot().phase, 'idle');
  const reload = queue(storage); reload.ingest([review('r0'), review('r309')]);
  assert.equal(reload.getSnapshot().phase, 'idle');
});

test('successful read alone never hides a failed-write persistence warning', () => {
  const storage = memory(); storage.setItem = () => { throw Error('quota'); };
  const q = queue(storage); q.ingest([review()]);
  q.dismiss(visible(q));
  assert.equal(q.getSnapshot().persistenceError.code, 'STORAGE_WRITE_FAILED');
  assert.equal(q.ingestDismissals(), true);
  assert.equal(q.getSnapshot().persistenceError.code, 'STORAGE_WRITE_FAILED');
  q.ingestDismissals(JSON.stringify({ format: 1, dismissed: [['w', 'a', 'v1']] }));
  assert.equal(q.getSnapshot().persistenceError.code, 'STORAGE_WRITE_FAILED', 'unsaved snooze still requires persistence');
});

test('queued version updates replace rather than duplicate; injected storage key isolates owners', () => {
  const storage = memory(); const q = queue(storage); q.ingest([review(), review('b')]); visible(q);
  q.ingest([review(), review('b', { contentRevision: 'v3', round: 3 })]);
  assert.deepEqual(q.getSnapshot().queue.map((r) => r.contentRevision), ['v3']);
  q.dismiss(q.getSnapshot().token); exited(q);
  assert.equal(q.getSnapshot().current.contentRevision, 'v3');
  const other = queue(storage, { key: 'another-owner' }); other.ingest([review()]);
  assert.equal(other.getSnapshot().current.id, 'a');
});

test('destroy/unmount invalidates pending animation, submit callbacks and subscribers', () => {
  const storage = memory(); const q = queue(storage); let calls = 0; q.subscribe(() => calls++);
  q.ingest([review()]); const token = visible(q); const operation = q.decideStart(token);
  const before = q.getSnapshot(); const count = calls; q.destroy(); q.destroy();
  assert.equal(q.isCurrent(token), false); assert.equal(q.isCurrent(operation), false);
  assert.equal(q.enterComplete(token), false); assert.equal(q.exitComplete(token), false);
  assert.equal(q.decideSuccess(operation).ok, false); assert.equal(q.decideFailure(operation), false);
  assert.equal(q.dismiss(token).ok, false); assert.equal(q.ingest([review('b')]), false); assert.equal(q.ingestDismissals(), false);
  assert.strictEqual(q.getSnapshot(), before); assert.equal(storage.writes, 0); assert.equal(calls, count);
});

test('opaque tokens from a different instance and invalid inputs cannot mutate state', () => {
  const a = queue(); const b = queue(); a.ingest([review()]); b.ingest([review()]); const initial = b.getSnapshot();
  assert.notEqual(a.getSnapshot().token, initial.token);
  assert.equal(b.enterComplete(a.getSnapshot().token), false);
  assert.equal(b.dismiss(a.getSnapshot().token).ok, false);
  assert.equal(b.decideStart(a.getSnapshot().token), null);
  assert.equal(b.decideSuccess(initial.token).ok, false);
  assert.equal(b.ingest(null), false); assert.strictEqual(b.getSnapshot(), initial);
});
