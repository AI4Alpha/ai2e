import test from 'node:test'
import assert from 'node:assert/strict'
import { createSessionHost } from '../lib/host/session-host.js'
import { setNotify, setRework, findNotifySession, latestRound } from '../lib/model.js'
import { AI, OWNER, COMMIT, makeFixture, makeSessionHost } from './helpers.js'

function publicHost({ missing = false, archived = [], workspaceId = 'ws-alpha', title = '当前标题', statError, readTitle } = {}) {
  const calls = []
  const registry = { archivedSessionIds: archived, list: () => [{ id: 'ws-alpha', sessionIds: ['s-alpha'] }] }
  const host = createSessionHost({
    sessionPersistence: { stat: async id => { calls.push('stat'); if (statError) throw statError; return missing ? null : { header: { id, workspaceId }, revision: '1' } } },
    workspaceRegistry: registry,
    sessionQuery: { readTitle: readTitle ?? (async () => { calls.push('title'); return { exists: true, title } }) },
    sessionController: { resolveAgent: async () => { calls.push('resolve'); throw Error('must not restore') } },
  })
  return { host, calls, registry }
}

test('public delivery metadata checks current title and workspace without restoring agent', async () => {
  const f = publicHost()
  assert.deepEqual(await f.host.sessionDeliveryState('s-alpha', { workspaceId: 'ws-alpha' }), { kind: 'existing', sessionId: 's-alpha', exists: true, archived: false, title: '当前标题' })
  assert.deepEqual(f.calls, ['stat', 'title'])
  assert.equal(await f.host.sessionExists('s-alpha'), true)
  assert.equal(f.calls.includes('resolve'), false)
  const fallback = publicHost({ workspaceId: null })
  assert.equal((await fallback.host.sessionDeliveryState('s-alpha', { workspaceId: 'ws-alpha' })).kind, 'existing')
})

test('public metadata missing and archived allow replacement, unknown and cross-workspace fail closed', async () => {
  assert.equal((await publicHost({ missing: true }).host.sessionDeliveryState('s-alpha')).reason, 'session-missing')
  const archived = publicHost({ archived: ['s-alpha'] })
  assert.deepEqual(await archived.host.sessionDeliveryState('s-alpha'), { kind: 'new', exists: true, archived: true, reason: 'session-archived' })
  await assert.rejects(archived.host.deliver('s-alpha', 'x'), { code: 'session-archived' })
  assert.equal(archived.calls.includes('resolve'), false)
  assert.equal((await publicHost({ workspaceId: 'ws-beta' }).host.sessionDeliveryState('s-alpha', { workspaceId: 'ws-alpha' })).reason, 'workspace-mismatch')
  assert.equal((await publicHost({ statError: Error('unavailable') }).host.sessionDeliveryState('s-alpha')).kind, 'unknown')
  assert.equal((await publicHost({ readTitle: async () => { throw Error('title unavailable') } }).host.sessionDeliveryState('s-alpha')).kind, 'unknown')
  const archiveUnknown = publicHost(); archiveUnknown.registry.archivedSessionIds = null
  assert.equal((await archiveUnknown.host.sessionDeliveryState('s-alpha')).reason, 'archive-state-unknown')
  assert.equal((await createSessionHost({}).sessionDeliveryState('s-alpha')).kind, 'unknown')
  assert.equal(await createSessionHost({}).sessionExists('s-alpha'), null)
})

test('archive state changes during title read are observed without restore', async () => {
  let fixture
  fixture = publicHost({ readTitle: async () => { fixture.registry.archivedSessionIds.push('s-alpha'); return { title: 'renamed' } } })
  assert.equal((await fixture.host.sessionDeliveryState('s-alpha')).reason, 'session-archived')
  assert.equal(fixture.calls.includes('resolve'), false)
})

function deliveryHost() {
  const titles = { 's-alpha': '来源当前标题' }, states = new Map(), host = makeSessionHost({ titles })
  host.sessionDeliveryState = async (id, { workspaceId } = {}) => {
    assert.equal(workspaceId, 'ws-alpha')
    return states.get(id) ?? { kind: 'existing', sessionId: id, exists: true, archived: false, title: titles[id] ?? '处理当前标题' }
  }
  return { host, states, titles }
}
const submit = async f => (await f.board.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT })).reviewId
const args = reviewId => ({ workspaceId: 'ws-alpha', reviewId })

