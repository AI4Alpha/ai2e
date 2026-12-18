// 新扫描来源：Linear Human Review issue（issue_mark）与未合并 GitHub PR（pr_merge，默认关）。全部用假端口，不调用真实 gh 或网络。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { LeaderLock } from '../lib/scan/leader.js'
import { PR_ARGS, PR_LIMIT, ghEnv, summarizeChecks, repoOf } from '../lib/scan/github.js'
import { issueKey, versionOf } from '../lib/scan/linear.js'
import { OWNER, git as gitIn, makeDir, makeFixture, makeRepo, rejects } from './helpers.js'

const ws = (id, path, title = id) => ({ id, title, path, sessionIds: [] })
const reviews = async (fx, workspaceId, filter = {}) => (await fx.board.list(OWNER, { workspaceId, ...filter })).reviews
const state = async (fx) => JSON.parse(await readFile(join(fx.root, '_scan', 'state.json'), 'utf8'))
const detailOf = async (fx, workspaceId, reviewId) => (await fx.board.get(OWNER, { workspaceId, reviewId })).review

const ISSUE = { identifier: 'A4A-2195', title: '审核插件', url: 'https://linear.invalid/a4a/issue/A4A-2195', state: 'Human Review', updatedAt: '2026-11-20T07:15:00.000Z', projectName: 'Workbench', assigneeName: '我' }

/** linearReview 服务替身：result 可随时改；calls 记录调用。 */
function linearPort(result) {
  const port = { result, calls: 0, throws: false, service: null }
  port.service = { async listHumanReview(options) { port.calls += 1; assert.ok(options.signal, 'signal 传入'); if (port.throws) throw new Error('boom'); return port.result } }
  port.get = () => port.service
  return port
}
const ok = (issues) => ({ ok: true, issues, fresh:true, complete:true, fetchedAt: '2026-11-20T07:20:00.000Z' })

async function linearFixture(t, port, extra = {}) {
  const plain = await makeDir(t)
  const fx = await makeFixture(t, { workspaces: [ws('w1', plain, 'Quant'), ws('w2', plain, 'Other')], scanOptions: { linear: port.get }, ...extra })
  return { ...fx, scan: () => fx.board.scanner.scanNow() }
}

test('Human Review：每个 issue 一张 issue_mark 审核单，登记在首个工作区；内容具体、动作不含会改 Linear 的 argv', async (t) => {
  const port = linearPort(ok([ISSUE, { ...ISSUE, identifier: 'A4A-2200', title: '另一个', updatedAt: '2026-11-20T08:00:00Z', projectName: null }]))
  const fx = await linearFixture(t, port)
  await fx.scan()
  const rows = await reviews(fx, 'w1')
  assert.equal(rows.length, 2)
  assert.equal((await reviews(fx, 'w2')).length, 0)
  const row = rows.find((r) => r.title.includes('A4A-2195'))
  assert.equal(row.title, 'Human Review：A4A-2195 审核插件')
  assert.equal(row.type, 'issue_mark')
  const review = await detailOf(fx, 'w1', row.id)
  const round = review.rounds[0]
  assert.equal(review.source.key, 'issue:A4A-2195@20261120T071500Z')
  assert.deepEqual([review.source.kind, review.source.sessionId], ['scan', null])
  for (const part of ['Human Review', 'Workbench', 'https://linear.invalid/a4a/issue/A4A-2195']) assert.ok(round.summary.includes(part), part)
  assert.ok(round.content.includes('A4A-2195') && round.content.includes('验收项'))
  assert.match(round.action.description, /^通过后由 AI /)
  assert.equal(round.action.argv, undefined)
  assert.deepEqual(round.origin.related, [{ kind: 'issue', label: 'A4A-2195', url: ISSUE.url }])
  assert.equal(round.origin.kind, 'scan')
  assert.equal(round.risk.level, 'low', 'issue progress grade is not raised merely because automatic scope is unverified')
  assert.equal(port.calls, 2, 'scan + detail read fresh state; list refreshes in the background at most once a minute')
  const sources = (await state(fx)).sources
  assert.deepEqual([sources.linear.status, sources.linear.issues, sources.linear.created], ['ok', 2, 2])
  assert.equal((await fx.board.scanStatus(OWNER)).sources.linear.created, 2, 'getScan 带来源摘要')
})

