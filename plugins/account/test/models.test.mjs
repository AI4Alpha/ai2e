import test from 'node:test'
import assert from 'node:assert/strict'
import { resetCatalogCache, enrichModels } from '../lib/model-catalog.js'
import { createAi2ePort } from '../lib/ai2e-port.js'
import { createAccountHandler } from '../lib/ai2e-route.js'
import { ModelRoutes, routeKey, credentialName, parseModels, publicGroup, uniqueRouteName, eligibleGroups } from '../lib/models.js'

test('personal eligible groups join stable IDs without cross-user or partial entitlement guesses', () => {
  const now = Date.parse('2026-12-01T00:00:00Z')
  const billing = [{ id: 1, name: 'Billing', platform: 'openai' }]
  const active = id => ({ status: 'active', group_id: id, expires_at: '2027-01-01T00:00:00Z', group: { id, name: 'Plan ' + id, platform: 'openai' } })
  assert.deepEqual(eligibleGroups(billing, [active(2), active(1)], now).map(g => g.id), [1, 2])
  assert.deepEqual(eligibleGroups(billing, [active(3)], now).map(g => g.id), [1, 3])
  assert.deepEqual(eligibleGroups(billing, { items: [active(2)], total: 2 }, now).map(g => g.id), [1])
  assert.deepEqual(eligibleGroups(billing, [{ ...active(2), status: 'expired' }, { ...active(3), expires_at: undefined }], now).map(g => g.id), [1])
})

test('Antigravity uses model-family facts without leaking native Google compat', async () => {
  resetCatalogCache()
  const gemini = { id: 'gemini-2.5-pro', api: 'google-generative-ai', reasoning: true, input: ['text', 'image'], maxTokens: 65536, thinkingLevelMap: { low: 'low', high: 'high' }, compat: { supportsTemperature: true } }
  const claude = { id: 'claude-sonnet-4-5', api: 'anthropic-messages', reasoning: true, maxTokens: 64000, compat: { supportsTemperature: false } }
  try {
    const models = await enrichModels([{ id: gemini.id }, { id: claude.id }], 'antigravity', 'anthropic-messages', async () => ({ getBuiltinModels: provider => provider === 'google' ? [gemini] : provider === 'anthropic' ? [claude] : [] }))
    assert.deepEqual(models[0].input, ['text', 'image'])
    assert.deepEqual(models[0].reasoningEfforts, { low: 'low', high: 'high' })
    assert.equal(models[0].maxTokens, 65536)
    assert.equal(models[0].compat, undefined)
    assert.deepEqual(models[1].compat, { supportsTemperature: false })
    assert.equal(publicGroup({ id: 42, platform: 'antigravity' }).routeProtocol, 'anthropic-messages')
  } finally { resetCatalogCache() }
})

const BASE = 'https://s2a.example'
const KEY = 'sk-created-secret'
const GROUPS = [
  { id: 7, name: 'Claude 计费', platform: 'anthropic', subscription_type: 'standard', rate_multiplier: 0.2 },
  { id: 2, name: 'Codex 计费', platform: 'openai', subscription_type: 'standard', rate_multiplier: 0.2 },
  { id: 23, name: 'Deepseek', platform: 'deepseek', subscription_type: 'standard', rate_multiplier: 2 },
  // A platform ai2e does not register: no route protocol reaches it.
  { id: 9, name: 'Future', platform: 'future-vendor' },
  { id: 31, name: 'Gemini', platform: 'gemini' },
  { id: 32, name: 'Codex Max', platform: 'openai', allow_messages_dispatch: true },
  { id: 33, name: 'Antigravity', platform: 'antigravity' },
  { id: 34, name: 'Kimi', platform: 'kimi' },
]

// A fake ai2e: MCP JSON-RPC plus the `/v1/models` gateway list.
function fixture({ writable = true, models = { data: [{ id: 'model-a', display_name: 'Model A' }, { id: 'model-b' }] }, modelsStatus = 200, existing = {}, conflict = false, serverKeys = [], failDelete = new Set(), codexWindows = async () => undefined } = {}) {
  const calls = { created: [], deleted: [], tools: [], modelAuth: [], listed: [] }
  const reply = (id, result) => new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), { headers: { 'content-type': 'application/json' } })
  const envelope = data => ({ structuredContent: { http_status: 200, result: { code: 0, message: 'success', data } } })
  const fetcher = async (url, init = {}) => {
    if (url === `${BASE}/api/v1/mcp`) {
      assert.equal(init.headers.Authorization, 'Bearer mcp-access')
      const message = JSON.parse(init.body)
      if (message.method === 'initialize') return reply(message.id, { protocolVersion: '2025-03-26' })
      if (message.method === 'notifications/initialized') return new Response(null, { status: 202 })
      if (message.method === 'tools/list') return reply(message.id, { tools: ['user_get_profile', 'user_list_groups', 'user_list_api_keys', 'user_get_api_key', ...(writable ? ['user_create_api_key', 'user_delete_api_key', 'user_reveal_api_key', 'user_update_api_key'] : [])].map(name => ({ name })) })
      const { name, arguments: args } = message.params
      calls.tools.push(name)
      if (name === 'user_update_api_key') { Object.assign(serverKeys.find(k => k.id === args.id), args.body); calls.updated = args; return reply(message.id, envelope({ updated: true })) }
      if (name === 'user_get_profile') return reply(message.id, envelope({ balance: 1 }))
      if (name === 'user_list_groups') return reply(message.id, envelope(GROUPS))
      if (name === 'user_create_api_key') {
        calls.created.push(args)
        const key = { id: 100 + calls.created.length, name: args.body.name, group_id: args.body.group_id }
        serverKeys.push(key)
        return reply(message.id, envelope({ ...key, key: KEY }))
      }
      const missing = { isError: true, structuredContent: { http_status: 404, result: { code: 404 } } }
      if (name === 'user_delete_api_key') {
        if (failDelete.has(args.id)) return reply(message.id, { isError: true, structuredContent: { http_status: 500, result: { code: 1 } } })
        const index = serverKeys.findIndex(k => k.id === args.id)
        if (index < 0) return reply(message.id, missing)
        serverKeys.splice(index, 1)
        calls.deleted.push(args.id); return reply(message.id, envelope({ deleted: true }))
      }
      if (name === 'user_reveal_api_key') { calls.revealed = [...(calls.revealed ?? []), args.id]; const key = serverKeys.find(k => k.id === args.id); return reply(message.id, key ? envelope({ ...key, key: `sk-site-${key.id}` }) : missing) }
      if (name === 'user_get_api_key') { const key = serverKeys.find(k => k.id === args.id); return reply(message.id, key ? envelope(key) : missing) }
      if (name === 'user_list_api_keys') { calls.listed.push(args.query); return reply(message.id, envelope({ items: serverKeys, total: serverKeys.length })) }
      throw new Error('unexpected tool ' + name)
    }
    if (url === `${BASE}/v1/models`) {
      calls.modelAuth.push(init.headers.Authorization)
      return new Response(JSON.stringify(models), { status: modelsStatus, headers: { 'content-type': 'application/json' } })
    }
    throw new Error('unexpected url ' + url)
  }
  const secrets = new Map()
  const records = new Map()
  const credentials = {
    async set(ref, value) { secrets.set(ref, value) }, async unset(ref) { secrets.delete(ref) },
    async readRecord(key) { return records.get(key) },
    async modifyRecord(key, change) { const next = await change(records.get(key)); if (next !== undefined) records.set(key, next); return records.get(key) },
  }
  const providers = { ...existing }
  let revision = 1
  const settings = {
    describe: () => [{ ns: 'llm-deepseek', value: {}, revision: 1 }, { ns: 'llm-pi-ai', value: { providers: { ...providers } }, revision }],
    async mutate(ns, ops, expected) {
      assert.equal(ns, 'llm-pi-ai')
      if (conflict) throw Object.assign(new Error('stale'), { code: 'settings/conflict' })
      assert.equal(expected, revision)
      for (const op of ops) {
        assert.equal(op.path[0], 'providers')
        if (op.op === 'set' && op.path.length === 3) providers[op.path[1]] = { ...providers[op.path[1]], [op.path[2]]: op.value }
        else if (op.op === 'set') providers[op.path[1]] = op.value
        else { assert.equal(op.op, 'unset'); delete providers[op.path[1]] }
      }
      revision++
    },
  }
  const ai2e = { base: BASE, async validGrant() { return { base: BASE, accessToken: 'mcp-access' } } }
  const routes = new ModelRoutes({ ai2e, credentials, settings: () => settings, fetcher, catalog: async () => undefined, codexWindows })
  return { routes, calls, secrets, providers, records, serverKeys, settings }
}

