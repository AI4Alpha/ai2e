import { toolCallOf } from '../lib/host/native-permission-host.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { attachNativePermissions } from '../lib/host/native-permission-host.js'

function fixture(options = {}) {
  let listener, policy = 'ask', live
  const agent = { id: 'agent-1', session: { id: 'session-1', header: { workspaceId: 'workspace-1' } } }; live = agent
  const opened = [], settled = []
  const ctx = { agents: { get: id => id === agent.id ? live : undefined }, approval: { effectivePolicy: () => policy }, on(event, fn, opts) { assert.equal(event, 'approval/request'); assert.equal(opts.prepend, true); listener = fn; return () => {} } }
  const permissions = { open(input, control) { opened.push({ input, control }); return input }, settle(id, result) { settled.push({ id, ...result }); return true } }
  const dispose = attachNativePermissions(ctx, { permissions, logger: { warn() {} }, ...options })
  const abort = new AbortController(), native = Promise.withResolvers()
  let nextCalls = 0, operations = 0, requests = 0
  const request = Object.freeze({ agent, signal: abort.signal, toolName: 'bash', callId: 'call-1', reason: 'escalate sandbox to danger-full-access: test' })
  return { agent, ctx, request, opened, settled, abort, native, dispose, permissions, setPolicy: p => { policy = p }, stale: () => { live = {} },
    start: () => { requests++; return Promise.resolve(listener(request, () => { nextCalls++; return native.promise })).then(outcome => { if (outcome === 'allowed-once') operations++; return outcome }) },
    nextCalls: () => nextCalls, operations: () => operations, requests: () => requests }
}
const tick = () => delay(0)

test('review grants the same original request once without creating a native interaction', async () => {
  const f = fixture(); const result = f.start(); await tick()
  assert.match(f.opened[0].input.requestId, /^[a-z0-9]{16}$/)
  assert.equal(f.opened[0].input.sessionId, f.agent.session.id)
  assert.equal(f.opened[0].input.requestedMode, 'danger-full-access')
  assert.deepEqual(await f.opened[0].control.respond({ decision: 'approved' }), { accepted: true, decision: 'approved' })
  assert.equal(await result, 'allowed-once'); assert.equal(f.nextCalls(), 0)
  assert.equal(f.requests(), 1); assert.equal(f.operations(), 1)
  assert.equal(f.abort.signal.aborted, false)
  f.native.resolve('rejected'); await tick(); assert.equal(f.settled.length, 1)
  assert.equal((await f.opened[0].control.respond({ decision: 'approved' })).accepted, false)
  f.dispose()
})

test('review rejection never runs the operation or native factory', async () => {
  const f = fixture(); const result = f.start(); await tick()
  await f.opened[0].control.respond({ decision: 'rejected' })
  assert.equal(await result, 'rejected'); assert.equal(f.settled[0].state, 'rejected')
  assert.equal(f.operations(), 0); assert.equal(f.nextCalls(), 0)
  assert.equal((await f.opened[0].control.respond({ decision: 'approved' })).accepted, false); f.dispose()
})

test('native unavailable does not preempt a functioning review channel', async () => {
  const f = fixture(); const result = f.start(); f.native.resolve('unavailable'); await tick()
  assert.equal(f.settled.length, 0)
  await f.opened[0].control.respond({ decision: 'rejected' }); assert.equal(await result, 'rejected'); f.dispose()
})

test('abort, timeout and disposal settle distinctly and reject late grants', async () => {
  for (const kind of ['abort','timeout','dispose']) {
    const f = fixture({ timeoutMs: 10 }); const result = f.start(); await tick()
    if (kind === 'abort') f.abort.abort(); else if (kind === 'dispose') f.dispose(); else await delay(20)
    assert.equal(await result, kind === 'dispose' ? 'unavailable' : 'cancelled')
    assert.equal(f.settled[0].state, kind === 'timeout' ? 'expired' : kind === 'dispose' ? 'unavailable' : 'cancelled')
    assert.equal(f.operations(), 0); assert.equal(f.nextCalls(), 0)
    assert.equal((await f.opened[0].control.respond({ decision: 'approved' })).accepted, false); f.dispose()
  }
})

test('never policy or stale live agent fails closed including changes while pending', async () => {
  for (const kind of ['never','stale']) {
    const f = fixture(); const result = f.start(); await tick()
    if (kind === 'never') f.setPolicy('never'); else f.stale()
    assert.equal((await f.opened[0].control.respond({ decision: 'approved' })).accepted, false)
    assert.equal(await result, 'unavailable'); assert.equal(f.settled[0].state, 'unavailable'); f.dispose()
  }
  const f = fixture(); f.setPolicy('never'); assert.equal(await f.start(), 'rejected'); assert.equal(f.nextCalls(), 0); f.dispose()
})