test('Human Review：重复扫描不重复创建；issue 离开 Human Review 自动撤销（系统决定）；已通过的不动', async (t) => {
  const port = linearPort(ok([ISSUE, { ...ISSUE, identifier: 'A4A-2201', title: '会通过' }]))
  const fx = await linearFixture(t, port)
  await fx.scan()
  await fx.scan()
  assert.equal((await reviews(fx, 'w1')).length, 2)
  const approvedId = (await reviews(fx, 'w1')).find((r) => r.title.includes('2201')).id
  await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: approvedId, decision: 'approved', rework: 'none' })
  port.result = ok([]) // 都不在 Human Review 了（调用成功）
  await fx.scan()
  const rows = await reviews(fx, 'w1')
  assert.deepEqual(rows.map((r) => [r.title.includes('2195') ? '2195' : '2201', r.status]).sort(), [['2195', 'withdrawn'], ['2201', 'approved']])
  const withdrawn = await detailOf(fx, 'w1', rows.find((r) => r.status === 'withdrawn').id)
  const entry = withdrawn.rounds[0].decisions.at(-1)
  assert.deepEqual([entry.decision, entry.by.kind, entry.comment], ['withdrawn', 'system', '对象已变化，自动撤销'])
})

test('Human Review：调用失败（ok:false、抛错、超时）一律不撤销；服务缺失跳过并记录原因 linear-unavailable，不报错', async (t) => {
  const port = linearPort(ok([ISSUE]))
  const fx = await linearFixture(t, port)
  await fx.scan()
  assert.equal((await reviews(fx, 'w1'))[0].status, 'pending')
  for (const [result, reason] of [[{ ok: false, code: 'unauthorized', message: '未授权' }, 'linear-unauthorized'], [{ ok: false, code: 'not-configured', message: 'x' }, 'linear-not-configured'], [{ ok: false, code: 'unavailable', message: 'x' }, 'linear-unavailable'], [{ ok: false, code: 'weird', message: 'x' }, 'linear-unavailable']]) {
    port.result = result
    await fx.scan()
    assert.equal((await reviews(fx, 'w1'))[0].status, 'pending', reason)
    const linear = (await state(fx)).sources.linear
    assert.deepEqual([linear.status, linear.reason], ['skipped', reason])
  }
  port.throws = true
  await fx.scan()
  assert.equal((await reviews(fx, 'w1'))[0].status, 'pending')
  assert.equal((await state(fx)).sources.linear.reason, 'linear-unavailable')
  // 服务缺失（旧版 / 没装）
  const missing = await linearFixture(t, { get: () => undefined })
  await missing.scan()
  assert.equal((await reviews(missing, 'w1')).length, 0)
  assert.deepEqual([(await state(missing)).sources.linear.status, (await state(missing)).sources.linear.reason], ['skipped', 'linear-unavailable'])
  const noMethod = await linearFixture(t, { get: () => ({}) })
  await noMethod.scan()
  assert.equal((await state(noMethod)).sources.linear.reason, 'linear-unavailable')
  const noGetter = await makeFixture(t, { workspaces: [ws('w1', await makeDir(t))] })
  await noGetter.board.scanner.scanNow()
  assert.equal((await state(noGetter)).sources.linear.reason, 'linear-unavailable')
})

