import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TokenManager } from '../lib/auth.js'
import { createMemoryVault } from '../lib/vault.js'
import { MockLinear } from './mock-linear.mjs'
import { authorized, machine } from './helpers.mjs'

test('填写凭据：先换令牌验证，成功后存进凭据记录（含令牌与应用用户）', async () => {
  const m = await machine()
  const result = await m.auth.configure({ clientId: ' cid-1234 ', clientSecret: 'secret-5678' })
  assert.equal(result.ok, true)
  const stored = m.vault.peek()
  assert.equal(stored.clientId, 'cid-1234')
  assert.ok(stored.token.accessToken)
  assert.equal(stored.appUser.name, 'dsh')
  const status = await m.auth.status()
  assert.equal(status.status, 'authorized')
  assert.equal(status.clientIdTail, '1234')
  assert.equal(JSON.stringify(status).includes('secret-5678'), false, '状态不含 Secret')
  assert.equal(JSON.stringify(status).includes(stored.token.accessToken), false, '状态不含令牌')
})

test('Secret 错误或应用没开 client credentials：不保存并给出原因', async () => {
  const m = await machine()
  const bad = await m.auth.configure({ clientId: 'cid-1234', clientSecret: 'wrong' })
  assert.equal(bad.ok, false)
  assert.equal(bad.error.code, 'invalid-client')
  assert.equal(m.vault.peek(), undefined)
  m.linear.app.clientCredentials = false
  const disabled = await m.auth.configure({ clientId: 'cid-1234', clientSecret: 'secret-5678' })
  assert.equal(disabled.error.code, 'grant-disabled')
  const empty = await m.auth.configure({ clientId: '', clientSecret: '' })
  assert.equal(empty.error.code, 'invalid-input')
})

test('填写时 Linear 不可达：保存凭据，状态未知，之后再换令牌', async () => {
  const m = await machine()
  m.linear.unreachable = true
  const result = await m.auth.configure({ clientId: 'cid-1234', clientSecret: 'secret-5678' })
  assert.equal(result.ok, true)
  assert.equal(result.status, 'unknown')
  assert.equal(m.vault.peek().token, null)
  m.linear.unreachable = false
  const { accessToken } = await m.auth.getToken()
  assert.ok(accessToken)
})

test('令牌到期前重新换取', async () => {
  let now = 0
  const linear = new MockLinear({ clock: () => now, tokenTtlMs: 30 * 86400_000 })
  const m = await authorized({ linear, clock: () => now })
  const first = (await m.auth.getToken()).accessToken
  now += 26 * 86400_000
  assert.equal((await m.auth.getToken()).accessToken, first, '还有 4 天不换')
  now += 2 * 86400_000
  const second = (await m.auth.getToken()).accessToken
  assert.notEqual(second, first, '剩 2 天时重新换取')
})

test('令牌被撤销但应用仍授权：遇 401 重换一次后继续', async () => {
  const m = await authorized()
  m.linear.revokeTokens()
  const viewer = await m.auth.withToken((token) => m.linear.viewer(token))
  assert.equal(viewer.name, 'dsh')
  assert.equal((await m.auth.status()).status, 'authorized')
})

test('应用被撤销（删除）：显示未授权并暂停获取；重新填写后恢复', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  m.linear.deleteApp()
  await m.coordinator.runRound()
  const status = await m.auth.status()
  assert.equal(status.status, 'unauthorized')
  assert.match(status.reason, /不被接受/)
  assert.equal(await m.auth.canPoll(), false)
  const calls = m.linear.calls.length
  const summary = await m.coordinator.runRound()
  assert.equal(summary.skipped, 'unauthorized')
  assert.equal(m.linear.calls.length, calls, '暂停后不再访问 Linear')
  // 管理员重新建应用并在页面填写新凭据
  m.linear.app = { clientId: 'cid-new1', clientSecret: 'secret-new1', clientCredentials: true, deleted: false }
  const again = await m.auth.configure({ clientId: 'cid-new1', clientSecret: 'secret-new1' })
  assert.equal(again.ok, true)
  assert.equal(await m.auth.canPoll(), true)
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 1)
})

test('重试授权：清除暂停，下一次重新换令牌', async () => {
  const m = await authorized()
  await m.auth.pause(new Error('x'))
  assert.equal(await m.auth.canPoll(), false)
  await m.auth.resume()
  assert.equal(await m.auth.canPoll(), true)
  assert.ok((await m.auth.getToken()).accessToken)
})

test('并发取令牌只换一次', async () => {
  const linear = new MockLinear()
  const vault = createMemoryVault({ clientId: linear.app.clientId, clientSecret: linear.app.clientSecret, token: null })
  const auth = new TokenManager({ vault, api: linear })
  const [a, b] = await Promise.all([auth.getToken(), auth.getToken()])
  assert.equal(a.accessToken, b.accessToken)
  assert.equal(linear.calls.filter((c) => c === 'exchangeToken').length, 1)
})

test('清除凭据后为未填写', async () => {
  const m = await authorized()
  await m.auth.clear()
  assert.equal((await m.auth.status()).status, 'unconfigured')
})
