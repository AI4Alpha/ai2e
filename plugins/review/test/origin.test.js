// 审核内容（content）与来源（origin）、已驳回不能再通过、通过/驳回后启动对话（真实 Remote 类 + 假会话宿主）、重试通知。
import test from 'node:test'
import assert from 'node:assert/strict'
import { approvalMessage, reworkMessage } from '../lib/service.js'
import { defineReviewRemote } from '../lib/host/remote-core.js'
import { createReviewTools } from '../lib/host/tools.js'
import { AI, COMMIT, OWNER, makeFixture, makeRepo, makeSessionHost, rejects, readyModels } from './helpers.js'

class FakeBase { constructor(ctx) { this.ctx = ctx } }
const ALPHA = { workspaceId: 'ws-alpha' }
const submit = (fx, extra = {}, actor = AI) => fx.board.submit(actor, { ...ALPHA, ...COMMIT, ...extra })

/** 真实 Remote 类（owner 调用）+ 假会话宿主：与面板走同一条路径。 */
async function makeRemote(t, { host = makeSessionHost(), principal = 'owner', config = {} } = {}) {
  const fx = await makeFixture(t)
  const Cls = defineReviewRemote({ Base: FakeBase, Remote: () => () => {}, modelSettings: readyModels(), registry: () => fx.registry, clock: fx.clock.date, sessionHost: () => host })
  const remote = new Cls({ typert: { register() {} }, invocation: { peer: { principal: { kind: principal } } } }, { root: fx.root, ...config })
  return { fx, host, remote, board: await remote.localService() }
}

test('AI 提交必须带 content 与 reason：缺失、空白、没有信息量都被拒，新一轮同样；工具参数里它们是必填', async (t) => {
  const fx = await makeFixture(t)
  const { content, reason, ...rest } = COMMIT
  const noContent = await rejects(fx.board.submit(AI, { ...ALPHA, ...rest, reason }), 'INVALID')
  assert.match(noContent.message, /content/)
  const noReason = await rejects(fx.board.submit(AI, { ...ALPHA, ...rest, content }), 'INVALID')
  assert.match(noReason.message, /reason/)
  await rejects(submit(fx, { content: '   ' }), 'INVALID')
  const vague = await rejects(submit(fx, { content: '请审核' }), 'INVALID')
  assert.match(vague.message, /具体/)
  await rejects(submit(fx, { reason: '嗯' }), 'INVALID')
  await rejects(submit(fx, { related: [{ kind: 'weird', label: 'x' }] }), 'INVALID')
  await rejects(submit(fx, { related: [{ kind: 'pr', label: 'x', url: 'javascript:alert(1)' }] }), 'INVALID')
  const ok = await submit(fx, { related: [{ kind: 'pr', label: 'o/r#1', url: 'https://example.invalid/pr/1' }] })
  await fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId: ok.reviewId, decision: 'rejected', comment: 'x', rework: 'none' })
  await rejects(fx.board.submit(AI, { ...ALPHA, ...rest, reviewId: ok.reviewId }), 'INVALID')
  assert.equal((await fx.board.submit(AI, { ...ALPHA, ...COMMIT, reviewId: ok.reviewId })).round, 2)
  const submitTool = createReviewTools(async () => fx.board).find((tool) => tool.name === 'review_submit')
  assert.ok(submitTool.parameters.required.includes('content') && submitTool.parameters.required.includes('reason'))
  assert.match(submitTool.description, /content/)
})

