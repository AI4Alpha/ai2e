// Run with the installed Electron Node runtime; never opens a user profile.
// ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" --test scripts/smoke-persistence.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { mkdtemp, readFile, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, dirname, basename } from 'node:path'
import { createServer } from 'node:http'
import { randomBytes, createHash } from 'node:crypto'
import { AccountController, KEY } from '../lib/account.js'

assert.ok(process.versions.electron, 'Use DSH_NODE_EXECUTABLE with ELECTRON_RUN_AS_NODE=1')
assert.ok(process.env.DSH_INSTALL_DIR, 'DSH_INSTALL_DIR must identify the installed Harness')
const require = createRequire(import.meta.url)
const installed = name => pathToFileURL(require.resolve(name, { paths: [process.env.DSH_INSTALL_DIR] })).href
const { Context } = await import(installed('@deepseek-ai/cordis'))
const { AuthorizationService } = await import(installed('@deepseek-ai/dsh-authorization'))
const { LocalCredentialProvider, parseCredentialsDocument } = await import(installed('@deepseek-ai/dsh-credentials-local'))

// Compare secrets without including their values in assertion output, even on failure.
const same = (actual, expected, message) => assert.ok(JSON.stringify(actual) === JSON.stringify(expected), message)
const secret = () => randomBytes(24).toString('base64url')
const json = (res, value) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value))

