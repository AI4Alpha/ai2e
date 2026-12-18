import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { markFailureSession, EXECUTION_FAILED_PREFIX as PREFIX } from '../lib/failure-session.js'
import { createSessionHost } from '../lib/host/session-host.js'
import { AI, OWNER, COMMIT, makeFixture, makeSessionHost } from './helpers.js'

const workspaceId = 'ws-alpha'
const skipped = (sessionId, selectedBy) => ({ sessionId, selectedBy, status: 'skipped', reason: 'failure-session-not-plugin-created' })
function titlesFixture(title = '用户原标题') {
  const reads = [], writes = []
  let current = title
  const host = createSessionHost({
    sessionQuery: { readTitle: async id => { reads.push(id); return { title: current } } },
    sessionController: { rename: async input => { writes.push(input); current = input.title } }
  })
  return { host, reads, writes, get title() { return current } }
}
const failedActor = () => ({ status: 'execution_failed', rounds: [{ notify: { sessionId: 'source', created: false }, executions: [{ ok: false, by: { sessionId: 'actor' } }] }] })

test('created=false source reuse cannot read or rename a title even if it already has failure prefixes', async () => {
  for (const title of ['用户原标题', PREFIX + '用户原标题', PREFIX + PREFIX + '旧重复标题']) {
    const f = titlesFixture(title)
    const review = { status: 'execution_failed', source: { sessionId: 'source' }, processingFailure: { kind: 'execution', sessionId: 'source' }, rounds: [{ notify: { sessionId: 'source', created: false } }] }
    assert.deepEqual(await markFailureSession(review, { host: f.host }), skipped('source', 'processing-failure'))
    assert.deepEqual(f.reads, [])
    assert.deepEqual(f.writes, [])
    assert.equal(f.title, title)
  }
})

test('any historical explicit creation receipt owns only the same current actor, not another handler', async () => {
  for (const purpose of ['notify', 'rework']) {
    const f = titlesFixture(), review = failedActor()
    review.rounds.unshift({ [purpose]: { sessionId: 'actor', created: true, ok: false } })
    assert.equal((await markFailureSession(review, { host: f.host })).status, 'marked')
    assert.deepEqual(f.reads, ['actor', 'actor'])
    assert.deepEqual(f.writes, [{ sessionId: 'actor', title: PREFIX + '用户原标题' }])
  }
  const f = titlesFixture(), review = failedActor()
  review.rounds.unshift({ notify: { sessionId: 'historical-owned-handler', created: true } })
  assert.deepEqual(await markFailureSession(review, { host: f.host }), skipped('actor', 'execution-actor'))
  assert.deepEqual(f.reads, [])
  assert.deepEqual(f.writes, [])
})

test('trusted ownership callback must return literal true and errors fail closed before title access', async () => {
  for (const outcome of [false, undefined, null, 1, 'true', { created: true }, new Error('private ledger error')]) {
    const f = titlesFixture(), probed = []
    const result = await markFailureSession(failedActor(), { host: f.host, isPluginCreated: async id => { probed.push(id); if (outcome instanceof Error) throw outcome; return outcome } })
    assert.deepEqual(result, skipped('actor', 'execution-actor'))
    assert.deepEqual(probed, ['actor'])
    assert.deepEqual(f.reads, [])
    assert.deepEqual(f.writes, [])
  }
  const f = titlesFixture(), probed = []
  assert.equal((await markFailureSession(failedActor(), { host: f.host, isPluginCreated: async id => { probed.push(id); return true } })).status, 'marked')
  assert.deepEqual(probed, ['actor'])
  assert.deepEqual(f.writes, [{ sessionId: 'actor', title: PREFIX + '用户原标题' }])
})

test('owned current actor never spreads an existing or duplicate prefix to another title', async () => {
  for (const title of [PREFIX + '已有标题', PREFIX + PREFIX + '历史重复标题']) {
    const f = titlesFixture(title), review = failedActor()
    review.rounds[0].rework = { sessionId: 'actor', created: true }
    const result = await markFailureSession(review, { host: f.host })
    assert.equal(result.status, 'unchanged')
    assert.equal(result.reason, 'already-prefixed')
    assert.deepEqual(f.reads, ['actor'])
    assert.deepEqual(f.writes, [])
    assert.equal(f.title, title)
  }
})