test('来源由插件填写：对话 id 来自调用身份、标题从会话服务读（读不到为 null）、工作区来自注册表；AI 不能伪造', async (t) => {
  const host = makeSessionHost({ titles: { 's-alpha': '登录修复' } })
  const fx = await makeFixture(t, { sessionHost: () => host })
  const forged = { kind: 'scan', conversation: { sessionId: 's-evil', title: 'forged' }, workspace: { id: 'ws-beta', title: 'beta' } }
  const { reviewId } = await submit(fx, { origin: forged, related: [{ kind: 'branch', label: 'develop' }] })
  const round = (await fx.board.get(OWNER, { workspaceId: 'ws-alpha', reviewId })).review.rounds[0]
  assert.equal(round.content, COMMIT.content)
  assert.deepEqual([round.origin.kind, round.origin.reason, round.origin.conversation, round.origin.workspace], ['ai', COMMIT.reason, { sessionId: 's-alpha', title: '登录修复' }, { id: 'ws-alpha', title: 'alpha' }])
  assert.deepEqual(round.origin.related, [{ kind: 'branch', label: 'develop' }])
  assert.ok(round.origin.at)
  for (const titles of ['throw', {}]) {
    const other = await makeFixture(t, { sessionHost: () => makeSessionHost({ titles }) })
    const r = await submit(other)
    assert.equal((await other.board.get(OWNER, { workspaceId: 'ws-alpha', reviewId: r.reviewId })).review.rounds[0].origin.conversation.title, null)
  }
  const none = await makeFixture(t)
  const r = await submit(none)
  assert.deepEqual((await none.board.get(OWNER, { workspaceId: 'ws-alpha', reviewId: r.reviewId })).review.rounds[0].origin.conversation, { sessionId: 's-alpha', title: null })
  // 列表行带 content
  assert.equal((await fx.board.list(OWNER, {})).reviews[0].content, COMMIT.content)
})

test('旧审核单（没有 content / origin）不迁移、不报错：列表、详情、通知照常', async (t) => {
  const host = makeSessionHost()
  const fx = await makeFixture(t, { sessionHost: () => host })
  const { reviewId } = await submit(fx)
  await fx.board.store.update('ws-alpha', reviewId, (review) => ({ ...review, rounds: review.rounds.map(({ content, origin, ...legacy }) => legacy) }))
  const listed = (await fx.board.list(OWNER, {})).reviews[0]
  assert.equal(listed.content, '')
  const got = (await fx.board.get(OWNER, { workspaceId: 'ws-alpha', reviewId })).review
  assert.deepEqual([got.rounds[0].content, got.rounds[0].origin], ['', null])
  const out = await fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId, decision: 'approved' })
  assert.equal(out.notify.ok, true)
  assert.equal(host.log.delivered[0].text.includes('审核内容：'), false)
})

test('通知与返工消息带审核内容与来源原因，让接手的 AI 不必猜', async (t) => {
  const host = makeSessionHost({ titles: { 's-alpha': '登录修复' } })
  const fx = await makeFixture(t, { sessionHost: () => host })
  const { reviewId } = await submit(fx)
  const approved = await fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId, decision: 'approved', comment: '用 squash' })
  const text = host.log.delivered[0].text
  for (const part of ['审核内容：' + COMMIT.content, '需要审核的原因：' + COMMIT.reason, 'AI 提交', '登录修复', '用户通过时的意见：用 squash', 'review_report_execution']) assert.ok(text.includes(part), part)
  assert.equal(approvalMessage(approved.review).includes(COMMIT.content), true)
  const second = await submit(fx, { title: 'other' })
  await fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId: second.reviewId, decision: 'rejected', comment: '补测试' })
  const rework = host.log.delivered.at(-1).text
  for (const part of ['补测试', '审核内容：' + COMMIT.content, '需要审核的原因：' + COMMIT.reason, 'review_submit']) assert.ok(rework.includes(part), part)
  assert.ok(reworkMessage((await fx.board.get(OWNER, { workspaceId: 'ws-alpha', reviewId: second.reviewId })).review, 'x').includes('review_id'))
})

test('已驳回的审核单不能再被通过或再次驳回（服务端拒绝）；已通过后也不能再驳回；只有 AI 带 review_id 新一轮后才能再决定', async (t) => {
  const fx = await makeFixture(t)
  const { reviewId } = await submit(fx)
  const decide = (decision, comment) => fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId, decision, comment, rework: 'none' })
  await decide('approved')
  const rejectAfterApprove = await rejects(decide('rejected', '改主意'), 'CONFLICT')
  assert.match(rejectAfterApprove.message, /已通过/)
  const fresh = await submit(fx)
  assert.equal((await fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId: fresh.reviewId, decision: 'rejected', comment: '改主意', rework: 'none' })).review.status, 'rejected')
  const dec = (decision, comment) => fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId: fresh.reviewId, decision, comment, rework: 'none' })
  const approveAgain = await rejects(dec('approved'), 'CONFLICT')
  assert.match(approveAgain.message, /已驳回/)
  await rejects(dec('rejected', '再驳回'), 'CONFLICT')
  await submit(fx, { reviewId: fresh.reviewId })
  assert.equal((await dec('approved')).review.status, 'approved', '新一轮回到待审后可以决定')
})