test('get/list target projections are passive and show current handler title; none never delivers', async t => {
  const { host, titles } = deliveryHost(), f = await makeFixture(t, { sessionHost: () => host })
  const reviewId = await submit(f)
  titles['s-alpha'] = '用户刚改名'
  const before = await f.board.store.get('ws-alpha', reviewId)
  const detail = await f.board.get(OWNER, args(reviewId)), list = await f.board.list(OWNER)
  assert.deepEqual(detail.review.deliveryTarget, { kind: 'existing', sessionId: 's-alpha', title: '用户刚改名' })
  assert.deepEqual(list.reviews.find(r => r.id === reviewId).deliveryTarget, detail.review.deliveryTarget)
  assert.equal(detail.review.sessionLinks.find(link => link.role === 'source').title, '用户刚改名')
  assert.deepEqual(await f.board.store.get('ws-alpha', reviewId), before)
  await f.board.decide(OWNER, { ...args(reviewId), decision: 'rejected', rework: 'none' })
  assert.deepEqual(host.log, { created: [], delivered: [] })
})

for (const reason of ['session-missing', 'session-archived']) test(reason + ' creates only during handling and preserves immutable source', async t => {
  const { host, states } = deliveryHost(), f = await makeFixture(t, { sessionHost: () => host })
  const reviewId = await submit(f)
  states.set('s-alpha', { kind: 'new', exists: reason !== 'session-missing', archived: reason === 'session-archived', reason })
  assert.equal((await f.board.get(OWNER, args(reviewId))).review.deliveryTarget.kind, 'new')
  assert.equal((await f.board.list(OWNER)).reviews[0].deliveryTarget.kind, 'new')
  assert.equal(host.log.created.length, 0)
  const result = await f.board.decide(OWNER, { ...args(reviewId), decision: 'approved' })
  assert.equal(result.notify.created, true)
  assert.equal(host.log.delivered[0].sessionId, 's-new-1')
  assert.equal(result.review.source.sessionId, 's-alpha')
  states.set('s-new-1', { kind: 'new', exists: true, archived: true, reason: 'session-archived' })
  const retry = await f.board.retryNotify(OWNER, args(reviewId))
  assert.equal(retry.retried, false)
  assert.equal(host.log.created.length, 1, 'successful receipt is never replayed because its session was archived')
})

test('decision rechecks metadata changed since preview and unknown never delivers or creates', async t => {
  for (const reason of ['metadata-read-failed', 'workspace-mismatch']) {
    const { host, states } = deliveryHost(), f = await makeFixture(t, { sessionHost: () => host })
    const reviewId = await submit(f)
    assert.equal((await f.board.get(OWNER, args(reviewId))).review.deliveryTarget.kind, 'existing')
    states.set('s-alpha', { kind: 'unknown', reason })
    const result = await f.board.decide(OWNER, { ...args(reviewId), decision: 'approved' })
    assert.equal(result.notify.ok, false)
    assert.equal(result.notify.error, reason)
    assert.deepEqual(host.log, { created: [], delivered: [] })
  }
})

test('modern unknown metadata never probes legacy existence or restores cold agents in get/list', async t => {
  const { host, states } = deliveryHost(), f = await makeFixture(t, { sessionHost: () => host })
  const reviewId = await submit(f)
  states.set('s-alpha', { kind: 'unknown', reason: 'metadata-read-failed' })
  let probes = 0
  host.sessionExists = async () => { probes++; throw Error('must not probe or restore') }
  const result = await f.board.get(OWNER, args(reviewId))
  assert.deepEqual(result.sessions, {})
  assert.equal(result.review.deliveryTarget.kind, 'unknown')
  assert.equal((await f.board.list(OWNER)).reviews[0].deliveryTarget.kind, 'unknown')
  assert.equal(probes, 0)
})

test('legacy host preview is unknown while explicit missing delivery retains compatibility', async t => {
  const host = makeSessionHost({ gone: new Set(['s-alpha']) }), f = await makeFixture(t, { sessionHost: () => host })
  const reviewId = await submit(f)
  assert.equal((await f.board.get(OWNER, args(reviewId))).review.deliveryTarget.kind, 'unknown')
  assert.equal((await f.board.decide(OWNER, { ...args(reviewId), decision: 'approved' })).notify.created, true)
})