test('independent create accepts Gemini, actual name and second key with exact quota ID', async () => {
  const f = fixture({ existing: { [routeKey(2)]: {} } })
  const first = await f.routes.createKey({ groupId: 9, name: 'My Gemini', quota: 12, rate_limit_5h: 3 })
  assert.equal(first.id, 101)
  assert.equal(f.calls.created[0].body.name, 'My Gemini')
  assert.deepEqual(f.calls.updated, { id: 101, body: { quota: 12, rate_limit_5h: 3 } })
  await f.routes.createKey({ groupId: 2, name: 'Second' })
  assert.equal(f.calls.created.length, 2)
  assert.equal(f.calls.modelAuth.length, 0)
  assert.equal(f.calls.deleted.length, 0)
  assert.ok(!JSON.stringify(first).includes(KEY))
})
test('independent create rejects readonly, invalid name, group and unsupported fields', async () => {
  await assert.rejects(fixture({ writable: false }).routes.createKey({ groupId: 9, name: 'Gemini' }), { code: 'WRITE_PERMISSION_REQUIRED' })
  const f = fixture()
  for (const body of [{ groupId: 9, name: '' }, { groupId: 888, name: 'No' }, { groupId: 9, name: 'No', expiry: 'tomorrow' }]) await assert.rejects(f.routes.createKey(body), { code: 'INVALID_REQUEST' })
  assert.equal(f.calls.created.length, 0)
})
test('HTTP create retains successful key when subsequent model synchronization fails', async () => {
  const f = fixture()
  const p = createAi2ePort({ requireAi2e: async () => {}, ai2e: f.routes.ai2e, routes: f.routes })
  const handle = createAccountHandler({ port: () => ({ ...p, syncRoutes: async () => { throw new Error('sync failed') } }), siteLinks: async () => ({}) })
  const result = await handle('POST', new URL('https://local/api/ai2e.account'), { action: 'key.create', groupId: 9, name: 'Retained', quota: 2 })
  assert.equal(result.ok, true); assert.equal(result.id, 101); assert.equal(result.sync.status, 'failed')
  assert.equal(f.serverKeys.length, 1); assert.equal(f.calls.created.length, 1); assert.equal(f.calls.deleted.length, 0)
  assert.ok(!JSON.stringify(result).includes(KEY))
})
test('limit failure after creation is partial and never deletes or recreates key', async () => {
  const f = fixture()
  const original = f.routes.withMcp.bind(f.routes)
  f.routes.withMcp = fn => original(mcp => fn({ ...mcp, tool: (name, args, what) => name === 'user_update_api_key' ? Promise.reject(new Error('failed')) : mcp.tool(name, args, what) }))
  const result = await f.routes.createKey({ groupId: 9, name: 'Keep', quota: 5 })
  assert.equal(result.created, true); assert.equal(result.limits, 'failed')
  assert.equal(f.serverKeys.length, 1); assert.equal(f.calls.created.length, 1); assert.equal(f.calls.deleted.length, 0)
})
test('two active website keys retain two routes with independent local disable state', async () => {
  const f = fixture({ serverKeys: [{ id: 60, name: 'One', group_id: 2, status: 'active' }, { id: 61, name: 'Two', group_id: 2, status: 'active' }] })
  assert.equal((await f.routes.syncFromServer()).added.length, 2)
  assert.equal(Object.keys(f.providers).length, 2)
  const disabled = routeKey(2, 61)
  f.providers[disabled].disabled = true
  await f.routes.syncFromServer()
  assert.equal(f.providers[disabled].disabled, true)
  assert.deepEqual(await f.routes.routeStates([{ id: 60 }, { id: 61 }]), [{ keyId: 60, state: 'enabled', protocol: 'openai-completions' }, { keyId: 61, state: 'disabled', protocol: 'openai-completions' }])
  assert.deepEqual(f.serverKeys.map(k => k.status), ['active', 'active'])
  assert.equal(f.calls.updated, undefined)
})

