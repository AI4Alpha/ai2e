import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { generateKeyPairSync, createSign } from 'node:crypto'
import { authorizeIdentity, refreshIdentity, verifyIdToken, IdentityController, IDENTITY_KEY } from '../lib/identity.js'
import { AccountSession } from '../lib/session.js'
import { normalizeBase } from '../lib/oauth.js'

const CLIENT = 'public-client'
const keyPair = () => generateKeyPairSync('rsa', { modulusLength: 2048 })
const signing = keyPair()
const jwk = { ...signing.publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' }
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url')
function sign(claims, { key = signing.privateKey, kid = 'k1' } = {}) {
  const head = b64({ alg: 'RS256', typ: 'JWT', kid })
  const body = b64(claims)
  const signer = createSign('RSA-SHA256'); signer.update(`${head}.${body}`)
  return `${head}.${body}.${signer.sign(key).toString('base64url')}`
}
const json = (res, value, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))

// Minimal Casdoor-shaped OIDC provider. `idToken(base, nonce)` customises the issued token.
async function provider(t, { idToken = (base, nonce) => sign({ iss: base, aud: CLIENT, sub: 'user-1', name: 'test001', displayName: '测试用户', email: 't@example.test', nonce, exp: Math.floor(Date.now() / 1000) + 600 }) } = {}) {
  const seen = { token: [], authorize: undefined }
  let base
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, base)
    let body = ''; for await (const chunk of req) body += chunk
    if (url.pathname === '/.well-known/openid-configuration') return json(res, { issuer: base, authorization_endpoint: `${base}/login/oauth/authorize`, token_endpoint: `${base}/api/login/oauth/access_token`, jwks_uri: `${base}/.well-known/jwks`, revocation_endpoint: `${base}/api/login/oauth/revoke`, code_challenge_methods_supported: ['S256'] })
    if (url.pathname === '/.well-known/jwks') return json(res, { keys: [jwk] })
    if (url.pathname === '/api/login/oauth/access_token') {
      const params = new URLSearchParams(body)
      seen.token.push({ params, authorization: req.headers.authorization })
      if (params.get('grant_type') === 'refresh_token') return json(res, { access_token: 'access-2', refresh_token: 'refresh-2', token_type: 'Bearer', expires_in: 3600, id_token: idToken(base, undefined) })
      return json(res, { access_token: 'access-1', refresh_token: 'refresh-1', token_type: 'Bearer', expires_in: 3600, id_token: idToken(base, seen.authorize.get('nonce')) })
    }
    if (url.pathname === '/api/login/oauth/revoke') { seen.revoked = new URLSearchParams(body).get('token'); return json(res, {}) }
    res.writeHead(404).end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) }))
  base = `http://127.0.0.1:${server.address().port}`
  // Simulate the browser: remember the request, then hit the loopback callback.
  const notify = notice => {
    const url = new URL(notice.url); seen.authorize = url.searchParams
    const callback = new URL(url.searchParams.get('redirect_uri'))
    callback.search = new URLSearchParams({ state: url.searchParams.get('state'), code: 'code-1' })
    void fetch(callback).catch(() => {})
  }
  return { base, seen, notify }
}

test('issuer must be HTTPS except loopback development hosts', () => {
  assert.equal(normalizeBase('http://localhost:8000'), 'http://localhost:8000')
  assert.equal(normalizeBase('http://127.0.0.1:8000'), 'http://127.0.0.1:8000')
  for (const bad of ['http://auth.example.com', 'http://10.0.0.5:8000', 'https://auth.example.com/path']) assert.throws(() => normalizeBase(bad), { code: 'INVALID_URL' })
})

test('PKCE public-client sign-in verifies the ID token and keeps only profile fields', async t => {
  const p = await provider(t)
  const grant = await authorizeIdentity({ issuer: p.base, clientId: CLIENT, notify: p.notify, signal: AbortSignal.timeout(3000) })
  assert.equal(p.seen.authorize.get('code_challenge_method'), 'S256')
  assert.equal(p.seen.authorize.get('scope'), 'openid profile email')
  assert.match(p.seen.authorize.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/callback$/)
  const exchange = p.seen.token[0]
  assert.equal(exchange.authorization, undefined)
  assert.equal(exchange.params.has('client_secret'), false)
  assert.ok(exchange.params.get('code_verifier'))
  assert.deepEqual(grant.profile, { sub: 'user-1', nickname: '测试用户', email: 't@example.test' })
  assert.equal(grant.refreshToken, 'refresh-1')
  assert.deepEqual(JSON.parse(JSON.stringify(grant)), grant)
})