test('扫描单的审核内容具体：提交 sha 与标题、文件数与分类；来源写明工作区与扫描时间', async (t) => {
  const repo = await makeRepo(t)
  const fx = await makeFixture(t, { scan: { gitChanges: true }, workspaces: [{ id: 'w1', title: 'Quant', path: repo.work, sessionIds: [] }] })
  const head = await repo.commit('b.txt', '2\n', 'add b: unpushed')
  await repo.write('c.txt', 'dirty\n')
  await repo.write('a.txt', 'changed\n')
  await fx.board.scanner.scanNow()
  const rows = (await fx.board.list(OWNER, { workspaceId: 'w1' })).reviews
  const push = (await fx.board.get(OWNER, { workspaceId: 'w1', reviewId: rows.find((r) => r.type === 'push').id })).review.rounds[0]
  assert.ok(push.content.includes(head.slice(0, 7)) && push.content.includes('add b: unpushed') && push.content.includes('origin/main'), push.content)
  assert.deepEqual(push.origin.related.map((r) => r.kind), ['branch', 'commit'])
  assert.equal(push.origin.kind, 'scan')
  assert.deepEqual(push.origin.workspace, { id: 'w1', title: 'Quant' })
  assert.match(push.origin.reason, /定时扫描于 \d{4}-\d{2}-\d{2} \d{2}:\d{2} 在工作区「Quant」/)
  assert.ok(push.origin.at)
  const commit = (await fx.board.get(OWNER, { workspaceId: 'w1', reviewId: rows.find((r) => r.type === 'commit').id })).review.rounds[0]
  assert.match(commit.content, /共 2 项未提交改动（修改 1、未跟踪 1）/)
  assert.ok(commit.content.includes('a.txt') && commit.content.includes('c.txt'))
  assert.equal(JSON.stringify([push, commit]).includes(repo.dir), false, '不含工作区路径')
})

test('真实 Remote：通过后启动对话并把 notify 写进该轮；AI 来源回来源对话，扫描来源新开对话；失败也有记录（不会是 null）', async (t) => {
  const ctx = await makeRemote(t)
  const { reviewId } = await submit(ctx.fx)
  const out = (await ctx.remote.decide({ workspaceId: 'ws-alpha', reviewId, decision: 'approved' })).value
  assert.equal(ctx.host.log.delivered.length, 1)
  assert.equal(ctx.host.log.delivered[0].sessionId, 's-alpha')
  assert.deepEqual([out.review.rounds[0].notify.ok, out.review.rounds[0].notify.sessionId], [true, 's-alpha'])
  // 扫描来源：新开对话
  const repo = await makeRepo(t)
  const scanCtx = await makeRemote(t, { config: { scan: { gitChanges: true } } })
  scanCtx.fx.workspaces.splice(0, 2, { id: 'w1', title: 'Quant', path: repo.work, sessionIds: [] })
  await repo.commit('b.txt', '2\n', 'one')
  await scanCtx.board.scanner.scanNow()
  const scanId = (await scanCtx.remote.listReviews({})).value.reviews[0].id
  const scanned = (await scanCtx.remote.decide({ workspaceId: 'w1', reviewId: scanId, decision: 'approved' })).value
  assert.deepEqual([scanCtx.host.log.created.length, scanned.review.rounds[0].notify.ok, scanned.review.rounds[0].notify.created, scanned.review.rounds[0].notify.title.includes(scanId)], [1, true, true, true])
  assert.ok(scanCtx.host.log.delivered[0].text.includes('审核内容：'))
  // 失败：不撤销通过，但有记录
  const failing = await makeRemote(t, { host: makeSessionHost({ fail: 'not-persisted' }) })
  const f = await submit(failing.fx)
  const failed = (await failing.remote.decide({ workspaceId: 'ws-alpha', reviewId: f.reviewId, decision: 'approved' })).value
  assert.equal(failed.review.status, 'approved')
  assert.deepEqual([failed.review.rounds[0].notify.ok, failed.review.rounds[0].notify.error], [false, 'not-persisted'])
  assert.notEqual(failed.review.rounds[0].notify, null)
})

