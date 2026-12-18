import test from 'node:test'
import assert from 'node:assert/strict'
import { EXECUTION_FAILED_PREFIX as PREFIX, failureSessionOf, markFailureSession } from '../lib/failure-session.js'
import { createSessionHost } from '../lib/host/session-host.js'
import { createReview, normalizeSubmission, decide, recordExecution, markProcessingFailure } from '../lib/model.js'
import { processingFailureOf } from '../lib/execution-watchdog.js'
import { retentionEligible } from '../lib/review-retention.js'
import { COMMIT } from './helpers.js'

const NOW = new Date('2026-11-23T00:00:00Z'), OLD = new Date(NOW.getTime() - 31 * 60000)
function row(decision = 'approved') {
  let review = createReview({ id: 'a'.repeat(16), workspaceId: 'w', submission: normalizeSubmission(COMMIT), source: { kind: 'ai', sessionId: 'source' }, now: OLD })
  review = decide(review, { decision, by: { kind: 'user' }, comment: 'exact', now: OLD })
  review.rounds[0][decision === 'approved' ? 'notify' : 'rework'] = { ok: true, sessionId: 'handler', created: false, at: OLD.toISOString() }
  return review
}
function titleFixture({ title = '完整原标题', read, rename } = {}) {
  let current = title
  const calls = { reads: [], renames: [], forbidden: [] }
  const forbidden = name => () => { calls.forbidden.push(name); throw new Error('must not ' + name) }
  const host = createSessionHost({
    sessionQuery: {
      readTitle: async (id, signal) => { calls.reads.push(id); assert.ok(signal instanceof AbortSignal); return read ? read(calls.reads.length, current) : { title: current } },
      listEvents: forbidden('read events'), read: forbidden('read body')
    },
    sessionController: {
      rename: async args => { calls.renames.push(args); if (rename) return rename(args); current = args.title },
      resolveAgent: forbidden('restore Agent'), create: forbidden('create session')
    },
    agents: { get: forbidden('get Agent'), withoutInitiator: forbidden('wake Agent') },
    sessions: { get: forbidden('load session'), flush: forbidden('flush session') },
    workspaceRegistry: { archiveSession: forbidden('archive'), unarchiveSession: forbidden('unarchive') }
  })
  return { host, calls, get title() { return current } }
}

test('reported execution failure marks only latest attempt actor, not origin or historical sources', async () => {
  let review = row()
  review.rounds.unshift({ n: 0, executions: [{ ok: false, by: { sessionId: 'historic-actor' } }], notify: { sessionId: 'historic-handler' }, origin: { conversation: { sessionId: 'historic-source' } } })
  review = recordExecution(review, { ok: false, result: 'sensitive raw execution report', by: { kind: 'ai', sessionId: 'reporter' }, now: NOW })
  const f = titleFixture()
  const result = await markFailureSession(review, { host: f.host, isPluginCreated: async id => id === 'reporter' })
  assert.deepEqual(result, { sessionId: 'reporter', selectedBy: 'execution-actor', status: 'marked', reason: 'title-prefixed' })
  assert.deepEqual(f.calls.reads, ['reporter', 'reporter'])
  assert.deepEqual(f.calls.renames, [{ sessionId: 'reporter', title: PREFIX + '完整原标题' }])
  assert.deepEqual(f.calls.forbidden, [])
  assert.equal(JSON.stringify(result).includes('sensitive'), false)
})

test('watchdog execution and rework failures mark exact current processing session', async () => {
  for (const decision of ['approved', 'rejected']) {
    const review = row(decision)
    review.rounds[0][decision === 'approved' ? 'notify' : 'rework'].created = true
    const failure = await processingFailureOf(review, { now: NOW.getTime(), host: { processingMetadata: async () => ({ supported: true, idle: true, lastUpdatedAt: OLD.getTime() }) } })
    const failed = markProcessingFailure(review, { ...failure, now: NOW })
    const f = titleFixture()
    assert.equal((await markFailureSession(failed, { host: f.host })).selectedBy, 'processing-failure')
    assert.deepEqual(f.calls.renames.map(x => x.sessionId), ['handler'])
    assert.equal(failed.rounds.at(-1).decisions.at(-1).decision, decision)
    assert.equal(await retentionEligible(failed, { now: NOW.getTime() + 365 * 86400000 }), false)
  }
})

test('explicit current failure identity wins but reused source has no plugin ownership', async () => {
  const review = { ...row(), status: 'execution_failed', processingFailure: { kind: 'execution', sessionId: 'explicit' } }
  review.rounds.at(-1).executions = [{ ok: false, by: { sessionId: 'actor' } }]
  assert.deepEqual(failureSessionOf(review), { sessionId: 'explicit', selectedBy: 'processing-failure' })
  review.processingFailure = { kind: 'execution' }
  review.rounds.at(-1).executions = []
  review.rounds.at(-1).notify = { ok: true, created: false, sessionId: 'source' }
  const f = titleFixture()
  assert.deepEqual(await markFailureSession(review, { host: f.host }), { sessionId: 'source', selectedBy: 'notify', status: 'skipped', reason: 'failure-session-not-plugin-created' })
  assert.deepEqual(f.calls.reads, [])
  assert.deepEqual(f.calls.renames, [])
})

