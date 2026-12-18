// Host CAS: real ReviewBoard + ReviewRemote with isolated temporary storage only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { defineReviewRemote } from '../lib/host/remote-core.js'
import { contentRevision } from '../lib/model.js'
import { AI, COMMIT, GUEST, OWNER, makeFixture, makeSessionHost, readyModels, rejects } from './helpers.js'

const input = (reviewId, extra = {}) => ({ workspaceId: 'ws-alpha', reviewId, ...extra })
const get = async (board, reviewId) => (await board.get(OWNER, input(reviewId))).review
const object = (type, version) => ({ ...COMMIT, type, key: type + ':' + version, content: 'Current ' + type + ' content ' + version, evidence: 'diff ' + version, action: { description: type, params: { version } } })

test('scan content/action refresh in the same round invalidates displayed list/detail revision', async (t) => {
  const fx = await makeFixture(t, { reviewer: { auto: false }, notifyOnApprove: false })
  for (const type of ['commit', 'push']) {
    const sink = fx.board.scanSink()
    const { reviewId } = await sink.create('ws-alpha', object(type, 'one'))
    const shown = await get(fx.board, reviewId)
    assert.match(shown.contentRevision, /^[a-f0-9]{64}$/)
    const row = (await fx.board.list(OWNER)).reviews.find((r) => r.id === reviewId)
    assert.equal(row.contentRevision, shown.contentRevision)
    await sink.revise('ws-alpha', reviewId, object(type, 'two'))
    const refreshed = await get(fx.board, reviewId)
    assert.equal(refreshed.round, shown.round)
    assert.notEqual(refreshed.contentRevision, shown.contentRevision)
    for (const decision of ['approved', 'rejected']) {
      const error = await rejects(fx.board.decide(OWNER, input(reviewId, { decision, rework: 'none', expectedRevision: shown.contentRevision })), 'CONFLICT')
      assert.equal(error.details.reason, 'STALE_REVISION')
      assert.equal((await get(fx.board, reviewId)).status, 'pending')
    }
    const result = await fx.board.decide(OWNER, input(reviewId, { decision: 'approved', expectedRevision: refreshed.contentRevision }))
    assert.equal(result.review.status, 'approved')
    assert.equal(result.review.contentRevision, refreshed.contentRevision)
  }
})

test('old-round decisions cannot approve identical resubmission; blank rejection requires no rework', async (t) => {
  const host = makeSessionHost()
  const fx = await makeFixture(t, { sessionHost: () => host, notifyOnApprove: false })
  const { reviewId } = await fx.board.submit(AI, input(undefined, COMMIT))
  const first = await get(fx.board, reviewId)
  const rejected = await fx.board.decide(OWNER, input(reviewId, { decision: 'rejected', comment: '  ', rework: 'none', expectedRevision: first.contentRevision }))
  assert.equal(rejected.review.rounds[0].decisions[0].comment, '')
  assert.equal(rejected.rework, null)
  assert.equal(rejected.review.rounds[0].rework, null)
  assert.deepEqual(host.log, { created: [], delivered: [] })
  await fx.board.submit(AI, input(reviewId, COMMIT))
  const second = await get(fx.board, reviewId)
  assert.equal(second.round, 2)
  assert.notEqual(second.contentRevision, first.contentRevision)
  const error = await rejects(fx.board.decide(OWNER, input(reviewId, { decision: 'approved', expectedRevision: first.contentRevision })), 'CONFLICT')
  assert.equal(error.details.reason, 'STALE_REVISION')
  const approved = await fx.board.decide(OWNER, input(reviewId, { decision: 'approved', expectedRevision: second.contentRevision }))
  assert.equal(approved.review.rounds[1].decisions[0].comment, '')
})

