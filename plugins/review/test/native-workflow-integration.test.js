import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ReviewBoard } from '../lib/service.js'
import { NativeQuestionBoard } from '../lib/native-question.js'
import { defineReviewRemote } from '../lib/host/remote-core.js'
import { attachNativeQuestions } from '../lib/host/native-question-host.js'
import { attachNativePermissions } from '../lib/host/native-permission-host.js'
import { attachTaskEndLearning } from '../lib/host/task-end-learning.js'
import { createReviewTools } from '../lib/host/tools.js'
import { AI, OWNER, makeFixture, makeSessionHost, readyModels, until } from './helpers.js'

const require = createRequire(import.meta.url)
const { createApi } = require('../client/src/api.js')
const { reviewFilterResult } = require('../client/src/review-filters.js')
const { createPendingFeed } = require('../client/src/pending-feed.js')
const WS = 'ws-alpha', SESSION = 's-alpha'
const PRIVATE_QUESTION = 'PRIVATE_QUESTION_TEXT: which fixture option?'
const PRIVATE_DETAIL = 'PRIVATE_QUESTION_DETAIL'
const PRIVATE_SECRET = 'password=fixture-custom-answer-secret'
const questions = () => [
  { id: 'choice', question: PRIVATE_QUESTION, detail: PRIVATE_DETAIL, options: [{ label: 'East' }, { label: 'West' }] },
  { id: 'custom', question: 'Private supplemental fixture question' },
]
const answers = () => [{ id: 'choice', selected: ['East'] }, { id: 'custom', selected: [], custom: PRIVATE_SECRET }]
const answerArgs = record => ({ workspaceId: record.workspaceId, sessionId: record.sessionId, reviewId: record.id, expectedRevision: record.contentRevision, answers: answers() })
const value = envelope => { assert.equal(envelope.ok, true, JSON.stringify(envelope.error)); return envelope.value }
const error = (envelope, code) => { assert.equal(envelope.ok, false); assert.equal(envelope.error.code, code) }