for (const [label, idToken] of [
  ['wrong nonce', base => sign({ iss: base, aud: CLIENT, sub: 'u', nonce: 'other', exp: Math.floor(Date.now() / 1000) + 600 })],
  ['wrong audience', (base, nonce) => sign({ iss: base, aud: 'someone-else', sub: 'u', nonce, exp: Math.floor(Date.now() / 1000) + 600 })],
  ['wrong issuer', (_base, nonce) => sign({ iss: 'http://localhost:1', aud: CLIENT, sub: 'u', nonce, exp: Math.floor(Date.now() / 1000) + 600 })],
  ['expired', (base, nonce) => sign({ iss: base, aud: CLIENT, sub: 'u', nonce, exp: Math.floor(Date.now() / 1000) - 600 })],
  ['forged signature', (base, nonce) => sign({ iss: base, aud: CLIENT, sub: 'u', nonce, exp: Math.floor(Date.now() / 1000) + 600 }, { key: keyPair().privateKey })],
]) test(`rejects an ID token with ${label}`, async t => {
  const p = await provider(t, { idToken })
  await assert.rejects(authorizeIdentity({ issuer: p.base, clientId: CLIENT, notify: p.notify, signal: AbortSignal.timeout(3000) }), { code: 'INVALID_ID_TOKEN', stage: 'exchange' })
})

test('refresh uses no client secret and refuses a changed subject', async t => {
  let subject = 'user-1'
  const p = await provider(t, { idToken: (base, nonce) => sign({ iss: base, aud: CLIENT, sub: subject, displayName: 'n', nonce, exp: Math.floor(Date.now() / 1000) + 600 }) })
  const tokens = []
  const grant = await authorizeIdentity({ issuer: p.base, clientId: CLIENT, notify: p.notify, signal: AbortSignal.timeout(3000), onIdToken: token => tokens.push(token) })
  const next = await refreshIdentity(grant, undefined, undefined, token => tokens.push(token))
  assert.equal(next.accessToken, 'access-2')
  // Both ID tokens are handed out for the ai2e exchange, but never stored with the grant.
  assert.equal(tokens.length, 2)
  assert.ok(tokens.every(token => typeof token === 'string' && token.split('.').length === 3))
  assert.ok(!JSON.stringify([grant, next]).includes(tokens[0]) && !JSON.stringify(next).includes(tokens[1]))
  assert.equal(p.seen.token[1].params.has('client_secret'), false)
  subject = 'user-2'
  await assert.rejects(refreshIdentity(next), { code: 'INVALID_ID_TOKEN' })
})

test('verifyIdToken rejects an unknown key id', async t => {
  const p = await provider(t)
  const token = sign({ iss: p.base, aud: CLIENT, sub: 'u', exp: Math.floor(Date.now() / 1000) + 600 }, { kid: 'nope' })
  await assert.rejects(verifyIdToken(token, { issuer: p.base, clientId: CLIENT, jwksUri: `${p.base}/.well-known/jwks` }), { code: 'INVALID_ID_TOKEN' })
})

test('unconfigured identity reports a clear error instead of starting', async () => {
  const identity = new IdentityController({ credentials: { readRecord: async () => undefined }, authorization: { begin() { assert.fail('must not start') } } })
  const status = await identity.login()
  assert.equal(status.error.code, 'IDENTITY_NOT_CONFIGURED')
})

function fakeStep(name, log) {
  return {
    connected: false, error: undefined, profile: undefined,
    async status() { return { connected: this.connected, inFlight: false, ...(this.error ? { error: this.error } : {}), ...(this.profile ? { profile: this.profile } : {}) } },
    async login() { log.push(`${name}.login`) },
    async cancel() { log.push(`${name}.cancel`) },
    async refresh() { log.push(`${name}.refresh`) },
    async logout() { log.push(`${name}.logout`); this.connected = false },
    async dispose() {},
  }
}

