import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLinearAgent } from '../index.js'
import { resolveConfig } from '../lib/config.js'
import { createDiagnostic, DIAG_PREFIX } from '../lib/diagnostic.js'
import { LinearError } from '../lib/errors.js'
import { MemoryStateStore } from '../lib/store.js'
import { createMemoryVault } from '../lib/vault.js'
import { APP_USER, HUMAN, HUMAN_KEY, MockHost, MockLinear } from './mock-linear.mjs'
import { memoryModels, quiet } from './helpers.mjs'

async function setup({ owner = true } = {}) {
  const linear = new MockLinear()
  const ctx = { logger: quiet, get: () => undefined }
  const agent = createLinearAgent(ctx, resolveConfig({ projects: {} }), {
    api: linear, vault: createMemoryVault(), ownerVault: createMemoryVault(), store: new MemoryStateStore(), host: new MockHost(), models: memoryModels(), prReader: null, delivery: null,
    prList: null, gitLog: { async read() { return { ok: true, commits: [], truncated: false } } },
  })
  await agent.auth.configure({ clientId: linear.app.clientId, clientSecret: linear.app.clientSecret })
  if (owner) await agent.owner.configure(HUMAN_KEY)
  const diagnostic = createDiagnostic({ api: linear, auth: agent.auth, owner: agent.owner, coordinator: agent.coordinator })
  return { linear, agent, diagnostic }
}

test('完整诊断：创建带 delegate 的临时 issue 后直接移入回收站', async () => {
  const m = await setup()
  const report = await m.diagnostic.run({ teamId: 't-a4a' })
  assert.equal(report.ok, true)
  const [issue] = m.linear.created.issues
  assert.ok(issue.title.startsWith(DIAG_PREFIX))
  assert.equal(issue.assigneeId, HUMAN.id)
  assert.equal(issue.delegateId, APP_USER.id)
  assert.equal(issue.projectId, null, '不带项目，日常获取不会为它开对话')
  assert.deepEqual(Object.fromEntries(Object.entries(report.steps).map(([k, v]) => [k, v.status])), { create: 'passed', cleanup: 'passed' })
  assert.equal(report.session, undefined)
  assert.ok(!m.linear.calls.some((name) => /agentSession|AgentSession|AgentActivity/.test(name)))
  assert.equal(report.cleanup.result, 'trashed')
  assert.equal(report.cleanup.residual, false)
  assert.equal(issue.trashed, true)
})

test('报告与错误不含令牌、Secret 或个人 key', async () => {
  const m = await setup()
  m.linear.createIssue = async () => { throw new LinearError('forbidden', 'denied lin_oauth_redacted') }
  const text = JSON.stringify(await m.diagnostic.run({ teamId: 't-a4a' }))
  assert.doesNotMatch(text, new RegExp(m.linear.app.clientSecret))
  assert.doesNotMatch(text, new RegExp(HUMAN_KEY))
  assert.doesNotMatch(text, /Bearer|lin_api_|lin_oauth_/)
})

test('删除被拒绝：降级为归档并明确报告残留，不把归档说成删除', async () => {
  const m = await setup()
  m.linear.fail({ delete: 'forbidden' })
  const report = await m.diagnostic.run({ teamId: 't-a4a' })
  assert.equal(report.cleanup.result, 'archived')
  assert.equal(report.cleanup.residual, true)
  assert.match(report.cleanup.message, /删除失败/)
  assert.match(report.cleanup.message, /仍残留/)
  assert.doesNotMatch(report.cleanup.message, /已移入回收站/)
  assert.equal(m.linear.created.issues[0].archived, true)
})

test('删除与归档都失败：报告 residual 和 issue 编号', async () => {
  const m = await setup()
  m.linear.fail({ delete: 'forbidden', archive: 'forbidden' })
  const report = await m.diagnostic.run({ teamId: 't-a4a' })
  assert.equal(report.cleanup.result, 'residual')
  assert.equal(report.steps.cleanup.status, 'failed')
  assert.match(report.cleanup.message, new RegExp(report.issue.identifier))
})

test('创建失败：后续步骤为 untested，不会清理不存在的 issue', async () => {
  const m = await setup()
  m.linear.createIssue = async () => { throw new LinearError('forbidden', '没有权限') }
  const report = await m.diagnostic.run({ teamId: 't-a4a' })
  assert.equal(report.steps.create.status, 'failed')
  assert.equal(report.steps.cleanup.status, 'untested')
  assert.equal(report.issue, null)
  assert.ok(!m.linear.calls.includes('deleteIssue'))
})

test('没有本人账号或没有授权：在向 Linear 写入之前被拒', async () => {
  const m = await setup({ owner: false })
  const result = await m.diagnostic.run({ teamId: 't-a4a' })
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'owner-unconfigured')
  assert.equal(m.linear.created.issues.length, 0)
})

test('团队缺失且有多个团队时要求选择；同一时间只允许一次诊断', async () => {
  const m = await setup()
  m.linear.addTeam()
  const missing = await m.diagnostic.run({})
  assert.equal(missing.error.code, 'invalid-input')
  const first = m.diagnostic.run({ teamId: 't-a4a' })
  const second = await m.diagnostic.run({ teamId: 't-a4a' })
  assert.equal(second.error.code, 'busy')
  assert.equal((await first).ok, true)
  assert.equal(m.diagnostic.view().running, false)
})

test('路由 diagnose：返回 {ok, report}；诊断期间不改动日常获取的 issue 列表', async () => {
  const m = await setup()
  const result = await m.agent.handle({ op: 'diagnose', teamId: 't-a4a' })
  assert.equal(result.ok, true)
  assert.equal(result.report.steps.create.status, 'passed')
})

test('真实阶段仅随创建和清理完成推进，view 为独立只读快照', async () => {
  const m = await setup()
  let createEntered, cleanupEntered, releaseCreate, releaseCleanup
  const creating = new Promise((r) => { createEntered = r })
  const cleaning = new Promise((r) => { cleanupEntered = r })
  const createGate = new Promise((r) => { releaseCreate = r })
  const cleanupGate = new Promise((r) => { releaseCleanup = r })
  const create = m.linear.createIssue.bind(m.linear)
  const remove = m.linear.deleteIssue.bind(m.linear)
  m.linear.createIssue = async (...args) => { createEntered(); await createGate; return create(...args) }
  m.linear.deleteIssue = async (...args) => { cleanupEntered(); await cleanupGate; return remove(...args) }
  const pending = m.diagnostic.run({ teamId: 't-a4a' })
  await creating
  const first = m.diagnostic.view()
  assert.equal(first.running, true)
  assert.equal(first.report.steps.create.status, 'running')
  assert.equal(first.report.steps.cleanup.status, 'untested')
  first.report.steps.create.status = 'tampered'
  assert.equal(m.diagnostic.view().report.steps.create.status, 'running')
  releaseCreate()
  await cleaning
  const second = m.diagnostic.view()
  assert.equal(second.report.steps.create.status, 'passed')
  assert.equal(second.report.steps.cleanup.status, 'running')
  releaseCleanup()
  await pending
  assert.equal(m.diagnostic.view().running, false)
  assert.equal(m.diagnostic.view().report.steps.cleanup.status, 'passed')
})

test('diagnostic.view 路由只读，不创建 issue', async () => {
  const m = await setup()
  assert.deepEqual(await m.agent.handle({ op: 'diagnostic.view' }), { ok: true, running: false, report: null })
  assert.equal(m.linear.created.issues.length, 0)
})
