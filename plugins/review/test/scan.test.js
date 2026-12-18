// 定时扫描：用真实的临时 git 仓库跑，创建 source.kind='scan' 的审核单、去重、对象消失后撤销、驳回后不再创建、
// 通过后新开对话通知、多实例只有领导者扫描、「立即扫描」在非领导者上转为请求标记。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { ReviewBoard } from '../lib/service.js'
import { LOCK_FILE } from '../lib/scan/leader.js'
import { inspectWorkspace, statusKey, parseStatus } from '../lib/scan/inspect.js'
import { createGit, gitEnv } from '../lib/scan/git.js'
import { resolveScanConfig } from '../lib/scan/scanner.js'
import { AI, OWNER, makeDir, makeFixture, makeRepo, makeSessionHost, rejects, until } from './helpers.js'

const ws = (id, path) => ({ id, title: id, path, sessionIds: [] })

/** 一个只含给定工作区的夹具；scanOptions 固定实例 id，便于多实例测试。 */
async function scanFixture(t, workspaces, options = {}) {
  const fx = await makeFixture(t, { workspaces, ...options, scan: { gitChanges: true, ...options.scan } })
  return { ...fx, scan: () => fx.board.scanner.scanNow() }
}
const reviews = async (fx, workspaceId, filter = {}) => (await fx.board.list(OWNER, { workspaceId, ...filter })).reviews
const detailOf = async (fx, workspaceId, reviewId) => (await fx.board.get(OWNER, { workspaceId, reviewId })).review
const state = async (fx) => JSON.parse(await readFile(join(fx.root, '_scan', 'state.json'), 'utf8'))

test('配置：scan 默认开启、15 分钟；非法值回到默认；间隔限制在 1 分钟到 24 小时', () => {
  assert.deepEqual(resolveScanConfig(undefined), { enabled: true, intervalMinutes: 30, gitChanges: false, linear: true, githubPrs: false, fetch: false, linearWorkspace: null })
  assert.deepEqual(resolveScanConfig({ enabled: false, intervalMinutes: 5, githubPrs: true, linear: false, fetch: true, linearWorkspace: 'w9' }), { enabled: false, intervalMinutes: 5, gitChanges: false, linear: false, githubPrs: true, fetch: true, linearWorkspace: 'w9' })
  assert.equal(resolveScanConfig({ fetch: 'yes' }).fetch, false, 'fetch 只有明确写 true 才开（会联网）')
  assert.equal(resolveScanConfig({ githubPrs: 'yes' }).githubPrs, false, 'PR 只有明确写 true 才开')
  assert.equal(resolveScanConfig({ intervalMinutes: 0 }).intervalMinutes, 1)
  assert.equal(resolveScanConfig({ intervalMinutes: 99999 }).intervalMinutes, 1440)
  assert.equal(resolveScanConfig({ intervalMinutes: 'x' }).intervalMinutes, 30)
})

test('gitChanges defaults off for legacy configs and accepts only explicit true', () => {
  for (const config of [undefined, {}, { enabled: true, fetch: true }, { gitChanges: false }, { gitChanges: 'true' }, { gitChanges: 1 }]) assert.equal(resolveScanConfig(config).gitChanges, false)
  assert.equal(resolveScanConfig({ gitChanges: true }).gitChanges, true)
})

test('default and legacy config skip commit/push but retain sync without describing old Git requests', async t => {
  const repo = await makeRepo(t)
  await repo.commit('ahead.txt', 'ahead', 'ahead')
  await repo.write('dirty.txt', 'dirty')
  repo.git('checkout', '-q', '-b', 'unpublished')
  await repo.commit('new.txt', 'new', 'unpublished work')
  await repo.write('dirty.txt', 'dirty again')
  for (const scan of [undefined, { enabled: true, linear: false }]) {
    const fx = await makeFixture(t, { workspaces: [ws('w1', repo.work)], scan })
    await fx.board.scanner.scanNow()
    const rows = await reviews(fx)
    assert.equal(rows.some(r => ['commit', 'push'].includes(r.type)), false)
    assert.equal(rows.some(r => r.type === 'sync'), true)
    assert.equal((await state(fx)).sources.git.gitChanges, false)
  }
})

