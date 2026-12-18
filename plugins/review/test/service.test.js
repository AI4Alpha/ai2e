// ReviewBoard：提交与重新提交、权限、列表筛选、驳回返工、执行回报、初审（假的子代理 runner）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { reworkMessage } from '../lib/service.js'
import { AI, COMMIT, GUEST, OWNER, makeFixture, rejects } from './helpers.js'

const submit = (fx, extra = {}, actor = AI) => fx.board.submit(actor, { workspaceId: 'ws-alpha', ...COMMIT, ...extra })

test('提交：只有 AI；返回 id 与风险；未知工作区与非法内容被拒绝', async (t) => {
  const fx = await makeFixture(t)
  const result = await submit(fx)
  assert.match(result.reviewId, /^[0-9a-z]{16}$/)
  assert.deepEqual([result.status, result.round, result.risk.level], ['pending', 1, 'low'])
  assert.deepEqual(result.workspace, { id: 'ws-alpha', title: 'alpha' })
  await rejects(fx.board.submit(OWNER, { workspaceId: 'ws-alpha', ...COMMIT }), 'FORBIDDEN')
  await rejects(fx.board.submit(null, { workspaceId: 'ws-alpha', ...COMMIT }), 'FORBIDDEN')
  await rejects(submit(fx, { workspaceId: 'ws-none' }), 'NOT_FOUND')
  await rejects(submit(fx, { type: 'nope' }), 'INVALID')
  const high = await submit(fx, { action: { description: 'wipe', argv: ['rm', '-rf', 'dist'] } })
  assert.equal(high.risk.level, 'high')
})

test('审核单文件在 root 下按工作区分目录；工作区路径不进入任何返回值', async (t) => {
  const fx = await makeFixture(t)
  const a = await submit(fx)
  await fx.board.submit(AI, { workspaceId: 'ws-beta', ...COMMIT })
  const listed = await fx.board.list(OWNER)
  assert.equal(listed.reviews.length, 2)
  assert.equal(JSON.stringify(listed).includes('/secret'), false)
  assert.equal(JSON.stringify(await fx.board.get(OWNER, { workspaceId: 'ws-alpha', reviewId: a.reviewId })).includes('/secret'), false)
  assert.deepEqual((await fx.board.list(OWNER, { workspaceId: 'ws-beta' })).reviews.map((r) => r.workspace.id), ['ws-beta'])
})

test('列表：按状态与类型筛选，计数按类型而不按状态，最近更新在前', async (t) => {
  const fx = await makeFixture(t)
  const a = await submit(fx, { title: 'a' })
  const b = await submit(fx, { title: 'b', type: 'push' })
  const c = await submit(fx, { title: 'c' })
  await fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId: a.reviewId, decision: 'approved' })
  await fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId: b.reviewId, decision: 'rejected', comment: 'no' })
  const all = await fx.board.list(OWNER)
  assert.deepEqual(all.counts, { pending: 1, ai_approved: 0, approved: 1, rejected: 1, executed: 0, execution_failed: 0, withdrawn: 0 })
  assert.deepEqual(all.reviews.map((r) => r.title), ['b', 'a', 'c'])
  assert.deepEqual((await fx.board.list(OWNER, { status: 'pending' })).reviews.map((r) => r.id), [c.reviewId])
  const commits = await fx.board.list(OWNER, { type: 'commit' })
  assert.deepEqual(commits.reviews.map((r) => r.title), ['a', 'c'])
  assert.deepEqual(commits.counts, { pending: 1, ai_approved: 0, approved: 1, rejected: 0, executed: 0, execution_failed: 0, withdrawn: 0 })
  assert.deepEqual((await fx.board.getPendingCounts(OWNER)), { total: 1, humanAttentionCount:1, gatePendingCount:0 })
  await rejects(fx.board.list(OWNER, { status: 'done' }), 'INVALID')
  await rejects(fx.board.list(OWNER, { type: 'x' }), 'INVALID')
  await rejects(fx.board.list(null), 'FORBIDDEN')
})

test('通过/驳回：只有经 Remote 认证的 owner；AI 与旁观用户都不行', async (t) => {
  const fx = await makeFixture(t)
  const { reviewId } = await submit(fx)
  const call = (actor, extra = {}) => fx.board.decide(actor, { workspaceId: 'ws-alpha', reviewId, decision: 'approved', ...extra })
  await rejects(call(AI), 'FORBIDDEN')
  await rejects(call(GUEST), 'FORBIDDEN')
  await rejects(call({ ...OWNER, via: 'in-process' }), 'FORBIDDEN')
  await rejects(call(OWNER, { decision: 'maybe' }), 'INVALID')
  await rejects(call(OWNER, { rework: 'elsewhere' }), 'INVALID')
  assert.equal((await call(OWNER)).review.status, 'approved')
})