test('Human Review：驳回过的同 key 不再创建；issue 更新（updatedAt 变）在原申请上改版本；移出 Human Review 就撤销', async (t) => {
  const port = linearPort(ok([ISSUE]))
  const fx = await linearFixture(t, port)
  await fx.scan()
  const id = (await reviews(fx, 'w1'))[0].id
  await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: id, decision: 'rejected', comment: '还没好', rework: 'none' })
  await fx.scan()
  await fx.scan()
  assert.equal((await reviews(fx, 'w1')).length, 1, '驳回过的同 key 不再创建')
  port.result = ok([{ ...ISSUE, updatedAt: '2026-11-21T01:00:00.000Z' }])
  await fx.scan()
  const rows = await reviews(fx, 'w1')
  assert.deepEqual(rows.map((r) => [r.id, r.status]), [[id, 'pending']], '驳回过的申请在 issue 更新后追加一轮，不另建')
  port.result = ok([{ ...ISSUE, updatedAt: '2026-11-22T01:00:00.000Z' }])
  await fx.scan()
  assert.deepEqual((await reviews(fx, 'w1')).map((r) => [r.id, r.status]), [[id, 'pending']], '待审的再更新：仍是同一张')
  // issue 移出 Human Review（读取成功但不在列表里）：待审的申请撤销
  port.result = ok([])
  await fx.scan()
  assert.deepEqual((await reviews(fx, 'w1')).map((r) => r.status), ['withdrawn'])
  // 读取失败不撤销
  port.result = ok([{ ...ISSUE, updatedAt: '2026-11-23T01:00:00.000Z' }])
  await fx.scan()
  const again = (await reviews(fx, 'w1')).find((r) => r.status === 'pending')
  assert.ok(again)
  port.result = { ok: false, code: 'unavailable', message: 'x' }
  await fx.scan()
  assert.equal((await reviews(fx, 'w1')).find((r) => r.id === again.id).status, 'pending')
  assert.equal(issueKey('A4A-1', '2026-11-20T07:15:00.123Z'), 'issue:A4A-1@20261120T071500Z')
  assert.equal(versionOf('nonsense'), 'unknown')
})

test('AI 提交的 issue 申请：上一轮在 Human Review、这一轮不在了就取消；读取失败不取消也不丢名单；从没见过的不动', async (t) => {
  const port = linearPort(ok([ISSUE]))
  const fx = await linearFixture(t, port)
  const ai = (title, params, related) => fx.board.submit({ kind: 'ai', sessionId: 's-alpha' }, { workspaceId: 'w1', type: 'issue_mark', title, content: '收尾 issue 验收项', reason: '会修改 Linear', summary: 's', evidence: 'e', action: { description: '改状态', params }, ...(related ? { related } : {}) })
  const mine = await ai('A4A-1 改 Done', { issue: ISSUE.identifier })
  const viaRelated = await ai('相关对象里的 issue', { x: 1 }, [{ kind: 'issue', label: ISSUE.identifier }])
  const other = await ai('别的 issue', { issue: 'A4A-999' })
  await fx.scan()
  const ids = async () => Object.fromEntries((await reviews(fx, 'w1')).filter((r) => r.source.kind === 'ai').map((r) => [r.title, r.status]))
  assert.deepEqual(Object.values(await ids()), ['pending', 'pending', 'pending'], '还在 Human Review：不动')
  assert.deepEqual((await state(fx)).sources.linear.seen, [ISSUE.identifier])
  port.result = { ok: false, code: 'unavailable', message: 'x' }
  await fx.scan()
  assert.deepEqual((await state(fx)).sources.linear.seen, [ISSUE.identifier], '读取失败：沿用上一轮名单')
  assert.equal((await ids())['A4A-1 改 Done'], 'pending', '读取失败不取消')
  port.result = ok([])
  await fx.scan()
  const after = await ids()
  assert.equal(after['A4A-1 改 Done'], 'withdrawn')
  assert.equal(after['相关对象里的 issue'], 'withdrawn')
  assert.equal(after['别的 issue'], 'pending', '从没在 Human Review 里见过：不动')
  assert.equal(mine.round, 1)
  assert.ok(other.reviewId)
  assert.equal(viaRelated.round, 1)
})

test('Human Review：不是 Human Review 的、格式异常的 issue 被忽略；scan.linear=false 不调用；登记工作区可配置；没有工作区时跳过', async (t) => {
  const port = linearPort(ok([{ ...ISSUE, state: 'In Progress' }, { ...ISSUE, identifier: 'not an id' }, { ...ISSUE, identifier: 'A4A-9', title: 'ok', url: 'javascript:alert(1)' }, null]))
  const fx = await linearFixture(t, port)
  await fx.scan()
  const rows = await reviews(fx, 'w1')
  assert.equal(rows.length, 1)
  const round = (await detailOf(fx, 'w1', rows[0].id)).rounds[0]
  assert.equal(JSON.stringify(round).includes('javascript:'), false, '只收 http(s) 链接')
  const off = linearPort(ok([ISSUE]))
  const offFx = await linearFixture(t, off, { scan: { linear: false } })
  await offFx.scan()
  assert.equal(off.calls, 0)
  assert.equal((await state(offFx)).sources.linear.enabled, false)
  const second = linearPort(ok([ISSUE]))
  const cfg = await linearFixture(t, second, { scan: { linearWorkspace: 'w2' } })
  await cfg.scan()
  assert.deepEqual([(await reviews(cfg, 'w1')).length, (await reviews(cfg, 'w2')).length], [0, 1])
  // 换了登记的工作区也不会重复创建
  cfg.board.scanner.config.linearWorkspace = 'w1'
  await cfg.scan()
  assert.deepEqual([(await reviews(cfg, 'w1')).length, (await reviews(cfg, 'w2')).length], [0, 1])
  const empty = await makeFixture(t, { workspaces: [], scanOptions: { linear: linearPort(ok([ISSUE])).get } })
  await empty.board.scanner.scanNow()
  assert.equal((await state(empty)).sources.linear.reason, 'no-workspace')
})