test('turning gitChanges off preserves old scan and manual requests without gate upgrades or descriptions', async t => {
  const repo = await makeRepo(t)
  await repo.commit('ahead.txt', 'ahead', 'ahead')
  await repo.write('dirty.txt', 'dirty')
  const fx = await scanFixture(t, [ws('w1', repo.work)])
  await fx.scan()
  const scanner = fx.board.scanner
  const before = await reviews(fx)
  assert.equal(before.length, 2)
  scanner.config.gitChanges = false
  let upgrades = 0, descriptions = 0
  scanner.sink.upgradeRiskContexts = async (_id, objects) => { upgrades += objects.filter(o => ['commit', 'push'].includes(o.type)).length }
  scanner.describer = { enabled: true, run: async () => { descriptions++; throw Error('must not describe') } }
  repo.git('add', '-A'); repo.git('commit', '-q', '-m', 'clean'); repo.git('push', '-q')
  await fx.scan()
  assert.deepEqual((await reviews(fx)).map(r => [r.id, r.status]).sort(), before.map(r => [r.id, r.status]).sort())
  assert.equal(upgrades, 0); assert.equal(descriptions, 0)
  const manual = await fx.board.submit(AI, { workspaceId: 'w1', type: 'push', title: 'manual', content: 'explicit manual request', reason: 'user requested', summary: 'manual', action: { description: 'git push', argv: ['git', 'push'], params: { commit: repo.git('rev-parse', 'HEAD').trim() } } })
  await fx.scan()
  assert.equal((await detailOf(fx, 'w1', manual.reviewId)).status, 'pending')
})

test('git 调用：参数数组、不经 shell；环境只含必要变量并关闭可选锁；超时与输出上限生效', async (t) => {
  const env = gitEnv({ PATH: '/bin', HOME: '/h', SECRET_TOKEN: 'x', GITHUB_TOKEN: 'y' })
  assert.equal(env.GIT_OPTIONAL_LOCKS, '0')
  assert.equal(env.GIT_TERMINAL_PROMPT, '0')
  assert.equal('SECRET_TOKEN' in env || 'GITHUB_TOKEN' in env, false)
  const repo = await makeRepo(t)
  const git = createGit()
  assert.equal((await git(['rev-parse', '--is-inside-work-tree'], { cwd: repo.work })).stdout.trim(), 'true')
  assert.equal((await git(['rev-parse', 'HEAD'], { cwd: '/definitely/not/here' })).ok, false)
  // 输出上限：把上限压到 5 字节，输出被截断而不是撑爆
  const tiny = await createGit({ maxBytes: 5 })(['log', '--format=%H'], { cwd: repo.work })
  assert.equal(tiny.truncated, true)
  assert.ok(tiny.stdout.length <= 5)
  // 超时：1 毫秒内跑不完（git 进程启动本身就更久）
  const slow = await createGit({ timeoutMs: 1 })(['log'], { cwd: repo.work })
  assert.equal(slow.timedOut, true)
  assert.equal(slow.ok, false)
  assert.equal(parseStatus(' M a\n?? b\n', false).length, 2)
  assert.equal(statusKey([' M a', '?? b']), statusKey(['?? b', ' M a']), '与顺序无关')
  assert.notEqual(statusKey([' M a']), statusKey([' M a', '?? b']))
})

test('扫描：未推送提交 → push 审核单；未提交改动 → commit 审核单；来源为扫描、没有来源对话、不含工作区路径', async (t) => {
  const repo = await makeRepo(t)
  const fx = await scanFixture(t, [ws('w1', repo.work)])
  assert.deepEqual(await fx.scan(), { mode: 'ran' })
  assert.equal((await reviews(fx)).length, 0, '与上游同步且干净：没有对象')
  assert.equal((await state(fx)).workspaces.w1.status, 'ok')

  const head = await repo.commit('b.txt', 'two\n', 'add b: unpushed')
  await repo.write('c.txt', 'dirty\n')
  await fx.scan()
  const rows = await reviews(fx)
  assert.deepEqual(rows.map((r) => [r.type, r.status, r.source.kind, r.source.sessionId]).sort(), [['commit', 'pending', 'scan', null], ['push', 'pending', 'scan', null]])
  const push = rows.find((r) => r.type === 'push')
  const found = (await fx.board.get(OWNER, { workspaceId: 'w1', reviewId: push.id })).review
  assert.equal(found.source.key, 'push:' + head)
  assert.deepEqual(found.rounds[0].action.argv, ['git', 'push', 'origin', 'HEAD:refs/heads/main'])
  assert.equal(found.rounds[0].action.cwd, undefined, '不写工作区路径')
  assert.match(found.rounds[0].evidence, /add b: unpushed/)
  assert.match(found.rounds[0].evidence, /origin\/main/)
  assert.equal(found.rounds[0].risk.level, 'low', 'ordinary nonforce push is low risk regardless of separate automatic eligibility')
  const commit = (await fx.board.get(OWNER, { workspaceId: 'w1', reviewId: rows.find((r) => r.type === 'commit').id })).review
  assert.equal(commit.rounds[0].action.argv, undefined, '提交由 AI 检查后写提交信息，不预设 argv')
  assert.match(commit.rounds[0].evidence, /\?\? c\.txt/)
  const everything = JSON.stringify([await fx.board.list(OWNER), found, commit])
  assert.equal(everything.includes(repo.dir), false, '读取不含工作区路径')
})

