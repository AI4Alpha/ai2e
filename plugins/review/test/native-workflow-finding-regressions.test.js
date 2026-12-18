import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { attachNativePermissions } from '../lib/host/native-permission-host.js'
import { attachNativeQuestions } from '../lib/host/native-question-host.js'
import { attachTaskEndLearning } from '../lib/host/task-end-learning.js'
import { OWNER, makeFixture, until } from './helpers.js'

const WS = 'ws-alpha', SESSION = 's-alpha'
const CHOICE = 'PRIVATE_CHOICE', CUSTOM = 'r7Q!2', QUESTION = 'PRIVATE_QUESTION', DETAIL = 'PRIVATE_DETAIL'
const answers = () => [{ id: 'choice', selected: [CHOICE] }, { id: 'custom', selected: [], custom: CUSTOM }]
const forbidden = () => { throw Error('test must not mutate task completion, sessions, policy or execute tools') }

async function fixture(t, { header = true, sessionId = SESSION } = {}) {
  const cleanups = []
  const f = await makeFixture({ after: cleanup => cleanups.push(cleanup) }, {
    reviewer: { auto: false },
    workspaces: [
      { id: WS, title: 'alpha', path: '/fixture/alpha', sessionIds: [sessionId] },
      { id: 'ws-beta', title: 'beta', path: '/fixture/beta', sessionIds: ['s-beta'] },
    ],
  })
  const listeners = new Map(), messages = [], logs = [], lookups = []
  const capturedAgentId = 'agent-' + randomUUID()
  const agent = { id: capturedAgentId, session: { id: sessionId, ...(header ? { header: { workspaceId: WS } } : {}) }, steer: async message => { messages.push(message) } }
  const ctx = {
    workspaceRegistry: f.registry,
    agents: { get(id) { lookups.push(id); return id === capturedAgentId ? agent : undefined }, create: forbidden },
    approval: { effectivePolicy: () => 'ask' },
    sessionController: { create: forbidden, resolveAgent: forbidden },
    tools: { get(name, scoped) { assert.equal(scoped, agent); return ['review_learning_pending', 'review_learning_complete'].includes(name) ? { name } : undefined }, execute: forbidden },
    on(event, listener, options) {
      if (event !== 'agent/turn-stopping') assert.equal(options.prepend, true)
      assert.equal(listeners.has(event), false)
      listeners.set(event, listener)
      return () => listeners.delete(event)
    },
  }
  const offPermission = attachNativePermissions(ctx, { permissions: f.board.permissions, clock: () => f.clock.state.now })
  const offQuestion = attachNativeQuestions(ctx, { questions: f.board.questions, isReady: () => true, clock: () => f.clock.state.now })
  const hooks = [], beforeDrain = []
  t.after(async () => {
    for (const release of beforeDrain) release()
    for (const off of hooks) off()
    offPermission(); offQuestion()
    f.board.permissions.dispose(); f.board.questions.dispose()
    await f.board.drainModelWork()
    for (const cleanup of cleanups) await cleanup()
  })
  let nativeCalls = 0, allowed = 0, permissionCalls = 0, questionCalls = 0
  return {
    ...f, ctx, agent, messages, logs, lookups, capturedAgentId, beforeDrain,
    counters: () => ({ nativeCalls, allowed, permissionCalls, questionCalls }),
    permission() {
      permissionCalls++
      const result = listeners.get('approval/request')({ agent, signal: new AbortController().signal, callId: 'original-call', toolName: 'fixture-operation', reason: 'escalate sandbox to danger-full-access: isolated test' }, () => { nativeCalls++; return 'rejected' })
      return result.then(outcome => { if (outcome === 'allowed-once') allowed++; return outcome })
    },
    question() {
      questionCalls++
      return listeners.get('user-questions/request')({ agent, signal: new AbortController().signal, questions: [
        { id: 'choice', question: QUESTION, detail: DETAIL, options: [{ label: CHOICE }, { label: 'Other' }] },
        { id: 'custom', question: 'Supplemental input' },
      ] }, () => { nativeCalls++; throw Error('native modal must not be opened after admission') })
    },
    hook(timeoutMs = 500) {
      const service = { pendingLearningForSession: id => f.board.pendingLearningForSession(id) }
      for (const name of ['completeReviewLearning', 'learningPending', 'syncReview']) Object.defineProperty(service, name, { get: forbidden })
      const off = attachTaskEndLearning(ctx, { getService: () => service, timeoutMs, logger: { warn: code => logs.push(code) } })
      hooks.push(off)
      return () => listeners.get('agent/turn-stopping')({ agent, turn: 1, signal: new AbortController().signal })
    },
  }
}

