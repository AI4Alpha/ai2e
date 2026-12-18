import test from 'node:test'
import assert from 'node:assert/strict'
import { AccountController, publicError } from '../lib/account.js'
import { AccountSession } from '../lib/session.js'
import { TOKEN_EXCHANGE } from '../lib/oauth.js'

const base = 'https://provider.example'
function provider(calls) {
  return async url => {
    calls.push(url)
    const data = url.endsWith('/.well-known/oauth-authorization-server')
      ? { issuer: base, code_challenge_methods_supported: ['S256'], authorization_endpoint: base + '/authorize', registration_endpoint: base + '/register', token_endpoint: base + '/token', revocation_endpoint: base + '/revoke', grant_types_supported: [TOKEN_EXCHANGE] }
      : url.endsWith('/register') ? { client_id: 'fake-client' }
      : { access_token: 'fake-access', refresh_token: 'fake-refresh', token_type: 'Bearer', expires_in: 600 }
    return new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } })
  }
}

for (const mode of ['before-write', 'after-write', 'stale-readback', 'readback-error']) {
  test('exchange storage failure stops consent and model sync: ' + mode, async () => {
    const calls = []
    const old = { kind: 'grant', payload: { base, accessToken: 'existing' } }
    let record = old, reads = 0
    const credentials = {
      async readRecord() { reads++; if (mode === 'readback-error') throw Error('fake-secret'); return mode === 'stale-readback' ? old : record },
      async modifyRecord(key, mutate) { assert.equal(key, 'account/ai2e'); const next = await mutate(record); if (mode !== 'before-write') record = next; throw Error('fake-secret') },
      async deleteRecord() { assert.fail('must not delete any grant') },
    }
    const ai2e = new AccountController({ credentials, baseUrl: base, fetcher: provider(calls) })
    ai2e.login = async () => assert.fail('must not fall back to consent')
    const session = new AccountSession({ identity: { freshIdToken: async () => 'fake-id' }, ai2e, routes: { syncFromServer: async () => assert.fail('must not sync') } })
    await assert.rejects(session.connectAi2e(), { code: 'STORAGE', stage: 'commit', persistence: 'unknown' })
    assert.deepEqual(ai2e.error, { code: 'STORAGE', message: 'Account credentials could not be saved; persistence is unknown', stage: 'commit', persistence: 'unknown' })
    assert.deepEqual(publicError(Object.assign(Error('secret'), { code: 'STORAGE' })), { code: 'ACCOUNT_ERROR', message: 'Account operation failed' })
    assert.equal(reads, 0, 'a cached read cannot establish durable absence')
    assert.equal(ai2e.pending, undefined)
    assert.equal(ai2e.inFlight, false)
    assert.ok(!calls.some(url => url.endsWith('/revoke')))
    assert.equal(record.payload.accessToken, mode === 'before-write' ? 'existing' : 'fake-access')
  })
}

test('generation changes during a successful exchange write never delete committed records', async () => {
  const calls = []
  let account, record
  const credentials = {
    async modifyRecord(_key, mutate) { record = await mutate(undefined); account.generation++; return record },
    async deleteRecord() { assert.fail('must not delete a possibly newer record') },
  }
  account = new AccountController({ credentials, baseUrl: base, fetcher: provider(calls) })
  await assert.rejects(account.exchange('fake-id'), { code: 'CANCELLED' })
  assert.equal(record.payload.accessToken, 'fake-access')
  assert.ok(!calls.some(url => url.endsWith('/revoke')))
})

function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

for (const outcome of ['success', 'storage-before-write', 'storage-after-write']) {
  test('logout waits for exchange write and prevents consent: ' + outcome, async () => {
    const entered = deferred(), finish = deferred(), calls = []
    let record, deleted = 0, identityLoggedOut = 0, consent = 0, synced = 0
    const credentials = {
      async readRecord() { return record },
      async modifyRecord(_key, mutate) {
        const next = await mutate(record)
        entered.resolve()
        await finish.promise
        if (outcome !== 'storage-before-write') record = next
        if (outcome !== 'success') throw Error('fake-private-storage-secret')
        return record
      },
      async deleteRecord() { deleted++; record = undefined },
    }
    const ai2e = new AccountController({ credentials, authorization: { cancel() {} }, baseUrl: base, fetcher: provider(calls) })
    ai2e.login = async () => { consent++ }
    const identity = {
      freshIdToken: async () => 'fake-id',
      status: async () => ({ connected: !identityLoggedOut, inFlight: false }),
      async logout() { identityLoggedOut++ },
    }
    const session = new AccountSession({ identity, ai2e, routes: { async syncFromServer() { synced++ } } })
    const connecting = session.connectAi2e()
    const rejected = assert.rejects(connecting, outcome === 'success'
      ? { code: 'CANCELLED' }
      : { code: 'STORAGE', stage: 'commit', persistence: 'unknown' })
    await entered.promise
    const logout = session.logout()
    await new Promise(setImmediate)
    assert.equal(deleted, 0, 'logout must wait for the pending write')
    assert.equal(identityLoggedOut, 0)
    finish.resolve()
    await rejected
    const status = await logout
    assert.equal(deleted, 1)
    assert.equal(identityLoggedOut, 1)
    assert.equal(record, undefined)
    assert.equal(status.connected, false)
    assert.equal(status.inFlight, false)
    assert.equal(consent, 0)
    assert.equal(synced, 0)
    assert.equal(JSON.stringify(status).includes('fake-'), false)
    assert.equal(calls.filter(url => url.endsWith('/revoke')).length, outcome === 'storage-before-write' ? 0 : 1)
  })
}

test('automatic continuation observes storage rejection and releases the held browser', async () => {
  const identity = { freshIdToken: async () => 'fake-id' }
  const ai2e = new AccountController({ baseUrl: base, fetcher: provider([]), credentials: { async modifyRecord() { throw Error('private') } } })
  ai2e.login = async () => assert.fail('must not consent')
  const session = new AccountSession({ identity, ai2e })
  let closed = 0
  session.holdBrowser({ close: async () => { closed++ } })
  identity.onAuthorized()
  await new Promise(setImmediate)
  assert.equal(ai2e.error.code, 'STORAGE')
  assert.equal(closed, 1)
  assert.equal(session.held, undefined)
})