test('同一对象只有一张申请：状态变化时在原申请上改版本；通过后处理期间不新建，执行完才可再建', async (t) => {
  const repo = await makeRepo(t)
  const fx = await scanFixture(t, [ws('w1', repo.work)])
  await repo.commit('b.txt', '2\n', 'one')
  await fx.scan()
  await fx.scan()
  await fx.scan()
  assert.equal((await reviews(fx)).length, 1)
  // 通过（还没执行）后同一对象也不再新建
  const id = (await reviews(fx))[0].id
  await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: id, decision: 'approved' })
  await fx.scan()
  assert.equal((await reviews(fx)).length, 1)
  // 新提交：HEAD 变了，key 变化；旧的申请已通过、还在处理，不动也不新建
  await repo.commit('c.txt', '3\n', 'two')
  await fx.scan()
  assert.deepEqual((await reviews(fx)).map((r) => r.status), ['approved'])
  // 执行完成后，对象的新状态才占一张新的申请
  await fx.board.reportExecution({ ...AI, sessionId: 's-alpha' }, { workspaceId: 'w1', reviewId: id, ok: true, result: 'done' })
  await repo.commit('d.txt', '4\n', 'three')
  await fx.scan()
  assert.deepEqual((await reviews(fx)).map((r) => r.status).sort(), ['executed', 'pending'])
})

test('待审的申请：对象变了在原申请上改版本（同一个 id，内容与初审重置），不再多出一张', async (t) => {
  const repo = await makeRepo(t)
  const fx = await scanFixture(t, [ws('w1', repo.work)])
  await repo.commit('b.txt', '2\n', 'one')
  await fx.scan()
  const first = (await reviews(fx))[0]
  assert.equal(first.type, 'push')
  await repo.commit('c.txt', '3\n', 'two')
  await fx.scan()
  assert.equal((await state(fx)).sources.git.revised, 1)
  await repo.write('dirty.txt', 'x\n')
  await fx.scan()
  const rows = await reviews(fx)
  const push = rows.filter((r) => r.type === 'push')
  assert.equal(push.length, 1, '同一分支的推送申请只有一张')
  assert.equal(push[0].id, first.id)
  assert.equal(rows.filter((r) => r.type === 'commit').length, 1, '未提交改动也只有一张')
  const detail = await detailOf(fx, 'w1', first.id)
  assert.equal(detail.round, 1)
  assert.equal(detail.rounds.length, 1, '没审核过的旧版本不留')
  assert.ok(detail.rounds[0].revision >= 1, '改过版本')
  assert.match(detail.rounds[0].evidence, /未推送提交（2）/)
  assert.equal(detail.status, 'pending')
})