// Every service/ledger file is under makeFixture's temporary root. Host ports
// only record calls: no real session is read, renamed, created, or archived.
async function serviceFixture(t, options = {}) {
  const title = titlesFixture(), host = makeSessionHost(options)
  host.markExecutionFailed = id => title.host.markExecutionFailed(id)
  const f = await makeFixture(t, { reviewer: { auto: false }, sessionHost: () => host })
  const submitted = await f.board.submit(AI, { workspaceId, ...COMMIT })
  const outcome = await f.board.decide(OWNER, { workspaceId, reviewId: submitted.reviewId, decision: 'approved' })
  return { ...f, ...title, titleHost: title, host, reviewId: submitted.reviewId, outcome }
}

test('service reused source failure remains learnable but cannot read or rename the source title', async t => {
  const f = await serviceFixture(t)
  assert.equal(f.outcome.notify.created, false)
  const result = await f.board.reportExecution(AI, { workspaceId, reviewId: f.reviewId, ok: false, result: 'isolated failure' })
  assert.deepEqual(result.learning.failureTitle, skipped('s-alpha', 'execution-actor'))
  assert.deepEqual(f.reads, [])
  assert.deepEqual(f.writes, [])
  const pending = await f.board.learningPending(AI, { workspaceId })
  assert.ok(pending.samples.some(row => row.category === 'execution-failure'))
  assert.equal(f.host.log.created.length, 0)
})

test('service creation ledger authorizes the same actor without a created notification receipt', async t => {
  const f = await serviceFixture(t)
  assert.equal(f.outcome.notify.created, false)
  assert.equal(await f.board.sessionArchive.recordCreated({ workspaceId, sessionId: 's-alpha', created: true }), true)
  const result = await f.board.reportExecution(AI, { workspaceId, reviewId: f.reviewId, ok: false, result: 'isolated failure' })
  assert.equal(result.learning.failureTitle.status, 'marked')
  assert.deepEqual(f.reads, ['s-alpha', 's-alpha'])
  assert.deepEqual(f.writes, [{ sessionId: 's-alpha', title: PREFIX + '用户原标题' }])
})

test('wrong workspace and damaged creation ledgers never authorize service title access', async t => {
  for (const mode of ['wrong-workspace', 'broken-json', 'created-false', 'wrong-session']) await t.test(mode, async t => {
    const f = await serviceFixture(t)
    await f.board.sessionArchive.recordCreated({ workspaceId: mode === 'wrong-workspace' ? 'ws-beta' : workspaceId, sessionId: 's-alpha', created: true })
    if (mode !== 'wrong-workspace') {
      const content = mode === 'broken-json' ? '{broken' : JSON.stringify({ format: 'workbench-review-session-owner@1', workspaceId, sessionId: mode === 'wrong-session' ? 'other' : 's-alpha', created: mode !== 'created-false' })
      await writeFile(f.board.sessionArchive.file('s-alpha'), content)
    }
    const result = await f.board.reportExecution(AI, { workspaceId, reviewId: f.reviewId, ok: false, result: 'isolated failure' })
    assert.deepEqual(result.learning.failureTitle, skipped('s-alpha', 'execution-actor'))
    assert.deepEqual(f.reads, [])
    assert.deepEqual(f.writes, [])
    assert.equal((await f.board.store.get(workspaceId, f.reviewId)).status, 'execution_failed')
  })
})

test('create-success notify-failure ledger still authorizes the created actor if receipt ownership is absent', async t => {
  const f = await serviceFixture(t, { gone: new Set(['s-alpha']), fail: 'notify-failed' })
  const created = f.host.log.created[0].sessionId
  assert.equal(f.outcome.notify.ok, false)
  assert.equal(await f.board.sessionArchive.owns({ workspaceId, sessionId: created }), true)
  // Migration-shaped receipt: ownership must come from the service creation ledger.
  await f.board.store.update(workspaceId, f.reviewId, current => { current.rounds[0].notify = { ok: false, sessionId: created }; return current })
  f.workspaces[0].sessionIds.push(created)
  const result = await f.board.reportExecution({ ...AI, sessionId: created }, { workspaceId, reviewId: f.reviewId, ok: false, result: 'isolated actor failure' })
  assert.equal(result.learning.failureTitle.status, 'marked')
  assert.equal(result.learning.failureTitle.sessionId, created)
  assert.deepEqual(f.reads, [created, created])
  assert.deepEqual(f.writes, [{ sessionId: created, title: PREFIX + '用户原标题' }])
})
