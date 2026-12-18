import test from 'node:test'
import assert from 'node:assert/strict'
import { NativePermissionBoard } from '../lib/native-permission.js'
import { attachNativePermissions } from '../lib/host/native-permission-host.js'
import { OWNER, makeFixture } from './helpers.js'

const respond = async ({ decision }) => ({ accepted: true, decision })
const open = (board, extra = {}) => board.open({ requestId: 'native-1', sessionId: 's-alpha', workspaceId: 'ws-alpha', scope: 'once', ...extra }, { respond })

test('permission bridge keeps the request and projects delegatedBy; the digest is unchanged by it', () => {
  const board = new NativePermissionBoard({ clock: () => 0 })
  const plain = open(board)
  assert.equal(plain.delegatedBy, undefined)
  const delegated = open(board, { requestId: 'native-2', delegatedBy: 'linear-agent' })
  assert.equal(delegated.delegatedBy, 'linear-agent')
  assert.equal(board.list({ sessionId: 's-alpha' }).length, 2, 'the bridge (used by the Linear comment channel) still lists it')
  assert.equal(open(board, { requestId: 'native-2', delegatedBy: 'linear-agent' }).id, delegated.id, 'same request opens idempotently')
})

const tick = () => new Promise(resolve => setImmediate(resolve))
function hostFixture(origin, { timeoutMs = 1000 } = {}) {
  let listener, current, responder, nextCalls = 0
  const agent = { id: 'agent-1', session: { id: 'session-1', header: { workspaceId: 'workspace-1', title: 'renamed task' } } }
  current = agent
  const opened = [], settled = []
  const ctx = { agents: { get: () => current }, approval: { effectivePolicy: () => 'ask' },
    get(key) { return key === 'linearSessionOrigin' ? origin : this[key] },
    on(_event, fn) { listener = fn; return () => {} } }
  const dispose = attachNativePermissions(ctx, { timeoutMs, permissions: {
    open(input, port) { opened.push(input); responder = port.respond; return input },
    settle(id, result) { settled.push({ id, ...result }); return true }
  } })
  const abort = new AbortController()
  const request = { agent, signal: abort.signal, toolName: 'bash', callId: 'c1' }
  return { agent, opened, settled, abort, dispose, request,
    start: () => listener(request, () => { nextCalls++; return 'rejected' }),
    replaceAgent: () => { current = { ...agent } },
    respond: decision => responder({ decision }), nextCalls: () => nextCalls }
}

test('native host uses only strict trusted service ownership, never a delegation title', async () => {
  for (const value of [true, false, undefined, null, 'unknown', 'true', 1, { owns: true }, 'throw', 'missing']) {
    const calls = []
    const origin = value === 'missing' ? undefined : { async ownsSession(id) {
      calls.push(id)
      if (value === 'throw') throw Error('unavailable ledger')
      return value
    } }
    const f = hostFixture(origin)
    if (value !== true) f.agent.session.header.title = '【Linear委托】forged title'
    const pending = f.start()
    await tick()
    assert.equal(f.opened.length, 1)
    assert.equal(f.opened[0].delegatedBy, value === true ? 'linear-agent' : undefined)
    assert.deepEqual(calls, value === 'missing' ? [] : ['session-1'])
    assert.equal(f.request.signal, f.abort.signal)
    assert.equal((await f.respond('approved')).accepted, true)
    assert.equal(await pending, 'allowed-once')
    assert.equal((await f.respond('rejected')).accepted, false)
    assert.equal(f.settled.length, 1)
    assert.equal(f.nextCalls(), 0)
    f.dispose()
  }
})

test('provenance completes before exposure; rename preserves service-owned identity', async () => {
  const query = Promise.withResolvers()
  const f = hostFixture({ ownsSession: () => query.promise })
  const pending = f.start()
  await tick()
  assert.equal(f.opened.length, 0)
  f.agent.session.header.title = 'another title'
  query.resolve(true)
  await tick()
  assert.equal(f.opened[0].delegatedBy, 'linear-agent')
  f.abort.abort()
  assert.equal(await pending, 'cancelled')
  f.dispose()
})

test('pending provenance cannot open late after cancellation, disposal, agent replacement or timeout', async () => {
  for (const change of ['abort', 'dispose', 'agent', 'timeout']) {
    const query = Promise.withResolvers()
    const f = hostFixture({ ownsSession: () => query.promise }, { timeoutMs: change === 'timeout' ? 10 : 1000 })
    const pending = f.start()
    await tick()
    assert.equal(f.opened.length, 0)
    if (change === 'abort') f.abort.abort()
    if (change === 'dispose') f.dispose()
    if (change === 'agent') f.replaceAgent()
    if (change === 'timeout') await new Promise(resolve => setTimeout(resolve, 25))
    if (change !== 'agent') assert.equal(await pending, change === 'dispose' ? 'unavailable' : 'cancelled')
    query.resolve(true)
    assert.equal(await pending, ['abort', 'timeout'].includes(change) ? 'cancelled' : 'unavailable')
    await tick()
    assert.equal(f.opened.length, 0, change)
    assert.equal(f.nextCalls(), 0, change)
    f.dispose()
  }
})

test('review list hides Linear delegation permission requests but get-by-id and the bridge still see them', async (t) => {
  const f = await makeFixture(t)
  const plain = open(f.board.permissions, { requestId: 'plain-1' })
  const delegated = open(f.board.permissions, { requestId: 'linear-1', delegatedBy: 'linear-agent' })
  const rows = (await f.board.list(OWNER)).reviews
  assert.ok(rows.some((r) => r.id === plain.id), 'ordinary conversation requests stay in the list')
  assert.ok(!rows.some((r) => r.id === delegated.id), 'delegated requests are not listed')
  const counts = (await f.board.list(OWNER)).counts
  assert.equal(counts.pending, 1, 'badge counts exclude the hidden request')
  assert.equal(f.board.permissions.list({ sessionId: 's-alpha' }).length, 2)
  const detail = await f.board.get(OWNER, { workspaceId: 'ws-alpha', reviewId: delegated.id })
  assert.equal(detail.review.id, delegated.id)
})