test('对象消失：已推送 → 仍待审的 push 单自动撤销（系统决定，不是驳回，不触发返工）；已通过的单不动', async (t) => {
  const repo = await makeRepo(t)
  const host = makeSessionHost()
  const fx = await scanFixture(t, [ws('w1', repo.work)], { sessionHost: () => host })
  await repo.commit('b.txt', '2\n', 'one')
  await repo.write('d.txt', 'dirty\n')
  await fx.scan()
  assert.equal((await reviews(fx)).length, 2)
  repo.git('push', '-q')
  await fx.scan()
  let rows = await reviews(fx)
  const byType = Object.fromEntries(rows.map((r) => [r.type, r]))
  assert.equal(byType.push.status, 'withdrawn')
  assert.equal(byType.commit.status, 'pending', '未提交改动仍在')
  const detail = (await fx.board.get(OWNER, { workspaceId: 'w1', reviewId: byType.push.id })).review
  const entry = detail.rounds[0].decisions.at(-1)
  assert.deepEqual([entry.decision, entry.by.kind, entry.comment], ['withdrawn', 'system', '对象已变化，自动撤销'])
  assert.equal(detail.rounds[0].rework, null, '不触发返工')
  assert.deepEqual([host.log.created.length, host.log.delivered.length], [0, 0])
  // 撤销后用户不能再通过
  await rejects(fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: byType.push.id, decision: 'approved' }), 'CONFLICT')
  assert.equal((await fx.board.list(OWNER, { status: 'pending' })).reviews.length, 1)
  assert.equal((await fx.board.getPendingCounts(OWNER)).total, 1)

  // 已提交：commit 单撤销（新提交产生新的 push 对象）
  repo.git('add', '-A')
  repo.git('commit', '-q', '-m', 'commit dirty')
  await fx.scan()
  rows = await reviews(fx)
  assert.equal(rows.find((r) => r.type === 'commit').status, 'withdrawn')
  assert.deepEqual(rows.filter((r) => r.status === 'pending').map((r) => r.type), ['push'])

  // 已通过但还没执行的单，对象消失也不撤销
  const pushId = rows.find((r) => r.status === 'pending').id
  await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: pushId, decision: 'approved' })
  repo.git('push', '-q')
  await fx.scan()
  assert.equal((await reviews(fx)).find((r) => r.id === pushId).status, 'approved')
})

test('驳回后不再重复创建同一对象；对象变化（新的 key）才再创建；撤销过的对象重新出现可再建', async (t) => {
  const repo = await makeRepo(t)
  const fx = await scanFixture(t, [ws('w1', repo.work)])
  await repo.commit('b.txt', '2\n', 'one')
  await fx.scan()
  const id = (await reviews(fx))[0].id
  await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: id, decision: 'rejected', comment: '先别推' })
  await fx.scan()
  await fx.scan()
  assert.equal((await reviews(fx)).length, 1, '驳回后同一 key 不再创建')
  await repo.commit('c.txt', '3\n', 'two')
  await fx.scan()
  const reopened = await reviews(fx)
  assert.deepEqual(reopened.map((r) => r.status), ['pending'], '已驳回的申请遇到新的状态：同一张追加一轮重新待审，不另建')
  assert.equal(reopened[0].id, id)
  const detail = await detailOf(fx, 'w1', id)
  assert.deepEqual([detail.round, detail.rounds.length], [2, 2], '驳回的那一轮保留')
  // 对象消失：撤销待审的
  repo.git('push', '-q')
  await fx.scan()
  assert.deepEqual((await reviews(fx)).map((r) => r.status), ['withdrawn'])
  // 撤销过的对象（同一 key）重新出现（例如回退再恢复）：可以再建
  repo.git('reset', '-q', '--hard', 'HEAD~1')
  await repo.commit('c.txt', '3\n', 'two again')
  await fx.scan()
  assert.equal((await reviews(fx)).filter((r) => r.status === 'pending').length, 1)
})

test('对象不在了：已驳回的申请也取消（已推送、没有需要提交的改动）；已通过、处理中的不动', async (t) => {
  const repo = await makeRepo(t)
  const fx = await scanFixture(t, [ws('w1', repo.work)])
  await repo.commit('b.txt', '2\n', 'one')
  await repo.write('dirty.txt', 'x\n')
  await fx.scan()
  const rows = await reviews(fx)
  const push = rows.find((r) => r.type === 'push')
  const commit = rows.find((r) => r.type === 'commit')
  await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: push.id, decision: 'rejected', comment: '不推', rework: 'none' })
  await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: commit.id, decision: 'approved' })
  repo.git('push', '-q')
  repo.git('add', '-A')
  repo.git('commit', '-q', '-m', 'all in')
  repo.git('push', '-q')
  await fx.scan()
  const after = Object.fromEntries((await reviews(fx)).map((r) => [r.type, r.status]))
  assert.equal(after.push, 'withdrawn', '已驳回、对象已不在：取消')
  assert.equal(after.commit, 'approved', '已通过、还在处理：不动')
})