// Real boards, adapters, tools and remote dispatch. Only the authenticated gateway,
// Cordis events and session/model ports are fake; every ledger is in a temporary root.
async function fixture(t) {
  const rootCleanup = []
  const host = makeSessionHost(), fx = await makeFixture({ after: cleanup => rootCleanup.push(cleanup) }, {
    workspaces: [
      { id: WS, title: 'alpha', path: '/fixture/alpha', sessionIds: [SESSION, 's-sibling'] },
      { id: 'ws-beta', title: 'beta', path: '/fixture/beta', sessionIds: ['s-beta'] },
    ],
  })
  const listeners = new Map(), provided = new Map(), cleanups = [], steered = [], toolExecutions = []
  const agent = { id: SESSION, session: { id: SESSION, header: { workspaceId: WS } }, steer: async message => { steered.push(message) } }
  const definitions = new Map()
  const ctx = {
    agents: { get: id => id === agent.id ? agent : undefined },
    approval: { effectivePolicy: () => 'ask' },
    typert: { register() {} },
    tools: { get(name, scoped) { assert.equal(scoped, agent); return definitions.get(name) }, execute(...args) { toolExecutions.push(args); throw Error('hook must not execute a tool') } },
    get(name) { return this[name] ?? provided.get(name) },
    provide(name, port) { provided.set(name, port); return () => provided.delete(name) },
    effect(fn) { const off = fn(); if (typeof off === 'function') cleanups.push(off) },
    on(event, listener, opts) {
      if (event === 'approval/request' || event === 'user-questions/request') assert.equal(opts.prepend, true)
      assert.equal(listeners.has(event), false)
      listeners.set(event, listener); return () => listeners.delete(event)
    },
  }
  class Base { constructor(context) { this.ctx = context } }
  const Remote = defineReviewRemote({ Base, Remote: () => () => {}, registry: () => fx.registry, clock: fx.clock.date, sessionHost: () => host, modelSettings: readyModels(), scanOptions: { noStart: true } })
  const remote = new Remote(ctx, { root: fx.root, reviewer: { auto: false }, describer: { enabled: false }, scan: { enabled: false } })
  const board = await remote.localService()
  assert.ok(board instanceof ReviewBoard); assert.ok(board.questions instanceof NativeQuestionBoard)
  for (const definition of createReviewTools(() => board)) definitions.set(definition.name, definition)
  // Distinct invocation contexts share the exact same service, like gateway proxies.
  const gateway = principal => {
    const invocationCtx = Object.create(ctx)
    if (principal) invocationCtx.invocation = { peer: { principal: { kind: principal } } }
    const proxy = Object.create(remote); proxy.ctx = invocationCtx
    return createApi(proxy)
  }
  const api = gateway('owner'), guest = gateway('guest'), inProcess = gateway(null)
  const offQuestions = attachNativeQuestions(ctx, { questions: board.questions, isReady: () => true, clock: () => fx.clock.state.now })
  const offPermissions = attachNativePermissions(ctx, { permissions: board.permissions, clock: () => fx.clock.state.now })
  t.after(async () => {
    offQuestions(); offPermissions()
    board.questions.dispose(); board.permissions.dispose()
    await board.drainModelWork()
    for (const cleanup of cleanups.reverse()) cleanup()
    for (const cleanup of rootCleanup) await cleanup()
  })
  const calls = { questions: 0, nativeQuestions: 0, resumedQuestions: 0, permissions: 0, nativePermissions: 0, resumedPermissions: 0 }
  function ask() {
    const abort = new AbortController(), original = questions()
    calls.questions++
    const promise = listeners.get('user-questions/request')({ agent, questions: original, signal: abort.signal }, () => { calls.nativeQuestions++; throw Error('must not open native question modal') })
    // Observe only the original Host call's continuation, never start another call.
    promise.then(() => { calls.resumedQuestions++ }, () => {})
    return { promise, abort, original, record: board.questions.list().at(-1) }
  }
  function permission() {
    const abort = new AbortController()
    calls.permissions++
    const promise = listeners.get('approval/request')({ agent, signal: abort.signal, toolName: 'fixture-operation', callId: 'fixture-original-call', reason: 'escalate sandbox to danger-full-access: isolated fixture only' }, () => { calls.nativePermissions++; throw Error('must not open native permission modal') })
    promise.then(outcome => { if (outcome === 'allowed-once') calls.resumedPermissions++ })
    return { promise, abort }
  }
  const call = (name, args = {}, sessionId = SESSION) => definitions.get(name).execute(args, { agent: { id: sessionId } })
  return { ...fx, board, ctx, listeners, host, provided, agent, steered, toolExecutions, definitions, api, guest, inProcess, calls, ask, permission, call }
}

