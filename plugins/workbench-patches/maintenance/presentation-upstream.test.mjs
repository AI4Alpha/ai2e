import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
// Explicit isolated patched package root, never installed application bytes.
const root = process.env.PRESENTATION_SOURCE_ROOT;
if (!root) throw new Error('PRESENTATION_SOURCE_ROOT must name isolated patched sources');
const gateway = fs.readFileSync(root + '/dsh-api-gateway/package/lib/index.js', 'utf8');
const remotes = fs.readFileSync(root + '/dsh-api-remotes/package/lib/index.js', 'utf8');
const section = (text, start, end) => { const from = text.indexOf(start); const to = text.indexOf(end, from); assert.ok(from >= 0 && to > from, 'fixed source seam missing'); return text.slice(from, to); };
function harness() {
  const methods = section(gateway, '\tstartRemoteEvent(source)', '\tcloseRemoteEvents(reason)');
  const projectionText = section(gateway, 'function projectRemoteEventRequest(', '/**');
  const projectRemoteEventRequest = vm.runInNewContext('(' + projectionText.trim() + ')', { AbortSignal, Object, Reflect, TypeError, isPlainRecord: x => x !== null && typeof x === 'object', isRemoteJsonValue: x => { try { return !JSON.stringify(x).includes('undefined'); } catch { return false; } } });
  const Gateway = vm.runInNewContext('(class {' + methods + '})', {
    randomUUID, Error, AbortSignal, assertRemoteEventName: () => {}, isRemoteEventAgentId: x => typeof x === 'string',
    projectRemoteEventRequest,
    restoreRemoteEventRejection: x => x,
  });
  const g = new Gateway(); g.pendingRemoteEvents = new Map(); const frames = [];
  const client = { id: 'client', answers: true, deliveries: new Map(), queue: { push: x => frames.push(x) } };
  g.remoteEventClients = new Map([['client', client]]);
  let released = 0, resolved = 0, rejected = [];
  const agent = {}; const abort = new AbortController(); const request = Object.freeze({ agent, signal: abort.signal, toolName: 'tool' });
  const source = { event: 'approval/request', request, context: { agentId: 'agent', subject: agent, value: { effect: () => () => { released++; } } }, resolve: () => { resolved++; }, reject: e => rejected.push(e) };
  return { g, source, frames, client, abort, get released() { return released; }, get resolved() { return resolved; }, rejected };
}
test('actual patched gateway methods close once, reject late replies, preserve original signal and wire', () => {
  const f = harness(); let close; f.source.presentation = { bind: fn => { close = fn; } }; f.g.startRemoteEvent(f.source);
  const wire = f.frames[0]; assert.equal(wire.type, 'waterfall'); assert.deepEqual(Object.keys(wire.request), ['toolName']);
  assert.equal(JSON.stringify(wire).includes('presentation'), false); close(); close();
  assert.equal(f.released, 1); assert.equal(f.g.pendingRemoteEvents.size, 0); assert.equal(f.rejected.length, 1);
  assert.equal(f.rejected[0].code, 'approval/presentation-closed'); assert.equal(f.abort.signal.aborted, false);
  f.g.receiveRemoteEventResult(f.client, { eventId: wire.eventId, outcome: { kind: 'result', value: 'allowed-once' } });
  assert.equal(f.resolved, 0); assert.equal(f.frames.filter(x => x.type === 'cancel').length, 1);
});
test('bind throws or closes synchronously leaves no pending delivery', () => {
  for (const bind of [() => { throw Error('fail'); }, close => close()]) {
    const f = harness(); f.source.presentation = { bind }; f.g.startRemoteEvent(f.source);
    assert.equal(f.g.pendingRemoteEvents.size, 0); assert.equal(f.released, 1); assert.equal(f.frames.length, 0); assert.equal(f.resolved, 0);
  }
});
test('source JS and declarations expose consistent Host-only presentation seam', () => {
  const read = (name, path) => fs.readFileSync(root + '/' + name + '/package/' + path, 'utf8');
  assert.match(read('dsh-api-remotes', 'src/index.ts'), /export function bindApprovalPresentation/);
  assert.match(read('dsh-api-remotes', 'lib/types/index.d.ts'), /export declare function bindApprovalPresentation/);
  assert.match(remotes, /export \{ bindApprovalPresentation,/);
  for (const path of ['src/types.ts', 'lib/types/types.d.ts']) assert.match(read('dsh-api-gateway', path), /readonly presentation\?: \{ readonly bind:/);
  for (const path of ['src/index.ts', 'lib/index.js']) {
    const text = read('dsh-api-gateway', path); assert.match(text, /source.presentation.bind/); assert.match(text, /approval\/presentation-closed/);
  }
  assert.equal(read('dsh-api-gateway', 'src/stream-protocol.ts').includes('closePresentation'), false);
});
test('public service binds through the exact remotes closure used by forwarding', async () => {
  const helper = section(remotes, 'const approvalPresentations', 'import ');
  const body = section(remotes, 'function apply(ctx)', '/** Create the sole');
  const forward = section(remotes, 'function forwardWaterfall(', '/** Reject an allowlisted');
  const api = vm.runInNewContext(helper + '\n' + body + '\n' + forward + '\n({apply,bindApprovalPresentation,forwardWaterfall})', {Promise,WeakMap,Object,Error,TypeError});
  let service, registrations = 0;
  api.apply({provide(name, value) { assert.equal(name, 'approvalPresentation'); registrations++; service = value; }, effect() {}});
  assert.equal(registrations, 1); assert.equal(Object.isFrozen(service), true);
  assert.equal(service.bindApprovalPresentation, api.bindApprovalPresentation);
  const request = Object.freeze({}); let dispatch, closes = 0;
  const off = service.bindApprovalPresentation(request, close => close());
  const result = api.forwardWaterfall({push(value) { dispatch=value; return true; }}, 'approval/request', request, {}, () => {});
  dispatch.presentation.bind(() => {closes++; dispatch.resolve({kind:'result',value:'closed'});});
  assert.equal(await result, 'closed'); assert.equal(closes, 1); off();
});

test('ordinary event retains normal result behavior', () => {
  const f = harness(); f.source.event = 'ordinary/request'; f.g.startRemoteEvent(f.source);
  f.g.receiveRemoteEventResult(f.client, { eventId: f.frames[0].eventId, outcome: { kind: 'result', value: 'ok' } });
  assert.equal(f.resolved, 1); assert.equal(f.rejected.length, 0); assert.equal(f.released, 1);
});
test('actual remotes-to-gateway presentation binding closes original pending without next', async () => {
  const api = vm.runInNewContext(section(remotes, 'const approvalPresentations', 'import ') + '\n' + section(remotes, 'function forwardWaterfall(', '/** Reject an allowlisted') + '\n({bindApprovalPresentation,forwardWaterfall})', { Promise, WeakMap, Object, Error, TypeError });
  const f = harness(); let close, next = 0;
  const unbind = api.bindApprovalPresentation(f.source.request, fn => { close = fn; });
  const result = api.forwardWaterfall({ push: dispatch => { f.g.startRemoteEvent(dispatch); return true; } }, 'approval/request', f.source.request, f.source.context, () => { next++; });
  assert.equal(typeof close, 'function'); close(); unbind();
  await assert.rejects(result, error => error.code === 'approval/presentation-closed');
  assert.equal(next, 0); assert.equal(f.g.pendingRemoteEvents.size, 0); assert.equal(f.abort.signal.aborted, false);
});
test('actual remotes binding rejects duplicates; identity cleanup and close before handle', async () => {
  const helper = section(remotes, 'const approvalPresentations', 'import ');
  const forward = section(remotes, 'function forwardWaterfall(', '/** Reject an allowlisted');
  const api = vm.runInNewContext(helper + '\n' + forward + '\n({bindApprovalPresentation,forwardWaterfall})', { Promise, WeakMap, Object, Error, TypeError });
  const req = Object.freeze({}); let closeCount = 0, dispatch, next = 0;
  const remove = api.bindApprovalPresentation(req, () => {});
  assert.throws(() => api.bindApprovalPresentation(req, () => {}));
  const p = api.forwardWaterfall({ push: x => { dispatch = x; return true; } }, 'approval/request', req, {}, () => { next++; });
  remove(); const newer = api.bindApprovalPresentation(req, () => {}); remove();
  dispatch.presentation.bind(() => { closeCount++; dispatch.reject(Error('closed')); });
  await assert.rejects(p); assert.equal(closeCount, 1); assert.equal(next, 0); newer();
});