test('对象不在了：已通过没回报的申请闲置 30 分钟后取消（回报执行结果之前不动）；已执行的不动', async (t) => {
  const repo = await makeRepo(t)
  const clock = { t: Date.UTC(2026, 10, 20, 4, 1, 0) }
  const fx = await makeFixture(t, { workspaces: [ws('w1', repo.work)], scan: { gitChanges: true }, scanOptions: { clock: () => clock.t } })
  const scan = () => fx.board.scanner.scanNow()
  await repo.commit('b.txt', '2\n', 'one')
  await scan()
  const id = (await reviews(fx))[0].id
  await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: id, decision: 'approved' })
  repo.git('push', '-q')
  clock.t += 10 * 60_000
  await scan()
  assert.equal((await reviews(fx))[0].status, 'approved', '刚通过，AI 可能正在执行：不动')
  clock.t += 25 * 60_000
  await scan()
  const row = (await reviews(fx))[0]
  assert.equal(row.status, 'withdrawn', '问题已处理、一直没回报：自动取消')
  assert.equal((await detailOf(fx, 'w1', id)).rounds[0].decisions.at(-1).by.kind, 'system')
})

test('AI push submissions share one scanner slot; current ahead scope is revised then withdrawn after push', async (t) => {
  const repo = await makeRepo(t)
  const fx = await scanFixture(t, [ws('w1', repo.work)])
  await repo.commit('b.txt', '2\n', 'one')
  const sha = repo.git('rev-parse', 'HEAD').toString().trim()
  const submit = title => fx.board.submit(AI, { workspaceId:'w1',type:'push',title,content:'推送当前提交 '+title,reason:'推送会发布到远端',summary:'s',action:{description:'git push',argv:['git','push'],params:{commit:sha}} })
  const one=await submit('one'),two=await submit('two')
  assert.equal(one.reviewId,two.reviewId)
  await fx.scan()
  assert.equal((await reviews(fx)).filter(r=>r.status==='pending'&&r.type==='push').length,1)
  repo.git('push','-q');await fx.scan()
  assert.equal((await detailOf(fx,'w1',one.reviewId)).status,'withdrawn')
})

test('跳过并记录原因：非 git 目录、路径不存在、没有上游（仍检查未提交改动）；一个工作区失败不影响其它', async (t) => {
  const plain = await makeDir(t)
  const noUpstream = await makeRepo(t, { upstream: false })
  await noUpstream.write('x.txt', 'dirty\n')
  const good = await makeRepo(t)
  await good.commit('b.txt', '2\n', 'ahead')
  const real = createGit()
  const git = async (args, options) => {
    if (options?.cwd === good.work + '-boom') throw new Error('boom')
    return real(args, options)
  }
  const fx = await scanFixture(t, [ws('plain', plain), ws('gone', join(plain, 'missing')), ws('noup', noUpstream.work), ws('boom', good.work + '-boom'), ws('good', good.work)], { scanOptions: { git } })
  await fx.scan()
  const st = (await state(fx)).workspaces
  assert.deepEqual([st.plain.reason, st.gone.reason, st.boom.reason], ['not-git', 'path-missing', 'error'])
  assert.equal(st.noup.status, 'ok')
  assert.equal(st.noup.notes.push, 'no-upstream')
  assert.deepEqual((await reviews(fx, 'noup')).map((r) => r.type), ['commit'])
  assert.deepEqual((await reviews(fx, 'good')).map((r) => r.type), ['push'], '失败的工作区不影响其它')
  assert.equal((await reviews(fx, 'plain')).length, 0)
})

test('git 失败不算对象消失：不会撤销待审单；detached HEAD 视为没有 push 对象', async (t) => {
  const repo = await makeRepo(t)
  const real = createGit()
  let broken = false
  const git = async (args, options) => (broken ? { ok: false, code: 128, stdout: '', stderr: 'fatal', truncated: false, timedOut: false, error: null } : real(args, options))
  const fx = await scanFixture(t, [ws('w1', repo.work)], { scanOptions: { git } })
  await repo.commit('b.txt', '2\n', 'one')
  await fx.scan()
  assert.equal((await reviews(fx)).length, 1)
  broken = true
  await fx.scan()
  assert.equal((await state(fx)).workspaces.w1.reason, 'not-git', '这里 git 全部失败，按非仓库跳过')
  assert.deepEqual((await reviews(fx)).map((r) => r.status), ['pending'])
  // 只有 status 失败、其它正常：commit 类未检查，push 类照常
  broken = false
  const partial = async (args, options) => (args[0] === 'status' ? { ok: false, code: 1, stdout: '', stderr: '', truncated: false, timedOut: true, error: null } : real(args, options))
  const found = await inspectWorkspace(partial, { id: 'w1', path: repo.work })
  assert.deepEqual(found.checked, ['push'])
  assert.equal(found.notes.commit, 'timeout')
  repo.git('checkout', '-q', '--detach')
  const detached = await inspectWorkspace(real, { id: 'w1', path: repo.work })
  assert.deepEqual([detached.objects.length, detached.notes.push, detached.checked.includes('push')], [0, 'detached-head', true])
})