test('驳回 → 返工 → 重新提交同一审核单的新一轮，历史保留', async (t) => {
  const delivered = []
  const host = { deliver: async (sessionId, text) => { delivered.push([sessionId, text]) }, createSession: async ({ workspaceId, title }) => { delivered.push(['create', workspaceId, title]); return { sessionId: 's-new' } } }
  const fx = await makeFixture(t, { sessionHost: () => host })
  const { reviewId } = await submit(fx)
  await rejects(submit(fx, { reviewId }), 'CONFLICT')
  const rejected = await fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId, decision: 'rejected', comment: '补测试', rework: 'original' })
  assert.deepEqual(rejected.rework, { mode: 'original', ok: true, sessionId: 's-alpha', created: false })
  assert.equal(delivered.length, 1)
  assert.equal(delivered[0][0], 's-alpha')
  assert.match(delivered[0][1], new RegExp('review_id: ' + reviewId))
  assert.match(delivered[0][1], /补测试/)
  assert.equal(rejected.review.rounds[0].rework.ok, true)
  const next = await submit(fx, { reviewId, summary: 'tests added' }, { ...AI, sessionId: 's-other' })
  assert.deepEqual([next.reviewId, next.round, next.status], [reviewId, 2, 'pending'])
  const got = await fx.board.get(AI, { workspaceId: 'ws-alpha', reviewId })
  assert.equal(got.review.rounds.length, 2)
  assert.equal(got.review.rounds[0].decisions[0].comment, '补测试')
  assert.equal(got.review.rounds[1].summary, 'tests added')
  // 新开对话返工
  await fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId, decision: 'rejected', comment: '再改', rework: 'new' })
  assert.deepEqual(delivered.slice(1).map((d) => d[0]), ['create', 's-new'])
  assert.equal(delivered[1][1], 'ws-alpha')
})

test('返工失败不撤销驳回：结果记入审核单', async (t) => {
  const fx = await makeFixture(t, { sessionHost: () => ({ deliver: async () => { throw Object.assign(new Error('gone'), { code: 'session-gone' }) }, createSession: async () => ({ sessionId: 'x' }) }) })
  const { reviewId } = await submit(fx)
  const result = await fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId, decision: 'rejected', comment: 'x', rework: 'original' })
  assert.equal(result.review.status, 'rejected')
  assert.deepEqual([result.rework.mode, result.rework.ok, result.rework.error], ['original', false, 'session-gone'])
  assert.equal(result.review.rounds[0].rework.ok, false)
  const none = await makeFixture(t)
  const r2 = await none.board.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT })
  const out = await none.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId: r2.reviewId, decision: 'rejected', comment: 'x', rework: 'new' })
  assert.deepEqual(out.rework, { mode: 'new', ok: false, error: 'unavailable' })
  assert.equal(out.review.rounds[0].rework.ok, false, '没有会话服务也有记录')
  const message = reworkMessage({ id: 'abc', title: 'T', round: 2 }, 'why')
  assert.match(message, /review_id: abc/)
})

test('执行回报：通过后才能回报；成功后不能重复；失败可重试', async (t) => {
  const fx = await makeFixture(t)
  const { reviewId } = await submit(fx)
  const report = (ok, result) => fx.board.reportExecution(AI, { workspaceId: 'ws-alpha', reviewId, ok, result })
  await rejects(report(true, 'sha'), 'CONFLICT')
  await fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId, decision: 'approved' })
  assert.equal((await report(false, 'network')).status, 'execution_failed')
  assert.equal((await report(true, 'abc1234')).status, 'executed')
  const again = await rejects(report(true, 'again'), 'CONFLICT')
  assert.equal(again.details.reason, 'ALREADY_EXECUTED')
  const got = await fx.board.get(OWNER, { workspaceId: 'ws-alpha', reviewId })
  assert.deepEqual(got.review.rounds[0].executions.map((e) => [e.ok, e.result]), [[false, 'network'], [true, 'abc1234']])
})