test('a stale binding without a provider does not suppress reimport after Settings removal', async () => {
  const f = fixture({ serverKeys: [{ id: 60, name: 'One', group_id: 2, status: 'active' }] })
  await f.routes.syncFromServer()
  delete f.providers[routeKey(2)]
  assert.equal((await f.routes.syncFromServer()).added.length, 1)
  assert.ok(f.providers[routeKey(2)])
})

test('different Claude and Codex groups import independently using catalog metadata; unrelated disabled DeepSeek stays untouched', async () => {
  resetCatalogCache()
  const keys = [{ id: 60, group_id: 7, name: 'Claude', status: 'active' }, { id: 61, group_id: 2, name: 'Codex', status: 'active' }]
  const deepseek = { disabled: true, models: [{ id: 'deepseek-chat' }] }
  const f = fixture({ serverKeys: keys, existing: { unrelatedDeepSeek: deepseek } })
  f.routes.catalog = async () => ({ getBuiltinModels: provider => [{ id: provider === 'anthropic' ? 'claude-opus-5-5' : 'gpt-5.4', reasoning: true, input: ['text', 'image'], contextWindow: 1000000, maxTokens: 128000 }] })
  f.routes.discoverModels = async (_base, key) => [{ id: key === 'sk-site-60' ? 'claude-opus-5-5' : 'gpt-5.4', name: 'Model' }]
  try {
    assert.equal((await f.routes.syncFromServer()).added.length, 2)
    assert.equal(f.providers[routeKey(7)].api, 'anthropic-messages')
    assert.equal(f.providers[routeKey(2)].api, 'openai-completions')
    assert.deepEqual(f.providers[routeKey(2)].models[0].input, ['text', 'image'])
    assert.equal(f.providers.unrelatedDeepSeek, deepseek)
    assert.equal(f.calls.updated, undefined)
    assert.equal(f.calls.created.length, 0)
  } finally { resetCatalogCache() }
})

test('a failed Codex import keeps a sanitized per-key diagnostic on subsequent sync', async () => {
  const f = fixture({ serverKeys: [{ id: 60, group_id: 7, name: 'Claude', status: 'active' }, { id: 61, group_id: 2, name: 'Codex', status: 'active' }] })
  f.routes.discoverModels = async (_base, key) => {
    if (key === 'sk-site-61') throw Object.assign(new Error('secret upstream body'), { code: 'NO_MODELS' })
    return [{ id: 'claude-opus-5-5', name: 'Claude' }]
  }
  assert.equal((await f.routes.syncFromServer()).added.length, 1)
  await f.routes.syncFromServer()
  const states = await f.routes.routeStates([{ id: 60 }, { id: 61 }])
  assert.deepEqual(states, [{ keyId: 60, state: 'enabled', protocol: 'anthropic-messages' }, { keyId: 61, state: 'missing', reason: 'no-models' }])
  assert.ok(!JSON.stringify(states).includes('secret'))
  const port = createAi2ePort({ requireAi2e: async () => {}, ai2e: { base: BASE }, routes: f.routes })
  const handler = createAccountHandler({ port: () => port, siteLinks: async () => ({}) })
  const body = await handler('GET', new URL(BASE + '/api/ai2e.account?view=agents'))
  assert.equal(body.agents.find(key => key.id === 61).routeReason, 'no-models')
})

test('missing group and reveal permission each retain actionable fixed diagnostics', async () => {
  const readonly = fixture({ writable: false })
  await readonly.routes.sync([{ id: 60, groupId: 2, status: 'active' }])
  assert.deepEqual(await readonly.routes.routeStates([{ id: 60 }]), [{ keyId: 60, state: 'missing', reason: 'readonly' }])
  const filtered = fixture()
  await filtered.routes.sync([{ id: 61, groupId: 9, status: 'active' }, { id: 62, status: 'active' }])
  assert.deepEqual(await filtered.routes.routeStates([{ id: 61 }, { id: 62 }]), [{ keyId: 61, state: 'missing', reason: 'unsupported-protocol' }, { keyId: 62, state: 'missing', reason: 'missing-group' }])
  assert.equal(filtered.calls.revealed, undefined)
})

test('groups list the protocols each group accepts, with write ability and configured flags', async () => {
  const f = fixture({ existing: { [routeKey(2)]: { api: 'openai-responses' } } })
  const result = await f.routes.groups()
  assert.equal(result.writable, true)
  // Every group is listed; the protocols come from its platform, none is fixed per platform list.
  assert.deepEqual(result.groups.map(g => [g.id, g.platform, g.configured, g.protocols, g.routeProtocol]), [
    [7, 'anthropic', false, ['anthropic-messages', 'openai-responses'], 'anthropic-messages'],
    [2, 'openai', true, ['openai-completions', 'openai-responses'], 'openai-completions'],
    [23, 'deepseek', false, ['openai-completions', 'anthropic-messages', 'openai-responses'], 'openai-completions'],
    [9, 'future-vendor', false, [], undefined],
    [31, 'gemini', false, ['google-generative-ai', 'openai-responses'], 'google-generative-ai'],
    [32, 'openai', false, ['openai-completions', 'openai-responses', 'anthropic-messages'], 'openai-completions'],
    [33, 'antigravity', false, ['anthropic-messages', 'google-generative-ai', 'openai-responses'], 'anthropic-messages'],
    [34, 'kimi', false, ['openai-completions', 'anthropic-messages', 'openai-responses'], 'openai-completions'],
  ])
  assert.equal((await fixture({ writable: false }).routes.groups()).writable, false)
})

test('a key is created for the chosen protocol: its route speaks it at that protocol\'s API root', async () => {
  const f = fixture()
  const cases = [
    [7, 'openai-responses', `${BASE}/v1`],
    [32, 'anthropic-messages', BASE],
    [31, 'google-generative-ai', `${BASE}/v1beta`],
    [33, 'anthropic-messages', BASE],
  ]
  for (const [group, protocol, baseURL] of cases) {
    const { results } = await f.routes.add([group], protocol)
    assert.equal(results[0].status, 'added')
    assert.equal(results[0].protocol, protocol)
    assert.equal(f.providers[routeKey(group)].api, protocol)
    assert.equal(f.providers[routeKey(group)].baseURL, baseURL)
  }
  const gemini = fixture()
  await gemini.routes.add([33], 'google-generative-ai')
  assert.equal(gemini.providers[routeKey(33)].baseURL, `${BASE}/antigravity/v1beta`)
  // Models are listed on the gateway's `/v1/models` whatever the protocol.
  assert.equal(f.calls.modelAuth.length, cases.length)
})

