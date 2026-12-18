import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AI, OWNER, COMMIT, makeFixture, makeSessionHost } from './helpers.js'
import { createReview, normalizeSubmission, decide, markProcessingFailure, recordExecution } from '../lib/model.js'
import { markFailureSession } from '../lib/failure-session.js'
import { createSessionHost } from '../lib/host/session-host.js'
import { extractReviewSamples } from '../lib/review-learning.js'

const ws = 'ws-alpha'
const resultFor = sample => ({ sampleKey: sample.sampleKey, rootCause: '范围核对遗漏。', lesson: '执行前核对对象范围和实际回执。', validationSummary: '临时隔离夹具已验证；没有执行真实业务。' })
const end = (sessionId, taskId = 'finished-review-task') => ({ kind: 'task-end', taskId, sessionId, completedAt: '2099-01-01T00:00:00.000Z' })

// All state is under makeFixture's temporary root, all delivery ports are doubles.
test('learning storage failure cannot turn an already committed human decision into an API failure', async t => {
  const host = makeSessionHost(), { board, root } = await makeFixture(t, { reviewer: { auto: false }, sessionHost: () => host })
  const first = await board.submit(AI, { workspaceId: ws, ...COMMIT })
  await board.decide(OWNER, { workspaceId: ws, reviewId: first.reviewId, decision: 'approved' })
  const second = await board.submit(AI, { workspaceId: ws, ...COMMIT })
  const file = join(root, '_learning', createHash('sha256').update(ws).digest('hex') + '.json')
  await writeFile(file, '{broken')
  const outcome = await board.decide(OWNER, { workspaceId: ws, reviewId: second.reviewId, decision: 'approved' })
  assert.equal(outcome.review.status, 'approved')
  assert.equal(outcome.learningCapture, 'failed')
  const current = await board.store.get(ws, second.reviewId)
  assert.equal(current.rounds[0].decisions.length, 1)
  assert.equal(current.rounds[0].notify.ok, true)
  assert.equal(host.log.delivered.length, 2)
})

test('scope-change failure records known current handler and old failures fallback only to purpose-specific receipt', async t => {
  const host = makeSessionHost()
  host.processingMetadata = async () => ({ supported: true, idle: true })
  const { board, clock } = await makeFixture(t, { reviewer: { auto: false }, sessionHost: () => host })
  const review = await board.store.create(ws, id => {
    const initial = createReview({ id, workspaceId: ws, submission: normalizeSubmission({ ...COMMIT, type: 'push', action: { description: 'push exact', argv: ['git', 'push', 'origin', 'develop'] } }), source: { kind: 'scan', key: 'push:old', sessionId: null }, now: clock.date() })
    const approved = decide(initial, { decision: 'approved', by: OWNER, now: clock.date() })
    approved.rounds[0].notify = { ok: true, sessionId: 's-handler', at: clock.date().toISOString() }
    return approved
  })
  assert.equal(await board.scanSink().failChangedScopes(ws, [{ type: 'push', key: 'push:new', riskContext: { complete: true } }]), 1)
  const failed = await board.store.get(ws, review.id)
  assert.equal(failed.processingFailure.sessionId, 's-handler')
  const samples = extractReviewSamples(failed)
  assert.equal(samples.find(row => row.category === 'processing-failure').sessionId, 's-handler')
  const old = structuredClone(failed)
  delete old.processingFailure.sessionId
  delete old.rounds[0].processingFailure.sessionId
  assert.equal(extractReviewSamples(old).find(row => row.category === 'processing-failure').sessionId, 's-handler')
  delete old.rounds[0].notify
  old.source.sessionId = 'wrong-source'
  assert.equal(extractReviewSamples(old).find(row => row.category === 'processing-failure').sessionId, null)
  const rework = markProcessingFailure(decide(createReview({ id: 'a'.repeat(16), workspaceId: ws, submission: normalizeSubmission(COMMIT), source: { kind: 'ai', sessionId: 'wrong-source' }, now: clock.date() }), { decision: 'rejected', by: OWNER, now: clock.date() }), { kind: 'rework', reason: 'dispatch-failed', now: clock.date() })
  rework.rounds[0].notify = { sessionId: 'wrong-notification' }
  rework.rounds[0].rework = { sessionId: 'right-rework' }
  assert.equal(extractReviewSamples(rework).find(row => row.category === 'processing-failure').sessionId, 'right-rework')
})