test('fallback selects only purpose-specific latest receipt, never source title or historical records', () => {
  const review = { ...row('rejected'), status: 'execution_failed', processingFailure: { kind: 'rework' } }
  review.rounds.at(-1).notify = { sessionId: 'wrong-purpose' }
  assert.deepEqual(failureSessionOf(review), { sessionId: 'handler', selectedBy: 'rework' })
  review.rounds.at(-1).rework = null
  assert.equal(failureSessionOf(review), null)
  review.rounds.unshift({ notify: { sessionId: 'old' }, processingFailure: { sessionId: 'old-failure' } })
  assert.equal(failureSessionOf(review), null)
  review.processingFailure = null
  review.rounds.at(-1).processingFailure = { sessionId: 'round-failure' }
  assert.deepEqual(failureSessionOf(review), { sessionId: 'round-failure', selectedBy: 'processing-failure' })
})

test('unknown identities do nothing and a latest successful attempt never selects an older failed actor', async () => {
  const review = { status: 'execution_failed', source: { sessionId: 'source', title: '【执行失败】source' }, rounds: [{ executions: [{ ok: false, by: { sessionId: 'old-actor' } }, { ok: true }], decisions: [] }] }
  const f = titleFixture()
  assert.deepEqual(await markFailureSession(review, { host: f.host }), { status: 'skipped', reason: 'failure-session-unknown' })
  assert.deepEqual(f.calls.reads, [])
  assert.deepEqual(await markFailureSession({ ...review, status: 'executed' }, { host: f.host }), { status: 'skipped', reason: 'not-execution-failed' })
  for (const id of ['', ' ', 'bad\n', 'x'.repeat(257)]) assert.equal(failureSessionOf({ status: 'execution_failed', processingFailure: { sessionId: id } }), null)
})

test('prefix is idempotent, original whitespace and long title are fully preserved, concurrent calls coalesce', async () => {
  const original = '  原题' + '长'.repeat(1000) + '  '
  const f = titleFixture({ title: original })
  const results = await Promise.all([f.host.markExecutionFailed('s'), f.host.markExecutionFailed('s')])
  assert.equal(results.every(x => x.status === 'marked'), true)
  assert.equal(f.title, PREFIX + original)
  assert.equal(f.calls.renames.length, 1)
  assert.deepEqual(await f.host.markExecutionFailed('s'), { status: 'unchanged', reason: 'already-prefixed' })
  assert.equal(f.calls.renames.length, 1)
  for (const title of [PREFIX + '原题', PREFIX + PREFIX + '旧重复题']) {
    const prefixed = titleFixture({ title })
    assert.equal((await prefixed.host.markExecutionFailed('s')).status, 'unchanged')
    assert.equal(prefixed.title, title)
    assert.equal(prefixed.calls.renames.length, 0)
  }
  assert.deepEqual(f.calls.forbidden, [])
})

test('second title read protects a user rename and never overwrites an already marked fresh title', async () => {
  for (const fresh of ['用户新题', PREFIX + '用户新题']) {
    const f = titleFixture({ read: count => ({ title: count === 1 ? '旧题' : fresh }) })
    const result = await f.host.markExecutionFailed('s')
    assert.equal(result.reason, fresh.startsWith(PREFIX) ? 'already-prefixed' : 'title-changed')
    assert.equal(f.calls.renames.length, 0)
  }
})

test('missing unknown titles read failures and rename failures are bounded and never restore sessions', async () => {
  const cases = [
    [() => null, null, 'title-unavailable'],
    [() => ({ title: null }), null, 'title-unavailable'],
    [() => ({ title: '  ' }), null, 'title-unavailable'],
    [() => ({ exists: false }), null, 'session-missing'],
    [() => { throw Object.assign(new Error('secret path'), { code: 'ENOENT' }) }, null, 'session-missing'],
    [() => { throw new Error('secret raw read exception') }, null, 'title-read-failed'],
    [() => ({ title: 'secret title' }), () => { throw new Error('secret raw rename exception') }, 'rename-failed'],
    [() => ({ title: 'secret title' }), () => ({ error: { message: 'secret payload' } }), 'rename-failed'],
    [count => count === 1 ? { title: 'secret title' } : null, null, 'title-unavailable']
  ]
  for (const [read, rename, reason] of cases) {
    const f = titleFixture({ read, rename })
    const result = await f.host.markExecutionFailed('s')
    assert.equal(result.reason, reason)
    assert.equal(JSON.stringify(result).includes('secret'), false)
    assert.deepEqual(f.calls.forbidden, [])
  }
  assert.deepEqual(await createSessionHost({}).markExecutionFailed('s'), { status: 'unsupported', reason: 'title-api-unavailable' })
  assert.equal((await createSessionHost({}).markExecutionFailed(' ')).reason, 'invalid-session-id')
})

test('audit wrapper allowlists host results and failures, and verifies before title mutation', async () => {
  const review = { status: 'execution_failed', processingFailure: { sessionId: 's' }, rounds: [{ notify: { sessionId: 's', created: true } }] }
  assert.equal((await markFailureSession(review)).status, 'unsupported')
  for (const markExecutionFailed of [async () => { throw new Error('secret') }, async () => ({ status: 'failed', reason: 'secret' }), async () => null]) {
    const result = await markFailureSession(review, { host: { markExecutionFailed } })
    assert.equal(result.status, 'failed')
    assert.equal(JSON.stringify(result).includes('secret'), false)
  }
  const result = await markFailureSession(review, { host: { markExecutionFailed: async () => ({ status: 'marked', reason: 'title-prefixed', title: 'secret' }) } })
  assert.deepEqual(result, { sessionId: 's', selectedBy: 'processing-failure', status: 'marked', reason: 'title-prefixed' })
  const f = titleFixture()
  assert.equal((await markFailureSession(review, { host: f.host, verify: async () => false })).reason, 'review-changed')
  assert.deepEqual(f.calls.reads, [])
})
