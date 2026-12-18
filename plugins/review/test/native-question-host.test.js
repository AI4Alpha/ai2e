import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { NativeQuestionBoard } from '../lib/native-question.js'
import { attachNativeQuestions } from '../lib/host/native-question-host.js'

const OWNER = { kind: 'user', via: 'remote', principal: 'owner' }
const batch = () => [{ id: 'q', question: 'Select a region', options: [{ label: 'East' }, { label: 'West' }] }]
const answer = [{ id: 'q', selected: ['East'] }]
function fixture(options = {}) {
  const board = new NativeQuestionBoard(); let listener, nextCalls = 0, live, ready = true, removes = 0
  const agent = { id: 'agent-1', session: { id: 'session-1', header: { workspaceId: 'workspace-1' } } }; live = agent
  const ctx = { agents: { get: () => live }, on(event, callback, opts) { assert.equal(event, 'user-questions/request'); assert.equal(opts.prepend, true); listener = callback; return () => { removes++ } } }
  const dispose = attachNativeQuestions(ctx, { questions: board, isReady: () => ready, ...options })
  const abort = new AbortController()
  const request = { questions: batch(), agent, signal: abort.signal }
  return { board, ctx, agent, abort, request, dispose, setReady(value) { ready = value }, stale() { live = {} }, start(extra = {}, next = () => 'native-result') { return listener({ ...request, ...extra }, () => { nextCalls++; return next() }) }, nextCalls: () => nextCalls, removes: () => removes }
}
const args = record => ({ id: record.id, workspaceId: record.workspaceId, sessionId: record.sessionId, expectedRevision: record.contentRevision, answers: answer })

test('single-owner prepend intercepts only the original blocking call and creates no native modal', async () => {
  const f = fixture(); const original = JSON.stringify(f.request.questions)
  const result = f.start(); const pending = f.board.list()[0]
  assert.match(pending.requestId, /^[a-z0-9]{16}$/); assert.equal(f.nextCalls(), 0)
  assert.equal((await f.board.answer(OWNER, args(pending))).state, 'answered')
  assert.deepEqual(await result, { answers: answer }); assert.equal(f.nextCalls(), 0)
  assert.equal(JSON.stringify(f.request.questions), original); assert.equal(f.abort.signal.aborted, false)
  await assert.rejects(f.board.answer(OWNER, args(pending)), { code: 'CONFLICT' })
  f.dispose(); assert.equal(f.removes(), 1)
})

test('unsupported wait/intent, malformed batch, missing scope/agent and unready state fall through exactly once', () => {
  for (const extra of [{ wait: { callId: 'call', timed: true } }, { wait: { callId: 'call', timed: false } }, { wait: null }, { questions: [{ ...batch()[0], intent: { type: 'permission' } }] }, { questions: [] }, { agent: undefined }, { agent: { id: 'fake', session: { id: 'fake' } } }]) {
    const f = fixture(); assert.equal(f.start(extra), 'native-result'); assert.equal(f.nextCalls(), 1); assert.equal(f.board.list().length, 0); f.dispose()
  }
  const f = fixture(); f.setReady(false); assert.equal(f.start(), 'native-result'); assert.equal(f.nextCalls(), 1); f.dispose()
  const g = fixture(); delete g.agent.session.header.workspaceId; assert.equal(g.start(), 'native-result'); assert.equal(g.nextCalls(), 1); g.dispose()
})

test('native fallback errors propagate without invoking next twice', () => {
  const f = fixture(); f.setReady(false)
  assert.throws(() => f.start({}, () => { throw Error('native-error') }), /native-error/)
  assert.equal(f.nextCalls(), 1); f.dispose()
})

test('even synchronous open failure is fail-closed after responder exposure', async () => {
  const f = fixture(); f.board.open = () => { throw Error('closed') }
  await assert.rejects(f.start(), { name: 'UserQuestionError', code: 'ASK_ABORTED' }); assert.equal(f.nextCalls(), 0); f.dispose()
})

test('async or failed opening after responder exposure cannot create a second native owner', async () => {
  for (const kind of ['async', 'throw-after-open', 'respond-during-open']) {
    const f = fixture(); const open = f.board.open.bind(f.board)
    f.board.open = (input, controls) => {
      if (kind === 'respond-during-open') { controls.respond({ answers: answer }); throw Error('failed') }
      const record = open(input, controls)
      if (kind === 'throw-after-open') throw Error('failed')
      return Promise.resolve(record)
    }
    await assert.rejects(f.start(), { name: 'UserQuestionError', code: 'ASK_ABORTED' })
    assert.equal(f.nextCalls(), 0)
    for (const record of f.board.list()) assert.equal(record.state, 'cancelled')
    f.dispose()
  }
})

test('abort before admission, pending cancellation, timeout and adapter/board disposal reject with rc4 wire error', async () => {
  for (const kind of ['already-aborted', 'abort', 'timeout', 'dispose', 'board-dispose']) {
    const f = fixture({ timeoutMs: 10 })
    if (kind === 'already-aborted') f.abort.abort()
    const result = f.start(); const rejection = assert.rejects(result, { name: 'UserQuestionError', code: 'ASK_ABORTED' })
    if (kind === 'abort') f.abort.abort()
    if (kind === 'dispose') f.dispose()
    if (kind === 'board-dispose') f.board.dispose()
    if (kind === 'timeout') await delay(20)
    await rejection
    assert.equal(f.nextCalls(), 0)
    if (kind !== 'already-aborted') {
      const record = f.board.list()[0]; assert.equal(record.state, kind === 'timeout' ? 'expired' : 'cancelled')
      await assert.rejects(f.board.answer(OWNER, args(record)), { code: 'CONFLICT' })
    }
    f.dispose()
  }
})