test('hanging open is bounded by abort and timeout, and projection rejection fails closed', async () => {
  for (const kind of ['abort','timeout','reject']) {
    const f=fixture({timeoutMs:10})
    f.permissions.open=()=>kind==='reject'?Promise.reject(Error('offline')):new Promise(()=>{})
    const result=f.start(); await tick()
    if(kind==='abort') f.abort.abort()
    else if(kind==='timeout') await delay(20)
    assert.equal(await result,kind==='reject'?'unavailable':'cancelled')
    assert.equal(f.settled[0].state,kind==='reject'?'unavailable':kind==='timeout'?'expired':'cancelled')
    f.dispose()
  }
})

test('abort during asynchronous open cannot project a false approval', async () => {
  const gate = Promise.withResolvers(), f = fixture()
  const original = f.permissions.open; f.permissions.open = (input, control) => { original(input, control); return gate.promise }
  const result = f.start(); await tick()
  const receipt = f.opened[0].control.respond({ decision: 'approved' }); f.abort.abort(); gate.resolve({})
  assert.equal(await result, 'cancelled'); assert.equal((await receipt).accepted, false)
  assert.equal(f.settled[0].state, 'cancelled'); f.dispose()
})

test('fallback calls native exactly once only before responder exposure', async () => {
  for (const kind of ['missing-open', 'missing-settle', 'workspace-unavailable']) {
    const f = fixture()
    if (kind === 'missing-open') f.permissions.open = undefined
    else if (kind === 'missing-settle') f.permissions.settle = undefined
    else delete f.agent.session.header.workspaceId
    const result = f.start(); await tick()
    assert.equal(f.nextCalls(), 1); assert.equal(f.opened.length, 0); assert.equal(f.settled.length, 0)
    f.native.resolve('allowed-once')
    assert.equal(await result, 'allowed-once'); assert.equal(f.operations(), 1)
    await tick(); assert.equal(f.nextCalls(), 1); f.dispose()
  }
})

test('invalid policy, stale agent and pre-abort cannot reach unsupported fallback', async () => {
  for (const kind of ['never', 'stale', 'abort']) {
    const f = fixture(); f.permissions.open = undefined
    if (kind === 'never') f.setPolicy('never')
    else if (kind === 'stale') f.stale()
    else f.abort.abort()
    assert.equal(await f.start(), kind === 'never' ? 'rejected' : kind === 'abort' ? 'cancelled' : 'unavailable')
    assert.equal(f.operations(), 0); assert.equal(f.nextCalls(), 0); f.dispose()
  }
})

test('open throw or rejection after exposure fails closed without native fallback', async () => {
  for (const kind of ['throw', 'reject']) {
    const f = fixture(), open = f.permissions.open
    f.permissions.open = (input, control) => {
      open(input, control)
      if (kind === 'throw') throw Error('projection failed after exposure')
      return Promise.reject(Error('readiness failed after exposure'))
    }
    assert.equal(await f.start(), 'unavailable')
    assert.equal(f.nextCalls(), 0); assert.equal(f.operations(), 0)
    assert.equal(f.opened[0].control.signal.aborted, true)
    assert.equal((await f.opened[0].control.respond({ decision: 'approved' })).accepted, false)
    f.dispose()
  }
})

test('synchronous responder callback waits for assigned async opening promise', async () => {
  const f = fixture(), open = f.permissions.open
  let receipt
  f.permissions.open = async (input, control) => {
    const row = open(input, control); receipt = control.respond({ decision: 'approved' }); return row
  }
  assert.equal(await f.start(), 'allowed-once'); assert.equal((await receipt).accepted, true)
  assert.equal(f.nextCalls(), 0); assert.equal(f.operations(), 1); assert.equal(f.settled.length, 1); f.dispose()
})

test('dispose before queued open prevents projection or native fallback', async () => {
  const f = fixture(), result = f.start(); f.dispose()
  assert.equal(await result, 'unavailable')
  assert.equal(f.opened.length, 0); assert.equal(f.nextCalls(), 0); assert.equal(f.operations(), 0)
})