test('a protocol the group does not accept is refused before any key is created; an unknown protocol is invalid', async () => {
  const f = fixture()
  // Anthropic Messages on an OpenAI group needs Messages dispatch, which group 2 does not allow.
  assert.deepEqual((await f.routes.add([2], 'anthropic-messages')).results, [{ groupId: 2, name: 'Codex 计费', status: 'failed', code: 'PROTOCOL_UNAVAILABLE' }])
  assert.equal((await f.routes.add([7], 'google-generative-ai')).results[0].code, 'PROTOCOL_UNAVAILABLE')
  await assert.rejects(f.routes.createKey({ groupId: 2, name: 'x', protocol: 'anthropic-messages' }), { code: 'PROTOCOL_UNAVAILABLE' })
  assert.equal(f.calls.created.length, 0)
  for (const bad of ['openai', 'azure-openai-responses', '']) {
    await assert.rejects(f.routes.add([7], bad), { code: 'INVALID_REQUEST' })
    await assert.rejects(f.routes.createKey({ groupId: 7, name: 'x', protocol: bad }), { code: 'INVALID_REQUEST' })
  }
})

test('a key created for a protocol gets its route in that protocol on the following sync', async () => {
  const f = fixture()
  const made = await f.routes.createKey({ groupId: 7, name: 'Codex on Claude', protocol: 'openai-responses' })
  f.serverKeys.find(k => k.id === made.id).status = 'active'
  await f.routes.syncFromServer()
  const route = f.providers[routeKey(7)]
  assert.equal(route.api, 'openai-responses')
  assert.equal(route.baseURL, `${BASE}/v1`)
  assert.deepEqual(await f.routes.routeStates([{ id: made.id }]), [{ keyId: made.id, state: 'enabled', protocol: 'openai-responses' }])
  // Without a choice a key made on the site uses its group's default protocol.
  f.serverKeys.push({ id: 70, name: 'site', group_id: 31, status: 'active' })
  await f.routes.syncFromServer()
  assert.equal(f.providers[routeKey(31)].api, 'google-generative-ai')
})

test('adding a group creates a key, stores it as a credential and declares the route', async () => {
  const f = fixture()
  const { results } = await f.routes.add([7, 2, 23])
  assert.deepEqual(results.map(r => [r.groupId, r.status, r.models]), [[7, 'added', 2], [2, 'added', 2], [23, 'added', 2]])
  assert.ok(!JSON.stringify(results).includes(KEY), 'The API key must never be returned to the caller')
  assert.equal(f.calls.created.length, 3)
  for (const args of f.calls.created) assert.match(args.idempotency_key, /^[0-9a-f-]{36}$/)
  assert.deepEqual(f.calls.created.map(a => a.body.group_id), [7, 2, 23])
  assert.deepEqual(f.calls.modelAuth, [`Bearer ${KEY}`, `Bearer ${KEY}`, `Bearer ${KEY}`])
  assert.equal(f.secrets.get(credentialName(7)), KEY)
  const claude = f.providers[routeKey(7)]
  assert.deepEqual(claude, { displayName: 'AI2E · Claude 计费', api: 'anthropic-messages', baseURL: BASE, apiKeyEnv: 'ACCOUNT_S2A_7_API_KEY', models: [{ id: 'model-a', name: 'Model A', contextWindow: 600000 }, { id: 'model-b', name: 'model-b', contextWindow: 600000 }] })
  assert.ok(!JSON.stringify(f.providers).includes(KEY), 'Route config must reference the key, not contain it')
  assert.equal(f.providers[routeKey(2)].api, 'openai-completions')
  assert.equal(f.providers[routeKey(2)].baseURL, `${BASE}/v1`)
  assert.equal(f.providers[routeKey(23)].api, 'openai-completions')
  assert.deepEqual(f.calls.deleted, [])
})

test('Codex manifest windows apply to OpenAI groups only, and only OpenAI groups load them', async () => {
  let loads = 0
  const f = fixture({ codexWindows: async () => { loads++; return new Map([['model-a', 500000]]) } })
  await f.routes.add([7, 2, 23])
  assert.equal(loads, 1)
  // The Codex group offers only models in the manifest; the others keep their full list.
  assert.deepEqual(f.providers[routeKey(2)].models, [{ id: 'model-a', name: 'Model A', contextWindow: 600000 }])
  assert.deepEqual(f.providers[routeKey(7)].models, [{ id: 'model-a', name: 'Model A', contextWindow: 600000 }, { id: 'model-b', name: 'model-b', contextWindow: 600000 }])
  assert.deepEqual(f.providers[routeKey(23)].models, [{ id: 'model-a', name: 'Model A', contextWindow: 600000 }, { id: 'model-b', name: 'model-b', contextWindow: 600000 }])
  const unreachable = fixture({ codexWindows: async () => undefined })
  assert.equal((await unreachable.routes.add([2])).results[0].status, 'added', 'an unreachable manifest never blocks adding')
})

test('a read-only grant is refused before any key is created', async () => {
  const f = fixture({ writable: false })
  await assert.rejects(f.routes.add([7]), { code: 'WRITE_PERMISSION_REQUIRED' })
  assert.equal(f.calls.created.length, 0)
})

test('an existing route is skipped without creating a key', async () => {
  const f = fixture({ existing: { [routeKey(7)]: { api: 'anthropic-messages' } } })
  const { results } = await f.routes.add([7])
  assert.deepEqual(results, [{ groupId: 7, name: 'Claude 计费', status: 'exists', route: routeKey(7) }])
  assert.equal(f.calls.created.length, 0)
})

test('a failed model list rolls back the server key and the stored credential', async () => {
  const f = fixture({ modelsStatus: 500 })
  const { results } = await f.routes.add([7])
  assert.equal(results[0].status, 'failed')
  assert.equal(results[0].code, 'MODELS_UNAVAILABLE')
  assert.deepEqual(f.calls.deleted, [101])
  assert.equal(f.secrets.size, 0)
  assert.equal(f.providers[routeKey(7)], undefined)
})

