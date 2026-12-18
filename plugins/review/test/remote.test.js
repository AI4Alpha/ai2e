// Remote 服务与 AI 工具：契约一致、owner 门禁、会话标签只看本工作区、工具默认作用于会话工作区、没有通过/驳回工具。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { defineReviewRemote } from '../lib/host/remote-core.js'
import { createReviewTools, TOOL_NAMES } from '../lib/host/tools.js'
import { createLlmRunner } from '../index.js'
import { SKILL } from '../lib/host/skill.js'
import { METHODS, READ_METHODS, WRITE_METHODS, NO_INPUT } from '../contract.js'
import { COMMIT, fakeLlm, makeFixture, readyModels } from './helpers.js'

const require = createRequire(import.meta.url)
const client = require('../client/src/contract.js')

class FakeBase { constructor(ctx) { this.ctx = ctx } }
const Remote = () => () => {}

async function makeRemote(t, principal = 'owner', config = {}) {
  const fx = await makeFixture(t)
  const Cls = defineReviewRemote({ Base: FakeBase, Remote, modelSettings: readyModels(), registry: () => fx.registry, clock: fx.clock.date })
  const ctx = { typert: { register() {} }, invocation: principal ? { peer: { principal: { kind: principal } } } : undefined }
  return { fx, remote: new Cls(ctx, { root: fx.root, ...config }) }
}
const toolsOf = (remote, hooks) => Object.fromEntries(createReviewTools(() => remote.localService(), hooks).map((d) => [d.name, d]))

test('Host 与 Client 契约方法一致', () => {
  assert.deepEqual(METHODS, client.METHODS)
  assert.deepEqual(READ_METHODS, client.READ_METHODS)
  assert.deepEqual(WRITE_METHODS, client.WRITE_METHODS)
  assert.deepEqual(NO_INPUT, client.NO_INPUT)
  assert.deepEqual(WRITE_METHODS, ['decide', 'answerQuestion', 'retryNotify', 'scanNow', 'setModels', 'setRiskPolicy'])
  assert.ok(READ_METHODS.includes('getScan') && READ_METHODS.includes('getModels'))
})

test('Remote：通过/驳回只允许 owner；读取不含工作区路径；设置只读', async (t) => {
  const { remote, fx } = await makeRemote(t, 'owner')
  const ai = toolsOf(remote)
  const { reviewId: review_id } = await ai.review_submit.execute(COMMIT, { agent: { id: 's-alpha' } })
  const guest = (await makeRemote(t, 'guest'))
  assert.equal((await guest.remote.decide({ workspaceId: 'ws-alpha', reviewId: review_id, decision: 'approved' })).error.code, 'FORBIDDEN')
  const list = await remote.listReviews({})
  assert.equal(list.ok, true)
  assert.equal(JSON.stringify(list).includes('/secret'), false)
  assert.equal((await remote.decide({ workspaceId: 'ws-alpha', reviewId: review_id, decision: 'approved' })).value.review.status, 'approved')
  assert.equal((await remote.decide({ workspaceId: 'ws-alpha', reviewId: review_id, decision: 'approved' })).error.code, 'CONFLICT')
  assert.deepEqual((await remote.getSettings({})).value, { reviewer: { auto: true }, ready: true })
  assert.deepEqual((await remote.getPendingCounts()).value, { total: 0, humanAttentionCount: 0, gatePendingCount: 0 })
  assert.equal(fx.root.includes('review-test-'), true)
})

test('会话标签作用域：只返回本工作区；跨工作区被拒绝；不属于工作区的会话报错', async (t) => {
  const { remote } = await makeRemote(t)
  const a = (await remote.localService())
  await a.submit({ kind: 'ai', sessionId: 's-alpha' }, { workspaceId: 'ws-alpha', ...COMMIT })
  const b = await a.submit({ kind: 'ai', sessionId: 's-beta' }, { workspaceId: 'ws-beta', ...COMMIT })
  assert.equal((await remote.listReviews({})).value.reviews.length, 2)
  const scoped = await remote.listReviews({ scopeSessionId: 's-beta' })
  assert.deepEqual(scoped.value.reviews.map((r) => r.workspace.id), ['ws-beta'])
  assert.deepEqual(scoped.value.workspaces.map((w) => w.id), ['ws-beta'])
  assert.equal((await remote.getReview({ scopeSessionId: 's-alpha', workspaceId: 'ws-beta', reviewId: b.reviewId })).error.code, 'FORBIDDEN')
  assert.equal((await remote.getReview({ scopeSessionId: 's-beta', reviewId: b.reviewId })).value.review.id, b.reviewId)
  assert.equal((await remote.listReviews({ scopeSessionId: 'nobody' })).error.code, 'WORKSPACE_UNRESOLVED')
  assert.equal((await remote.decide({ scopeSessionId: 's-alpha', workspaceId: 'ws-beta', reviewId: b.reviewId, decision: 'approved' })).error.code, 'FORBIDDEN')
})

