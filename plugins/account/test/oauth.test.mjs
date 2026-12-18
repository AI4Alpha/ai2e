import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { authorize, exchangeIdToken, loopback, readProfile, discover, normalizeBase, TOKEN_EXCHANGE, ID_TOKEN_TYPE, mcpClient } from '../lib/oauth.js'
import { AccountController, KEY } from '../lib/account.js'

test('MCP retains inputSchema per grant and missing schema stays unknown', async () => {
  const fetcher = async (url, init) => {
    const request = JSON.parse(init.body)
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { tools: [{ name: 'user_create_api_key', inputSchema: { type: 'object', properties: { body: { type: 'object', properties: { name: { type: 'string' } } } } } }] } }), { headers: { 'content-type': 'application/json' } })
  }
  const client = await mcpClient({ base: 'https://example.test', accessToken: 'fixture-only' }, fetcher)
  const schema = await client.toolSchema('user_create_api_key')
  assert.equal(schema.properties.body.properties.name.type, 'string')
  schema.properties.body.properties.name.type = 'number'
  assert.equal((await client.toolSchema('user_create_api_key')).properties.body.properties.name.type, 'string')
  assert.equal(await client.toolSchema('missing'), undefined)
})

async function mock(t, handler) {
  const server = createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) }))
  return `http://127.0.0.1:${server.address().port}`
}
const json = (res, value) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value))
function store(payload) {
  let current = payload ? { kind: 'grant', payload } : undefined
  let lock = Promise.resolve()
  return {
    async readRecord() { await lock; return current },
    modifyRecord(key, change) { const next = lock.then(async () => { const replacement = await change(current); if (replacement !== undefined) current = replacement; return current }); lock = next.catch(() => {}); return next },
    deleteRecord() { const next = lock.then(() => { current = undefined }); lock = next; return next },
  }
}
test('HTTPS origin config validation', () => {
  assert.equal(normalizeBase(), 'https://ai2e.ai4a.dev')
  for (const url of ['http://example.com', 'https://user:pass@example.com', 'https://example.com/path']) assert.throws(() => normalizeBase(url))
})
test('bad state rejected and callback cleaned after cancellation', async () => {
  const abort = new AbortController()
  const cb = await loopback(abort.signal)
  assert.equal((await fetch(`${cb.redirectUri}?state=wrong&code=bad`)).status, 400)
  abort.abort()
  await assert.rejects(cb.code, { code: 'CANCELLED' })
  await cb.close()
  await assert.rejects(fetch(cb.redirectUri))
})
test('OAuth registration, S256, callback and code exchange', async t => {
  let base, authorization, verifier
  base = await mock(t, async (req, res) => {
    if (req.url === '/.well-known/oauth-authorization-server') return json(res, { issuer: base, code_challenge_methods_supported: ['S256'], authorization_endpoint: `${base}/authorize`, registration_endpoint: `${base}/register`, token_endpoint: `${base}/token` })
    let body = ''; for await (const chunk of req) body += chunk
    if (req.url === '/register') { assert.equal(JSON.parse(body).token_endpoint_auth_method, 'none'); return json(res, { client_id: 'client' }) }
    const form = new URLSearchParams(body)
    verifier = form.get('code_verifier')
    assert.equal(form.get('code'), 'good')
    return json(res, { access_token: 'access-secret', refresh_token: 'refresh-secret', token_type: 'Bearer', expires_in: 600 })
  })
  const grant = await authorize({ base, allowHttp: true, signal: AbortSignal.timeout(1000), notify: notice => {
    authorization = new URL(notice.url)
    assert.equal(authorization.searchParams.get('scope'), 'mcp')
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256')
    const callback = new URL(authorization.searchParams.get('redirect_uri'))
    callback.search = new URLSearchParams({ state: authorization.searchParams.get('state'), code: 'good' })
    fetch(callback).catch(() => {})
  } })
  assert.equal(createHash('sha256').update(verifier).digest('base64url'), authorization.searchParams.get('code_challenge'))
  assert.equal(grant.accessToken, 'access-secret')
  await assert.rejects(fetch(authorization.searchParams.get('redirect_uri')))
})
test('503 reports MCP disabled and does not reflect server secrets', async t => {
  const base = await mock(t, (_req, res) => res.writeHead(503).end('secret_token=private'))
  await assert.rejects(discover(base, fetch, undefined, true), error => error.code === 'MCP_DISABLED' && !error.message.includes('private'))
})
// A fake ai2e MCP endpoint; `stateful` refuses everything but the handshake without a session, like a stateful server.
async function mcpServer(t, { stateful = false } = {}) {
  const methods = []
  const base = await mock(t, async (req, res) => {
    assert.equal(req.url, '/api/v1/mcp')
    assert.equal(req.headers.authorization, 'Bearer private')
    let text = ''; for await (const chunk of req) text += chunk
    const message = JSON.parse(text); methods.push(message.method)
    if (stateful && message.method === 'initialize') return res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'session-1' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-03-26' } }))
    if (stateful && req.headers['mcp-session-id'] !== 'session-1') return res.writeHead(400).end('missing session')
    if (!message.id) return res.writeHead(202).end()
    if (message.method === 'tools/list') return json(res, { jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'user_get_profile' }] } })
    json(res, { jsonrpc: '2.0', id: message.id, result: message.method === 'initialize' ? { protocolVersion: '2025-03-26' } : { structuredContent: { nickname: 'Alice', email: 'a@example.com', balance: 10, token: 'hidden' } } })
  })
  return { base, methods }
}
test('MCP on a stateless server skips the handshake after one probe; profile allowlist', async t => {
  const { base, methods } = await mcpServer(t)
  assert.deepEqual(await readProfile({ base, accessToken: 'private' }), { nickname: 'Alice', email: 'a@example.com', balance: 10 })
  assert.deepEqual(methods, ['tools/list', 'tools/call'])
  methods.length = 0
  await readProfile({ base, accessToken: 'private' })
  assert.deepEqual(methods, ['tools/call'])
})
test('MCP on a stateful server falls back to initialize and remembers it', async t => {
  const { base, methods } = await mcpServer(t, { stateful: true })
  assert.deepEqual(await readProfile({ base, accessToken: 'private' }), { nickname: 'Alice', email: 'a@example.com', balance: 10 })
  assert.deepEqual(methods, ['tools/list', 'initialize', 'notifications/initialized', 'tools/call'])
  methods.length = 0
  await readProfile({ base, accessToken: 'private' })
  assert.deepEqual(methods, ['initialize', 'notifications/initialized', 'tools/call'])
})
test('concurrent token refresh is deduplicated and persisted', async t => {
  let count = 0
  const base = await mock(t, (_req, res) => { count++; json(res, { access_token: 'new', refresh_token: 'rotated', token_type: 'Bearer', expires_in: 600 }) })
  const credentials = store({ base, clientId: 'client', accessToken: 'old', refreshToken: 'old-refresh', expiresAt: 0, metadata: { token_endpoint: base } })
  const account = new AccountController({ credentials, baseUrl: base, allowHttp: true })
  const grants = await Promise.all(Array.from({ length: 8 }, () => account.validGrant()))
  assert.equal(count, 1); assert.ok(grants.every(grant => grant.accessToken === 'new'))
  assert.equal((await credentials.readRecord(KEY)).payload.refreshToken, 'rotated')
  assert.ok(!JSON.stringify(await account.status()).includes('rotated'))
})
test('logout prevents a late refresh from restoring local credentials', async t => {
  let release, entered
  const started = new Promise(resolve => { entered = resolve })
  const base = await mock(t, async (_req, res) => { entered(); await new Promise(resolve => { release = resolve }); json(res, { access_token: 'new', refresh_token: 'new-refresh', token_type: 'Bearer', expires_in: 600 }) })
  const credentials = store({ base, clientId: 'client', accessToken: 'old', refreshToken: 'old-refresh', expiresAt: 0, metadata: { token_endpoint: base } })
  const account = new AccountController({ credentials, authorization: { cancel() {} }, baseUrl: base, allowHttp: true })
  const refresh = account.validGrant(); const rejection = assert.rejects(refresh, { code: 'CANCELLED' })
  await started
  const logout = account.logout(); release()
  await rejection; await logout
  assert.equal(await credentials.readRecord(KEY), undefined)
  assert.equal((await account.status()).connected, false)
})
test('login reports pending before authorization flow starts', async () => {
  let finish
  const account = new AccountController({ credentials: store(), baseUrl: 'https://example.com', authorization: { begin() { return new Promise(resolve => { finish = resolve }) }, cancel() { finish({ status: 'cancelled' }) } } })
  assert.equal((await account.login()).inFlight, true)
  assert.equal((await account.cancel()).inFlight, false)
})
test('invalid refresh grant scrubs tokens and requests sign-in', async t => {
  const base = await mock(t, (_req, res) => res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'invalid_grant', error_description: 'private-secret' })))
  const credentials = store({ base, accessToken: 'secret-access', refreshToken: 'secret-refresh', expiresAt: 0, clientId: 'client', metadata: { token_endpoint: base } })
  const account = new AccountController({ credentials, baseUrl: base, allowHttp: true })
  const status = await account.refresh()
  assert.equal(status.connected, false)
  assert.equal(status.error.code, 'LOGIN_REQUIRED')
  assert.equal(JSON.stringify(status).includes('private-secret'), false)
  assert.deepEqual((await credentials.readRecord(KEY)).payload, { base, invalidated: true })
})
test('temporary server errors retain credentials', async t => {
  const base = await mock(t, (_req, res) => res.writeHead(502).end())
  const credentials = store({ base, accessToken: 'saved', refreshToken: 'saved-refresh', expiresAt: 0, clientId: 'client', metadata: { token_endpoint: base } })
  const account = new AccountController({ credentials, baseUrl: base, allowHttp: true })
  const status = await account.refresh()
  assert.equal(status.connected, true)
  assert.equal((await credentials.readRecord(KEY)).payload.accessToken, 'saved')
})
test('authorization timeout closes callback and clears in-flight state', async t => {
  let base, callback
  base = await mock(t, async (req, res) => {
    if (req.url === '/.well-known/oauth-authorization-server') return json(res, { issuer: base, code_challenge_methods_supported: ['S256'], authorization_endpoint: `${base}/authorize`, registration_endpoint: `${base}/register`, token_endpoint: `${base}/token` })
    json(res, { client_id: 'client' })
  })
  const account = new AccountController({ credentials: store(), baseUrl: base, allowHttp: true, timeoutMs: 100 })
  await assert.rejects(account.run({ signal: new AbortController().signal, notify: notice => { callback = new URL(notice.url).searchParams.get('redirect_uri') }, commit() { assert.fail('must not commit') } }))
  assert.equal((await account.status()).inFlight, false)
  assert.equal((await account.status()).error.code, 'TIMEOUT')
  await assert.rejects(fetch(callback))
})