test('original Host question is answered once through the authenticated remote with exact scope and revision', async t => {
  const f = await fixture(t), request = f.ask(), record = request.record, input = answerArgs(record)
  let settled = false; request.promise.finally(() => { settled = true }).catch(() => {})
  const listed = value(await f.api.listReviews({ workspaceId: WS, type: 'question', status: 'pending' }))
  assert.deepEqual(listed.reviews.map(row => row.id), [record.id]); assert.equal(listed.counts.pending, 1)
  assert.equal(listed.humanAttentionCount, 1); assert.equal(listed.gatePendingCount, 0)
  assert.deepEqual(value(await f.api.getPendingCounts()), { total: 1, humanAttentionCount: 1, gatePendingCount: 0 })
  const detail = value(await f.api.getReview({ scopeSessionId: SESSION, reviewId: record.id })).review
  assert.deepEqual(detail.questions, request.original); assert.equal(detail.type, 'question'); assert.equal(detail.forceHuman, true)
  assert.equal(detail.rounds[0].action, null)
  assert.deepEqual(value(await f.api.listReviews({ workspaceId: WS, type: 'permission' })).reviews, [])
  error(await f.api.getReview({ workspaceId: 'ws-beta', reviewId: record.id }), 'FORBIDDEN')
  error(await f.guest.answerQuestion(input), 'FORBIDDEN')
  error(await f.inProcess.answerQuestion({ ...input, actor: OWNER, principal: 'owner' }), 'FORBIDDEN')
  await assert.rejects(f.board.answerQuestion(AI, input), { code: 'FORBIDDEN' })
  assert.deepEqual([...f.definitions.keys()].filter(name => /answer|approve|reject|decide/i.test(name)), [])
  for (const decision of ['approved', 'rejected']) error(await f.api.decide({ ...input, decision }), 'INVALID')
  for (const change of [{ workspaceId: 'ws-beta' }, { sessionId: 's-sibling' }, { sessionId: undefined }, { scopeSessionId: 's-beta' }]) error(await f.api.answerQuestion({ ...input, ...change }), 'FORBIDDEN')
  for (const expectedRevision of [undefined, 'a'.repeat(64)]) error(await f.api.answerQuestion({ ...input, expectedRevision }), 'CONFLICT')
  assert.equal(settled, false); assert.equal(f.calls.nativeQuestions, 0)
  const [answered, duplicate] = await Promise.all([f.api.answerQuestion(input), f.api.answerQuestion(input)])
  const receipt = value(answered)
  assert.equal(receipt.review.status, 'answered'); assert.equal(receipt.review.state, 'answered')
  assert.equal(receipt.notify, null); assert.equal(receipt.rework, null); error(duplicate, 'CONFLICT')
  assert.deepEqual(await request.promise, { answers: answers() })
  assert.equal(f.calls.resumedQuestions, 1); assert.equal(f.calls.questions, 1); assert.equal(f.calls.nativeQuestions, 0)
  assert.deepEqual(request.original, questions()); assert.equal(request.abort.signal.aborted, false)
  error(await f.api.answerQuestion(input), 'CONFLICT')
  const terminal = value(await f.api.listReviews({ workspaceId: WS, type: 'question', status: 'answered' }))
  assert.deepEqual(terminal.reviews.map(row => row.id), [record.id]); assert.equal(terminal.counts.answered, 1); assert.equal(terminal.counts.approved, 0)
  assert.deepEqual(value(await f.api.listReviews({ workspaceId: WS, type: 'question', status: 'pending' })).reviews, [])
  assert.deepEqual(value(await f.api.getPendingCounts()), { total: 0, humanAttentionCount: 0, gatePendingCount: 0 })
  const projected = reviewFilterResult(terminal.reviews, { type: 'question', status: 'answered', source: 'native' })
  assert.deepEqual(projected.rows.map(row => row.id), [record.id]); assert.equal(projected.counts.answered, 1); assert.equal(projected.counts.approved, 0)
  const counts = [], feed = createPendingFeed({ setCount: count => counts.push(count.total) })
  feed.ingest(listed); feed.ingest(terminal); assert.deepEqual(counts, [1, 0])
  assert.deepEqual(f.host.log, { created: [], delivered: [] }); assert.deepEqual(f.steered, [])
})

test('cancelled original questions remain terminal withdrawn, never answered or resumed', async t => {
  const f = await fixture(t), request = f.ask()
  const rejection = assert.rejects(request.promise, { name: 'UserQuestionError', code: 'ASK_ABORTED' })
  request.abort.abort(); await rejection
  const terminal = value(await f.api.getReview({ workspaceId: WS, reviewId: request.record.id })).review
  assert.equal(terminal.state, 'cancelled'); assert.equal(terminal.status, 'withdrawn')
  error(await f.api.answerQuestion(answerArgs(request.record)), 'CONFLICT')
  assert.equal(value(await f.api.listReviews({ workspaceId: WS, type: 'question', status: 'withdrawn' })).reviews.length, 1)
  assert.equal(value(await f.api.listReviews({ workspaceId: WS, type: 'question', status: 'answered' })).reviews.length, 0)
  assert.equal((await f.call('review_learning_pending')).samples.length, 0)
  assert.equal(f.calls.resumedQuestions, 0); assert.equal(f.calls.nativeQuestions, 0)
})

