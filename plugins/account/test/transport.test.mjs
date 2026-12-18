import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici'
import { authorize, refreshGrant, readProfile, revokeGrant, accountFetch } from '../lib/oauth.js'
import { AccountController } from '../lib/account.js'

test('OAuth and MCP transport ignores global model-key injection but keeps explicit OAuth Bearer', async t => {
  const nativeFetch = globalThis.fetch
  let globalCalls = 0, tokenCalls = 0, profileCalls = 0, revoked = false, base
  const failures = []
  const server = createServer((req, res) => {
    void (async () => {
      const json = value => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value))
      let body = ''; for await (const chunk of req) body += chunk
      if (req.url !== '/api/v1/mcp') assert.equal(req.headers.authorization, undefined, 'Public OAuth endpoints must never receive a model provider key')
      if (req.url === '/.well-known/oauth-authorization-server') return json({ issuer: base, code_challenge_methods_supported: ['S256'], authorization_endpoint: base + '/authorize', registration_endpoint: base + '/register', token_endpoint: base + '/token', revocation_endpoint: base + '/revoke' })
      if (req.url === '/register') return json({ client_id: 'mock-client' })
      if (req.url === '/token') { tokenCalls++; assert.equal(new URLSearchParams(body).has('client_secret'), false); return json({ access_token: 'mock-oauth-access', refresh_token: 'mock-oauth-refresh', token_type: 'Bearer', expires_in: 600 }) }
      if (req.url === '/revoke') { revoked = true; return res.writeHead(200).end() }
      assert.equal(req.url, '/api/v1/mcp'); assert.equal(req.headers.authorization, 'Bearer mock-oauth-access'); profileCalls++
      const message = JSON.parse(body)
      if (!message.id) return res.writeHead(202).end()
      if (message.method === 'tools/list') return json({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'user_get_profile' }] } })
      return json({ jsonrpc: '2.0', id: message.id, result: message.method === 'initialize' ? { protocolVersion: '2025-03-26' } : { structuredContent: { nickname: 'Fixture' } } })
    })().catch(error => { failures.push(error); res.writeHead(500).end() })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
  t.after(async () => { globalThis.fetch = nativeFetch; server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) })
  // Simulate the installed model plugin's same-origin global overlay. No real key.
  globalThis.fetch = (input, init = {}) => {
    globalCalls++
    const headers = new Headers(init.headers); headers.set('Authorization', 'Bearer mock-injected-model-key')
    return nativeFetch(input, { ...init, headers })
  }
  const controller = new AccountController({ baseUrl: base, allowHttp: true })
  assert.equal(controller.fetcher, accountFetch)
  const grant = await authorize({ base, allowHttp: true, signal: AbortSignal.timeout(3000), notify(notice) {
    const url = new URL(notice.url), callback = new URL(url.searchParams.get('redirect_uri'))
    callback.search = new URLSearchParams({ state: url.searchParams.get('state'), code: 'mock-code' })
    void nativeFetch(callback).catch(() => {})
  } })
  const refreshed = await refreshGrant(grant)
  assert.deepEqual(await readProfile(refreshed), { nickname: 'Fixture' })
  await revokeGrant(refreshed)
  assert.equal(globalCalls, 0)
  assert.equal(tokenCalls, 2)
  // Stateless MCP: one tools/list probe, then the profile call; no handshake.
  assert.equal(profileCalls, 2)
  assert.equal(revoked, true)
  if (failures.length) throw failures[0]
})

test('module transport still uses the shared dispatcher used by DSH proxy', async () => {
  const previous = getGlobalDispatcher(), dispatcher = new MockAgent()
  dispatcher.disableNetConnect()
  dispatcher.get('https://dispatcher-fixture.invalid').intercept({ path: '/check', method: 'GET' }).reply(200, { shared: true })
  setGlobalDispatcher(dispatcher)
  try { assert.deepEqual(await (await accountFetch('https://dispatcher-fixture.invalid/check')).json(), { shared: true }); dispatcher.assertNoPendingInterceptors() }
  finally { setGlobalDispatcher(previous); await dispatcher.close() }
})