const decideArgs = record => ({ reviewId: record.id, workspaceId: record.workspaceId, sessionId: record.sessionId, expectedRevision: record.contentRevision, decision: 'approved' })
const answerArgs = record => ({ reviewId: record.id, workspaceId: record.workspaceId, sessionId: record.sessionId, expectedRevision: record.contentRevision, answers: answers() })

for (const header of [true, false]) {
  for (const change of ['moved', 'removed', 'duplicate']) {
    test('F1 permission rejects ' + change + ' registry scope after admission (' + (header ? 'header' : 'no header') + ')', async t => {
      const f = await fixture(t, { header }), original = f.permission()
      const record = await until(() => f.board.permissions.list()[0])
      assert.equal(record.state, 'pending'); assert.equal(record.workspaceId, WS)
      assert.equal(f.counters().nativeCalls, 0)
      if (change !== 'duplicate') f.workspaces[0].sessionIds = []
      if (change !== 'removed') f.workspaces[1].sessionIds.push(SESSION)
      const receipt = await f.board.permissions.decide(OWNER, decideArgs(record))
      assert.notEqual(await original, 'allowed-once')
      assert.notEqual(receipt.state, 'approved')
      assert.equal(f.counters().allowed, 0); assert.equal(f.counters().nativeCalls, 0)
      assert.equal(f.counters().permissionCalls, 1)
      await assert.rejects(f.board.permissions.decide(OWNER, decideArgs(record)), { code: 'CONFLICT' })
    })
  }
}

for (const change of ['agent-id', 'session-id']) {
  test('F1 permission keeps immutable captured ' + change + ' while pending', async t => {
    const f = await fixture(t), original = f.permission()
    const record = await until(() => f.board.permissions.list()[0])
    assert.equal(record.nativePermission.agentId, f.capturedAgentId)
    assert.equal(record.nativePermission.sessionId, SESSION)
    if (change === 'agent-id') {
      f.agent.id = 'mutated-agent'
      // A permissive lookup must not let a changed identity authorize the captured call.
      f.ctx.agents.get = id => { f.lookups.push(id); return f.agent }
    } else {
      f.agent.session.id = 'mutated-session'
      f.workspaces[0].sessionIds.push('mutated-session')
    }
    const receipt = await f.board.permissions.decide(OWNER, decideArgs(record))
    assert.notEqual(await original, 'allowed-once'); assert.notEqual(receipt.state, 'approved')
    assert.equal(f.counters().nativeCalls, 0); assert.equal(f.counters().allowed, 0)
    assert.equal(receipt.nativePermission.agentId, f.capturedAgentId)
    assert.equal(receipt.nativePermission.sessionId, SESSION)
  })
}

test('F1 unchanged registry scope authorizes only the original permission once', async t => {
  const f = await fixture(t, { header: false }), original = f.permission()
  const record = await until(() => f.board.permissions.list()[0])
  assert.equal((await f.board.permissions.decide(OWNER, decideArgs(record))).state, 'approved')
  assert.equal(await original, 'allowed-once')
  assert.deepEqual(f.counters(), { nativeCalls: 0, allowed: 1, permissionCalls: 1, questionCalls: 0 })
  await assert.rejects(f.board.permissions.decide(OWNER, decideArgs(record)), { code: 'CONFLICT' })
})

test('F2 native answer sample retains manual-answer category but exposes only metadata, including short custom input', async t => {
  const f = await fixture(t), original = f.question(), record = f.board.questions.list()[0]
  assert.equal((await f.board.questions.answer(OWNER, answerArgs(record))).state, 'answered')
  assert.deepEqual(await original, { answers: answers() })
  const pending = await f.board.learningPending({ kind: 'ai', sessionId: SESSION }, { workspaceId: WS })
  assert.equal(pending.samples.length, 1)
  const sample = pending.samples[0]
  assert.equal(sample.category, 'manual-answer'); assert.equal(sample.status, 'pending')
  assert.equal(sample.reviewId, record.id); assert.equal(sample.sessionId, SESSION)
  assert.equal(sample.outcome, 'answered'); assert.equal(sample.humanInputPresent, true)
  assert.equal(sample.evidence.answerRecorded, true); assert.equal(sample.evidence.answerCount, 2)
  assert.equal(sample.evidence.requestSummary, '[native question request omitted]')
  assert.equal(sample.evidence.humanInput, '[native answers omitted]')
  for (const marker of [CHOICE, CUSTOM, QUESTION, DETAIL]) assert.equal(JSON.stringify(pending.samples).includes(marker), false, 'learning evidence must not disclose ' + marker)
  const path = join(f.root, '_learning', createHash('sha256').update(WS).digest('hex') + '.json')
  const raw = await readFile(path, 'utf8'), ledger = JSON.parse(raw)
  for (const marker of [CHOICE, CUSTOM, QUESTION, DETAIL, '"answers"', '"selected"', '"custom"']) assert.equal(raw.includes(marker), false, 'ledger must not persist raw answer material')
  assert.equal(ledger.samples.length, 1); assert.equal(ledger.samples[0].category, 'manual-answer'); assert.equal(ledger.samples[0].status, 'pending')
  assert.equal(f.counters().nativeCalls, 0)
})

