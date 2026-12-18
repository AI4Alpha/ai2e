import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createAi2ePort, keyUpdateBody, READ_TOOLS, AI2E_PORT, sitePath } from '../lib/ai2e-port.js'
import { AccountError } from '../lib/oauth.js'

function harness({ tools = ['user_get_profile', 'user_update_api_key'], signedIn = true } = {}) {
  const calls = []
  const mcp = {
    toolNames: async () => { calls.push(['toolNames']); return new Set(tools) },
    tool: async (name, args) => { calls.push([name, args]); return { name } },
  }
  const routes = {
    withMcp: fn => fn(mcp),
    add: async ids => ({ results: ids.map(groupId => ({ groupId, status: 'added' })) }),
    groups: async () => ({ writable: true, groups: [] }),
    rememberedKeys: async () => [7, 9],
  }
  let readyCalls = 0
  const port = createAi2ePort({
    ready: async () => { readyCalls++ },
    requireAi2e: async () => { if (!signedIn) throw new AccountError('LOGIN_REQUIRED', 'Authorize ai2e first') },
    ai2e: { base: 'https://s2a.example' },
    routes,
  })
  return { port, calls, readyCalls: () => readyCalls }
}

test('ai2e port reads only personal tools on one session', async () => {
  const { port, calls } = harness()
  assert.equal(AI2E_PORT, 'workbenchAi2e')
  assert.equal(port.base(), 'https://s2a.example')
  const result = await port.session(async client => {
    assert.ok(Object.isFrozen(client))
    const profile = await client.read('user_get_profile')
    await assert.rejects(client.read('admin_list_users'), { code: 'INVALID_REQUEST' })
    await assert.rejects(client.read('user_delete_api_key', { id: 1 }), { code: 'INVALID_REQUEST' })
    await assert.rejects(client.read('user_create_api_key', {}), { code: 'INVALID_REQUEST' })
    return profile
  })
  assert.deepEqual(result, { name: 'user_get_profile' })
  assert.deepEqual(calls, [['user_get_profile', {}]])
  assert.ok(READ_TOOLS.every(name => name.startsWith('user_') && !/create|delete|update/.test(name)))
  assert.ok(Object.isFrozen(port))
  assert.deepEqual(Object.keys(port), ['base', 'session', 'groups', 'createKey', 'open', 'ownedKeyIds', 'deleteKey', 'syncKey', 'syncRoutes', 'routeStates', 'webLogin'])
})

test('key updates are limited to status, budget and limits and need a read-write grant', async () => {
  const { port, calls } = harness()
  await port.session(async client => {
    assert.equal(await client.writable(), true)
    await client.updateKey(5, { status: 'inactive' })
    await client.updateKey(5, { quota: 12.5, rate_limit_1d: 0 })
    await assert.rejects(client.updateKey(5, { name: 'x' }), { code: 'INVALID_REQUEST' })
    await assert.rejects(client.updateKey(5, { group_id: 3 }), { code: 'INVALID_REQUEST' })
    await assert.rejects(client.updateKey(5, { status: 'deleted' }), { code: 'INVALID_REQUEST' })
    await assert.rejects(client.updateKey(5, { quota: -1 }), { code: 'INVALID_REQUEST' })
    await assert.rejects(client.updateKey(5, { quota: Number.NaN }), { code: 'INVALID_REQUEST' })
    await assert.rejects(client.updateKey(5, {}), { code: 'INVALID_REQUEST' })
    await assert.rejects(client.updateKey(0, { status: 'active' }), { code: 'INVALID_REQUEST' })
  })
  // Tool names are listed once per session.
  assert.deepEqual(calls, [
    ['toolNames'],
    ['user_update_api_key', { id: 5, body: { status: 'inactive' } }],
    ['user_update_api_key', { id: 5, body: { quota: 12.5, rate_limit_1d: 0 } }],
  ])
  const readOnly = harness({ tools: ['user_get_profile'] })
  await readOnly.port.session(async client => {
    assert.equal(await client.writable(), false)
    await assert.rejects(client.updateKey(5, { status: 'active' }), { code: 'WRITE_PERMISSION_REQUIRED' })
  })
})

test('every entry requires a ai2e sign-in except the owned-key list', async () => {
  const { port } = harness({ signedIn: false })
  await assert.rejects(port.session(async () => 1), { code: 'LOGIN_REQUIRED' })
  await assert.rejects(port.groups(), { code: 'LOGIN_REQUIRED' })
  await assert.rejects(port.open([1]), { code: 'LOGIN_REQUIRED' })
  assert.deepEqual(await port.ownedKeyIds(), [7, 9])
  const ok = harness()
  assert.deepEqual(await ok.port.open([3]), { results: [{ groupId: 3, status: 'added' }] })
  assert.equal(ok.readyCalls(), 1)
})

test('keyUpdateBody copies only allowed fields', () => {
  assert.deepEqual(keyUpdateBody({ status: 'active', rate_limit_7d: 3 }), { status: 'active', rate_limit_7d: 3 })
  assert.throws(() => keyUpdateBody(null), { code: 'INVALID_REQUEST' })
  assert.throws(() => keyUpdateBody([]), { code: 'INVALID_REQUEST' })
})

test('the ai2e port is provided on the Host and never reaches the Client', () => {
  const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(source, /this\.ai2ePort = createAi2ePort\(/)
  assert.match(source, /ctx\.provide\(AI2E_PORT, this\.ai2ePort\)/)
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.doesNotMatch(client, /workbenchAi2e/)
})

test('web sign-in links are asked for ai2e pages only and must point back to ai2e', async () => {
  assert.equal(sitePath('https://s2a.example/purchase?tab=subscription&group=3', 'https://s2a.example'), '/purchase?tab=subscription&group=3')
  for (const href of ['https://evil.example/purchase', 'https://user:p@s2a.example/x', 'not a url', 'javascript:alert(1)']) assert.equal(sitePath(href, 'https://s2a.example'), undefined)
  const asked = []
  let reply = 'https://s2a.example/api/v1/auth/oauth/mcp/login?ticket=t'
  const ai2e = { base: 'https://s2a.example', loginTicket: async redirect => { asked.push(redirect); return reply } }
  const port = createAi2ePort({ requireAi2e: async () => {}, ai2e, routes: {} })
  await assert.rejects(port.webLogin('https://evil.example/purchase'), { code: 'INVALID_REQUEST' })
  assert.deepEqual(asked, [])
  assert.equal(await port.webLogin('https://s2a.example/purchase?tab=subscription'), reply)
  assert.deepEqual(asked, ['/purchase?tab=subscription'])
  reply = 'https://evil.example/login'
  await assert.rejects(port.webLogin('https://s2a.example/purchase'), { code: 'INVALID_RESPONSE' })
  const old = createAi2ePort({ requireAi2e: async () => {}, ai2e: { base: 'https://s2a.example' }, routes: {} })
  await assert.rejects(old.webLogin('https://s2a.example/purchase'), { code: 'UNSUPPORTED' })
})
