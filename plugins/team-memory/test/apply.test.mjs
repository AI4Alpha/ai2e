// Host wiring: per-agent memory context and guidance, subagent inheritance, the per-turn activity
// record from tool results, and the page route reading it back.
import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ME = uuid(1)

function fakeServer() {
  const datasets = [{ id: uuid(10), name: 'wb:me', ownerId: ME }]
  const data = [{ id: uuid(20), dataset: uuid(10), text: 'always answer in Chinese', createdAt: '2026-12-08T00:00:00' }]
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  return async (url, init) => {
    const path = new URL(url).pathname
    if (path === '/api/v1/ai4a/me') return json({ id: ME, email: 'me@example.com' })
    if (path === '/api/v1/datasets') return json(datasets)
    if (path === '/api/v1/recall') return json([])
    let m = /^\/api\/v1\/datasets\/([^/]+)\/data$/.exec(path)
    if (m) return json(data.filter((d) => d.dataset === m[1]).map((d) => ({ id: d.id, createdAt: d.createdAt })))
    m = /\/data\/([^/]+)\/raw$/.exec(path)
    if (m) return new Response(data.find((d) => d.id === m[1])?.text ?? '')
    return new Response('{}', { status: 404 })
  }
}

function fakeCtx() {
  const listeners = new Map()
  const tools = []
  let route
  const ctx = {
    logger: { warn() {} },
    on(name, fn) { (listeners.get(name) ?? listeners.set(name, []).get(name)).push(fn); return () => {} },
    effect(fn) { fn() },
    inject(_deps, fn) {
      fn({
        effect: (f) => f(),
        tools: { register: (tool) => { tools.push(tool); return () => {} } },
        connection: { fetch: { register: (r) => { route = r; return () => {} } } },
      })
    },
    get(name) {
      if (name === 'workbenchIdentity') return { accessToken: async () => 'tok' }
      if (name === 'agents') return { get: (id) => agents.get(id) }
      return undefined
    },
  }
  const agents = new Map()
  return { ctx, listeners, tools, agents, route: () => route }
}

function fakeAgent(id, header) {
  const own = new Map()
  const sections = []
  return {
    id,
    session: { header: { id, cwd: process.cwd(), ...header }, seq: 0, eventAt: () => undefined, snapshotEvents: () => [] },
    own, sections,
    ctx: {
      on(name, fn) { own.set(name, fn); return () => own.delete(name) },
      effect() {},
      systemPrompt: { section: (s) => { sections.push(s); return () => {} } },
    },
  }
}

const userMessage = (text) => ({ id: 'm-' + text, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } })

test('apply wires memory context, guidance, subagent inheritance and the turn memory bar', async (t) => {
  const realFetch = globalThis.fetch
  globalThis.fetch = fakeServer()
  t.after(() => { globalThis.fetch = realFetch })
  const host = fakeCtx()
  const saved = []
  apply(host.ctx, { endpoint: 'https://memory.example', autoReview: false }, { residentStore: { load: () => null, save: (v) => saved.push(v) } })

  const parent = fakeAgent('s-parent', {})
  host.agents.set('s-parent', parent)
  for (const listener of host.listeners.get('agent/created')) listener({ agent: parent })
  assert.ok(parent.own.has('agent/pre-step'))
  assert.match(parent.sections[0].text(), /# Workbench memory/)

  const message = userMessage('hello')
  const decision = await parent.own.get('agent/pre-step')({ step: 1, turn: 4, messages: [message] }, async () => ({ kind: 'enter', messages: [message] }))
  assert.match(decision.messages[1].content[0].text, /Personal memory[^\n]*\n- always answer in Chinese/)

  // A memory save in that turn is recorded for the memory bar.
  for (const listener of host.listeners.get('tools/result')) {
    listener({ name: 'workbench_memory_save', agent: parent, arguments: { content: 'deploys go through docker_local' } },
      { value: { saved: true, dataset_id: uuid(10), scope: 'personal', name: '个人全局' } })
  }
  const response = await host.route().fetch(new Request('http://x/api/team-memory', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'turn', sessionId: 's-parent', turn: 4 }),
  }))
  const payload = await response.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.activity.resident, 1)
  assert.deepEqual(payload.activity.writes.map((w) => [w.kind, w.name, w.text]), [['save', '个人全局', 'deploys go through docker_local']])
  assert.equal(payload.reviewing, false)

  // A subagent gets its own context; the parent's recall lines are passed down (none here), and no review tracker.
  const child = fakeAgent('s-child', { parentSession: 's-parent', origin: 'subagent', delegationDepth: 1 })
  for (const listener of host.listeners.get('agent/created')) listener({ agent: child })
  assert.ok(child.own.has('agent/pre-step'))
  assert.ok(!child.own.has('agent/turn-stopping'))
  assert.ok(parent.own.has('agent/turn-stopping'))

  // The background reviewer itself gets no memory hooks.
  const reviewer = fakeAgent('wbmem-review-x', {})
  for (const listener of host.listeners.get('agent/created')) listener({ agent: reviewer })
  assert.equal(reviewer.own.size, 0)
})