test('live generation, session, scope and readiness are rebound at answer commit', async () => {
  for (const kind of ['agent', 'agent-id', 'session', 'session-id', 'scope', 'ready']) {
    const f = fixture(); const result = f.start(); const rejection = assert.rejects(result, { code: 'ASK_ABORTED' }); const record = f.board.list()[0]
    if (kind === 'agent') f.stale()
    if (kind === 'agent-id') f.agent.id = 'changed'
    if (kind === 'session') f.agent.session = { ...f.agent.session }
    if (kind === 'session-id') f.agent.session.id = 'changed'
    if (kind === 'scope') f.agent.session.header.workspaceId = 'other'
    if (kind === 'ready') f.setReady(false)
    const done = await f.board.answer(OWNER, args(record))
    assert.equal(done.state, 'cancelled'); await rejection; assert.equal(f.nextCalls(), 0); f.dispose()
  }
})

test('registry scope supports sessions without header and refuses moved membership', async () => {
  const f = fixture(); delete f.agent.session.header.workspaceId
  let owner = { id: 'workspace-1', sessionIds: ['session-1'] }; f.ctx.workspaceRegistry = { list: () => [owner] }
  const result = f.start(); const rejection = assert.rejects(result, { code: 'ASK_ABORTED' }); const record = f.board.list()[0]
  owner = { id: 'workspace-2', sessionIds: ['session-1'] }
  assert.equal((await f.board.answer(OWNER, args(record))).state, 'cancelled'); await rejection; f.dispose()
})

test('two calls without callId own independent opaque ids and explicit skip resumes unchanged', async () => {
  const f = fixture(); const first = f.start(), second = f.start(); const records = f.board.list()
  assert.equal(records.length, 2); assert.notEqual(records[0].requestId, records[1].requestId)
  const skip = [{ id: 'q', selected: [] }]
  await f.board.answer(OWNER, { ...args(records[0]), answers: skip }); await f.board.answer(OWNER, args(records[1]))
  assert.deepEqual(await first, { answers: skip }); assert.deepEqual(await second, { answers: answer }); f.dispose()
})

test('only trusted Linear provenance bypasses review, never a forged title', async () => {
  for (const kind of ['trusted', 'false', 'missing', 'throws']) {
    const f = fixture(); f.agent.session.header.title = 'Linear issue A4A-2281'
    if (kind !== 'missing') f.ctx.linearSessionOrigin = { async ownsSession(id) { assert.equal(id, f.agent.session.id); if (kind === 'throws') throw Error('offline'); return kind === 'trusted' } }
    const work = f.start(); await delay(0)
    if (kind === 'trusted') { assert.equal(await work, 'native-result'); assert.equal(f.nextCalls(), 1); assert.equal(f.board.list().length, 0) }
    else { const record = f.board.list()[0]; assert.ok(record); await f.board.answer(OWNER, args(record)); assert.deepEqual(await work, { answers: answer }); assert.equal(f.nextCalls(), 0) }
    f.dispose()
  }
})

test('late provenance cannot take over after abort, disposal or agent replacement', async () => {
  for (const kind of ['abort', 'dispose', 'board', 'agent']) {
    for (const trusted of [true, false]) {
      const f = fixture(), gate = Promise.withResolvers()
      f.ctx.linearSessionOrigin = { ownsSession: () => gate.promise }
      const work = f.start(); const rejected = assert.rejects(work, { code: 'ASK_ABORTED' })
      if (kind === 'abort') f.abort.abort()
      if (kind === 'dispose') f.dispose()
      if (kind === 'board') f.board.dispose()
      if (kind === 'agent') f.stale()
      gate.resolve(trusted); await rejected
      assert.equal(f.nextCalls(), 0); assert.equal(f.board.list().length, 0); f.dispose()
    }
  }
})

test('hanging provenance releases listener on abort, dispose and timeout before lookup resolves', async () => {
  for (const kind of ['abort', 'dispose', 'timeout']) {
    for (const trusted of [true, false]) {
      const f = fixture({ timeoutMs: 10 }), gate = Promise.withResolvers()
      f.ctx.linearSessionOrigin = { ownsSession: () => gate.promise }
      const work = f.start(), rejected = assert.rejects(work, { code: 'ASK_ABORTED' })
      if (kind === 'abort') f.abort.abort()
      if (kind === 'dispose') f.dispose()
      // Keep the loop alive for the unref'ed production timer; lookup stays pending.
      await Promise.race([rejected, delay(100).then(() => { throw Error('listener still blocked') })])
      assert.equal(f.nextCalls(), 0); assert.equal(f.board.list().length, 0)
      gate.resolve(trusted); await delay(0)
      assert.equal(f.nextCalls(), 0); assert.equal(f.board.list().length, 0); f.dispose()
    }
  }
})
