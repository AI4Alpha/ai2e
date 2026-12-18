import test from 'node:test'
import assert from 'node:assert/strict'
import { applyBalance } from '../lib/balance.js'
import { createAi2ePort } from '../lib/ai2e-port.js'
import { ModelRoutes } from '../lib/models.js'

// Browser POST contract through the registered HTTP wrapper, real account handler,
// restricted port, ModelRoutes and real MCP JSON-RPC decoding. No profile or network.
// Proxy contract: https://github.com/Wei-Shaw/sub2api/blob/main/backend/internal/server/routes/gateway.go
// /v1/models is OpenAI-shaped; /v1/messages dispatches Gateway.Messages, which
// selects AntigravityGateway.Forward (gateway_handler.go), converting Claude input
// with TransformClaudeToGemini (antigravity_gateway_service.go). Fixture IDs and
// credentials below are synthetic; this tests the real adapter contract, not live service health.
function fixture({ personal = true, rejectCreate = false, modelsStatus = 200, platform = 'antigravity' } = {}) {
  const calls = [], keys = [], registrations = new Map(), cleanups = []
  const base = 'https://key-create-fixture.invalid'
  const group = { id: 42, name: 'Gemini Max Plan', platform, subscription_type: 'subscription' }
  const fetcher = async (url, init) => {
    if (url === base + '/v1/models') {
      calls.push({ name: 'models', args: {} }); assert.equal(init.headers.Authorization, 'Bearer sk-fixture-secret')
      return new Response(JSON.stringify({ data: [{ id: 'gemini-2.5-pro', object: 'model' }, { id: 'claude-sonnet-4-5', object: 'model' }] }), { status: typeof modelsStatus === 'function' ? modelsStatus() : modelsStatus })
    }
    assert.equal(url, base + '/api/v1/mcp', 'only contract fixture endpoints; no real upstream')
    const message = JSON.parse(init.body)
    const reply = result => new Response(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }), { headers: { 'content-type': 'application/json' } })
    if (message.method === 'tools/list') return reply({ tools: ['user_create_api_key', 'user_update_api_key', 'user_reveal_api_key', 'user_list_groups', 'user_list_subscriptions', 'user_list_api_keys', 'user_get_profile'].map(name => ({ name })) })
    assert.equal(message.method, 'tools/call')
    const { name, arguments: args } = message.params
    calls.push({ name, args: structuredClone(args) })
    const envelope = data => reply({ structuredContent: { http_status: 200, result: { code: 0, data } } })
    if (name === 'user_list_groups') return envelope([])
    if (name === 'user_list_subscriptions') return envelope(personal ? [{ status: 'active', group_id: 42, group, expires_at: '2099-01-01T00:00:00Z' }] : [])
    if (name === 'user_create_api_key') {
      if (rejectCreate) return reply({ isError: true, structuredContent: { http_status: 400, result: { code: 400, message: 'sk-fixture-secret private@example.invalid' } } })
      const key = { id: 101, ...args.body, status: 'active', key: 'sk-fixture-secret' }; keys.push(key); return envelope(key)
    }
    if (name === 'user_update_api_key') { Object.assign(keys.find(k => k.id === args.id), args.body); return envelope({ updated: true }) }
    if (name === 'user_reveal_api_key') { assert.equal(args.id, 101); return envelope(keys.find(k => k.id === args.id)) }
    if (name === 'user_list_api_keys') return envelope({ items: keys, total: keys.length })
    if (name === 'user_get_profile') return envelope({ balance: 0 })
    throw new Error('Unexpected fixture tool ' + name)
  }
  const ai2e = { base, validGrant: async () => ({ base, accessToken: 'fixture-grant' }) }
  const providers = {}, records = new Map(), secrets = new Map(); let revision = 1
  const settings = { describe: () => [{ ns: 'llm-pi-ai', value: { providers }, revision }], async mutate(ns, ops, expected) {
    assert.equal(ns, 'llm-pi-ai'); assert.equal(expected, revision)
    for (const op of ops) { assert.equal(op.op, 'set'); assert.equal(op.path[0], 'providers'); if (op.path.length === 3) providers[op.path[1]][op.path[2]] = op.value; else providers[op.path[1]] = op.value }
    revision++
  } }
  const credentials = { set: async (ref, value) => secrets.set(ref, value), unset: async ref => secrets.delete(ref), readRecord: async ref => records.get(ref), modifyRecord: async (ref, fn) => records.set(ref, await fn(records.get(ref))) }
  const routes = new ModelRoutes({ ai2e, credentials, settings: () => settings, fetcher, catalog: async () => undefined })
  const port = createAi2ePort({ requireAi2e: async () => {}, ai2e, routes })
  applyBalance({ get() {}, connection: { fetch: { register(value) { registrations.set(value.path, value); return () => registrations.delete(value.path) } } }, effect(fn) { cleanups.push(fn()) } }, {}, { port: () => port })
  const registered = registrations.get('/api/ai2e.account')
  assert.deepEqual(registered.methods, ['GET', 'POST'])
  assert.equal(registered.requestBody, 'buffered')
  return {
    calls, keys, providers, records, secrets, routes,
    async post(body) { const response = await registered.fetch(new Request('https://host-fixture.invalid/api/ai2e.account', { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })); assert.equal(response.headers.get('cache-control'), 'no-store'); return response.json() },
    dispose() { cleanups.reverse().forEach(fn => fn?.()); routes.lifecycle.abort() },
  }
}