async function fixture(t, { refreshToken = true } = {}) {
  const parent = resolve(tmpdir())
  const directory = await mkdtemp(join(parent, 'dsh-account-persistence-'))
  const filename = join(directory, '.credentials.yaml')
  const cleanups = []
  t.after(async () => {
    try {
      for (const cleanup of cleanups.reverse()) await cleanup()
    } finally {
      // Only remove the exact directory returned by this invocation's mkdtemp.
      assert.equal(dirname(resolve(directory)), parent)
      assert.ok(basename(directory).startsWith('dsh-account-persistence-'))
      await rm(directory, { recursive: true, force: true })
    }
  })
  const tokens = { access: secret(), refresh: secret(), nextAccess: secret(), nextRefresh: secret() }
  const calls = { code: 0, refresh: 0, revoke: 0, mcp: [] }
  const errors = []
  let base, registration, authorization
  const server = createServer((req, res) => {
    Promise.resolve().then(async () => {
      const url = new URL(req.url, base)
      if (url.pathname === '/.well-known/oauth-authorization-server') {
        assert.equal(req.method, 'GET')
        return json(res, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, revocation_endpoint: `${base}/revoke`, code_challenge_methods_supported: ['S256'] })
      }
      if (url.pathname === '/authorize') {
        authorization = url.searchParams
        assert.equal(authorization.get('response_type'), 'code')
        assert.equal(authorization.get('client_id'), 'persistence-client')
        assert.equal(authorization.get('scope'), 'mcp')
        assert.equal(authorization.get('resource'), `${base}/api/v1/mcp`)
        assert.equal(authorization.get('code_challenge_method'), 'S256')
        assert.equal(authorization.get('redirect_uri'), registration.redirect_uris[0])
        const callback = new URL(authorization.get('redirect_uri'))
        assert.equal(callback.hostname, '127.0.0.1')
        assert.equal(callback.pathname, '/callback')
        callback.search = new URLSearchParams({ state: authorization.get('state'), code: 'local-mock-code' })
        return res.writeHead(302, { location: callback.href }).end()
      }
      let text = ''
      for await (const chunk of req) text += chunk
      assert.equal(req.method, 'POST')
      if (url.pathname === '/register') {
        registration = JSON.parse(text)
        assert.equal(registration.token_endpoint_auth_method, 'none')
        assert.deepEqual(registration.grant_types, ['authorization_code', 'refresh_token'])
        return json(res, { client_id: 'persistence-client' })
      }
      const form = new URLSearchParams(text)
      if (url.pathname === '/token') {
        assert.ok(req.headers['content-type'].startsWith('application/x-www-form-urlencoded'))
        assert.equal(form.get('client_id'), 'persistence-client')
        assert.equal(form.get('resource'), `${base}/api/v1/mcp`)
        if (form.get('grant_type') === 'authorization_code') {
          calls.code++
          assert.equal(form.get('code'), 'local-mock-code')
          assert.equal(form.get('redirect_uri'), registration.redirect_uris[0])
          same(createHash('sha256').update(form.get('code_verifier')).digest('base64url'), authorization.get('code_challenge'), 'PKCE verifier must match the browser challenge')
          // Same top-level shape as upstream mainline; no provider-specific wrapper.
          return json(res, { access_token: tokens.access, ...(refreshToken ? { refresh_token: tokens.refresh } : {}), token_type: 'Bearer', expires_in: 3600, scope: 'mcp' })
        }
        assert.equal(form.get('grant_type'), 'refresh_token')
        same(form.get('refresh_token'), tokens.refresh, 'Refresh must use the persisted refresh token')
        calls.refresh++
        return json(res, { access_token: tokens.nextAccess, refresh_token: tokens.nextRefresh, token_type: 'Bearer', expires_in: 3600, scope: 'mcp' })
      }
      if (url.pathname === '/revoke') {
        calls.revoke++
        same(form.get('token'), calls.refresh ? tokens.nextRefresh : (refreshToken ? tokens.refresh : tokens.access), 'Logout must revoke the latest available token')
        assert.equal(form.get('token_type_hint'), refreshToken ? 'refresh_token' : 'access_token')
        return res.writeHead(200).end()
      }
      if (url.pathname === '/api/v1/mcp') {
        same(req.headers.authorization, `Bearer ${tokens.nextAccess}`, 'MCP must use the refreshed access token')
        const message = JSON.parse(text)
        calls.mcp.push(message.method)
        if (message.method === 'initialize') return json(res, { jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-03-26' } })
        if (message.method === 'notifications/initialized') return res.writeHead(202).end()
        assert.equal(message.method, 'tools/call')
        assert.deepEqual(message.params, { name: 'user_get_profile', arguments: {} })
        return json(res, { jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: JSON.stringify({ http_status: 200, result: { code: 0, message: 'success', data: { nickname: 'Local fixture', balance: 7, access_token: tokens.nextAccess } } }) }] } })
      }
      assert.fail('Unexpected local mock route')
    }).catch(error => {
      errors.push(error)
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' })
      res.end('{}')
    })
  })
  await new Promise((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes) })
  base = `http://127.0.0.1:${server.address().port}`
  cleanups.push(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) }))

  async function boot() {
    const ctx = new Context()
    let stopped = false, account
    const stop = async () => {
      if (stopped) return
      stopped = true
      if (account) await account.dispose()
      await ctx.fiber.dispose()
    }
    cleanups.push(stop)
    // Both explicit paths are fixture-owned; no default home or .env resolution.
    await ctx.plugin(LocalCredentialProvider, { path: filename, dshHome: directory, watch: false })
    await ctx.plugin(AuthorizationService)
    assert.ok(ctx.credentials instanceof LocalCredentialProvider, 'Must use the installed file provider')
    assert.ok(ctx.authorization instanceof AuthorizationService, 'Must use the installed authorization service')
    account = new AccountController({ credentials: ctx.credentials, authorization: ctx.authorization, baseUrl: base, allowHttp: true, timeoutMs: 5000 })
    ctx.authorization.registerFlow(account.flow())
    return { ctx, credentials: ctx.credentials, authorization: ctx.authorization, account, stop }
  }

  async function login(runtime) {
    const browserTasks = []
    const outcome = await runtime.authorization.begin({ key: KEY, method: 'browser', signal: AbortSignal.timeout(6000), interaction: {
      notify(notice) {
        // Never open a real browser or contact anything outside this fixture.
        assert.equal(new URL(notice.url).origin, base)
        const task = fetch(notice.url).then(async response => {
          assert.equal(response.status, 200)
          assert.equal(new URL(response.url).hostname, '127.0.0.1')
          assert.match(await response.text(), /Authorization (?:code )?received/)
        })
        task.catch(() => {})
        browserTasks.push(task)
      },
      async prompt() { assert.fail('Browser flow must not request a prompt') },
    } })
    await Promise.all(browserTasks)
    assert.ok(browserTasks.length > 0, 'Must exercise browser authorization and the loopback callback')
    assert.deepEqual(outcome, { status: 'authorized' })
    assert.equal(runtime.authorization.describe(KEY).inFlight, false)
    if (errors.length) throw errors[0]
    await assert.rejects(fetch(registration.redirect_uris[0]), 'Callback must close after the flow finishes')
    return runtime.credentials.readRecord(KEY)
  }

  async function diskRecord() {
    // Parse the real file using the installed provider's parser, never log it.
    const document = parseCredentialsDocument(await readFile(filename, 'utf8'), filename)
    return document.records.get(KEY)
  }
  return { boot, login, diskRecord, filename, calls, tokens, errors, base }
}

