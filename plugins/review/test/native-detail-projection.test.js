import test from 'node:test'
import assert from 'node:assert/strict'
import { AI, OWNER, COMMIT, makeFixture, makeSessionHost } from './helpers.js'

for (const kind of ['permission', 'question']) {
  test(kind + ' detail hydrates current source title/existence without delivery actions', async t => {
    const titles = { 's-alpha': 'Current conversation' }
    const host = makeSessionHost({ titles })
    const fx = await makeFixture(t, { sessionHost: () => host })
    let responses = 0
    const native = fx.board[kind === 'permission' ? 'permissions' : 'questions']
    const record = native.open({ requestId: 'native-title', sessionId: 's-alpha', workspaceId: 'ws-alpha',
      ...(kind === 'question' ? { questions: [{ id: 'q', question: 'Continue?' }] } : { requestedMode: 'danger-full-access', scope: 'once' })
    }, { respond: async () => { responses++; throw Error('must not respond on read') } })
    const get = () => fx.board.get(OWNER, { workspaceId: 'ws-alpha', reviewId: record.id })
    const first = await get()
    assert.equal(first.sessionTitles['s-alpha'], 'Current conversation')
    assert.equal(first.sessions['s-alpha'], true)
    assert.equal(first.review.sessionLinks.find(link => link.role === 'source').title, 'Current conversation')
    assert.equal(first.review.deliveryTarget, undefined)
    assert.equal(first.review.source.sessionId, 's-alpha')
    assert.deepEqual(first.review.source, record.source)
    titles['s-alpha'] = 'Renamed conversation'
    assert.equal((await get()).sessionTitles['s-alpha'], 'Renamed conversation')
    delete titles['s-alpha']
    assert.deepEqual((await get()).sessionTitles, {})
    host.sessionTitle = async () => { throw Error('title unavailable') }
    assert.equal((await get()).review.id, record.id)
    host.sessionExists = async () => false
    fx.clock.state.now += 30_000
    assert.equal((await get()).sessions['s-alpha'], false)
    assert.deepEqual(native.get({ workspaceId: 'ws-alpha', id: record.id }), record)
    await assert.rejects(fx.board.get(null, { workspaceId: 'ws-alpha', reviewId: record.id }), { code: 'FORBIDDEN' })
    await assert.rejects(fx.board.get(OWNER, { workspaceId: 'ws-beta', reviewId: record.id }), { code: 'FORBIDDEN' })
    await assert.rejects(fx.board.get(OWNER, { workspaceId: 'missing', reviewId: record.id }), { code: 'NOT_FOUND' })
    assert.equal(responses, 0)
    assert.deepEqual(host.log, { created: [], delivered: [] })
  })
}

test('regular review detail retains current titles and delivery projection', async t => {
  const titles = { 's-alpha': 'Current review conversation' }
  const host = makeSessionHost({ titles })
  host.sessionDeliveryState = async (id, scope) => {
    assert.equal(id, 's-alpha'); assert.deepEqual(scope, { workspaceId: 'ws-alpha' })
    return { kind: 'existing', exists: true, archived: false }
  }
  const fx = await makeFixture(t, { sessionHost: () => host })
  const { reviewId } = await fx.board.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT })
  const get = () => fx.board.get(OWNER, { workspaceId: 'ws-alpha', reviewId })
  assert.equal((await get()).review.deliveryTarget.title, 'Current review conversation')
  titles['s-alpha'] = 'Renamed review conversation'
  const result = await get()
  assert.equal(result.sessionTitles['s-alpha'], titles['s-alpha'])
  assert.deepEqual(result.review.deliveryTarget, { kind: 'existing', sessionId: 's-alpha', title: titles['s-alpha'] })
  assert.deepEqual(host.log, { created: [], delivered: [] })
})