test('初审：只给意见，不改变状态；记录 provider、结论与意见', async (t) => {
  const fx = await makeFixture(t, { reviewer: { provider: 'claude-haiku' } })
  const { reviewId } = await submit(fx)
  let seen
  const record = await fx.board.startInitialReview('ws-alpha', reviewId, async ({ prompt, provider }) => {
    seen = { prompt, provider }
    return '{"verdict":"concern","comment":"缺少测试证据"}'
  })
  assert.equal(seen.provider, 'claude-haiku')
  assert.match(seen.prompt.user, /fix: login/)
  assert.match(seen.prompt.user, /git commit/)
  assert.deepEqual([record.status, record.verdict, record.comment], ['done', 'concern', '缺少测试证据'])
  const got = await fx.board.get(OWNER, { workspaceId: 'ws-alpha', reviewId })
  assert.equal(got.review.status, 'pending')
  assert.equal(got.review.rounds[0].initialReview.provider, 'claude-haiku')
  assert.equal(await fx.board.startInitialReview('ws-alpha', reviewId, async () => 'x'), null, '同一轮不重复初审')
})

test('初审：高风险标记 needsUser；回复无法解析时结论 unknown；pass 也不放行', async (t) => {
  const fx = await makeFixture(t)
  const { reviewId } = await submit(fx, { action: { description: 'deploy', argv: ['npm', 'run', 'deploy'] } })
  const record = await fx.board.startInitialReview('ws-alpha', reviewId, async () => '{"verdict":"pass","comment":"looks fine"}')
  assert.deepEqual([record.verdict, record.needsUser], ['pass', true])
  assert.equal((await fx.board.get(OWNER, { workspaceId: 'ws-alpha', reviewId })).review.status, 'pending')
  const second = await submit(fx)
  const loose = await fx.board.startInitialReview('ws-alpha', second.reviewId, async () => 'I think this is fine')
  assert.deepEqual([loose.verdict, loose.comment], ['unknown', 'I think this is fine'])
})

test('初审：没有提供者记 unavailable、runner 抛错记 failed、超时记 timeout；都不影响审核单', async (t) => {
  const fx = await makeFixture(t, { reviewer: { timeoutSeconds: 10 } })
  const mk = async () => (await submit(fx)).reviewId
  const a = await mk()
  const none = await fx.board.startInitialReview('ws-alpha', a, async () => { throw Object.assign(new Error('x'), { code: 'NO_PROVIDER' }) })
  assert.deepEqual([none.status, none.error], ['unavailable', 'NO_PROVIDER'])
  const b = await mk()
  const failed = await fx.board.startInitialReview('ws-alpha', b, async () => { throw new Error('boom secret=abc') })
  assert.deepEqual([failed.status, failed.error], ['failed', 'failed'])
  assert.equal(JSON.stringify(failed).includes('secret'), false, '不保存错误原文')
  const c = await mk()
  fx.board.reviewer.timeoutSeconds = 0.05
  const timedOut = await fx.board.startInitialReview('ws-alpha', c, ({ signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })))
  assert.deepEqual([timedOut.status, timedOut.error], ['failed', 'timeout'])
  for (const id of [a, b, c]) assert.equal((await fx.board.get(OWNER, { workspaceId: 'ws-alpha', reviewId: id })).review.status, 'pending')
})

test('初审：auto 关闭或没有 runner 时不启动；重新提交的新一轮会再次初审', async (t) => {
  const off = await makeFixture(t, { reviewer: { auto: false } })
  const { reviewId: offId } = await submit(off)
  assert.equal(await off.board.startInitialReview('ws-alpha', offId, async () => 'x'), null)
  assert.equal((await off.board.get(OWNER, { workspaceId: 'ws-alpha', reviewId: offId })).review.rounds[0].initialReview, null)
  const fx = await makeFixture(t)
  const { reviewId } = await submit(fx)
  assert.equal(await fx.board.startInitialReview('ws-alpha', reviewId, null), null)
  await fx.board.startInitialReview('ws-alpha', reviewId, async () => '{"verdict":"concern","comment":"x"}')
  await fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId, decision: 'rejected', comment: 'redo' })
  await submit(fx, { reviewId })
  const second = await fx.board.startInitialReview('ws-alpha', reviewId, async () => '{"verdict":"pass","comment":"ok"}')
  assert.equal(second.verdict, 'pass')
  const rounds = (await fx.board.get(OWNER, { workspaceId: 'ws-alpha', reviewId })).review.rounds
  assert.deepEqual(rounds.map((r) => r.initialReview.verdict), ['concern', 'pass'])
})

test('设置只读快照：不含 root', async (t) => {
  const fx = await makeFixture(t, { reviewer: { provider: 'codex', auto: false } })
  assert.deepEqual(fx.board.settings(), { reviewer: { auto: false }, ready: true })
})
