import test from 'node:test'
import assert from 'node:assert/strict'
import { authorize } from '../lib/oauth.js'
import { AccountController } from '../lib/account.js'
import { readFile } from 'node:fs/promises'

function mockFetcher(tokenResponse) {
  return async (url) => {
    if (url.endsWith('oauth-authorization-server')) return Response.json({ issuer: 'https://example.com', code_challenge_methods_supported: ['S256'], authorization_endpoint: 'https://example.com/authorize', registration_endpoint: 'https://example.com/register', token_endpoint: 'https://example.com/token' })
    if (url.endsWith('/register')) return Response.json({ client_id: 'client' })
    return tokenResponse()
  }
}
const notify = notice => {
  const u = new URL(notice.url)
  const callback = new URL(u.searchParams.get('redirect_uri'))
  callback.search = new URLSearchParams({ state: u.searchParams.get('state'), code: 'mock-code' })
  void fetch(callback).catch(() => {})
}
test('token server failure reports exchange and HTTP status without raw body', async () => {
  await assert.rejects(authorize({ base: 'https://example.com', signal: AbortSignal.timeout(2000), notify, fetcher: mockFetcher(() => Response.json({ error: 'untrusted-private-error', error_description: 'private-token' }, { status: 429 })) }), error => {
    assert.equal(error.code, 'SERVER_ERROR'); assert.equal(error.stage, 'exchange'); assert.equal(error.httpStatus, 429)
    assert.equal(error.message.includes('private'), false); return true
  })
})
for (const [description, code] of [
  ['Unknown client', 'INVALID_CLIENT_UNKNOWN'],
  ['Only public clients using token_endpoint_auth_method=none are supported', 'INVALID_CLIENT_AUTH'],
  ['private-arbitrary-error', 'INVALID_CLIENT'],
]) test(`invalid_client only exposes an exact static reason: ${code}`, async () => {
  await assert.rejects(authorize({ base: 'https://example.com', signal: AbortSignal.timeout(2000), notify, fetcher: mockFetcher(() => Response.json({ error: 'invalid_client', error_description: description }, { status: 400 })) }), error => {
    assert.equal(error.code, code); assert.equal(error.stage, 'exchange'); assert.equal(error.httpStatus, 400)
    assert.equal(error.message.includes(description), false); return true
  })
})
test('public client exchange sends exact registered client ID without Authorization or secret', async () => {
  const clientId = 'mcp_client_nonce.' + 'x'.repeat(240) + '.signature'
  const fetcher = async (url, init) => {
    if (url.endsWith('oauth-authorization-server')) return Response.json({ issuer: 'https://example.com', code_challenge_methods_supported: ['S256'], authorization_endpoint: 'https://example.com/authorize', registration_endpoint: 'https://example.com/register', token_endpoint: 'https://example.com/token' })
    assert.equal(new Headers(init.headers).has('Authorization'), false)
    if (url.endsWith('/register')) { assert.equal(JSON.parse(init.body).token_endpoint_auth_method, 'none'); return Response.json({ client_id: clientId }) }
    const form = new URLSearchParams(init.body)
    assert.equal(form.get('client_id'), clientId)
    assert.equal(form.has('client_secret'), false)
    return Response.json({ access_token: 'mock', refresh_token: 'mock-refresh', token_type: 'Bearer', expires_in: 600 })
  }
  const grant = await authorize({ base: 'https://example.com', signal: AbortSignal.timeout(2000), fetcher, notify: notice => {
    assert.equal(new URL(notice.url).searchParams.get('client_id'), clientId)
    notify(notice)
  } })
  assert.equal(grant.clientId, clientId)
})
test('component patch inserts only its own row and leaves DSH built-in account rows untouched', async () => {
  const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.doesNotMatch(patch, /^- id: /m, 'no top-level overrides of built-in rows')
  assert.match(patch, /^    - id: account\n      name: '@dsh-local\/account'$/m)
})
test('dispose aborts and awaits a complete in-flight profile request', async () => {
  let entered, aborted = false
  const started = new Promise(resolve => { entered = resolve })
  const account = new AccountController({ baseUrl: 'https://example.com', authorization: { cancel() {} }, credentials: { modifyRecord: async () => ({ payload: { base: 'https://example.com', accessToken: 'mock', expiresAt: Date.now() + 100000 } }), readRecord: async () => undefined }, fetcher: (_url, init) => new Promise((_resolve, reject) => {
    entered()
    init.signal.addEventListener('abort', () => { aborted = true; reject(Error('cancelled')) }, { once: true })
  }) })
  const pending = account.refresh()
  await started
  await account.dispose()
  await pending
  assert.equal(aborted, true)
  assert.equal(account.profileTasks.size, 0)
  assert.equal(account.profile, undefined)
})
test('invalid token response is classified rather than leaking type errors', async () => {
  await assert.rejects(authorize({ base: 'https://example.com', signal: AbortSignal.timeout(2000), notify, fetcher: mockFetcher(() => Response.json({ access_token: 'mock-access', token_type: 42, expires_in: 600 })) }), { code: 'INVALID_TOKEN', stage: 'exchange' })
})
test('optional refresh token is omitted so grant survives strict JSON storage', async () => {
  const grant = await authorize({ base: 'https://example.com', signal: AbortSignal.timeout(2000), notify, fetcher: mockFetcher(() => Response.json({ access_token: 'mock-access', token_type: 'Bearer', expires_in: 600 })) })
  assert.equal(Object.hasOwn(grant, 'refreshToken'), false)
  assert.deepEqual(JSON.parse(JSON.stringify(grant)), grant)
})
test('credential commit failure reports storage stage without original error text', async () => {
  const account = new AccountController({ baseUrl: 'https://example.com', credentials: {}, fetcher: mockFetcher(() => Response.json({ access_token: 'mock-access', refresh_token: 'mock-refresh', token_type: 'Bearer', expires_in: 600 })) })
  await assert.rejects(account.run({ signal: AbortSignal.timeout(2000), notify, commit() { throw Error('private-token') } }), { code: 'STORAGE', stage: 'commit' })
  assert.deepEqual(account.error, { code: 'STORAGE', stage: 'commit', message: 'Account credentials could not be saved; persistence is unknown', persistence: 'unknown' })
})