test('a key refused by the ai2e gate reports why and rolls back', async () => {
  const broke = fixture({ modelsStatus: 403, models: { code: 'INSUFFICIENT_BALANCE', message: 'Insufficient account balance' } })
  const { results } = await broke.routes.add([7])
  assert.equal(results[0].code, 'INSUFFICIENT_BALANCE')
  assert.deepEqual(broke.calls.deleted, [101])
  assert.equal(broke.secrets.size, 0)
  const noSub = fixture({ modelsStatus: 403, models: { code: 'SUBSCRIPTION_NOT_FOUND', message: 'x' } })
  assert.equal((await noSub.routes.add([7])).results[0].code, 'SUBSCRIPTION_REQUIRED')
  const openai = fixture({ modelsStatus: 403, models: { error: { code: 'insufficient_quota', type: 'insufficient_quota' } } })
  assert.equal((await openai.routes.add([7])).results[0].code, 'INSUFFICIENT_BALANCE')
  const other = fixture({ modelsStatus: 403, models: { code: 'ACCESS_DENIED' } })
  assert.equal((await other.routes.add([7])).results[0].code, 'MODELS_UNAVAILABLE')
})

test('an empty model list and a settings conflict both roll back', async () => {
  const empty = fixture({ models: { data: [] } })
  assert.equal((await empty.routes.add([7])).results[0].code, 'NO_MODELS')
  assert.deepEqual(empty.calls.deleted, [101])
  const conflict = fixture({ conflict: true })
  assert.equal((await conflict.routes.add([7])).results[0].code, 'SETTINGS_CONFLICT')
  assert.deepEqual(conflict.calls.deleted, [101])
  assert.equal(conflict.secrets.size, 0)
})

test('unknown groups fail individually and invalid input is rejected', async () => {
  const f = fixture()
  assert.deepEqual((await f.routes.add([9])).results, [{ groupId: 9, status: 'failed', code: 'UNSUPPORTED_PROTOCOL' }])
  assert.deepEqual(f.calls.created, [])
  assert.deepEqual(f.calls.modelAuth, [])
  for (const bad of [[], [0], [1.5], ['7'], [7, 7], Array.from({ length: 11 }, (_, i) => i + 1), undefined]) await assert.rejects(f.routes.add(bad), { code: 'INVALID_REQUEST' })
})

test('missing settings service is reported clearly', async () => {
  const ai2e = { base: BASE, async validGrant() { return { base: BASE, accessToken: 'mcp-access' } } }
  const routes = new ModelRoutes({ ai2e, credentials: {}, settings: () => undefined, fetcher: fixture().routes.fetcher })
  assert.equal((await routes.groups()).groups.length, GROUPS.length)
})

test('adding records the created key id and names it with the DSH prefix', async () => {
  const f = fixture()
  await f.routes.add([7, 2])
  assert.deepEqual(f.calls.created.map(a => a.body.name), ['DSH · Claude 计费', 'DSH · Codex 计费'])
  assert.deepEqual(f.records.get('account/keys'), { kind: 'grant', payload: { keys: [101, 102], routes: { [routeKey(7)]: 101, [routeKey(2)]: 102 } } })
})

test('a key deleted on the ai2e site takes its route and stored key with it; other routes stay', async () => {
  const f = fixture({ existing: { 'claude-s2a': { apiKeyEnv: 'CLAUDE_S2A_API_KEY' } } })
  await f.routes.add([7, 2])
  f.secrets.set('CLAUDE_S2A_API_KEY', 'user-key')
  f.serverKeys.splice(f.serverKeys.findIndex(k => k.id === 101), 1)
  assert.deepEqual(await f.routes.syncFromServer(), { removed: [{ route: routeKey(7), groupId: 7 }], added: [] })
  assert.deepEqual(Object.keys(f.providers).sort(), ['claude-s2a', routeKey(2)].sort())
  assert.equal(f.secrets.has(credentialName(7)), false)
  assert.equal(f.secrets.get(credentialName(2)), KEY)
  assert.deepEqual(f.records.get('account/keys').payload, { keys: [102], routes: { [routeKey(2)]: 102 } })
  assert.deepEqual(f.calls.deleted, [], 'syncing never deletes keys on ai2e')
  assert.deepEqual(await f.routes.syncFromServer(), { removed: [], added: [] })
})

test('routes added before bindings were recorded bind to their DSH key, and are kept while the group has keys', async () => {
  const f = fixture({ existing: { [routeKey(7)]: { apiKeyEnv: credentialName(7) }, [routeKey(2)]: { apiKeyEnv: credentialName(2) }, [routeKey(23)]: { apiKeyEnv: credentialName(23) } } })
  f.serverKeys.push({ id: 55, name: 'DeepSeek Harness · Claude 计费', group_id: 7 }, { id: 56, name: 'renamed', group_id: 2 })
  assert.deepEqual(await f.routes.sync(f.serverKeys.map(k => ({ id: k.id, groupId: k.group_id, name: k.name }))), { removed: [{ route: routeKey(23), groupId: 23 }], added: [], renamed: [{ route: routeKey(7), keyId: 55 }] })
  assert.deepEqual(f.records.get('account/keys').payload.routes, { [routeKey(7)]: 55 })
  assert.ok(f.providers[routeKey(2)], 'a group that still has keys keeps its route')
  assert.equal(f.providers[routeKey(23)], undefined)
})