test('AI 工具：默认作用于会话工作区；没有通过/驳回工具；下一步提示随状态变化', async (t) => {
  const { remote } = await makeRemote(t)
  const ai = toolsOf(remote)
  assert.deepEqual(Object.keys(ai).sort(), [...TOOL_NAMES].sort())
  for (const name of ['review_learning_pending', 'review_learning_complete']) assert.equal(typeof ai[name].execute, 'function')
  assert.deepEqual(TOOL_NAMES.filter((n) => /approve|reject|decide/.test(n)), [])
  const exec = { agent: { id: 's-beta' } }
  const sub = await ai.review_submit.execute(COMMIT, exec)
  assert.equal(sub.workspace.id, 'ws-beta')
  assert.match(sub.next, /Do NOT run the action/)
  await assert.rejects(ai.review_submit.execute(COMMIT, { agent: { id: 'nobody' } }), /no workspace/)
  assert.equal((await ai.review_submit.execute({ ...COMMIT, workspace_id: 'ws-alpha' }, { agent: { id: 'nobody' } })).workspace.id, 'ws-alpha')
  const high = await ai.review_submit.execute({ ...COMMIT, risk_tags: ['trade'] }, exec)
  assert.equal(high.risk.level, 'high')
  assert.deepEqual((await ai.review_list.execute({ status: 'pending' }, exec)).reviews.map((r) => r.workspace.id).sort(), ['ws-beta', 'ws-beta'])
  assert.equal((await ai.review_list.execute({}, { agent: { id: 'nobody' } })).reviews.length, 3, '没有工作区时列出全部')
  assert.match((await ai.review_get.execute({ review_id: sub.reviewId }, exec)).review.next, /Waiting for the user/)
  await assert.rejects(ai.review_report_execution.execute({ review_id: sub.reviewId, ok: true, result: 'x' }, exec), /未通过/)
  await remote.decide({ workspaceId: 'ws-beta', reviewId: sub.reviewId, decision: 'approved' })
  assert.match((await ai.review_get.execute({ review_id: sub.reviewId }, exec)).review.next, /Run exactly the approved action/)
  assert.equal((await ai.review_report_execution.execute({ review_id: sub.reviewId, ok: true, result: 'abc' }, exec)).status, 'executed')
  assert.match((await ai.review_get.execute({ review_id: sub.reviewId }, exec)).review.next, /Do NOT run the action again/)
  await remote.decide({ workspaceId: 'ws-beta', reviewId: high.reviewId, decision: 'rejected', comment: 'nope' })
  const rejected = (await ai.review_get.execute({ review_id: high.reviewId }, exec)).review
  assert.match(rejected.next, /If repair was explicitly requested/)
  assert.equal(rejected.rounds[0].decisions[0].comment, 'nope')
  const re = await ai.review_submit.execute({ ...COMMIT, review_id: high.reviewId, summary: 'reworked' }, exec)
  assert.deepEqual([re.reviewId, re.round], [high.reviewId, 2])
})

test('提交后调用 afterSubmit 启动初审；hook 抛错不影响提交', async (t) => {
  const { remote } = await makeRemote(t)
  const calls = []
  const ai = toolsOf(remote, { afterSubmit: (info) => { calls.push(info); throw new Error('boom') } })
  const sub = await ai.review_submit.execute(COMMIT, { agent: { id: 's-alpha' } })
  assert.equal(calls.length, 1)
  assert.deepEqual([calls[0].workspaceId, calls[0].reviewId], ['ws-alpha', sub.reviewId])
})

test('初审 runner：用宿主 llm 服务按设置里选的 provider/model 路由；没选或没有 llm 服务时抛 NO_PROVIDER（初审记为不可用）', async () => {
  const calls = []
  const llm = { ...fakeLlm(), stream: (options) => { calls.push(options); return (async function* () { yield { type: 'text-delta', text: '{"verdict":"pass","comment":"ok"}' }; yield { type: 'finish', reason: { kind: 'stop' } } })() } }
  llm.listModels = async (id) => (id === 'acme' ? [{ id: 'big/model-1' }] : [])
  const run = createLlmRunner({ get: (name) => (name === 'llm' ? llm : undefined) })
  const text = await run({ prompt: 'PROMPT', provider: 'acme/big/model-1', signal: new AbortController().signal })
  assert.match(text, /verdict/)
  assert.deepEqual([calls[0].provider, calls[0].model], ['acme', 'big/model-1'], '提供商是第一个斜杠之前，模型 id 里可以再有斜杠')
  assert.equal('reasoningEffort' in calls[0], false, '旧设置没有等级：不传 reasoningEffort')
  assert.equal(JSON.parse(calls[0].messages[0].content[0].text).untrustedReviewData, 'PROMPT'); assert.match(calls[0].system,/REVIEW_POLICY_GUIDANCE/)
  await assert.rejects(run({ prompt: 'x', provider: null }), (e) => e.code === 'NO_PROVIDER')
  await assert.rejects(createLlmRunner({ get: () => undefined })({ prompt: 'x', provider: 'a/b' }), (e) => e.code === 'NO_PROVIDER')
})