// ---- GitHub PR ---------------------------------------------------------------------------------------------------------

const PR = { number: 12, title: '修复登录', url: 'https://github.invalid/owner/repo/pull/12', headRefName: 'fix/login', headRefOid: 'a'.repeat(40), isDraft: false, reviewDecision: 'APPROVED', mergeable: 'MERGEABLE', statusCheckRollup: [{ __typename: 'CheckRun', name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }, { __typename: 'CheckRun', name: 'lint', status: 'COMPLETED', conclusion: 'FAILURE' }, { __typename: 'StatusContext', context: 'cov', state: 'PENDING' }] }

function ghPort(list) {
  const port = { list, calls: [], fail: false }
  port.run = async (args, options) => {
    port.calls.push({ args, cwd: options.cwd })
    if (port.fail) return { ok: false, code: 1, stdout: '', stderr: 'not logged in', truncated: false, timedOut: false, error: null }
    return { ok: true, code: 0, stdout: JSON.stringify(port.list), stderr: '', truncated: false, timedOut: false, error: null }
  }
  return port
}

async function prFixture(t, gh, { scan = { githubPrs: true }, clock } = {}) {
  const repo = await makeRepo(t)
  const fx = await makeFixture(t, { workspaces: [ws('w1', repo.work, 'Quant')], scan, scanOptions: { gh: gh.run, ...(clock ? { clock: () => clock.t } : {}) } })
  return { ...fx, repo, scan: () => fx.board.scanner.scanNow() }
}

test('PR：默认关闭，完全不调用 gh（行配置 scan.githubPrs 只有明确写 true 才开）', async (t) => {
  const gh = ghPort([PR])
  const fx = await prFixture(t, gh, { scan: {} })
  await fx.scan()
  assert.equal(gh.calls.length, 0)
  assert.equal((await reviews(fx, 'w1')).length, 0)
  assert.equal((await state(fx)).sources.githubPrs.enabled, false)
  assert.equal((await fx.board.scanStatus(OWNER)).githubPrs, false)
})

test('PR：开启后只读调用 gh pr list（参数数组、--author @me）；非草稿 PR 建 pr_merge 单，草稿不建；key 是所有 PR 的哈希', async (t) => {
  const gh = ghPort([PR, { ...PR, number: 13, isDraft: true, headRefOid: 'b'.repeat(40) }])
  const fx = await prFixture(t, gh)
  await fx.scan()
  assert.equal(gh.calls.length, 1)
  assert.deepEqual(gh.calls[0].args, [...PR_ARGS])
  assert.ok(PR_ARGS.includes('--author') && PR_ARGS[PR_ARGS.indexOf('--author') + 1] === '@me' && PR_ARGS.includes('list'))
  assert.equal(gh.calls[0].cwd, fx.repo.work)
  const rows = (await reviews(fx, 'w1')).filter((r) => r.type === 'pr_merge')
  assert.equal(rows.length, 1)
  const review = await detailOf(fx, 'w1', rows[0].id)
  const round = review.rounds[0]
  assert.match(review.source.key, /^pr:all:[0-9a-f]{10}$/)
  assert.equal(review.title, '合并 PR #12：修复登录')
  for (const part of ['fix/login', '检查：通过 1、失败 1、进行中 1', '已批准', '可合并']) assert.ok(round.summary.includes(part), part)
  assert.ok(round.evidence.includes('lint'))
  assert.equal(round.action.argv, undefined, '合并方式不替用户猜')
  assert.deepEqual([round.action.params.pr, round.action.params.repo], [12, 'owner/repo'])
  assert.match(round.action.params.method, /默认 squash/)
  assert.ok(round.content.includes('PR #12') && round.content.includes('owner/repo'))
  assert.deepEqual(round.origin.related.map((r) => r.kind), ['pr'])
  assert.equal(JSON.stringify(round).includes(fx.repo.dir), false)
  assert.equal(summarizeChecks([{ status: 'IN_PROGRESS' }]).pending, 1)
  assert.equal(repoOf('https://github.com/a/b/pull/3'), 'a/b')
  assert.equal('GH_TOKEN' in ghEnv({ PATH: '/bin', GH_TOKEN: 'x', GITHUB_TOKEN: 'y' }) || 'GITHUB_TOKEN' in ghEnv({ GITHUB_TOKEN: 'y' }), false, '不转发任何令牌')
})