test('every active key made on the ai2e site gets its own model route, once', async () => {
  const f = fixture({ existing: { [routeKey(7)]: { apiKeyEnv: credentialName(7) } } })
  f.serverKeys.push(
    { id: 50, name: 'claude cli', group_id: 7, status: 'active' },
    { id: 61, name: 'codex cli', group_id: 2, status: 'active' },
    { id: 60, name: 'codex old', group_id: 2, status: 'active' },
    { id: 62, name: 'future', group_id: 9, status: 'active' },
    { id: 63, name: 'paused', group_id: 23, status: 'inactive' },
  )
  assert.deepEqual(await f.routes.syncFromServer(), { removed: [], added: [{ route: routeKey(2), groupId: 2, keyId: 60 }, { route: routeKey(2, 61), groupId: 2, keyId: 61 }] })
  // Group 7's route has no known key, 9 is not a supported platform, 23's key is not active; the lowest id takes the group route.
  assert.deepEqual(f.calls.revealed, [60, 61])
  assert.equal(f.secrets.get(credentialName(2)), 'sk-site-60')
  assert.equal(f.secrets.get(credentialName(2, 61)), 'sk-site-61')
  assert.equal(credentialName(2, 61), 'ACCOUNT_S2A_2_K61_API_KEY')
  assert.equal(routeKey(2, 61), 'account-s2a-2-k61')
  assert.equal(f.providers[routeKey(2)].apiKeyEnv, credentialName(2))
  assert.equal(f.providers[routeKey(2, 61)].apiKeyEnv, credentialName(2, 61))
  assert.match(f.providers[routeKey(2, 61)].displayName, / · codex cli$/)
  assert.deepEqual(f.calls.modelAuth, ['Bearer sk-site-60', 'Bearer sk-site-61'])
  assert.deepEqual(f.records.get('account/keys').payload.routes, { [routeKey(2)]: 60, [routeKey(2, 61)]: 61 })
  assert.deepEqual(await f.routes.heldKeys(), [60, 61])
  assert.deepEqual(f.calls.created, [], 'importing never creates keys')
  assert.deepEqual(await f.routes.syncFromServer(), { removed: [], added: [] })
  assert.deepEqual(f.calls.revealed, [60, 61])
  // Deleted on the site: only that key's route goes, with its stored key.
  f.serverKeys.splice(f.serverKeys.findIndex(k => k.id === 61), 1)
  assert.deepEqual(await f.routes.syncFromServer(), { removed: [{ route: routeKey(2, 61), groupId: 2 }], added: [] })
  assert.equal(f.providers[routeKey(2, 61)], undefined)
  assert.equal(f.secrets.has(credentialName(2, 61)), false)
  assert.ok(f.providers[routeKey(2)])
  // A new key in a group that already has its route gets a key route.
  f.serverKeys.push({ id: 70, name: 'DSH · codex 2', group_id: 2, status: 'active' })
  assert.deepEqual(await f.routes.syncFromServer(), { removed: [], added: [{ route: routeKey(2, 70), groupId: 2, keyId: 70 }] })
  assert.match(f.providers[routeKey(2, 70)].displayName, / · codex 2$/)
  // Deleting a key here removes its own route only.
  assert.deepEqual(await f.routes.deleteKey(70), { removed: [routeKey(2, 70)] })
  assert.ok(f.providers[routeKey(2)])
})

test('a key switched off on the site loses its route and gets it back when switched on; route names never repeat', async () => {
  const f = fixture({ existing: {} })
  f.serverKeys.push(
    { id: 60, name: 'DSH · Codex', group_id: 2, status: 'active' },
    { id: 61, name: 'DSH · Codex', group_id: 2, status: 'active' },
    { id: 62, name: 'Codex', group_id: 2, status: 'active' },
  )
  await f.routes.syncFromServer()
  const names = () => Object.values(f.providers).map(p => p.displayName)
  assert.equal(new Set(names()).size, 3, names().join(' | '))
  f.serverKeys.find(k => k.id === 61).status = 'inactive'
  const off = await f.routes.syncFromServer()
  assert.deepEqual(off.removed, [{ route: routeKey(2, 61), groupId: 2, disabled: true }])
  assert.equal(f.providers[routeKey(2, 61)], undefined)
  assert.equal(f.secrets.has(credentialName(2, 61)), false)
  f.serverKeys.find(k => k.id === 61).status = 'active'
  assert.deepEqual((await f.routes.syncFromServer()).added, [{ route: routeKey(2, 61), groupId: 2, keyId: 61 }])
  assert.equal(new Set(names()).size, 3, names().join(' | '))
})

test('routes named with the earlier AI4A prefix take the AI2E prefix on sync, without repeating a name', async () => {
  const f = fixture({ existing: { [routeKey(2)]: { displayName: 'AI4A · Codex', apiKeyEnv: credentialName(2) }, [routeKey(2, 9)]: { displayName: 'AI2E · Codex', apiKeyEnv: credentialName(2, 9) } } })
  f.serverKeys.push({ id: 60, name: 'Codex', group_id: 2, status: 'active' }, { id: 9, name: 'Codex', group_id: 2, status: 'active' })
  await f.routes.syncFromServer()
  assert.equal(f.providers[routeKey(2)].displayName, 'AI2E · Codex (2)')
})

test('uniqueRouteName only changes a name another route already uses', () => {
  const names = new Map([['a', 'AI2E · G'], ['b', 'AI2E · G · x']])
  assert.equal(uniqueRouteName('AI2E · G · y', 'c', 5, names), 'AI2E · G · y')
  assert.equal(uniqueRouteName('AI2E · G · x', 'c', 5, names), 'AI2E · G · x #5')
  assert.equal(uniqueRouteName('AI2E · G', 'a', undefined, names), 'AI2E · G', 'its own name is not a collision')
})

test('a read-only grant or a key without usable models gets no route, and a failed key is not retried', async () => {
  const ro = fixture({ writable: false })
  ro.serverKeys.push({ id: 60, name: 'codex cli', group_id: 2, status: 'active' })
  assert.deepEqual(await ro.routes.syncFromServer(), { removed: [], added: [] })
  assert.equal(ro.calls.revealed, undefined)
  const f = fixture({ modelsStatus: 403, models: { code: 'INSUFFICIENT_BALANCE' } })
  f.serverKeys.push({ id: 60, name: 'codex cli', group_id: 2, status: 'active' })
  assert.deepEqual(await f.routes.syncFromServer(), { removed: [], added: [] })
  assert.equal(f.providers[routeKey(2)], undefined)
  assert.equal(f.secrets.has(credentialName(2)), false)
  assert.deepEqual(f.records.get('account/keys')?.payload?.routes ?? {}, {})
  await f.routes.syncFromServer()
  assert.deepEqual(f.calls.revealed, [60])
})

test('an incomplete key list or an add in flight never removes routes', async () => {
  const f = fixture()
  await f.routes.add([7])
  f.serverKeys.length = 0
  const adding = f.routes.add([2])
  assert.deepEqual(await f.routes.sync([]), { removed: [], added: [], status: 'busy' })
  await adding
  assert.deepEqual(await f.routes.sync(undefined), { removed: [], added: [], status: 'incomplete' })
  assert.ok(f.providers[routeKey(7)])
})

