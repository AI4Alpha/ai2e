// 首次引导标记、登录页在 DSH 内打开（Host 侧判定）与 5 分钟登录时限。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createOnboarding } from '../lib/onboarding.js'
import { AccountSession } from '../lib/session.js'
import { AccountController } from '../lib/account.js'
import { IdentityController } from '../lib/identity.js'

test('the guide is granted once per machine, and never when the marker cannot be saved', async t => {
  const home = fs.mkdtempSync(join(tmpdir(), 'acc-guide-')); t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const first = createOnboarding({ env: { DSH_HOME: home } })
  assert.deepEqual((await Promise.all([first.claim(), first.claim()])).sort(), [false, true], 'two windows: one guide')
  assert.equal(await createOnboarding({ env: { DSH_HOME: home } }).claim(), false, 'after a restart')
  assert.equal(fs.statSync(join(home, 'ai2e-account', 'onboarding.json')).mode & 0o777, 0o600)
  fs.writeFileSync(join(home, 'file'), '')
  assert.equal(await createOnboarding({ root: join(home, 'file', 'x') }).claim(), false)
})

test('a menu sign-in is opened by the Client; other flows and the fallback use the system browser', async () => {
  const opened = []
  const url = 'https://login.example/authorize'
  const identity = { pending: undefined, status: async () => ({ connected: false, inFlight: true, authorizationUrl: url }) }
  const ai2e = { status: async () => ({ connected: false, inFlight: false }) }
  const session = new AccountSession({ identity, ai2e, openUrl: u => opened.push(u) })
  session.present(identity, url)
  assert.deepEqual(opened, [url], 'a flow started outside the menu')
  assert.equal((await session.status()).openInApp, undefined)
  identity.pending = Promise.resolve()
  session.present(identity, url)
  assert.equal(opened.length, 1)
  assert.equal((await session.status()).openInApp, true)
  await session.openExternally()
  assert.deepEqual(opened, [url, url])
  const quiet = new AccountSession({ identity, ai2e })
  quiet.present(identity, url)
  assert.equal((await quiet.status()).openInApp, undefined, 'openBrowser: false opens nothing')
})

test('sign-in waits five minutes by default', () => {
  assert.equal(new AccountController({ baseUrl: 'https://ai2e.example' }).timeoutMs, 300000)
  assert.equal(new IdentityController({ issuer: 'https://login.example', clientId: 'x' }).timeoutMs, 300000)
  assert.match(fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8'), /timeoutMs: .*default\(300000\)/)
})