test('扫描来源同样走初审：没有 runner 记为初审不可用；有 runner 写入意见', async (t) => {
  const repo = await makeRepo(t)
  const fx = await scanFixture(t, [ws('w1', repo.work)])
  await repo.commit('b.txt', '2\n', 'one')
  await fx.scan()
  const id = (await reviews(fx))[0].id
  const initial = async () => (await fx.board.get(OWNER, { workspaceId: 'w1', reviewId: id })).review.rounds[0].initialReview
  const first = await until(async () => { const r = await initial(); return r && r.status !== 'running' ? r : null })
  assert.deepEqual([first.status, first.error], ['unavailable', 'NO_PROVIDER'])

  const repo2 = await makeRepo(t)
  const fx2 = await scanFixture(t, [ws('w2', repo2.work)])
  let prompt = ''
  fx2.board.setInitialReviewRunner(async (input) => { prompt = input.prompt; return '{"verdict":"pass","comment":"推送内容正常"}' })
  await repo2.commit('b.txt', '2\n', 'one')
  await fx2.board.scanner.scanNow()
  const id2 = (await reviews(fx2))[0].id
  const done = await until(async () => { const r = (await fx2.board.get(OWNER, { workspaceId: 'w2', reviewId: id2 })).review.rounds[0].initialReview; return r?.status === 'done' ? r : null })
  assert.equal(done.verdict, 'pass')
  assert.match(prompt.user, /未推送提交/); assert.match(prompt.system,/REVIEW_POLICY_GUIDANCE/)
  const off = await makeRepo(t)
  const fx3 = await scanFixture(t, [ws('w3', off.work)], { reviewer: { auto: false } })
  await off.commit('b.txt', '2\n', 'one')
  await fx3.board.scanner.scanNow()
  assert.equal((await fx3.board.get(OWNER, { workspaceId: 'w3', reviewId: (await reviews(fx3))[0].id })).review.rounds[0].initialReview, null)
})

test('通过扫描来源的审核单：在该工作区新开对话（标题含审核单 id）并投递；对话 id 记入该轮；再次通知复用', async (t) => {
  const repo = await makeRepo(t)
  const host = makeSessionHost()
  const fx = await scanFixture(t, [ws('w1', repo.work)], { sessionHost: () => host })
  await repo.commit('b.txt', '2\n', 'one')
  await fx.scan()
  const id = (await reviews(fx))[0].id
  const approved = await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: id, decision: 'approved' })
  assert.equal(host.log.created.length, 1)
  assert.equal(host.log.created[0].workspaceId, 'w1')
  assert.ok(host.log.created[0].title.includes(id))
  assert.equal(host.log.delivered.length, 1)
  const text = host.log.delivered[0].text
  for (const part of [id, '已通过，请执行已批准的动作，然后调用 review_report_execution 回报', '未推送提交']) assert.ok(text.includes(part), part)
  assert.deepEqual([approved.notify.ok, approved.notify.sessionId, approved.notify.created], [true, 's-new-1', true])
  const round = approved.review.rounds[0]
  assert.deepEqual([round.notify.ok, round.notify.sessionId, round.notify.created], [true, 's-new-1', true])
  // 已通过不能再驳回（通过会立刻启动处理对话）；AI 在该对话里按工具回报即可
  await assert.rejects(fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: id, decision: 'rejected', comment: '再想想', rework: 'none' }), (error) => error.code === 'CONFLICT')
  assert.equal(host.log.created.length, 1)
  assert.deepEqual(host.log.delivered.map((d) => d.sessionId), ['s-new-1'])
  // AI 在新对话里按工具回报
  const ai = { ...AI, sessionId: 's-new-1' }
  assert.equal((await fx.board.reportExecution(ai, { workspaceId: 'w1', reviewId: id, ok: true, result: 'pushed' })).status, 'executed')
})