test('a fresh ID token is exchanged for a read-write grant without the consent page', async t => {
  let base
  const seen = []
  let offer = true
  base = await mock(t, async (req, res) => {
    if (req.url === '/.well-known/oauth-authorization-server') return json(res, { issuer: base, code_challenge_methods_supported: ['S256'], authorization_endpoint: `${base}/authorize`, registration_endpoint: `${base}/register`, token_endpoint: `${base}/token`, revocation_endpoint: `${base}/revoke`, grant_types_supported: ['authorization_code', 'refresh_token', ...(offer ? [TOKEN_EXCHANGE] : [])] })
    let body = ''; for await (const chunk of req) body += chunk
    seen.push([req.url, body])
    if (req.url === '/register') return json(res, { client_id: 'client-x' })
    if (req.url === '/revoke') return json(res, {})
    const form = new URLSearchParams(body)
    if (form.get('subject_token') !== 'id-token') return res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'invalid_grant', error_description: 'subject_token is too old; sign in again' }))
    assert.equal(form.get('grant_type'), TOKEN_EXCHANGE)
    assert.equal(form.get('subject_token_type'), ID_TOKEN_TYPE)
    assert.equal(form.get('client_id'), 'client-x')
    assert.equal(form.get('resource'), `${base}/api/v1/mcp`)
    assert.equal(form.get('scope'), 'mcp')
    assert.equal(req.headers.authorization, undefined)
    return json(res, { access_token: 'access-x', refresh_token: 'refresh-x', token_type: 'Bearer', expires_in: 600 })
  })
  const grant = await exchangeIdToken({ base, idToken: 'id-token', allowHttp: true, signal: AbortSignal.timeout(2000) })
  assert.equal(grant.accessToken, 'access-x')
  assert.equal(grant.refreshToken, 'refresh-x')
  assert.equal(grant.clientId, 'client-x')
  assert.ok(!seen.some(([url]) => url === '/authorize'))
  await assert.rejects(exchangeIdToken({ base, idToken: 'old', allowHttp: true }), { code: 'LOGIN_REQUIRED', stage: 'exchange' })
  // The controller stores the grant itself; a refused or unavailable exchange stores nothing and reports false.
  const credentials = store()
  const controller = new AccountController({ credentials, authorization: { cancel() {} }, baseUrl: base, allowHttp: true })
  assert.equal(await controller.exchange('old'), false)
  assert.equal(await credentials.readRecord(KEY), undefined)
  assert.equal(await controller.exchange('id-token'), true)
  assert.equal((await credentials.readRecord(KEY)).payload.accessToken, 'access-x')
  assert.equal((await controller.status()).connected, true)
  offer = false
  await assert.rejects(exchangeIdToken({ base, idToken: 'id-token', allowHttp: true }), { code: 'UNSUPPORTED_GRANT_TYPE' })
  const other = new AccountController({ credentials: store(), authorization: { cancel() {} }, baseUrl: base, allowHttp: true })
  assert.equal(await other.exchange('id-token'), false)
  assert.equal((await other.status()).inFlight, false)
})