test('late new-handler receipt cannot leave manual sample claimable by source conversation', async t => {
  const host = makeSessionHost(), deliver = host.deliver
  let release, started
  const ready = new Promise(resolve => { started = resolve })
  const wait = new Promise(resolve => { release = resolve })
  host.deliver = async (...args) => { started(); await wait; return deliver(...args) }
  const { board, workspaces } = await makeFixture(t, { reviewer: { auto: false }, sessionHost: () => host })
  const submitted = await board.submit(AI, { workspaceId: ws, ...COMMIT })
  const deciding = board.decide(OWNER, { workspaceId: ws, reviewId: submitted.reviewId, decision: 'rejected', rework: 'new' })
  await ready
  try {
    assert.equal((await board.learningPending(AI, { workspaceId: ws })).samples.filter(row => row.reviewId === submitted.reviewId).length, 0)
  } finally { release() }
  const outcome = await deciding
  const handler = outcome.rework.sessionId
  workspaces[0].sessionIds.push(handler)
  const handlerActor = { ...AI, sessionId: handler }
  assert.equal((await board.learningPending(AI, { workspaceId: ws })).samples.filter(row => row.reviewId === submitted.reviewId).length, 0)
  const pending = (await board.learningPending(handlerActor, { workspaceId: ws })).samples
  assert.equal(pending.length, 1)
  assert.equal(pending[0].sessionId, handler)
  const input = { workspaceId: ws, taskCompleted: true, taskId: 'finished-review-task', results: pending.map(resultFor) }
  await assert.rejects(board.completeReviewLearning(AI, input))
  assert.equal((await board.completeReviewLearning(handlerActor, input)).completed[0].status, 'completed')
})

test('pending provisional binding follows authoritative receipt but completed receipt is immutable', async t => {
  const { board, clock } = await makeFixture(t, { reviewer: { auto: false } })
  const review = decide(createReview({ id: 'b'.repeat(16), workspaceId: ws, submission: normalizeSubmission(COMMIT), source: { kind: 'ai', sessionId: 's-alpha' }, now: clock.date() }), { decision: 'approved', by: OWNER, now: clock.date() })
  await board.learning.syncReview({ review })
  review.rounds[0].notify = { sessionId: 's-handler', ok: true }
  const rows = await board.learning.syncReview({ review })
  assert.equal(rows[0].sessionId, 's-handler')
  board.learning.verifyTaskCompletion = () => true
  await board.learning.completeTask({ workspaceId: ws, sessionId: 's-handler', taskEnd: end('s-handler'), results: rows.map(resultFor) })
  review.rounds[0].notify.sessionId = 's-another-handler'
  const after = await board.learning.syncReview({ review })
  assert.equal(after[0].status, 'completed')
  assert.equal(after[0].sessionId, 's-handler')
  assert.equal(after[0].completion.taskEnd.sessionId, 's-handler')
})

test('unowned later failed actor cannot rename an owned stale watchdog handler', async () => {
  const at = new Date('2026-11-23T00:00:00.000Z')
  let review = decide(createReview({ id: 'c'.repeat(16), workspaceId: ws, submission: normalizeSubmission(COMMIT), source: { kind: 'ai', sessionId: 'source' }, now: at }), { decision: 'approved', by: OWNER, now: at })
  review.rounds[0].notify = { ok: true, sessionId: 'old-watchdog-handler', created: true }
  review = markProcessingFailure(review, { kind: 'execution', reason: 'no-report', sessionId: 'old-watchdog-handler', now: at })
  review = recordExecution(review, { ok: false, result: 'Actual later isolated retry failure', by: { kind: 'ai', sessionId: 'current-retry-reporter' }, now: new Date(+at + 60000) })
  const reads = [], renames = []
  const host = createSessionHost({
    sessionQuery: { readTitle: async sessionId => { reads.push(sessionId); return { title: 'Current retry task' } } },
    sessionController: { rename: async input => { renames.push(input) } }
  })
  const result = await markFailureSession(review, { host })
  assert.equal(result.sessionId, 'current-retry-reporter')
  assert.equal(result.selectedBy, 'execution-actor')
  assert.equal(result.status, 'skipped')
  assert.equal(result.reason, 'failure-session-not-plugin-created')
  assert.deepEqual(reads, [])
  assert.deepEqual(renames, [])
  assert.equal(review.processingFailure.sessionId, 'old-watchdog-handler')
})
