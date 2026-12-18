import test from 'node:test'
import assert from 'node:assert/strict'
import { decide, latestRound } from '../lib/model.js'
import { AI, OWNER, COMMIT, makeFixture } from './helpers.js'

// All storage is makeFixture's temporary root; these host ports only record calls.
function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}
function pausedHost(stage) {
  const entered = deferred(), released = deferred()
  const created = [], delivered = []
  let paused = false
  async function pause(current) {
    if (current !== stage || paused) return
    paused = true
    entered.resolve()
    await released.promise
  }
  const host = {
    async sessionDeliveryState(sessionId, { workspaceId } = {}) {
      assert.equal(workspaceId, 'ws-alpha')
      return sessionId === 's-alpha'
        ? { kind: 'new', exists: false, reason: 'session-missing' }
        : { kind: 'existing', exists: true, archived: false, title: 'isolated handler' }
    },
    async createSession({ workspaceId, onCreated }) {
      assert.equal(workspaceId, 'ws-alpha')
      const sessionId = 'isolated-handler-' + (created.length + 1)
      created.push(sessionId)
      await onCreated?.({ workspaceId, sessionId, created: true })
      await pause('create')
      return { sessionId }
    },
    async deliver(sessionId) {
      delivered.push(sessionId)
      await pause('deliver')
      return { messageId: 'isolated-message-' + delivered.length }
    },
  }
  return { host, entered: entered.promise, release: released.resolve, created, delivered }
}
const args = reviewId => ({ workspaceId: 'ws-alpha', reviewId })
async function assertSingleDelivery(board, reviewId, port) {
  const stored = await board.store.get('ws-alpha', reviewId)
  assert.deepEqual(port.created, ['isolated-handler-1'])
  assert.deepEqual(port.delivered, ['isolated-handler-1'])
  assert.equal(stored.source.sessionId, 's-alpha')
  assert.equal(latestRound(stored).notifyHistory.length, 1)
  assert.equal(latestRound(stored).notifyHistory[0].ok, true)
  assert.equal(board.processingPosts.size, 0, 'admission releases after completion')
}

for (const stage of ['create', 'deliver']) test('initial ' + stage + ' in flight rejects retry before a second delivery', { timeout: 15000 }, async t => {
  const port = pausedHost(stage)
  const { board } = await makeFixture(t, { reviewer: { auto: false }, sessionHost: () => port.host })
  const { reviewId } = await board.submit(AI, { ...args(), ...COMMIT })
  const first = board.decide(OWNER, { ...args(reviewId), decision: 'approved' })
  try {
    await port.entered
    await assert.rejects(board.retryNotify(OWNER, args(reviewId)), { code: 'CONFLICT' })
  } finally {
    port.release()
    await first
  }
  await assertSingleDelivery(board, reviewId, port)
  assert.equal((await board.retryNotify(OWNER, args(reviewId))).retried, false, 'successful receipt stays idempotent')
})

for (const stage of ['create', 'deliver']) test('retry ' + stage + ' owns admission before a competing initial post', { timeout: 15000 }, async t => {
  const port = pausedHost(stage)
  const { board, clock } = await makeFixture(t, { reviewer: { auto: false }, sessionHost: () => port.host })
  const { reviewId } = await board.submit(AI, { ...args(), ...COMMIT })
  // Seed the persisted decision only, simulating a process with no delivery receipt yet.
  const approved = await board.store.update('ws-alpha', reviewId, current => decide(current, { decision: 'approved', by: OWNER, now: clock.date() }))
  const first = board.retryNotify(OWNER, args(reviewId))
  try {
    await port.entered
    const competing = await board.postDecisionLifecycle(approved, { decision: 'approved' })
    assert.equal(competing.notify, null, 'post observes the in-flight owner without delivery')
    assert.equal(port.created.length, 1)
    assert.equal(port.delivered.length, stage === 'deliver' ? 1 : 0)
  } finally {
    port.release()
    await first
  }
  await assertSingleDelivery(board, reviewId, port)
  const latePost = await board.postDecisionLifecycle(approved, { decision: 'approved' })
  assert.equal(latePost.notify, null, 'successful retry receipt prevents stale initial post after lock release')
  await assertSingleDelivery(board, reviewId, port)
})