test('retry-created handler is reused, receipt histories append, all prior links project with current titles', async t => {
  const { host, states, titles } = deliveryHost(), f = await makeFixture(t, { sessionHost: () => host })
  const reviewId = await submit(f)
  host.setFail('not-persisted')
  await f.board.decide(OWNER, { ...args(reviewId), decision: 'rejected', rework: 'new' })
  host.setFail(null)
  await f.board.retryNotify(OWNER, args(reviewId))
  assert.equal(host.log.created.length, 1, 'failed-created rework handler is reused even mode=new')
  states.set('s-new-1', { kind: 'new', exists: true, archived: true, reason: 'session-archived' })
  await f.board.submit(AI, { ...args(reviewId), ...COMMIT, title: 'revised' })
  await f.board.decide(OWNER, { ...args(reviewId), decision: 'approved' })
  titles['s-new-1'] = '第一处理对话已改名'; titles['s-new-2'] = '第二处理对话'
  const result = await f.board.get(OWNER, args(reviewId))
  assert.equal(result.review.rounds[0].reworkHistory.length, 2)
  assert.equal(result.review.rounds[1].notifyHistory.length, 1)
  assert.equal(result.review.source.sessionId, 's-alpha')
  assert.equal(result.sessionTitles['s-new-1'], '第一处理对话已改名')
  assert.equal(result.review.deliveryTarget.sessionId, 's-new-2')
  assert.ok(result.review.sessionLinks.some(link => link.sessionId === 's-new-1' && link.created && link.archived))
  assert.ok(result.review.sessionLinks.some(link => link.sessionId === 's-new-2' && link.created))
  assert.equal((await f.board.list(OWNER)).reviews[0].sessionLinks.length, result.review.sessionLinks.length)
  await f.board.reportExecution({ ...AI, sessionId: 's-new-2' }, { ...args(reviewId), ok: true, result: 'done' })
  states.set('s-new-2', { kind: 'new', exists: true, archived: true, reason: 'session-archived' })
  assert.equal((await f.board.retryNotify(OWNER, args(reviewId))).retried, false)
  assert.equal(host.log.created.length, 2, 'executed action cannot be replayed')
})

test('archiving after a visible existing preview replaces at handling, never restores or precreates', async t => {
  const { host, states } = deliveryHost(), f = await makeFixture(t, { sessionHost: () => host })
  const reviewId = await submit(f)
  assert.equal((await f.board.list(OWNER)).reviews[0].deliveryTarget.kind, 'existing')
  states.set('s-alpha', { kind: 'new', exists: true, archived: true, reason: 'session-archived' })
  const result = await f.board.decide(OWNER, { ...args(reviewId), decision: 'rejected', rework: 'auto', comment: 'supplement' })
  assert.equal(result.rework.created, true)
  assert.equal(host.log.created.length, 1)
  assert.deepEqual(host.log.delivered.map(item => item.sessionId), ['s-new-1'])
})

test('native creation callback preserves exact new handler ownership when later setup fails', async t => {
  const { host, states } = deliveryHost(), f = await makeFixture(t, { sessionHost: () => host })
  const reviewId = await submit(f)
  states.set('s-alpha', { kind: 'new', exists: false, reason: 'session-missing' })
  host.createSession = async ({ onCreated }) => {
    await onCreated({ workspaceId: 'ws-alpha', sessionId: 'setup-failed-new', created: true })
    throw Object.assign(Error('route setup failed'), { code: 'model-unavailable' })
  }
  const result = await f.board.decide(OWNER, { ...args(reviewId), decision: 'approved' })
  assert.deepEqual([result.notify.ok, result.notify.created, result.notify.sessionId], [false, true, 'setup-failed-new'])
  assert.equal(result.review.source.sessionId, 's-alpha')
  assert.equal(latestRound(result.review).notifyHistory[0].sessionId, 'setup-failed-new')
  assert.equal((await f.board.get(OWNER, args(reviewId))).review.deliveryTarget.sessionId, 'setup-failed-new')
})

test('receipt migration retains old scalar, historical CAS rejects stale writes and targets only intended round', async t => {
  const f = await makeFixture(t), reviewId = await submit(f)
  let review = await f.board.store.get('ws-alpha', reviewId)
  const old = { ok: false, sessionId: 'old', created: true, at: '2026-01-01' }
  review = { ...review, rounds: [{ ...latestRound(review), notify: old }] }
  const updated = setNotify(review, { ok: true, sessionId: 'new', created: true, at: '2026-01-02' }, new Date())
  assert.deepEqual(updated.rounds[0].notifyHistory.map(r => r.sessionId), ['old', 'new'])
  assert.equal(findNotifySession(updated), 'new')
  const expected = { n: 1, submittedAt: latestRound(review).submittedAt, decisionAt: 'stale', decision: 'approved' }
  assert.equal(setRework(updated, { ok: true }, new Date(), expected), updated)
  const decision = { at: 'decision', decision: 'approved' }, round = { ...updated.rounds[0], decisions: [decision] }
  review = { ...updated, round: 2, rounds: [round, { ...round, n: 2, notify: null, notifyHistory: [] }] }
  const written = setNotify(review, { ok: false, sessionId: 'late' }, new Date(), { ...expected, decisionAt: 'decision' })
  assert.equal(written.rounds[0].notifyHistory.length, 3)
  assert.equal(written.rounds[1].notify, null)
})