test('复用的对话已不存在：另开一个；其它投递失败：不撤销通过，结果记入该轮', async (t) => {
  const repo = await makeRepo(t)
  const gone = new Set()
  const host = makeSessionHost({ gone })
  const fx = await scanFixture(t, [ws('w1', repo.work)], { sessionHost: () => host })
  await repo.commit('b.txt', '2\n', 'one')
  await fx.scan()
  const id = (await reviews(fx))[0].id
  // 驳回会新开返工对话 s-new-1；AI 提交新一轮后再通过：复用该对话，它已不存在时另开
  await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: id, decision: 'rejected', comment: 'x', rework: 'new' })
  await fx.board.submit({ ...AI, sessionId: 's-new-1' }, { workspaceId: 'w1', reviewId: id, type: 'push', title: 'again', summary: 's', content: '再次提交同一批提交', reason: '重新核对后再次审核', action: { description: 'git push' } })
  gone.add('s-new-1')
  const again = await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: id, decision: 'approved', expectedRevision:(await detailOf(fx,'w1',id)).contentRevision })
  assert.equal(again.notify.sessionId, 's-new-2')
  assert.equal(host.log.created.length, 2)
  // 投递失败（非对话不存在）：通过仍有效，记录错误码
  const failing = makeSessionHost({ fail: 'not-persisted' })
  const repo2 = await makeRepo(t)
  const fx2 = await scanFixture(t, [ws('w2', repo2.work)], { sessionHost: () => failing })
  await repo2.commit('b.txt', '2\n', 'one')
  await fx2.scan()
  const id2 = (await reviews(fx2))[0].id
  const out = await fx2.board.decide(OWNER, { workspaceId: 'w2', reviewId: id2, decision: 'approved' })
  assert.equal(out.review.status, 'approved')
  assert.deepEqual([out.notify.ok, out.notify.error, out.notify.sessionId, out.notify.created], [false, 'not-persisted', 's-new-1', true])
  assert.equal(out.review.rounds[0].notify.ok, false)
  // 下次通过复用这个已新开的对话
  assert.equal(failing.log.created.length, 1)
})

test('驳回扫描来源的审核单：没有来源对话，回原对话改为新开对话；意见与「扫描对象暂不处理」说明随消息投递', async (t) => {
  const repo = await makeRepo(t)
  const host = makeSessionHost()
  const fx = await scanFixture(t, [ws('w1', repo.work)], { sessionHost: () => host })
  await repo.commit('b.txt', '2\n', 'one')
  await fx.scan()
  const id = (await reviews(fx))[0].id
  const out = await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: id, decision: 'rejected', comment: 'no', rework: 'original' })
  assert.deepEqual([out.rework.mode, out.rework.ok, out.rework.created], ['original', true, true])
  assert.equal(host.log.created.length, 1)
  assert.equal(out.review.status, 'rejected')
  assert.match(host.log.delivered[0].text, /该审核被驳回：no/)
  assert.match(host.log.delivered[0].text, /扫描发现的对象，驳回表示暂不处理/)
  assert.match(host.log.delivered[0].text, new RegExp('review_submit\\(review_id=' + id))
  // 新一轮后再驳回，新开对话返工（rework: new）
  await fx.board.submit(AI, { workspaceId: 'w1', reviewId: id, type: 'push', title: 'again', summary: 's', content: '再次提交同一批提交', reason: '重新核对后再次审核', action: { description: 'git push' } })
  const again = await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: id, decision: 'rejected', comment: 'again', rework: 'new', expectedRevision:(await detailOf(fx,'w1',id)).contentRevision })
  assert.equal(again.rework.ok, true)
})