test('PR：重复扫描不重复创建；合并或关闭后撤销；新提交是新 key；gh 失败不撤销；列表触顶（可能不完整）不撤销', async (t) => {
  const gh = ghPort([PR])
  const clock = { t: Date.now() }
  const fx = await prFixture(t, gh, { clock })
  await fx.scan()
  await fx.scan()
  assert.equal((await reviews(fx, 'w1')).length, 1)
  // gh 失败：不撤销
  gh.fail = true
  clock.t += 31 * 60_000
  await fx.scan()
  assert.equal((await reviews(fx, 'w1'))[0].status, 'pending')
  assert.equal((await state(fx)).workspaces.w1.notes.prs, 'gh-unavailable')
  gh.fail = false
  clock.t += 31 * 60_000
  // 新提交：headRefOid 变化 → 同一张 PR 的申请改版本，不再多一张
  const before = (await reviews(fx, 'w1'))[0].id
  gh.list = [{ ...PR, headRefOid: 'c'.repeat(40) }]
  await fx.scan()
  assert.deepEqual((await reviews(fx, 'w1')).map((r) => [r.id, r.status]), [[before, 'pending']])
  // 列表触顶：不撤销
  gh.list = Array.from({ length: PR_LIMIT }, (_v, i) => ({ ...PR, number: 100 + i, headRefOid: String(i).padStart(40, 'd') }))
  await fx.scan()
  assert.deepEqual((await reviews(fx, 'w1')).map((r) => [r.id, r.status]), [[before, 'pending']], '触顶时不撤销，仍是同一张')
  assert.equal((await state(fx)).workspaces.w1.notes.prs, 'limit-reached')
  // 合并后（不在列表里）撤销
  gh.list = []
  await fx.scan()
  assert.equal((await reviews(fx, 'w1')).filter((r) => r.type === 'pr_merge' && r.status === 'pending').length, 0)
})

test('PR：一个工作区的所有 PR 一张申请；PR 增减、新提交改版本；全部合并或关闭后取消（已驳回的也取消）', async (t) => {
  const gh = ghPort([PR, { ...PR, number: 13, title: '另一个', url: 'https://github.invalid/owner/repo/pull/13', headRefOid: 'b'.repeat(40) }])
  const fx = await prFixture(t, gh)
  await fx.scan()
  const rows = (await reviews(fx, 'w1')).filter((r) => r.type === 'pr_merge')
  assert.equal(rows.length, 1, '两个 PR 只有一张申请')
  const id = rows[0].id
  assert.equal(rows[0].title, '合并 2 个 PR：#12、#13')
  const round = (await detailOf(fx, 'w1', id)).rounds[0]
  assert.equal(round.origin.related.length, 2)
  assert.equal(round.action.params.count, 2)
  // 其中一个合并了：同一张改版本
  gh.list = [PR]
  await fx.scan()
  assert.deepEqual((await reviews(fx, 'w1')).map((r) => [r.id, r.status, r.title]), [[id, 'pending', '合并 PR #12：修复登录']])
  // 驳回后全部关闭：取消
  await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: id, decision: 'rejected', comment: '先等等', rework: 'none' })
  gh.list = []
  await fx.scan()
  assert.deepEqual((await reviews(fx, 'w1')).map((r) => r.status), ['withdrawn'])
})

