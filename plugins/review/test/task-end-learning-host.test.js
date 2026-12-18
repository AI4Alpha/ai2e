import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { attachTaskEndLearning } from '../lib/host/task-end-learning.js'

const sample = key => ({ sampleKey: key, reviewId: 'review-' + key, category: 'failure' })
function fixture(options = {}) {
  const id = randomUUID(), listeners = new Set(), messages = [], logs = [], reads = []
  const agent = { id, session: { id, header: { parentSession: 'parent' } }, steer(message) { messages.push(message) } }
  // Completion, idle inference and all session/tool mutation APIs are forbidden.
  Object.defineProperty(agent, 'status', { get() { throw Error('must not infer completion from idle') } })
  let live = agent, pending = { workspaceId: 'workspace', samples: [sample('one')] }, offCalls = 0
  const forbidden = () => { throw Error('forbidden mutation') }
  const service = { pendingLearningForSession(sessionId) { reads.push(sessionId); return pending }, syncReview: forbidden, learningPending: forbidden, completeReviewLearning: forbidden }
  const ctx = {
    agents: { get(key) { assert.equal(key, id); return live }, create: forbidden },
    sessionController: { create: forbidden, resolveAgent: forbidden },
    tools: { get(name, scope) { assert.equal(scope, agent); return ['review_learning_pending', 'review_learning_complete'].includes(name) ? { name } : undefined }, execute: forbidden },
    on(event, fn) { assert.equal(event, 'agent/turn-stopping'); listeners.add(fn); return () => { offCalls++; listeners.delete(fn) } }
  }
  const opts = { getService: () => service, logger: { warn: code => logs.push(code) }, ...options }
  let dispose = attachTaskEndLearning(ctx, opts)
  const abort = new AbortController()
  const emit = () => Promise.all([...listeners].map(fn => fn({ agent, turn: 1, signal: abort.signal })))
  return { ctx, agent, abort, messages, logs, reads, service, emit, setLive(value) { live = value }, setPending(value) { pending = value },
    get dispose() { return dispose }, listeners, offCalls: () => offCalls,
    reattach() { dispose(); dispose = attachTaskEndLearning(ctx, opts) } }
}

