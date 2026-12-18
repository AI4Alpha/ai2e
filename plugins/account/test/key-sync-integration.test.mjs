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
function fixture({ modelsStatus = 200, platform = 'antigravity' } = {}) {
  const calls = [], keys = [{ id: 101, group_id: 42, name: 'Existing fixture', status: 'active', key: 'sk-fixture-secret' }], registrations = new Map(), cleanups = []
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
    if (name === 'user_list_subscriptions') return envelope([{ status: 'active', group_id: 42, group, expires_at: '2099-01-01T00:00:00Z' }])
    if (/user_(create|delete|update)_api_key/.test(name)) throw new Error('Business mutation forbidden in key.sync')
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
    calls, keys, providers, records, secrets,
    revision: () => revision,
    async post(body) { const response = await registered.fetch(new Request('https://host-fixture.invalid/api/ai2e.account', { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })); assert.equal(response.headers.get('cache-control'), 'no-store'); return response.json() },
    dispose() { cleanups.reverse().forEach(fn => fn?.()); routes.lifecycle.abort() },
  }
}

test('same existing key recovers from failed import via independent key.sync without business writes', async t => {
  let healthy = false
  const f = fixture({ modelsStatus: () => healthy ? 200 : 503 }); t.after(() => f.dispose())
  const failed = await f.post({ action: 'key.sync', id: 101 })
  assert.equal(failed.ok, true)
  assert.deepEqual(f.providers, {})
  assert.equal(f.revision(), 1)
  healthy = true
  const recovered = await f.post({ action: 'key.sync', id: 101 })
  assert.equal(recovered.ok, true)
  assert.ok(f.providers['account-s2a-42'])
  assert.equal(f.records.get('account/keys').payload.routes['account-s2a-42'], 101)
  assert.equal(f.revision(), 2)
  assert.equal(f.keys.length, 1)
  assert.equal(f.calls.some(c => /user_(create|delete|update)_api_key/.test(c.name)), false)
  assert.doesNotMatch(JSON.stringify([failed, recovered]), /sk-fixture|fixture-grant/)
})

test('unsupported existing key remains pending without model fetches or retry event loops', async t => {
  const f = fixture({ platform: 'unsupported-fixture' }); t.after(() => f.dispose())
  for (let i = 0; i < 3; i++) {
    const response = await f.post({ action: 'key.sync', id: 101 })
    assert.equal(response.ok, true)
    assert.deepEqual(f.providers, {})
  }
  const count = f.calls.length
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.calls.length, count)
  assert.equal(f.calls.some(c => c.name === 'models' || /user_(create|delete|update|reveal)_api_key/.test(c.name)), false)
  assert.equal(f.revision(), 1)
})