function deferNativeCapture(f) {
  const board = f.board
  const gate = Promise.withResolvers(), started = Promise.withResolvers(), sync = board.learning.syncReview.bind(board.learning)
  let calls = 0
  board.learning.syncReview = async input => { calls++; started.resolve(); await gate.promise; return sync(input) }
  f.beforeDrain.push(() => gate.resolve())
  return { gate, started, calls: () => calls }
}

test('F3 pendingLearningForSession awaits native capture instead of reading an empty ledger', async t => {
  const f = await fixture(t), deferred = deferNativeCapture(f), original = f.question(), record = f.board.questions.list()[0]
  await f.board.questions.answer(OWNER, answerArgs(record)); await original; await deferred.started.promise
  assert.deepEqual(f.board.learning.listPending({ workspaceId: WS, sessionId: SESSION }), [])
  let ended = false
  const pending = f.board.pendingLearningForSession(SESSION).then(value => { ended = true; return value })
  await delay(15); assert.equal(ended, false, 'pending read must await the already-admitted native capture')
  deferred.gate.resolve()
  const result = await pending
  assert.equal(result.samples.length, 1); assert.equal(result.samples[0].category, 'manual-answer')
  assert.equal(result.samples[0].reviewId, record.id); assert.equal(deferred.calls(), 1)
})

test('F3 immediate stopping hook waits for deferred native capture, steers once, never completes learning', async t => {
  const f = await fixture(t, { sessionId: 'stop-' + randomUUID() }), deferred = deferNativeCapture(f), stop = f.hook(1000)
  const original = f.question(), record = f.board.questions.list()[0]
  await f.board.questions.answer(OWNER, answerArgs(record)); await original; await deferred.started.promise
  let ended = false
  const stopping = stop().then(() => { ended = true })
  await delay(15)
  assert.equal(ended, false, 'turn stop must wait for relevant capture, not miss its sample')
  assert.deepEqual(f.messages, [])
  deferred.gate.resolve(); await stopping; await stop()
  assert.equal(f.messages.length, 1); assert.equal(deferred.calls(), 1)
  const text = f.messages[0].content[0].text
  assert.match(text, /not proof of task completion/); assert.match(text, /Never fabricate task_completed/)
  assert.match(text, /review_learning_pending and then review_learning_complete/)
  assert.doesNotMatch(text, /task_completed["': =]+true/)
  const pending = f.board.learning.listPending({ workspaceId: WS, sessionId: f.agent.session.id })
  assert.equal(pending.length, 1); assert.equal(pending[0].reviewId, record.id); assert.equal(pending[0].status, 'pending')
  assert.equal(pending[0].completion, undefined)
  assert.equal(f.board.learning.readGuidance({ workspaceId: WS }).content, '')
  assert.equal(f.counters().questionCalls, 1); assert.equal(f.counters().nativeCalls, 0)
})

test('F3 hung relevant native capture is bounded by stopping-hook timeout and cannot steer late', async t => {
  const f = await fixture(t, { sessionId: 'timeout-' + randomUUID() }), deferred = deferNativeCapture(f), stop = f.hook(30)
  const original = f.question(), record = f.board.questions.list()[0]
  await f.board.questions.answer(OWNER, answerArgs(record)); await original; await deferred.started.promise
  // The outer race is a test watchdog, not the hook's own timeout.
  let watchdog
  try {
    await Promise.race([stop(), new Promise((_, reject) => { watchdog = setTimeout(() => reject(Error('hook exceeded bounded timeout')), 1000) })])
  } finally { clearTimeout(watchdog) }
  assert.ok(f.logs.some(value => value.endsWith('/timeout')))
  assert.deepEqual(f.messages, [])
  deferred.gate.resolve(); await f.board.drainModelWork(); await delay(0)
  assert.deepEqual(f.messages, [], 'timed-out hook must not steer after late capture')
  const pending = f.board.learning.listPending({ workspaceId: WS, sessionId: f.agent.session.id })
  assert.equal(pending.length, 1); assert.equal(pending[0].status, 'pending'); assert.equal(pending[0].completion, undefined)
})