test('human-answer learning stores metadata only, scopes evidence to the original session, and waits for explicit completion', async t => {
  const f = await fixture(t), request = f.ask()
  value(await f.api.answerQuestion(answerArgs(request.record))); await request.promise
  const pending = await f.call('review_learning_pending')
  assert.equal(pending.samples.length, 1); assert.equal(pending.taskCompletion, 'explicit-declaration-required')
  const sample = pending.samples[0]
  assert.equal(sample.category, 'manual-answer'); assert.equal(sample.outcome, 'answered'); assert.equal(sample.status, 'pending')
  assert.equal(sample.sessionId, SESSION); assert.equal(sample.reviewId, request.record.id); assert.equal(sample.humanInputPresent, true)
  for (const key of ['sampleKey', 'contentVersion', 'resultKey']) assert.match(sample[key], /^[a-f0-9]{64}$/)
  assert.equal(sample.evidence.requestSummary, '[native question request omitted]')
  assert.equal(sample.evidence.humanInput, '[native answers omitted]')
  assert.equal(sample.evidence.answerRecorded,true)
  assert.equal(sample.evidence.answerCount,2)
  assert.doesNotMatch(JSON.stringify(pending), /PRIVATE_QUESTION_TEXT|PRIVATE_QUESTION_DETAIL|fixture-custom-answer-secret/)
  assert.equal((await f.call('review_learning_pending', {}, 's-sibling')).samples.length, 0)
  assert.equal((await f.call('review_learning_pending', {}, 's-beta')).samples.length, 0)
  await assert.rejects(f.call('review_learning_pending', { workspace_id: WS }, 's-beta'), { code: 'FORBIDDEN' })
  const ledgerPath = join(f.root, '_learning', createHash('sha256').update(WS).digest('hex') + '.json')
  const raw = await readFile(ledgerPath, 'utf8')
  assert.doesNotMatch(raw, /PRIVATE_QUESTION_TEXT|PRIVATE_QUESTION_DETAIL|fixture-custom-answer-secret|"answers"|"selected"|"custom"/)
  assert.equal(JSON.parse(raw).samples.length, 1)
  const result = { sample_key: sample.sampleKey, root_cause: '需要人工选择后才能继续。', no_rule_change_reason: '本次是正常人工输入，不需要更改规则。', validation_summary: '隔离夹具确认原始请求仅恢复一次。' }
  await assert.rejects(f.call('review_learning_complete', { task_completed: false, task_id: 'fixture-task', results: [result] }), { code: 'INVALID' })
  await assert.rejects(f.call('review_learning_complete', { task_completed: true, task_id: 'fixture-task', results: [result] }, 's-sibling'))
  assert.equal((await f.call('review_learning_pending')).samples.length, 1)
  assert.equal(f.board.learning.readGuidance({ workspaceId: WS }).content, '')
  const completed = await f.call('review_learning_complete', { task_completed: true, task_id: 'fixture-task', results: [result] })
  assert.deepEqual(completed.completed, [{ sampleKey: sample.sampleKey, status: 'completed' }])
  assert.equal((await f.call('review_learning_pending')).samples.length, 0)
  assert.deepEqual(f.host.log, { created: [], delivered: [] }); assert.equal(f.calls.resumedQuestions, 1)
})