test('a web sign-in ticket is asked with the grant, refreshed once on 401, and an older site is reported as unsupported', async () => {
  const grant = { base: 'https://s2a.example', accessToken: 'a1', refreshToken: 'r1', expiresAt: Date.now() + 600000 }
  const calls = []
  let status = 200
  const fetcher = async (url, init) => {
    calls.push([url, init.headers.Authorization, JSON.parse(init.body)])
    if (init.headers.Authorization === 'Bearer stale') return new Response('{}', { status: 401 })
    return new Response(JSON.stringify({ login_url: 'https://s2a.example/api/v1/auth/oauth/mcp/login?ticket=t', expires_in: 60 }), { status, headers: { 'content-type': 'application/json' } })
  }
  const controller = new AccountController({ credentials: store(grant), authorization: { cancel() {} }, baseUrl: 'https://s2a.example', fetcher })
  assert.equal(await controller.loginTicket('/purchase'), 'https://s2a.example/api/v1/auth/oauth/mcp/login?ticket=t')
  assert.deepEqual(calls[0], ['https://s2a.example/api/v1/mcp/login-ticket', 'Bearer a1', { redirect: '/purchase' }])
  let forced = 0
  controller.validGrant = async force => { if (force) forced++; return { accessToken: force ? 'a2' : 'stale' } }
  await controller.loginTicket('/purchase')
  assert.equal(forced, 1)
  assert.equal(calls.at(-1)[1], 'Bearer a2')
  for (const code of [403, 404]) {
    status = code
    await assert.rejects(controller.loginTicket('/purchase'), { code: 'UNSUPPORTED' })
  }
  status = 500
  await assert.rejects(controller.loginTicket('/purchase'), { code: 'SERVER_ERROR' })
})