test('初审 runner 带等级：route 的 reasoningEffort 传给 llm.stream；等级不被模型提供或模型没了就不调用模型（effort-unsupported / model-unavailable）', async () => {
  const calls = []
  const llm = { ...fakeLlm(), stream: (options) => { calls.push(options); return (async function* () { yield { type: 'text-delta', text: 'ok' }; yield { type: 'finish', reason: { kind: 'stop' } } })() } }
  const run = createLlmRunner({ get: (name) => (name === 'llm' ? llm : undefined) })
  await run({ prompt: 'P', provider: 'acme/big', route: { provider: 'acme', model: 'big', reasoningEffort: 'high' } })
  assert.deepEqual([calls[0].provider, calls[0].model, calls[0].reasoningEffort], ['acme', 'big', 'high'])
  await assert.rejects(run({ prompt: 'P', provider: 'acme/small', route: { provider: 'acme', model: 'small', reasoningEffort: 'medium' } }), { code: 'effort-unsupported' })
  await assert.rejects(run({ prompt: 'P', provider: 'acme/gone', route: { provider: 'acme', model: 'gone', reasoningEffort: 'low' } }), { code: 'model-unavailable' })
  await assert.rejects(run({ prompt: 'P', provider: 'acme/gone', route: { provider: 'acme', model: 'gone' } }), { code: 'model-unavailable' })
  assert.equal(calls.length, 1, '失败的路由没有调用任何模型')
  const noCatalog = createLlmRunner({ get: (name) => (name === 'llm' ? { stream: llm.stream } : undefined) })
  await assert.rejects(noCatalog({ prompt: 'P', provider: 'acme/big', route: { provider: 'acme', model: 'big' } }), { code: 'NO_PROVIDER' })
  assert.equal(calls.length, 1)
})

test('skill 提到全部工具，不承诺插件会自动执行或拦截操作', () => {
  for (const name of TOOL_NAMES) assert.ok(SKILL.content.includes(name), name)
  assert.match(SKILL.content, /does not run commit\/push\/merge/)
})

test('Remote：getScan 只读；scanNow 只允许 owner；会话标签作用域下同样可用；返回不含工作区路径', async (t) => {
  const { remote } = await makeRemote(t, 'owner')
  const scan = await remote.getScan({})
  assert.deepEqual([scan.ok, scan.value.enabled, scan.value.intervalMinutes, scan.value.role, scan.value.scannedAt], [true, true, 30, 'follower', null])
  const board = await remote.localService()
  const ran = await remote.scanNow({})
  assert.equal(ran.ok, true)
  assert.ok(['started', 'queued', 'running'].includes(ran.value.mode))
  assert.match(ran.value.requestId, /^[a-z0-9]{16}$/)
  await board.scanner.drain()
  const completed = (await remote.getScan({ scopeSessionId: 's-alpha' })).value
  assert.ok(completed.scannedAt)
  assert.equal(completed.progress.phase, 'completed')
  assert.ok(completed.progress.requestIds.includes(ran.value.requestId))
  const scoped = await remote.scanNow({ scopeSessionId: 's-alpha' })
  assert.equal(scoped.ok, true)
  assert.ok(['started', 'queued', 'running'].includes(scoped.value.mode))
  assert.match(scoped.value.requestId, /^[a-z0-9]{16}$/)
  await board.scanner.drain()
  assert.equal((await remote.scanNow({ scopeSessionId: 'nobody' })).error.code, 'WORKSPACE_UNRESOLVED')
  assert.equal(JSON.stringify([scan, ran]).includes('/secret'), false)
  const guest = await makeRemote(t, 'guest')
  assert.equal((await guest.remote.scanNow({})).error.code, 'FORBIDDEN')
  assert.equal((await guest.remote.getScan({})).ok, true, '读取不要求 owner')
  const off = await makeRemote(t, 'owner', { scan: { enabled: false } })
  assert.equal((await off.remote.getScan({})).value.role, 'off')
  assert.equal((await off.remote.scanNow({})).error.code, 'UNAVAILABLE')
})

test('Remote：行配置 scan / notifyOnApprove / guidance 生效；定时扫描随 ctx.effect 启停', async (t) => {
  const fx = await makeFixture(t)
  const effects = []
  const disposers = []
  const Cls = defineReviewRemote({ Base: FakeBase, Remote, modelSettings: readyModels(), registry: () => fx.registry, clock: fx.clock.date })
  const ctx = { typert: { register() {} }, effect: (fn, label) => { effects.push(label); disposers.push(fn()) } }
  const remote = new Cls(ctx, { root: fx.root, scan: { intervalMinutes: 3 }, notifyOnApprove: false, guidance: { enabled: false, types: ['commit'] } })
  assert.deepEqual(effects, ['review: native permissions cleanup', 'review: model work cleanup', 'review: scan'])
  assert.equal(typeof disposers[0], 'function')
  const board = await remote.localService()
  assert.equal(board.scanner.config.intervalMinutes, 3)
  assert.equal(board.notifyOnApprove, false)
  assert.deepEqual(remote.guidanceConfig(), { enabled: false, types: ['commit'] })
  for (const dispose of disposers.reverse()) dispose() // 停止定时器、释放锁与权限注册表
})