test('same-handler stopping hook reads real pending answers and steers once without completing or executing anything', async t => {
  const f = await fixture(t), request = f.ask()
  value(await f.api.answerQuestion(answerArgs(request.record))); await request.promise
  await f.call('review_learning_pending')
  const before = f.board.learning.listPending({ workspaceId: WS, sessionId: SESSION }), reads = []
  const service = { pendingLearningForSession(sessionId) { reads.push(sessionId); return f.board.pendingLearningForSession(sessionId) } }
  for (const name of ['completeReviewLearning', 'learningPending', 'syncReview']) Object.defineProperty(service, name, { get() { throw Error('hook is read-only') } })
  const dispose = attachTaskEndLearning(f.ctx, { getService: () => service })
  t.after(dispose)
  const stopping = () => f.listeners.get('agent/turn-stopping')({ agent: f.agent, turn: 1, signal: new AbortController().signal })
  await stopping(); await stopping()
  assert.deepEqual(reads, [SESSION, SESSION]); assert.equal(f.steered.length, 1); assert.equal(dispose.count, 1)
  const text = f.steered[0].content[0].text
  assert.match(text, /not proof of task completion/); assert.match(text, /Never fabricate task_completed/)
  assert.match(text, /no authority to execute or replay/); assert.doesNotMatch(text, /task_completed["': =]+true|PRIVATE_QUESTION_TEXT|fixture-custom-answer-secret/)
  assert.deepEqual(f.board.learning.listPending({ workspaceId: WS, sessionId: SESSION }), before)
  assert.equal((await f.call('review_learning_pending')).samples.length, 1)
  assert.deepEqual(await f.board.pendingLearningForSession('s-sibling'), { workspaceId: WS, samples: [] })
  assert.deepEqual(f.toolExecutions, []); assert.deepEqual(f.host.log, { created: [], delivered: [] })
  assert.equal(f.calls.resumedQuestions, 1); assert.equal(f.calls.nativeQuestions, 0)
})

test('remote owner and verified in-process permission feed each resume only their own original permission request', async t => {
  for (const mode of ['remote', 'in-process']) await t.test(mode, async t => {
    const f = await fixture(t), original = f.permission()
    const record = await until(() => f.board.permissions.list()[0])
    const input = { workspaceId: WS, sessionId: SESSION, id: record.id, reviewId: record.id, expectedRevision: record.contentRevision, decision: 'approved' }
    error(await f.guest.decide(input), 'FORBIDDEN'); error(await f.inProcess.decide(input), 'FORBIDDEN')
    await assert.rejects(f.board.permissions.decide(AI, input), { code: 'FORBIDDEN' })
    error(await f.api.answerQuestion({ ...input, answers: answers() }), 'NOT_FOUND')
    assert.equal(f.calls.resumedPermissions, 0); assert.equal(f.calls.nativePermissions, 0)
    let receipt
    if (mode === 'remote') receipt = value(await f.api.decide(input)).review
    else {
      const feed = f.provided.get('reviewPermissions')
      assert.ok(feed); assert.equal('answerQuestion' in feed, false)
      await assert.rejects(feed.respond(input), { code: 'FORBIDDEN' })
      const evidence = { authority: 'linear-owner', issueId: 'fixture-issue', commentId: 'fixture-comment', authorId: 'fixture-owner', assigneeId: 'fixture-owner', verifiedAt: new Date(f.clock.state.now).toISOString(), sessionId: SESSION, requestId: record.id, expectedRevision: record.contentRevision, decision: 'approved' }
      receipt = await feed.respond({ ...input, evidence })
      await assert.rejects(feed.respond({ ...input, evidence }), { code: 'CONFLICT' })
    }
    assert.equal(receipt.status, 'approved'); assert.equal(await original.promise, 'allowed-once')
    error(await f.api.decide(input), 'CONFLICT')
    assert.equal(f.calls.permissions, 1); assert.equal(f.calls.resumedPermissions, 1); assert.equal(f.calls.nativePermissions, 0)
    assert.equal(original.abort.signal.aborted, false)
    assert.equal(f.ctx.approval.effectivePolicy(f.agent.session), 'ask')
    assert.deepEqual(f.host.log, { created: [], delivered: [] }); assert.deepEqual(f.steered, [])
    assert.equal((await f.call('review_learning_pending')).samples[0].category, 'manual-decision')
  })
})