test('late opening after abort timeout or disposal cannot revive responder or fallback', async () => {
  for (const kind of ['abort', 'timeout', 'dispose']) {
    const gate = Promise.withResolvers(), f = fixture({ timeoutMs: 10 }), open = f.permissions.open
    let control
    f.permissions.open = async (input, capability) => {
      control = capability; await gate.promise; return open(input, capability)
    }
    const result = f.start(); await tick()
    if (kind === 'abort') f.abort.abort()
    else if (kind === 'dispose') f.dispose()
    else await delay(20)
    assert.equal(await result, kind === 'dispose' ? 'unavailable' : 'cancelled')
    assert.equal(control.signal.aborted, true)
    gate.resolve(); await tick()
    assert.equal(f.settled.at(-1).reason, 'late-open')
    assert.equal((await control.respond({ decision: 'approved' })).accepted, false)
    assert.equal(f.nextCalls(), 0); assert.equal(f.operations(), 0); f.dispose()
  }
})

test('settlement failure or invalidation while approval opening waits never grants', async () => {
  for (const kind of ['settle-false', 'settle-throw', 'dispose', 'never', 'stale']) {
    const gate = Promise.withResolvers(), f = fixture(), open = f.permissions.open
    f.permissions.open = (input, control) => { open(input, control); return gate.promise }
    const result = f.start(); await tick()
    const receipt = f.opened[0].control.respond({ decision: 'approved' })
    if (kind === 'settle-false') f.permissions.settle = () => false
    else if (kind === 'settle-throw') f.permissions.settle = () => { throw Error('offline') }
    else if (kind === 'dispose') f.dispose()
    else if (kind === 'never') f.setPolicy('never')
    else f.stale()
    gate.resolve()
    assert.equal(await result, 'unavailable'); assert.equal((await receipt).accepted, false)
    assert.equal(f.operations(), 0); assert.equal(f.nextCalls(), 0); f.dispose()
  }
})

test('pre-exposure workspace readiness cancellation never opens either interaction', async () => {
  for (const kind of ['abort', 'timeout', 'dispose', 'never']) {
    const gate = Promise.withResolvers(), f = fixture({ timeoutMs: 10 })
    delete f.agent.session.header.workspaceId
    f.ctx.workspaceRegistry = { list: () => [{ id: 'workspace-1', sessionIds: [f.agent.session.id] }], initializeDefault: () => gate.promise }
    const result = f.start(); await tick()
    if (kind === 'abort') f.abort.abort()
    else if (kind === 'dispose') f.dispose()
    else if (kind === 'never') f.setPolicy('never')
    else await delay(20)
    gate.resolve({ id: 'workspace-1' })
    assert.equal(await result, kind === 'abort' || kind === 'timeout' ? 'cancelled' : 'unavailable')
    assert.equal(f.opened.length, 0); assert.equal(f.nextCalls(), 0); assert.equal(f.operations(), 0); f.dispose()
  }
})

test('native fallback rejection is contained and never retries or opens review', async () => {
  const f = fixture(); delete f.agent.session.header.workspaceId
  const result = f.start(); await tick(); assert.equal(f.nextCalls(), 1)
  f.native.reject(Error('native unavailable'))
  assert.equal(await result, 'unavailable')
  assert.equal(f.operations(), 0); assert.equal(f.opened.length, 0); assert.equal(f.nextCalls(), 1); f.dispose()
})

test('toolCallOf reads the command of a direct call and of a run_code sub-call from the session log, bounded and never throwing', () => {
  const events = [
    { type: 'tool/call', data: { callId: 'c1', name: 'bash', arguments: JSON.stringify({ command: 'rm -f ~/x.txt', description: 'cleanup' }) } },
    { type: 'tool/ptc-dispatch-start', data: { subCallId: 'c2:ptc:1', name: 'bash', arguments: { command: 'node a.mjs', sandbox_permissions: 'danger-full-access', justification: 'why' } } },
    { type: 'tool/call', data: { callId: 'c3', name: 'run_code', arguments: JSON.stringify({ code: 'await tools.bash({})' }) } },
  ]
  const session = { seq: 3, snapshotEvents: () => events }
  assert.equal(toolCallOf(session, 'c1').command, 'rm -f ~/x.txt')
  assert.deepEqual(toolCallOf(session, 'c2:ptc:1').arguments, { command: 'node a.mjs', sandbox_permissions: 'danger-full-access', justification: 'why' })
  assert.equal(toolCallOf(session, 'c3').command, 'await tools.bash({})')
  assert.equal(toolCallOf(session, 'missing'), null)
  assert.equal(toolCallOf({ seq: 1, snapshotEvents() { throw new Error('x') } }, 'c1'), null)
  assert.equal(toolCallOf(null, 'c1'), null)
  assert.equal(toolCallOf({ seq: 1, snapshotEvents: () => [{ type: 'tool/call', data: { callId: 'big', name: 'bash', arguments: { command: 'x'.repeat(9000) } } }] }, 'big').command.length, 4001)
})