test('deleting a key deletes it on ai2e with the route using it; a key already gone still removes the route', async () => {
  const f = fixture({ existing: { 'claude-s2a': { apiKeyEnv: 'CLAUDE_S2A_API_KEY' } } })
  await f.routes.add([7, 2])
  assert.deepEqual(await f.routes.deleteKey(101), { removed: [routeKey(7)] })
  assert.deepEqual(f.calls.deleted, [101])
  assert.deepEqual(Object.keys(f.providers).sort(), ['claude-s2a', routeKey(2)].sort())
  assert.equal(f.secrets.has(credentialName(7)), false)
  assert.deepEqual(f.records.get('account/keys').payload, { keys: [102], routes: { [routeKey(2)]: 102 } })
  f.serverKeys.length = 0
  assert.deepEqual(await f.routes.deleteKey(102), { removed: [routeKey(2)] })
  assert.deepEqual(Object.keys(f.providers), ['claude-s2a'])
  f.serverKeys.push({ id: 60, name: 'My own key', group_id: 7 })
  assert.deepEqual(await f.routes.deleteKey(60), { removed: [] })
  assert.deepEqual(f.calls.deleted, [101, 60])
})

test('deleting a key needs a read-write grant and keeps everything on failure', async () => {
  const readOnly = fixture({ writable: false })
  await assert.rejects(readOnly.routes.deleteKey(5), { code: 'WRITE_PERMISSION_REQUIRED' })
  const f = fixture({ failDelete: new Set([101]) })
  await f.routes.add([7])
  await assert.rejects(f.routes.deleteKey(101), { code: 'MCP_FAILED' })
  assert.ok(f.providers[routeKey(7)])
  assert.equal(f.secrets.get(credentialName(7)), KEY)
  for (const bad of [0, -1, 1.5, '7', undefined]) await assert.rejects(f.routes.deleteKey(bad), { code: 'INVALID_REQUEST' })
})

test('logout keeps routes and keys and still reports a revocation warning', async () => {
  const { AccountSession } = await import('../lib/session.js')
  const order = []
  const party = name => ({ async logout() { order.push(name) }, async status() { return {} }, login() {} })
  const routes = { async removeAll() { order.push('routes') }, async syncFromServer() { return { removed: [] } } }
  const ok = new AccountSession({ identity: party('identity'), ai2e: party('ai2e'), routes })
  ok.status = async () => ({})
  await ok.logout()
  assert.deepEqual(order, ['ai2e', 'identity'])
  const identity = party('identity')
  const ai2e = { ...party('ai2e'), async logout() { this.error = { code: 'REVOCATION_FAILED' } } }
  const warned = new AccountSession({ identity, ai2e, routes })
  warned.status = async () => ({})
  await warned.logout()
  assert.equal(identity.error.code, 'REVOCATION_FAILED')
})
test('parsers keep only display-safe fields', () => {
  assert.deepEqual(parseModels({ data: [{ id: 'a' }, { id: 'a' }, { id: '' }, { name: 'x' }, { id: 'b', name: 'B' }] }), [{ id: 'a', name: 'a' }, { id: 'b', name: 'B' }])
  for (const platform of ['typesafe', 'xai', 'mixed', 'opencode', 'qwen', 'future-vendor']) {
    const group = publicGroup({ id: 3, platform, secret: 'never' });
    assert.equal(group.platform, platform); assert.equal(group.routeSupported, false); assert.equal(group.routeReason, 'unsupported-protocol'); assert.deepEqual(group.protocols, []); assert.equal(group.secret, undefined)
  }
  assert.deepEqual(publicGroup({ id: 3, name: 'X', platform: 'OpenAI', subscription_type: 'subscription', rate_multiplier: '0.5', secret: 'no' }), { id: 3, name: 'X', platform: 'openai', protocols: ['openai-completions', 'openai-responses'], routeSupported: true, routeProtocol: 'openai-completions', subscription: true, rateMultiplier: 0.5 })
  // A Claude Code only group accepts Anthropic Messages alone; composite groups offer the site's default clients.
  assert.deepEqual(publicGroup({ id: 4, platform: 'anthropic', claude_code_only: true }).protocols, ['anthropic-messages'])
  assert.deepEqual(publicGroup({ id: 5, platform: 'composite' }).protocols, ['anthropic-messages', 'openai-responses', 'openai-completions'])
})

test('routes added by the standalone package count as added and follow their key', async () => {
  const f = fixture({ existing: { 'ai4a-s2a-7': { api: 'anthropic-messages', apiKeyEnv: 'AI4A_S2A_7_API_KEY' }, 'claude-s2a': { apiKeyEnv: 'CLAUDE_S2A_API_KEY' } } })
  f.secrets.set('AI4A_S2A_7_API_KEY', 'old-key')
  assert.equal((await f.routes.groups()).groups.find(g => g.id === 7).configured, true)
  assert.deepEqual((await f.routes.add([7])).results, [{ groupId: 7, name: 'Claude 计费', status: 'exists', route: 'ai4a-s2a-7' }])
  assert.equal(f.calls.created.length, 0)
  assert.deepEqual(await f.routes.syncFromServer(), { removed: [{ route: 'ai4a-s2a-7', groupId: 7 }], added: [] })
  assert.deepEqual(Object.keys(f.providers), ['claude-s2a'])
  assert.equal(f.secrets.has('AI4A_S2A_7_API_KEY'), false)
})

test('website rename preserves stable binding and local-only provider fields with collisions', async () => {
  const f = fixture()
  await f.routes.add([7])
  const route = routeKey(7)
  Object.assign(f.providers[route], { baseURL: 'https://local.invalid', models: [{ id: 'local' }], custom: { retain: true } })
  f.providers.manual = { displayName: 'AI2E · renamed' }
  f.serverKeys[0].name = 'renamed'
  const result = await f.routes.syncFromServer()
  assert.deepEqual(result.renamed, [{ route, keyId: 101 }])
  assert.equal(f.providers[route].displayName, 'AI2E · renamed #101')
  assert.equal(f.providers[route].baseURL, 'https://local.invalid')
  assert.deepEqual(f.providers[route].models, [{ id: 'local' }])
  assert.deepEqual(f.providers[route].custom, { retain: true })
  assert.equal(f.records.get('account/keys').payload.routes[route], 101)
  assert.deepEqual(f.calls.deleted, [])
  assert.deepEqual(await f.routes.syncFromServer(), { removed: [], added: [] })
})

