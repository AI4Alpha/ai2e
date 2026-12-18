import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createIdentityPort, IDENTITY_PORT } from '../lib/identity-port.js'
import { AccountError } from '../lib/oauth.js'

test('identity port returns the access token and forwards force refresh', async () => {
  const calls = []
  let readyCalls = 0
  const port = createIdentityPort({
    ready: async () => { readyCalls++ },
    identity: { async validGrant(force) { calls.push(force); return { accessToken: force ? 'fresh' : 'cached', refreshToken: 'r' } } },
  })
  assert.equal(await port.accessToken(), 'cached')
  assert.equal(await port.accessToken({ force: true }), 'fresh')
  assert.deepEqual(calls, [false, true])
  assert.equal(readyCalls, 2)
  assert.ok(Object.isFrozen(port))
  assert.deepEqual(Object.keys(port), ['accessToken'])
})

test('identity port propagates LOGIN_REQUIRED and rejects a grant without a token', async () => {
  const signedOut = createIdentityPort({ identity: { async validGrant() { throw new AccountError('LOGIN_REQUIRED', 'Please sign in') } } })
  await assert.rejects(signedOut.accessToken(), { code: 'LOGIN_REQUIRED' })
  const empty = createIdentityPort({ identity: { async validGrant() { return {} } } })
  await assert.rejects(empty.accessToken(), { code: 'LOGIN_REQUIRED' })
})

test('the port is provided on the Host and never exposed as a Remote method', () => {
  const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(source, /ctx\.provide\(IDENTITY_PORT, createIdentityPort\(/)
  assert.equal(IDENTITY_PORT, 'workbenchIdentity')
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.doesNotMatch(client, /workbenchIdentity|accessToken/)
})