test('initial review progress does not invalidate displayed authoritative content or approve high risk', async (t) => {
  const fx = await makeFixture(t, { notifyOnApprove: false })
  const { reviewId } = await fx.board.submit(AI, input(undefined, { ...COMMIT, riskTags: ['production'] }))
  const shown = await get(fx.board, reviewId)
  let started, finish
  const running = new Promise((resolve) => { started = resolve })
  const completion = new Promise((resolve) => { finish = resolve })
  const reviewTask = fx.board.startInitialReview('ws-alpha', reviewId, async () => { started(); return completion })
  await running
  const progress = await get(fx.board, reviewId)
  assert.equal(progress.rounds[0].initialReview.status, 'running')
  assert.notEqual(progress.updatedAt, shown.updatedAt)
  assert.equal(progress.contentRevision, shown.contentRevision)
  finish('pass: looks fine')
  await reviewTask
  const reviewed = await get(fx.board, reviewId)
  assert.equal(reviewed.rounds[0].initialReview.status, 'done')
  assert.equal(reviewed.status, 'pending')
  assert.equal(reviewed.contentRevision, shown.contentRevision)
  const approved = await fx.board.decide(OWNER, input(reviewId, { decision: 'approved', expectedRevision: shown.contentRevision }))
  assert.equal(approved.review.risk.level, 'high')
  assert.equal(approved.review.status, 'approved')
})

test('queued scan description and decision compare atomically inside the real store mutation lock', async (t) => {
  const fx = await makeFixture(t, { notifyOnApprove: false, reviewer: { auto: false } })
  const sink = fx.board.scanSink()
  const { reviewId } = await sink.create('ws-alpha', object('commit', 'one'))
  const shown = await get(fx.board, reviewId)
  let entered, release
  const locked = new Promise((resolve) => { entered = resolve })
  const held = new Promise((resolve) => { release = resolve })
  const blocker = fx.board.store.update('ws-alpha', reviewId, async (current) => { entered(); await held; return current })
  await locked
  const scan = sink.describe('ws-alpha', reviewId, { content: 'Updated scan description after opening the popup' })
  const failed = rejects(fx.board.decide(OWNER, input(reviewId, { decision: 'approved', expectedRevision: shown.contentRevision })), 'CONFLICT')
  release()
  await blocker
  await scan
  assert.equal((await failed).details.reason, 'STALE_REVISION')
  const current = await get(fx.board, reviewId)
  assert.equal(current.status, 'pending')
  assert.equal(current.rounds[0].decisions.length, 0)
  assert.notEqual(current.contentRevision, shown.contentRevision)
})


test('revision uses full raw content and canonical nested params, not lifecycle noise', async (t) => {
  const fx = await makeFixture(t)
  const { reviewId } = await fx.board.submit(AI, input(undefined, { ...COMMIT, content: 'x'.repeat(350) + 'one' }))
  const review = await get(fx.board, reviewId)
  const token = review.contentRevision
  const changed = structuredClone(review)
  changed.rounds[0].content = 'x'.repeat(350) + 'two'
  assert.notEqual(contentRevision(changed), token, 'hash is not truncated list content')
  const reordered = structuredClone(review)
  reordered.rounds[0].action.params = { z: { b: 2, a: 1 }, a: [1, 2] }
  const orderToken = contentRevision(reordered)
  reordered.rounds[0].action.params = { a: [1, 2], z: { a: 1, b: 2 } }
  assert.equal(contentRevision(reordered), orderToken)
  reordered.rounds[0].action.params.a.reverse()
  assert.notEqual(contentRevision(reordered), orderToken)
  const noise = structuredClone(review)
  noise.updatedAt = '2099-01-01T00:00:00.000Z'
  noise.rounds[0].submittedAt = noise.updatedAt
  noise.rounds[0].origin.at = noise.updatedAt
  noise.rounds[0].revision = 900
  noise.rounds[0].describer = { status: 'failed', at: noise.updatedAt }
  noise.status = 'approved'
  assert.equal(contentRevision(noise), token)
  for (const patch of [
    (r) => { r.rounds[0].action.description = 'Different action' },
    (r) => { r.rounds[0].risk = { level: 'high', tags: ['production'], reasons: [] } },
    (r) => { r.rounds[0].origin.reason = 'Different reason' },
    (r) => { r.rounds[0].evidence += ' changed' },
  ]) {
    const current = structuredClone(review)
    patch(current)
    assert.notEqual(contentRevision(current), token)
  }
})