test('session signs in first, then continues to ai2e authorization automatically', async () => {
  const log = []
  const identity = fakeStep('identity', log), ai2e = fakeStep('ai2e', log)
  const session = new AccountSession({ identity, ai2e })
  await session.login()
  assert.deepEqual(log, ['identity.login'])
  identity.connected = true
  identity.onAuthorized()
  await new Promise(setImmediate)
  assert.deepEqual(log, ['identity.login', 'ai2e.login'])
  identity.profile = { sub: 'u', nickname: 'N', email: 'e@example.test' }
  ai2e.connected = true; ai2e.profile = { balance: 12.5, email: 'ignored@example.test' }
  assert.deepEqual(await session.status(), { connected: true, inFlight: false, profile: { nickname: 'N', email: 'e@example.test', balance: 12.5 }, ai2e: { connected: true } })
  await session.logout()
  assert.deepEqual(log.slice(-2), ['ai2e.logout', 'identity.logout'])
})

test('after sign-in the fresh ID token authorizes ai2e directly; without the exchange the consent page follows', async () => {
  const log = []
  const identity = fakeStep('identity', log), ai2e = fakeStep('ai2e', log)
  let accept = true
  identity.freshIdToken = async () => 'id-token'
  ai2e.exchange = async token => { log.push(`ai2e.exchange:${token}`); if (accept) ai2e.connected = true; return accept }
  ai2e.refresh = async () => { log.push('ai2e.refresh') }
  const synced = []
  const session = new AccountSession({ identity, ai2e, routes: { syncFromServer: async () => { synced.push(1); return { removed: [], added: [] } } } })
  identity.connected = true
  await session.connectAi2e()
  assert.deepEqual(log, ['ai2e.exchange:id-token', 'ai2e.refresh'])
  assert.equal(synced.length, 1)
  ai2e.connected = false
  accept = false
  log.length = 0
  await session.authorizeAi2e()
  assert.deepEqual(log, ['ai2e.exchange:id-token', 'ai2e.login'])
  identity.freshIdToken = async () => undefined
  log.length = 0
  await session.login()
  assert.deepEqual(log, ['ai2e.login'])
})

test('ai2e state is hidden while the identity is signed out', async () => {
  const identity = fakeStep('identity', []), ai2e = fakeStep('ai2e', [])
  ai2e.connected = true; ai2e.profile = { balance: 1 }
  const status = await new AccountSession({ identity, ai2e }).status()
  assert.deepEqual(status, { connected: false, inFlight: false, ai2e: { connected: false } })
})

test('identity grant is persisted under its own key and scoped to issuer and client', async t => {
  const p = await provider(t)
  let record
  const credentials = { readRecord: async () => record, deleteRecord: async () => { record = undefined }, modifyRecord: async (_k, change) => { const next = await change(record); if (next) record = next; return record } }
  const identity = new IdentityController({ credentials, issuer: p.base, clientId: CLIENT, authorization: { cancel() {} }, openUrl: url => p.notify({ url }) })
  await identity.run({ signal: AbortSignal.timeout(3000), notify() {}, async commit(value) { record = value } })
  assert.equal((await identity.status()).connected, true)
  assert.equal(IDENTITY_KEY, 'account/identity')
  const other = new IdentityController({ credentials, issuer: p.base, clientId: 'another-client', authorization: { cancel() {} } })
  assert.equal((await other.status()).connected, false)
  await identity.logout()
  assert.equal(record, undefined)
  assert.equal(p.seen.revoked, 'refresh-1')
})

for (const afterWrite of [false, true]) {
  test('identity commit failure remains unknown without publishing authorization: ' + afterWrite, async t => {
    const p = await provider(t)
    const old = { kind: 'grant', payload: { issuer: p.base, clientId: CLIENT, accessToken: 'existing' } }
    let record = old, handed = 0, authorized = 0
    const identity = new IdentityController({ credentials: { readRecord: async () => record, deleteRecord: async () => assert.fail('must not delete') }, issuer: p.base, clientId: CLIENT, openUrl: url => p.notify({ url }), authorization: {
      async begin() {
        await identity.run({ signal: AbortSignal.timeout(3000), notify() {}, async commit(value) { if (afterWrite) record = value; throw Error('fake-secret') } })
        return { status: 'authorized' }
      },
    } })
    identity.onHandoff = () => { handed++ }
    identity.onAuthorized = () => { authorized++ }
    await identity.login()
    await identity.pending
    assert.equal(identity.error.code, 'STORAGE')
    assert.equal(identity.error.persistence, 'unknown')
    assert.equal(identity.idToken, undefined)
    assert.equal(handed, 0)
    assert.equal(authorized, 0)
    assert.equal(p.seen.revoked, undefined)
    assert.equal(record.payload.accessToken, afterWrite ? 'access-1' : 'existing')
    assert.ok(!JSON.stringify(identity.error).includes('fake-secret'))
  })
}