test('same original child session gets one bounded reminder; samples remain unmodified and no completion is declared', async () => {
  const f = fixture(), pending = Object.freeze({ workspaceId: 'workspace', samples: Object.freeze([Object.freeze(sample('one'))]) })
  f.setPending(pending)
  await f.emit(); await f.emit()
  assert.equal(f.messages.length, 1); assert.equal(f.dispose.count, 1)
  assert.deepEqual(f.reads, [f.agent.id, f.agent.id])
  const message = f.messages[0], text = message.content[0].text
  assert.equal(message.role, 'user'); assert.equal(message.source.kind, 'user'); assert.ok(message.id)
  assert.match(text, /not proof of task completion/)
  assert.match(text, /Inspect the original task/)
  assert.match(text, /Only if that work is actually complete/)
  assert.match(text, /review_learning_pending and then review_learning_complete/)
  assert.match(text, /Never fabricate task_completed/)
  assert.match(text, /no authority to execute or replay/)
  assert.match(text, /automatically create.change skill rules/)
  assert.ok(text.length < 1400)
  assert.doesNotMatch(text, /task_completed["': =]+true/)
  assert.deepEqual(pending.samples, [sample('one')]); f.dispose()
})

test('fingerprint is order independent, process-memoized across reattach, with one more pass for new samples', async () => {
  const f = fixture(), a = sample('a'), b = sample('b')
  f.setPending({ workspaceId: 'workspace', samples: [a, b] }); await f.emit()
  f.setPending({ workspaceId: 'workspace', samples: [b, a, a] }); await f.emit()
  f.reattach(); await f.emit(); assert.equal(f.messages.length, 1)
  f.setPending({ workspaceId: 'workspace', samples: [b, a, sample('new')] }); await f.emit(); await f.emit()
  assert.equal(f.messages.length, 2); assert.equal(f.dispose.count, 1)
  f.setPending({ workspaceId: 'workspace', samples: [a, b] }); await f.emit(); assert.equal(f.messages.length, 2); f.dispose()
})

test('serial stopping listener awaits asynchronous steer before returning', async () => {
  const f = fixture(), gate = Promise.withResolvers(), entered = Promise.withResolvers()
  f.agent.steer = message => { f.messages.push(message); entered.resolve(); return gate.promise }
  let ended = false
  const work = f.emit().then(() => { ended = true })
  await entered.promise; await Promise.resolve(); assert.equal(ended, false)
  gate.resolve(); await work; assert.equal(f.dispose.count, 1); f.dispose()
})

test('closed, replacement and failed passive identity lookup skip without reading samples', async () => {
  for (const kind of ['closed', 'replacement', 'lookup']) {
    const f = fixture()
    if (kind === 'lookup') f.ctx.agents.get = () => { throw Error('secret-error') }
    else f.setLive(kind === 'closed' ? undefined : {})
    await f.emit(); await f.emit()
    assert.equal(f.reads.length, 0); assert.equal(f.messages.length, 0)
    assert.equal(f.logs.length, 1); assert.doesNotMatch(f.logs.join(), /secret-error/); f.dispose()
  }
})

test('already-aborted and unavailable scoped learning tools skip; no global fallback', async () => {
  for (const kind of ['abort', 'missing-tool', 'missing-tools', 'throw-tools']) {
    const f = fixture()
    if (kind === 'abort') f.abort.abort()
    if (kind === 'missing-tool') f.ctx.tools.get = (name, agent) => { assert.equal(agent, f.agent); return name === 'review_learning_pending' ? {} : undefined }
    if (kind === 'missing-tools') delete f.ctx.tools
    if (kind === 'throw-tools') f.ctx.tools.get = () => { throw Error('unavailable') }
    await f.emit(); assert.equal(f.messages.length, 0); assert.equal(f.reads.length, 0); f.dispose()
  }
})

test('abort, replacement, session rebind, tools disappearing and disposal during read reject late reminder', async () => {
  for (const kind of ['abort', 'replacement', 'session', 'tools', 'dispose']) {
    const f = fixture(), gate = Promise.withResolvers(), entered = Promise.withResolvers()
    f.service.pendingLearningForSession = () => { entered.resolve(); return gate.promise }
    const work = f.emit(); await entered.promise
    if (kind === 'abort') f.abort.abort()
    if (kind === 'replacement') f.setLive({})
    if (kind === 'session') f.agent.session = { id: f.agent.id }
    if (kind === 'tools') f.ctx.tools.get = () => undefined
    if (kind === 'dispose') f.dispose()
    gate.resolve({ workspaceId: 'workspace', samples: [sample('one')] })
    await work; await Promise.resolve(); assert.equal(f.messages.length, 0); f.dispose()
  }
})

test('disposal removes listener once and releases a hanging read; late resolution is inert', async () => {
  const f = fixture(), gate = Promise.withResolvers(), entered = Promise.withResolvers()
  f.service.pendingLearningForSession = () => { entered.resolve(); return gate.promise }
  const work = f.emit(); await entered.promise; f.dispose(); f.dispose(); await work
  assert.equal(f.listeners.size, 0); assert.equal(f.offCalls(), 1)
  gate.resolve({ workspaceId: 'workspace', samples: [sample('one')] }); await delay(0)
  await f.emit(); assert.equal(f.messages.length, 0)
})

test('read failure and invalid metadata are contained with bounded fixed logger codes', async () => {
  const f = fixture()
  f.service.pendingLearningForSession = () => { throw Error('private audit contents') }
  await f.emit(); await f.emit(); assert.deepEqual(f.logs, ['review: task-end-learning/read-failed'])
  f.service.pendingLearningForSession = () => ({ samples: [{ sampleKey: 'bad' }] })
  await f.emit(); await f.emit(); assert.equal(f.messages.length, 0)
  assert.equal(f.logs.length, 2); assert.doesNotMatch(f.logs.join(), /private audit|bad/); f.dispose()
})

test('service lookup failures and missing service API are contained', async () => {
  for (const getService of [() => { throw Error('private lookup') }, () => ({}), async () => { throw Error('private async lookup') }]) {
    const f = fixture({ getService }); await f.emit(); await f.emit()
    assert.equal(f.messages.length, 0); assert.equal(f.logs.length, 1); assert.doesNotMatch(f.logs.join(), /private/); f.dispose()
  }
})

test('empty pending samples do not steer or count', async () => {
  const f = fixture(); f.setPending({ workspaceId: null, samples: [] }); await f.emit()
  assert.equal(f.messages.length, 0); assert.equal(f.dispose.count, 0); f.dispose()
})

test('failed steer is not retried for unchanged fingerprint even on next stopping pass', async () => {
  const f = fixture(); let calls = 0
  f.agent.steer = () => { calls++; throw Error('delivery may already be durable') }
  await f.emit(); await f.emit(); assert.equal(calls, 1); assert.equal(f.dispose.count, 0)
  assert.deepEqual(f.logs, ['review: task-end-learning/steer-failed']); f.dispose()
})

test('a hanging lookup is bounded and cannot steer after timeout', async () => {
  const f = fixture({ timeoutMs: 10 }), gate = Promise.withResolvers()
  f.service.pendingLearningForSession = () => gate.promise
  await f.emit(); assert.deepEqual(f.logs, ['review: task-end-learning/timeout'])
  gate.resolve({ workspaceId: 'workspace', samples: [sample('one')] }); await delay(0)
  assert.equal(f.messages.length, 0); f.dispose()
})

test('concurrent events reserve one insertion; injected capability checks are cancellable', async () => {
  const f = fixture(); await Promise.all([f.emit(), f.emit()]); assert.equal(f.messages.length, 1); f.dispose()
  const gate = Promise.withResolvers(), entered = Promise.withResolvers()
  const g = fixture({ hasLearningTools: () => { entered.resolve(); return gate.promise } })
  const work = g.emit(); await entered.promise; g.abort.abort(); await work
  gate.resolve(true); await delay(0); assert.equal(g.messages.length, 0); g.dispose()
})

test('trusted Linear sessions never access learning tools or service; forged titles remain ordinary', async () => {
  for (const kind of ['trusted', 'false', 'missing', 'throws']) {
    let services = 0, tools = 0
    const f = fixture({ getService() { services++; return f.service }, hasLearningTools() { tools++; return true } })
    f.agent.session.header.title = 'Linear issue A4A-2281'
    if (kind !== 'missing') f.ctx.linearSessionOrigin = { async ownsSession(id) { assert.equal(id, f.agent.session.id); if (kind === 'throws') throw Error('offline'); return kind === 'trusted' } }
    await f.emit()
    const expected = kind === 'trusted' ? 0 : 1
    assert.equal(services, expected); assert.equal(f.reads.length, expected); assert.equal(f.messages.length, expected)
    if (!expected) assert.equal(tools, 0)
    f.dispose()
  }
})

test('late provenance after cancellation, disposal or rebind never accesses learning service', async () => {
  for (const kind of ['abort', 'dispose', 'agent', 'session', 'timeout']) {
    let services = 0
    const f = fixture({ timeoutMs: 10, getService() { services++; return f.service } }), gate = Promise.withResolvers()
    f.ctx.linearSessionOrigin = { ownsSession: () => gate.promise }
    const work = f.emit()
    if (kind === 'abort') f.abort.abort()
    if (kind === 'dispose') f.dispose()
    if (kind === 'agent') f.setLive({})
    if (kind === 'session') f.agent.session = { id: f.agent.id }
    if (kind === 'timeout') await delay(20)
    gate.resolve(false); await work; await delay(0)
    assert.equal(services, 0); assert.equal(f.reads.length, 0); assert.equal(f.messages.length, 0); f.dispose()
  }
})