test('重试通知：幂等（已送达不重复投递）；失败后重试成功；只有 owner；状态不对被拒', async (t) => {
  const host = makeSessionHost({ fail: 'not-persisted' })
  const ctx = await makeRemote(t, { host })
  const { reviewId } = await submit(ctx.fx)
  await ctx.remote.decide({ workspaceId: 'ws-alpha', reviewId, decision: 'approved' })
  assert.equal(host.log.delivered.length, 0)
  host.setFail(null)
  const retried = (await ctx.remote.retryNotify({ workspaceId: 'ws-alpha', reviewId })).value
  assert.deepEqual([retried.retried, retried.ok, retried.review.rounds[0].notify.ok], [true, true, true])
  assert.equal(host.log.delivered.length, 1)
  const again = (await ctx.remote.retryNotify({ workspaceId: 'ws-alpha', reviewId })).value
  assert.deepEqual([again.retried, again.ok], [false, true])
  assert.equal(host.log.delivered.length, 1, '已经送达就不重复投递')
  const guest = await makeRemote(t, { principal: 'guest' })
  assert.equal((await guest.remote.retryNotify({ workspaceId: 'ws-alpha', reviewId: 'x' })).error.code, 'FORBIDDEN')
  const pending = await submit(ctx.fx, { title: 'p' })
  assert.equal((await ctx.remote.retryNotify({ workspaceId: 'ws-alpha', reviewId: pending.reviewId })).error.code, 'CONFLICT')
})

test('真实 Remote：驳回默认启动处理对话并带意见；勾选「不启动」则不启动；失败可重试；扫描单驳回新开对话', async (t) => {
  const ctx = await makeRemote(t)
  const a = await submit(ctx.fx)
  const rejected = (await ctx.remote.decide({ workspaceId: 'ws-alpha', reviewId: a.reviewId, decision: 'rejected', comment: '补测试' })).value
  assert.equal(ctx.host.log.delivered.length, 1)
  assert.ok(ctx.host.log.delivered[0].text.includes('补测试'))
  assert.deepEqual([rejected.review.rounds[0].rework.mode, rejected.review.rounds[0].rework.ok, rejected.review.rounds[0].rework.sessionId], ['original', true, 's-alpha'])
  const b = await submit(ctx.fx, { title: 'b' })
  const skipped = (await ctx.remote.decide({ workspaceId: 'ws-alpha', reviewId: b.reviewId, decision: 'rejected', comment: '只记录', rework: 'none' })).value
  assert.equal(ctx.host.log.delivered.length, 1)
  assert.equal(skipped.review.rounds[0].rework, null)
  assert.equal((await ctx.remote.retryNotify({ workspaceId: 'ws-alpha', reviewId: b.reviewId })).error.code, 'CONFLICT', '选择了不启动的驳回不能用重试启动')
  // 失败后重试
  const host = makeSessionHost({ fail: 'not-persisted' })
  const failing = await makeRemote(t, { host })
  const c = await submit(failing.fx)
  const bad = (await failing.remote.decide({ workspaceId: 'ws-alpha', reviewId: c.reviewId, decision: 'rejected', comment: '再改' })).value
  assert.deepEqual([bad.review.rounds[0].rework.ok, bad.review.rounds[0].rework.error], [false, 'not-persisted'])
  host.setFail(null)
  const retried = (await failing.remote.retryNotify({ workspaceId: 'ws-alpha', reviewId: c.reviewId })).value
  assert.deepEqual([retried.retried, retried.review.rounds[0].rework.ok], [true, true])
  assert.equal((await failing.remote.retryNotify({ workspaceId: 'ws-alpha', reviewId: c.reviewId })).value.retried, false)
})

test('getReview 带处理对话是否还存在（false 时面板显示「对话已不存在」）', async (t) => {
  const host = makeSessionHost()
  const ctx = await makeRemote(t, { host })
  const { reviewId } = await submit(ctx.fx)
  await ctx.remote.decide({ workspaceId: 'ws-alpha', reviewId, decision: 'approved' })
  assert.deepEqual((await ctx.remote.getReview({ workspaceId: 'ws-alpha', reviewId })).value.sessions, { 's-alpha': true })
  const gone = makeSessionHost({ exists: () => false })
  const other = await makeRemote(t, { host: gone })
  const second = await submit(other.fx)
  await other.remote.decide({ workspaceId: 'ws-alpha', reviewId: second.reviewId, decision: 'approved' })
  assert.deepEqual((await other.remote.getReview({ workspaceId: 'ws-alpha', reviewId: second.reviewId })).value.sessions, { 's-alpha': false })
})