test('PR：gh 失败的工作区至少 30 分钟不再询问；失败期间 gh 调用只有一次；之后才再试', async (t) => {
  const gh = ghPort([PR])
  gh.fail = true
  const clock = { t: Date.now() }
  const fx = await prFixture(t, gh, { clock })
  await fx.scan()
  assert.equal(gh.calls.length, 1)
  assert.equal((await state(fx)).sources.githubPrs.reason, 'gh-unavailable')
  clock.t += 29 * 60_000
  await fx.scan()
  await fx.scan()
  assert.equal(gh.calls.length, 1, '30 分钟内不再问')
  clock.t += 2 * 60_000
  gh.fail = false
  await fx.scan()
  assert.equal(gh.calls.length, 2)
  assert.equal((await reviews(fx, 'w1')).filter((r) => r.type === 'pr_merge').length, 1)
  // 非 git 目录不调用 gh
  const plain = await makeDir(t)
  const gh2 = ghPort([PR])
  const fx2 = await makeFixture(t, { workspaces: [ws('p1', plain)], scan: { githubPrs: true }, scanOptions: { gh: gh2.run } })
  await fx2.board.scanner.scanNow()
  assert.equal(gh2.calls.length, 0)
})

test('领导者之外不扫：非领导者的 tick 与「立即扫描」不调用 Linear 也不调用 gh；领导者的扫描才调用', async (t) => {
  const repo = await makeRepo(t)
  const root = await makeDir(t, 'review-shared-')
  const gh = ghPort([PR])
  const port = linearPort(ok([ISSUE]))
  const fx = await makeFixture(t, { workspaces: [ws('w1', repo.work)], root, scan: { githubPrs: true }, scanOptions: { gh: gh.run, linear: port.get, instanceId: 'follower-1', initialDelayMs: 0, settleMs: 1 } })
  const other = new LeaderLock({ dir: fx.board.scanner.dir, instanceId: 'leader-other', intervalMs: 600000, pid: process.pid + 1, host: 'elsewhere' })
  assert.equal(await other.tryAcquire(), true)
  fx.board.scanner.nextScanAt = 0
  await fx.board.scanner.tick()
  const queued = await fx.board.scanNow(OWNER)
  assert.equal(queued.mode, 'queued')
  assert.match(queued.requestId, /^[a-z0-9]{16}$/)
  await fx.board.scanner.drain()
  assert.deepEqual([gh.calls.length, port.calls, (await reviews(fx, 'w1')).length], [0, 0, 0])
  other.release()
  await fx.board.scanner.tick()
  await fx.board.scanner.drain()
  const completed = await fx.board.scanStatus(OWNER)
  assert.equal(completed.progress.phase, 'completed')
  assert.ok(completed.progress.requestIds.includes(queued.requestId))
  assert.deepEqual([gh.calls.length, port.calls], [1, 1])
  await fx.board.drainModelWork() // 异步初审写盘完成后，才清理共享 root 夹具。
})

test('单个来源失败不影响其它来源：gh 抛错、Linear 抛错时 git 来源与另一来源照常', async (t) => {
  const repo = await makeRepo(t)
  const gh = { run: async () => { throw new Error('gh exploded') } }
  const port = linearPort(ok([ISSUE]))
  const fx = await makeFixture(t, { workspaces: [ws('w1', repo.work)], scan: { gitChanges: true, githubPrs: true }, scanOptions: { gh: gh.run, linear: port.get } })
  await repo.commit('b.txt', '2\n', 'ahead')
  await fx.board.scanner.scanNow()
  assert.deepEqual((await reviews(fx, 'w1')).map((r) => r.type).sort(), ['issue_mark', 'push'])
  port.throws = true
  await repo.write('x.txt', 'dirty')
  await fx.board.scanner.scanNow()
  assert.ok((await reviews(fx, 'w1')).some((r) => r.type === 'commit'), 'Linear 失败不影响 git 来源')
  await rejects(Promise.reject(Object.assign(new Error('x'), { code: 'INVALID' })), 'INVALID')
})

import { describeAcceptance, parseChecklist } from '../lib/scan/linear.js'