for (const afterWrite of [false, true]) {
  test('browser grant commit failure preserves grants and suppresses authorized callback: ' + afterWrite, async t => {
    let base, record, authorized = 0, revoked = 0
    base = await mock(t, (req, res) => {
      if (req.url === '/.well-known/oauth-authorization-server') return json(res, { issuer: base, code_challenge_methods_supported: ['S256'], authorization_endpoint: base + '/authorize', registration_endpoint: base + '/register', token_endpoint: base + '/token', revocation_endpoint: base + '/revoke' })
      if (req.url === '/register') return json(res, { client_id: 'fake-client' })
      if (req.url === '/revoke') { revoked++; return json(res, {}) }
      return json(res, { access_token: 'fake-new', refresh_token: 'fake-refresh', token_type: 'Bearer', expires_in: 600 })
    })
    record = { kind: 'grant', payload: { base, accessToken: 'existing' } }
    const account = new AccountController({ baseUrl: base, allowHttp: true, credentials: { readRecord: async () => record, deleteRecord: async () => assert.fail('must not delete') }, authorization: {
      async begin() {
        await account.run({ signal: AbortSignal.timeout(3000), notify(notice) { const url = new URL(notice.url); const cb = new URL(url.searchParams.get('redirect_uri')); cb.search = new URLSearchParams({ state: url.searchParams.get('state'), code: 'fake-code' }); void fetch(cb).catch(() => {}) }, async commit(value) { if (afterWrite) record = value; throw Error('fake-secret') } })
        return { status: 'authorized' }
      },
    } })
    account.onAuthorized = () => { authorized++ }
    await account.login()
    await account.pending
    assert.equal(account.error.code, 'STORAGE')
    assert.equal(account.error.persistence, 'unknown')
    assert.equal(authorized, 0)
    assert.equal(revoked, 0)
    assert.equal(record.payload.accessToken, afterWrite ? 'fake-new' : 'existing')
    assert.ok(!JSON.stringify(account.error).includes('fake-secret'))
  })
}