test('Remote forwards CAS and retains owner/terminal guards, with optional blank comments', async (t) => {
  const host = makeSessionHost()
  const fx = await makeFixture(t)
  class FakeBase { constructor(ctx) { this.ctx = ctx } }
  const Remote = () => () => {}
  const Cls = defineReviewRemote({ Base: FakeBase, Remote, registry: () => fx.registry, clock: fx.clock.date, modelSettings: readyModels(), sessionHost: () => host })
  const ctx = { typert: { register() {} }, invocation: { peer: { principal: { kind: 'owner' } } } }
  const remote = new Cls(ctx, { root: fx.root, reviewer: { auto: false }, notifyOnApprove: false, describer: { enabled: false } })
  const board = await remote.localService()
  const { reviewId } = await board.submit(AI, input(undefined, COMMIT))
  const shown = (await remote.getReview(input(reviewId))).value.review
  const listed = (await remote.listReviews({})).value.reviews.find((row) => row.id === reviewId)
  assert.equal(listed.contentRevision, shown.contentRevision)
  for (const expectedRevision of [null, '', 1, {}, 'a'.repeat(63), 'A'.repeat(64), 'a'.repeat(64) + '\n']) {
    assert.equal((await remote.decide(input(reviewId, { decision: 'approved', expectedRevision }))).error.code, 'INVALID')
  }
  for (const actor of [AI, GUEST, { ...OWNER, via: 'in-process' }]) {
    await rejects(board.decide(actor, input(reviewId, { decision: 'approved', expectedRevision: shown.contentRevision })), 'FORBIDDEN')
  }
  ctx.invocation.peer.principal.kind = 'guest'
  assert.equal((await remote.decide(input(reviewId, { decision: 'rejected', rework: 'none', expectedRevision: shown.contentRevision }))).error.code, 'FORBIDDEN')
  ctx.invocation.peer.principal.kind = 'owner'
  const stale = await remote.decide(input(reviewId, { decision: 'approved', expectedRevision: '0'.repeat(64) }))
  assert.deepEqual([stale.ok, stale.error.code, stale.error.details.reason], [false, 'CONFLICT', 'STALE_REVISION'])
  const rejected = await remote.decide(input(reviewId, { decision: 'rejected', rework: 'none', comment: '   ', expectedRevision: shown.contentRevision }))
  assert.equal(rejected.value.review.status, 'rejected')
  assert.equal(rejected.value.review.rounds[0].decisions[0].comment, '')
  assert.deepEqual(host.log, { created: [], delivered: [] })
  assert.equal((await remote.decide(input(reviewId, { decision: 'approved', expectedRevision: shown.contentRevision }))).error.code, 'CONFLICT')
  await board.submit(AI, input(reviewId, COMMIT))
  assert.equal((await remote.decide(input(reviewId, { decision: 'approved', expectedRevision: shown.contentRevision }))).error.details.reason, 'STALE_REVISION')
  // Same-round scan revisions also cross the real Remote wire boundary, not just ReviewBoard.
  const sink = board.scanSink()
  const scanned = await sink.create('ws-alpha', object('push', 'one'))
  const displayed = (await remote.getReview(input(scanned.reviewId))).value.review
  await sink.revise('ws-alpha', scanned.reviewId, object('push', 'two'))
  const late = await remote.decide(input(scanned.reviewId, { decision: 'approved', expectedRevision: displayed.contentRevision }))
  assert.equal(late.error.details.reason, 'STALE_REVISION')
  const refreshed = (await remote.getReview(input(scanned.reviewId))).value.review
  assert.equal(refreshed.round, displayed.round)
  assert.equal(refreshed.status, 'pending')
  assert.equal((await remote.decide(input(scanned.reviewId, { decision: 'rejected', rework: 'none', expectedRevision: refreshed.contentRevision }))).value.review.status, 'rejected')
  // Omitted token remains backward-compatible; terminal states still cannot be decided again.
  assert.equal((await remote.decide(input(reviewId, { decision: 'approved' }))).value.review.status, 'approved')
  assert.equal((await remote.decide(input(reviewId, { decision: 'rejected', rework: 'none' }))).error.code, 'CONFLICT')
  await board.reportExecution(AI, input(reviewId, { ok: true, result: 'fake test execution' }))
  assert.equal((await remote.decide(input(reviewId, { decision: 'approved' }))).error.code, 'CONFLICT')
  const pending = await board.submit(AI, input(undefined, COMMIT))
  await board.scanSink().withdraw('ws-alpha', pending.reviewId, 'fake object gone')
  assert.equal((await remote.decide(input(pending.reviewId, { decision: 'approved' }))).error.code, 'CONFLICT')
})