test('多实例：只有领导者扫描；非领导者的「立即扫描」转为请求标记，由领导者下一周期执行', async (t) => {
  const repo = await makeRepo(t)
  const root = await makeDir(t, 'review-shared-')
  const clock = { t: Date.now() }
  const common = { workspaces: [ws('w1', repo.work)], root, scanOptions: { clock: () => clock.t, initialDelayMs: 0, settleMs: 1 } }
  const a = await scanFixture(t, common.workspaces, { root, scanOptions: { ...common.scanOptions, instanceId: 'inst-aaaa' } })
  const b = await scanFixture(t, common.workspaces, { root, scanOptions: { ...common.scanOptions, instanceId: 'inst-bbbb', pid: 4242 } })
  await repo.commit('b.txt', '2\n', 'one')
  // A 先成为领导者并扫描
  const accepted = await a.board.scanNow(OWNER)
  assert.ok(['started','queued'].includes(accepted.mode)); assert.ok(accepted.requestId)
  await a.board.scanner.drain()
  assert.equal(a.board.scanner.isLeader, true)
  assert.equal((await reviews(a, 'w1')).length, 1)
  // B：tick 不扫描（不是领导者）；「立即扫描」留请求标记
  b.board.scanner.nextScanAt = 0
  await b.board.scanner.tick()
  assert.equal(b.board.scanner.isLeader, false)
  assert.equal(await b.board.scanner.scanning, null)
  await repo.write('dirty.txt', 'x')
  const queued = await b.board.scanNow(OWNER)
  assert.equal(queued.mode, 'queued')
  assert.equal(queued.role, 'follower')
  assert.ok(queued.requestedAt)
  assert.equal((await reviews(b, 'w1')).length, 1, '非领导者没有扫描')
  assert.ok((await b.board.scanStatus(OWNER)).requestedAt, '面板可见已请求')
  // 领导者下一个周期取走请求并扫描，请求标记被清除
  clock.t += 5
  await a.board.scanner.tick()
  await a.board.scanner.drain()
  assert.equal((await reviews(a, 'w1')).length, 2)
  assert.equal((await b.board.scanStatus(OWNER)).requestedAt, null)
  await assert.rejects(readFile(join(root, '_scan', 'request.json')), { code: 'ENOENT' })
  // 两个实例读到同一份扫描时间
  assert.equal((await a.board.scanStatus(OWNER)).scannedAt, (await b.board.scanStatus(OWNER)).scannedAt)
  // 领导者退出（释放锁）后，B 的下一个周期接管，之后由 B 扫描
  a.board.scanner.lock.release()
  b.board.scanner.nextScanAt = 0
  await b.board.scanner.tick()
  assert.equal(b.board.scanner.isLeader, true)
})

test('定时器：未到点不扫描；start 后约定延迟首次扫描；清理时停止并释放锁；关闭时不启动', async (t) => {
  const repo = await makeRepo(t)
  const clock = { t: Date.now() }
  const fx = await scanFixture(t, [ws('w1', repo.work)], { scanOptions: { clock: () => clock.t, initialDelayMs: 1000, tickMs: 20, settleMs: 1, instanceId: 'inst-timer' } })
  await repo.commit('b.txt', '2\n', 'one')
  const scanner = fx.board.scanner
  const stop = scanner.start()
  await until(() => scanner.isLeader)
  await new Promise((r) => setTimeout(r, 80))
  assert.equal((await reviews(fx, 'w1')).length, 0, '延迟未到不扫描')
  clock.t += 2000
  await until(async () => (await reviews(fx, 'w1')).length === 1)
  const first = await until(async () => (await scanner.status()).scannedAt)
  // 间隔内不重复扫描
  await new Promise((r) => setTimeout(r, 80))
  assert.equal((await scanner.status()).scannedAt, first)
  await readFile(join(fx.root, '_scan', LOCK_FILE))
  stop()
  await assert.rejects(readFile(join(fx.root, '_scan', LOCK_FILE)), { code: 'ENOENT' })
  assert.equal(scanner.isLeader, false)

  const off = await scanFixture(t, [ws('w1', repo.work)], { scan: { enabled: false } })
  assert.equal(off.board.scanner.start()(), undefined)
  assert.equal((await off.board.scanStatus(OWNER)).role, 'off')
  await assert.rejects(off.board.scanNow(OWNER), (error) => error.code === 'UNAVAILABLE')
})

test('「立即扫描」只有 owner；Remote 读取扫描状态', async (t) => {
  const repo = await makeRepo(t)
  const fx = await scanFixture(t, [ws('w1', repo.work)])
  await rejects(fx.board.scanNow({ ...OWNER, principal: 'guest' }), 'FORBIDDEN')
  await rejects(fx.board.scanNow(AI), 'FORBIDDEN')
  const before = await fx.board.scanStatus(AI)
  assert.deepEqual([before.enabled, before.intervalMinutes, before.scannedAt, before.requestedAt], [true, 30, null, null])
  const accepted = await fx.board.scanNow(OWNER)
  assert.ok(['started','queued'].includes(accepted.mode)); assert.ok(accepted.requestId)
  await fx.board.scanner.drain()
  assert.ok((await fx.board.scanStatus(OWNER)).scannedAt)
})

test('已删除的工作区不再扫描；工作区重名无关（按 id）', async (t) => {
  const repo = await makeRepo(t)
  const fx = await scanFixture(t, [ws('w1', repo.work)])
  await repo.commit('b.txt', '2\n', 'one')
  await fx.scan()
  fx.workspaces.length = 0
  await fx.scan()
  assert.deepEqual(Object.keys((await state(fx)).workspaces), [])
  await rm(repo.work, { recursive: true, force: true })
})