test('Gemini Max Plan browser payload reaches key creation with numeric personal group and quota zero', async t => {
  const f = fixture(); t.after(() => f.dispose())
  const response = await f.post({ action: 'key.create', groupId: 42, name: 'Gemini Max Plan', quota: 0 })
  assert.equal(response.ok, true)
  assert.equal(response.created, true)
  assert.equal(response.id, 101)
  assert.equal(response.name, 'Gemini Max Plan')
  assert.equal(response.groupId, 42)
  assert.equal(response.limits, 'saved')
  assert.equal(response.sync.status, 'synced')
  assert.equal(f.providers['account-s2a-42'].api, 'anthropic-messages')
  assert.equal(f.providers['account-s2a-42'].baseURL, 'https://key-create-fixture.invalid')
  assert.equal(f.providers['account-s2a-42'].models[0].id, 'gemini-2.5-pro')
  assert.equal(f.records.get('account/keys').payload.routes['account-s2a-42'], 101)
  assert.equal(f.secrets.get('ACCOUNT_S2A_42_API_KEY'), 'sk-fixture-secret')
  assert.equal(f.calls.filter(c => c.name === 'user_reveal_api_key').length, 1)
  const creates = f.calls.filter(c => c.name === 'user_create_api_key')
  assert.equal(creates.length, 1)
  assert.deepEqual(creates[0].args.body, { name: 'Gemini Max Plan', group_id: 42 })
  assert.match(creates[0].args.idempotency_key, /^[0-9a-f-]{36}$/)
  assert.deepEqual(f.calls.find(c => c.name === 'user_update_api_key').args, { id: 101, body: { quota: 0 } })
  assert.equal(f.keys.length, 1)
  assert.doesNotMatch(JSON.stringify(response), /sk-fixture|fixture-grant|private@/)
})

test('Antigravity model-discovery failure retains same created key without delete or recreation', async t => {
  const f = fixture({ modelsStatus: 403 }); t.after(() => f.dispose())
  const response = await f.post({ action: 'key.create', groupId: 42, name: 'Gemini Max Plan', quota: 0 })
  assert.equal(response.ok, true); assert.equal(response.id, 101)
  assert.equal(f.keys.length, 1)
  assert.equal(f.calls.filter(c => c.name === 'user_create_api_key').length, 1)
  assert.equal(f.calls.some(c => c.name === 'user_delete_api_key'), false)
  assert.deepEqual(f.providers, {})
  assert.doesNotMatch(JSON.stringify(response), /sk-fixture|fixture-grant/)
})

test('transient failure automatically recovers same ID and key.sync is idempotent at exact settings revision', async t => {
  let requests = 0
  const f = fixture({ modelsStatus: () => ++requests === 1 ? 503 : 200 }); t.after(() => f.dispose())
  const made = await f.post({ action: 'key.create', groupId: 42, name: 'Recovery', quota: 0 })
  assert.equal(made.sync.status, 'synced'); assert.equal(made.id, 101)
  const snapshot = JSON.stringify(f.providers)
  for (let n = 0; n < 2; n++) assert.equal((await f.post({ action: 'key.sync', id: 101 })).sync.status, 'synced')
  assert.equal(JSON.stringify(f.providers), snapshot)
  assert.equal(f.calls.filter(call => call.name === 'user_create_api_key').length, 1)
  assert.equal(f.calls.filter(call => call.name === 'user_update_api_key').length, 1)
  assert.equal(f.calls.some(call => call.name === 'user_delete_api_key'), false)
  assert.deepEqual([...f.routes.importFailed], [])
})

test('manual recovery clears failed cooldown and never recreates key', async t => {
  let status = 503
  const f = fixture({ modelsStatus: () => status }); t.after(() => f.dispose())
  const made = await f.post({ action: 'key.create', groupId: 42, name: 'Recovery', quota: 0 })
  assert.equal(made.sync.status, 'failed')
  assert.equal(f.calls.filter(call => call.name === 'models').length, 3)
  status = 200
  assert.equal((await f.post({ action: 'key.sync', id: 101 })).sync.status, 'synced')
  assert.equal(f.keys.length, 1); assert.equal(f.routes.importFailed.size, 0)
})

test('unsupported protocol stops automatic recovery without model discovery', async t => {
  const f = fixture({ platform: 'unsupported-fixture' }); t.after(() => f.dispose())
  const made = await f.post({ action: 'key.create', groupId: 42, name: 'Unsupported', quota: 0 })
  assert.equal(made.sync.status, 'unsupported')
  assert.equal(f.calls.filter(call => call.name === 'user_list_api_keys').length, 1)
  assert.equal(f.calls.filter(call => call.name === 'models').length, 0)
})

test('HTTP wrapper rejects malformed JSON and unknown actions without an MCP write', async t => {
  const f = fixture(); t.after(() => f.dispose())
  for (const body of ['{', { action: 'key.unknown', groupId: 42 }]) assert.deepEqual(await f.post(body), { ok: false, reason: 'invalid' })
  assert.equal(f.calls.length, 0)
})

test('creation rejects nonpersonal IDs and string IDs before upstream writes', async t => {
  const f = fixture({ personal: false }); t.after(() => f.dispose())
  for (const groupId of [42, '42']) assert.deepEqual(await f.post({ action: 'key.create', groupId, name: 'Gemini Max Plan', quota: 0 }), { ok: false, reason: 'invalid' })
  assert.equal(f.calls.some(c => c.name === 'user_create_api_key'), false)
})

test('upstream create failure stays sanitized and does not retry creation', async t => {
  const f = fixture({ rejectCreate: true }); t.after(() => f.dispose())
  const response = await f.post({ action: 'key.create', groupId: 42, name: 'Gemini Max Plan', quota: 0 })
  assert.equal(response.ok, false)
  assert.equal(f.calls.filter(c => c.name === 'user_create_api_key').length, 1)
  assert.doesNotMatch(JSON.stringify(response), /sk-fixture|fixture-grant|private@/)
})