test('plugin update writes website state then immediately projects inactive key and reads limits back', async () => {
  const f = fixture()
  await f.routes.add([7])
  const port = createAi2ePort({ requireAi2e: async () => {}, ai2e: { base: BASE }, routes: f.routes })
  const handle = createAccountHandler({ port: () => port, siteLinks: async () => ({ payment: 'disabled' }) })
  const body = { status: 'inactive', quota: 20, rate_limit_5h: 2, rate_limit_1d: 5, rate_limit_7d: 10 }
  const result = await handle('POST', new URL(BASE), { action: 'agent.update', id: 101, ...body })
  assert.equal(result.updated, true)
  assert.equal(result.sync.status, 'synced')
  assert.deepEqual(f.calls.updated, { id: 101, body })
  assert.equal(f.serverKeys[0].status, 'inactive')
  assert.equal(result.agents[0].status, 'inactive')
  assert.equal(result.agents[0].daily.limit, 5)
  assert.equal(f.providers[routeKey(7)], undefined)
  assert.deepEqual(f.calls.deleted, [])
})

test('failed and incomplete authoritative reads never prune providers', async () => {
  const f = fixture()
  await f.routes.add([7])
  const before = structuredClone(f.providers)
  f.routes.withMcp = async fn => fn({ tool: async () => ({ items: [], total: 1 }) })
  await f.routes.syncFromServer()
  assert.deepEqual(f.providers, before)
  f.routes.withMcp = async fn => fn({ tool: async () => { throw new Error('offline') } })
  await assert.rejects(f.routes.syncFromServer())
  assert.deepEqual(f.providers, before)
  assert.deepEqual(f.calls.deleted, [])
})

test('repeat sync enriches bound routes from installed-shape catalog without changing local transport or auth', async () => {
  resetCatalogCache()
  const f = fixture({ serverKeys: [{ id: 60, name: 'One', group_id: 2, status: 'active' }] })
  const sol = { id: 'gpt-6.1-sol', type: 'chat', reasoning: true, contextWindow: 272000, maxTokens: 128000, input: ['text', 'image'], thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' } }
  f.routes.catalog = async () => ({ getBuiltinModels: p => p === 'openai' ? [sol] : [] })
  await f.routes.syncFromServer()
  const route = routeKey(2)
  Object.assign(f.providers[route], { api: 'openai-responses', baseURL: 'https://custom.example', apiKeyEnv: 'CUSTOM_REF', disabled: true, models: [{ id: sol.id, name: 'Sol', reasoningEfforts: false, contextWindow: 1 }, { id: 'gpt-image-1', name: 'Image', contextWindow: 4096 }, { id: 'review', name: 'Review', contextWindow: 8192 }] })
  const reveals = f.calls.revealed.length
  await f.routes.syncFromServer()
  const p = f.providers[route]
  assert.equal(p.api, 'openai-responses')
  assert.equal(p.baseURL, 'https://custom.example')
  assert.equal(p.apiKeyEnv, 'CUSTOM_REF')
  assert.equal(p.disabled, true)
  // Values already on the entry (user edits) survive a sync.
  assert.equal(p.models[0].contextWindow, 1)
  assert.equal(p.models[0].reasoningEfforts, false)
  assert.equal(p.models[1].contextWindow, 4096)
  assert.equal(p.models[2].contextWindow, 8192)
  assert.equal(f.calls.revealed.length, reveals)
  resetCatalogCache()
})

test('new route uses installed per-model effort map and 600K policy', async () => {
  resetCatalogCache()
  const f = fixture({ models: { data: [{ id: 'gpt-6.1-sol' }, { id: 'gpt-5.4' }, { id: 'gpt-image-1' }] } })
  f.routes.catalog = async () => ({ getBuiltinModels: p => p === 'openai' ? [
    { id: 'gpt-6.1-sol', type: 'chat', reasoning: true, thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' } },
    { id: 'gpt-5.4', type: 'chat', reasoning: true, thinkingLevelMap: { off: 'none', minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: null } }
  ] : [] })
  await f.routes.add([2])
  const models = f.providers[routeKey(2)].models
  assert.equal(models[0].reasoningEfforts.max, 'max')
  assert.equal(models[1].reasoningEfforts.max, undefined)
  assert.equal(models[0].contextWindow, 600000)
  assert.equal(models[1].contextWindow, 600000)
  assert.equal(models[2].contextWindow, undefined)
  resetCatalogCache()
})

test('sync drops the old 60M override on routes it cannot classify: group no longer listed, or key binding unknown', async () => {
  resetCatalogCache()
  const old = () => [{ id: 'gemini-2.5-flash', name: 'gemini-2.5-flash', contextWindow: 60000000 }, { id: 'gemini-2.5-flash-image', name: 'Image', contextWindow: 60000000 }, { id: 'kept', name: 'kept', contextWindow: 272000 }]
  const f = fixture({ serverKeys: [{ id: 70, name: 'DSH · test', group_id: 52, status: 'active' }, { id: 71, name: 'renamed on site', group_id: 53, status: 'active' }] })
  const listed = routeKey(52), unbound = routeKey(53)
  f.providers[listed] = { displayName: 'AI2E · test', api: 'google-generative-ai', baseURL: BASE, apiKeyEnv: 'ACCOUNT_S2A_52_API_KEY', models: old() }
  f.providers[unbound] = { displayName: 'AI2E · other', api: 'anthropic-messages', baseURL: BASE, apiKeyEnv: 'ACCOUNT_S2A_53_API_KEY', models: old() }
  await f.routes.syncFromServer()
  for (const route of [listed, unbound]) {
    const p = f.providers[route]
    assert.deepEqual(p.models, [{ id: 'gemini-2.5-flash', name: 'gemini-2.5-flash', contextWindow: 600000 }, { id: 'gemini-2.5-flash-image', name: 'Image' }, { id: 'kept', name: 'kept', contextWindow: 272000 }])
    assert.equal(p.api === 'google-generative-ai' || p.api === 'anthropic-messages', true)
  }
  assert.equal(f.providers[listed].apiKeyEnv, 'ACCOUNT_S2A_52_API_KEY')
  resetCatalogCache()
})