test('Linear 单写出具体的验收项：已勾选/未勾选数量与待核对项；没有清单、描述为空、超长与恶意文本', () => {
  const description = [
    '## 目标', '说明文字', '- [ ] 详情页在窄屏单列', '  - [ ] 决定区固定在底部', '- [x] 已经完成的一项', '* [X] 另一项已完成', '1. [ ] 倒计时 5 秒', '- 普通列表项不算', '- [ ] **加粗**项 `code`',
  ].join('\n')
  assert.deepEqual(parseChecklist(description).map((i) => [i.done, i.text]), [[false, '详情页在窄屏单列'], [false, '决定区固定在底部'], [true, '已经完成的一项'], [true, '另一项已完成'], [false, '倒计时 5 秒'], [false, '加粗项 code']])
  const got = describeAcceptance(description)
  assert.match(got.text, /验收项共 6 项：已勾选 2，未勾选 4。待核对：1\) 详情页在窄屏单列；2\) 决定区固定在底部；3\) 倒计时 5 秒；4\) 加粗项 code/)
  assert.match(got.actionText, /逐项核对未勾选的 4 项（详情页在窄屏单列、决定区固定在底部、倒计时 5 秒 等）/)
  assert.match(got.actionText, /证据不足的保持未勾选并说明缺什么/)
  const many = describeAcceptance(Array.from({ length: 10 }, (_, i) => '- [ ] 第' + i + '项').join('\n'))
  assert.match(many.text, /另有 4 项未列出/)
  assert.match(describeAcceptance('- [x] a\n- [x] b').text, /已全部勾选，待你确认可否关闭/)
  assert.match(describeAcceptance('只有一段话，没有清单。\n第二行').text, /描述里没有验收项清单；描述开头：只有一段话，没有清单。 第二行/)
  assert.match(describeAcceptance('').text, /描述为空，没有验收项清单/)
  assert.match(describeAcceptance(undefined).actionText, /先向你确认要核对什么/)
  const evil = describeAcceptance('- [ ] ' + 'x'.repeat(5000) + '\u0000\u001b[31m')
  assert.ok(evil.text.length < 400 && !/[\u0000\u001b]/.test(evil.text))
  assert.equal(parseChecklist('- [ ] a\n'.repeat(500)).length, 60)
})

test('sources.git 摘要：检查/跳过的工作区数、工作树数、push / commit 创建与撤销数、sync 创建与撤销数、fetch 状态；工作区状态记工作树与分支计数，不含路径', async (t) => {
  const repo = await makeRepo(t)
  const plain = await makeDir(t)
  const trees = join(repo.dir, 'trees')
  await mkdir(trees)
  repo.git('worktree', 'add', '-q', '-b', 'side', join(trees, 'side'))
  await writeFile(join(trees, 'side', 's.txt'), 's\n')
  gitIn(join(trees, 'side'), 'add', '-A')
  gitIn(join(trees, 'side'), 'commit', '-q', '-m', 'side work')
  await writeFile(join(trees, 'side', 'dirty.txt'), 'x\n')
  const fx = await makeFixture(t, { scan: { gitChanges: true }, workspaces: [ws('w1', repo.work), ws('p1', plain)] })
  await repo.commit('b.txt', '2\n', 'ahead')
  await fx.board.scanner.scanNow()
  let git = (await state(fx)).sources.git
  assert.deepEqual([git.checked, git.skipped, git.worktrees, git.created, git.withdrawn], [1, 1, 1, 2, 0], 'push + 工作树 commit')
  assert.deepEqual(git.sync, { created: 1, revised: 0, withdrawn: 0 }, '工作树分支未发布')
  assert.deepEqual(git.fetch, { enabled: false })
  const workspaces = (await state(fx)).workspaces
  assert.deepEqual(workspaces.w1.worktrees, { listed: 2, checked: 1, failed: 0, skipped: {} })
  assert.deepEqual(workspaces.w1.branches, { checked: 2, problems: 2 })
  assert.deepEqual(workspaces.p1, { status: 'skipped', reason: 'not-git' })
  assert.equal(JSON.stringify(await state(fx)).includes(repo.dir), false)
  // 推送后 push 单撤销；sync 单照旧（没有新创建）
  repo.git('push', '-q')
  await fx.board.scanner.scanNow()
  git = (await state(fx)).sources.git
  assert.deepEqual([git.created, git.withdrawn], [0, 1])
  assert.deepEqual(git.sync, { created: 0, revised: 0, withdrawn: 0 })
  const status = await fx.board.scanStatus(OWNER)
  assert.deepEqual(status.sources.git.sync, { created: 0, revised: 0, withdrawn: 0 })
  assert.equal(status.fetch, false)
})