test('real authorization commit -> owner-only YAML -> provider restart -> refresh -> logout', async t => {
  const f = await fixture(t)
  const first = await f.boot()
  const updates = []
  const settled = []
  first.ctx.on('credentials/record-updated', key => updates.push(key))
  first.ctx.on('authorization/settled', (key, status) => settled.push({ key, status }))
  assert.equal(await first.credentials.readRecord(KEY), undefined)
  const committed = await f.login(first)
  assert.equal(committed.kind, 'grant')
  same(committed.payload.accessToken, f.tokens.access, 'Authorization must commit the exchanged access token')
  same(committed.payload.refreshToken, f.tokens.refresh, 'Authorization must commit the exchanged refresh token')
  assert.ok(Number.isFinite(committed.payload.expiresAt))
  same(await f.diskRecord(), committed, 'The grant must survive the actual YAML serialization')
  assert.deepEqual(updates, [KEY], 'Real commit must emit the event observed by AuthorizationService')
  assert.deepEqual(settled, [{ key: KEY, status: 'authorized' }])
  if (process.platform !== 'win32') assert.equal((await stat(f.filename)).mode & 0o777, 0o600)
  await first.stop()

  const second = await f.boot()
  assert.notEqual(second.credentials, first.credentials)
  same(await second.credentials.readRecord(KEY), committed, 'A fresh provider must reload the committed grant from disk')
  assert.equal((await second.account.status()).connected, true)
  // Expire through the real provider, not by editing the controller's in-memory grant.
  await second.credentials.modifyRecord(KEY, async current => ({ ...current, payload: { ...current.payload, expiresAt: 0 } }))
  const status = await second.account.refresh()
  assert.equal(status.connected, true)
  assert.equal(status.error, undefined, 'Refresh must complete without a public error')
  assert.deepEqual(status.profile, { nickname: 'Local fixture', balance: 7 })
  assert.equal(f.calls.code, 1)
  assert.equal(f.calls.refresh, 1)
  assert.deepEqual(f.calls.mcp, ['initialize', 'notifications/initialized', 'tools/call'])
  const rotated = await second.credentials.readRecord(KEY)
  same(rotated.payload.accessToken, f.tokens.nextAccess, 'Refresh must replace the access token')
  same(rotated.payload.refreshToken, f.tokens.nextRefresh, 'Refresh must persist rotation')
  same(await f.diskRecord(), rotated, 'The refreshed grant must be durable')
  for (const value of Object.values(f.tokens)) assert.ok(!JSON.stringify(status).includes(value), 'Public account status must not contain any token')
  await second.stop()

  const third = await f.boot()
  same(await third.credentials.readRecord(KEY), rotated, 'Rotated grant must survive another provider restart')
  assert.deepEqual(await third.account.logout(), { connected: false, inFlight: false })
  assert.equal(f.calls.revoke, 1)
  assert.equal(await third.credentials.readRecord(KEY), undefined)
  assert.equal(await f.diskRecord(), undefined, 'Logout must remove the persisted record')
  await third.stop()
  const fourth = await f.boot()
  assert.equal(await fourth.credentials.readRecord(KEY), undefined, 'Logout must survive provider restart')
  assert.equal((await fourth.account.status()).connected, false)
  if (f.errors.length) throw f.errors[0]
  t.diagnostic('Installed provider saved, reloaded, rotated and deleted a grant; mode 0600; no user credential/profile access.')
})

test('optional refresh_token omission remains strict JSON and can be committed and reloaded', async t => {
  const f = await fixture(t, { refreshToken: false })
  const first = await f.boot()
  const record = await f.login(first)
  assert.equal(Object.hasOwn(record.payload, 'refreshToken'), false, 'Missing refresh_token must omit the property, not create undefined')
  same(await f.diskRecord(), record, 'Access-only grants must round-trip without lossy JSON sanitization')
  await first.stop()
  const second = await f.boot()
  same(await second.credentials.readRecord(KEY), record, 'Access-only grant must reload')
  assert.equal((await second.account.status()).connected, true)
  await assert.rejects(second.account.validGrant(true), error => error?.code === 'LOGIN_REQUIRED')
  await second.account.logout()
  assert.equal(await f.diskRecord(), undefined)
  if (f.errors.length) throw f.errors[0]
})

test('real provider rejects nested undefined during session.commit without overwriting a valid grant', async t => {
  const f = await fixture(t)
  const runtime = await f.boot()
  const record = await f.login(runtime)
  const before = await readFile(f.filename, 'utf8')
  const invalidKey = 'account/invalid-json-smoke'
  const settlements = []
  runtime.ctx.on('authorization/settled', (key, status) => { if (key === invalidKey) settlements.push(status) })
  runtime.authorization.registerFlow({ key: invalidKey, label: 'Strict JSON fixture', methods: [{ id: 'test', label: 'Test' }], async run(session) {
    await session.commit({ kind: 'grant', payload: { nested: { refreshToken: undefined } } })
  } })
  await assert.rejects(runtime.authorization.begin({ key: invalidKey, interaction: { notify() {}, async prompt() { assert.fail('No prompt expected') } } }), error => error instanceof TypeError && /JSON cannot represent/.test(error.message))
  assert.deepEqual(settlements, ['failed'])
  assert.equal(runtime.authorization.describe(invalidKey).inFlight, false)
  assert.equal(await runtime.credentials.readRecord(invalidKey), undefined)
  same(await runtime.credentials.readRecord(KEY), record, 'Invalid commit must not alter an existing grant')
  same(await readFile(f.filename, 'utf8'), before, 'Rejected commit must leave the credentials file unchanged')
  t.diagnostic('Strict JSON rejection reproduced: nested undefined is not storable; no secret values are logged.')
})
