// 分支同步（sync 单）：真实的临时 git 仓库，远端用本地 bare 仓库；覆盖落后、分叉（动作不自作主张）、未发布、上游已删除、
// 其他分支聚合、陈旧已合并分支不报、状态变化换 key、已同步自动撤销、驳回后不再创建、检查失败不撤销、scan.fetch。
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createGit } from '../lib/scan/git.js'
import { MAX_SHOWN, parseTrack } from '../lib/scan/branches.js'
import { FETCH_ARGS, FETCH_BACKOFF_MS, FETCH_TIMEOUT_MS } from '../lib/scan/sync.js'
import { keyScope } from '../lib/scan/keys.js'
import { resolveScanConfig } from '../lib/scan/scanner.js'
import { OWNER, git, makeFixture, makeRepo, makeSessionHost } from './helpers.js'

const ws = (id, path) => ({ id, title: id, path, sessionIds: [] })
const reviews = async (fx, workspaceId, filter = {}) => (await fx.board.list(OWNER, { workspaceId, ...filter })).reviews
const state = async (fx) => JSON.parse(await readFile(join(fx.root, '_scan', 'state.json'), 'utf8'))
const detailOf = async (fx, workspaceId, reviewId) => (await fx.board.get(OWNER, { workspaceId, reviewId })).review

async function fixture(t, repo, options = {}) {
  const fx = await makeFixture(t, { workspaces: [ws('w1', repo.work)], ...options, scan: { gitChanges: true, ...options.scan } })
  return { ...fx, repo, scan: () => fx.board.scanner.scanNow(), syncs: (status) => reviews(fx, 'w1', { type: 'sync', ...(status ? { status } : {}) }) }
}

/** 本地先提交一次、不推送：之后远端再有新提交，本地分支就是「分叉」（只落后不会产生审核）。 */
const localCommit = async (repo, file = 'local.txt') => {
  await writeFile(join(repo.work, file), 'local\n')
  repo.git('add', '-A')
  repo.git('commit', '-q', '-m', 'local ' + file)
}

/** 另一个克隆往远端推一个提交（本地仓库随后 fetch 才看得到）。 */
const pushFile = async (repo, file, message, branch = 'main') => {
  const other = join(repo.dir, 'other')
  if (!existsSync(other)) git(repo.dir, 'clone', '-q', join(repo.dir, 'origin.git'), 'other')
  git(other, 'checkout', '-q', branch)
  git(other, 'pull', '-q', '--ff-only')
  await writeFile(join(other, file), message + '\n')
  git(other, 'add', '-A')
  git(other, 'commit', '-q', '-m', message)
  git(other, 'push', '-q', 'origin', branch)
}

test('配置：scan.fetch 默认 false，只有明确写 true 才开；parseTrack 解析 git 的 upstream:track', () => {
  assert.equal(resolveScanConfig(undefined).fetch, false)
  assert.equal(resolveScanConfig({ fetch: 'yes' }).fetch, false)
  assert.equal(resolveScanConfig({ fetch: true }).fetch, true)
  assert.deepEqual(parseTrack(''), { ahead: 0, behind: 0, gone: false })
  assert.deepEqual(parseTrack('[ahead 1, behind 2]'), { ahead: 1, behind: 2, gone: false })
  assert.deepEqual(parseTrack('[gone]'), { ahead: 0, behind: 0, gone: true })
  assert.equal(keyScope('sync:wt-alpha:abc'), 'wt-alpha')
  assert.equal(keyScope('sync:repo:abc'), '')
  assert.equal(keyScope('commit:abc'), '')
})

test('只落后：纯快进不产生审核，也不建 push 单；已同步同样没有对象', async (t) => {
  const repo = await makeRepo(t)
  const fx = await fixture(t, repo)
  await fx.scan()
  assert.equal((await reviews(fx, 'w1')).length, 0, '已同步：没有对象')
  await pushFile(repo, 'r.txt', 'remote one')
  repo.git('fetch', '-q')
  await fx.scan()
  assert.equal((await fx.syncs()).length, 0, '只落后上游，不需要决定什么')
  assert.equal((await reviews(fx, 'w1')).length, 0)
})

test('分叉：既领先又落后 → sync 单，动作不自作主张（先说明、合并或变基由用户意见定）；不再建 push 单；不用强制推送', async (t) => {
  const repo = await makeRepo(t)
  const fx = await fixture(t, repo)
  await repo.commit('l.txt', 'local\n', 'local only')
  await pushFile(repo, 'r.txt', 'remote only')
  repo.git('fetch', '-q')
  await fx.scan()
  assert.equal((await reviews(fx, 'w1', { type: 'push' })).length, 0, '分叉时直接 push 会被拒绝，由 sync 单承担')
  const rows = await fx.syncs()
  assert.equal(rows.length, 1)
  const round = (await detailOf(fx, 'w1', rows[0].id)).rounds[0]
  assert.equal(rows[0].title, '分支分叉：main 领先 1、落后 1')
  assert.deepEqual(round.action.params, { branch: 'main', ahead: 1, behind: 1, kind: 'diverged' })
  assert.equal(round.action.argv, undefined)
  assert.match(round.action.description, /先说明分叉情况与可选做法（合并或变基）/)
  assert.match(round.action.description, /按用户在通过时写的意见处理，不自行选择/)
  assert.match(round.action.description, /不使用强制推送/)
  assert.equal((await state(fx)).workspaces.w1.notes.push, 'diverged')
  // 合并后（领先 2、不再落后）：sync 单撤销，换成普通的 push 单
  repo.git('merge', '-q', '--no-edit', 'origin/main')
  await fx.scan()
  assert.deepEqual((await reviews(fx, 'w1')).map((r) => [r.type, r.status]).sort(), [['push', 'pending'], ['sync', 'withdrawn']])
})

test('未发布：没有上游的分支（有远端、有未合并提交）→ sync 单；没有远端或与默认分支同点的不报', async (t) => {
  const repo = await makeRepo(t)
  const fx = await fixture(t, repo)
  repo.git('checkout', '-q', '-b', 'feature')
  await fx.scan()
  assert.equal((await reviews(fx, 'w1')).length, 0, '与默认分支同点（已合并）且没有上游：陈旧分支，不报')
  await repo.commit('f.txt', 'f\n', 'feature work')
  await fx.scan()
  const rows = await fx.syncs()
  assert.equal(rows.length, 1)
  const round = (await detailOf(fx, 'w1', rows[0].id)).rounds[0]
  assert.equal(rows[0].title, '分支未发布：feature')
  assert.deepEqual(round.action.params, { branch: 'feature', ahead: 0, behind: 0, kind: 'unpublished' })
  assert.match(round.action.description, /确认后用 git push -u 发布分支 feature/)
  assert.equal(round.action.argv, undefined)
  // 没有任何远端的仓库：没有「发布到哪里」，不报
  const local = await makeRepo(t, { upstream: false })
  local.git('checkout', '-q', '-b', 'topic')
  await local.commit('t.txt', 't\n', 'topic work')
  const lfx = await fixture(t, local)
  await lfx.scan()
  assert.equal((await reviews(lfx, 'w1')).length, 0)
})

test('上游已删除（gone）：当前分支或其他分支；已合并到默认分支的 gone 分支不报', async (t) => {
  const repo = await makeRepo(t)
  const fx = await fixture(t, repo)
  repo.git('checkout', '-q', '-b', 'feature')
  await repo.commit('f.txt', 'f\n', 'feature work')
  repo.git('push', '-q', '-u', 'origin', 'feature')
  repo.git('branch', 'done', 'main')
  repo.git('push', '-q', '-u', 'origin', 'done')
  git(join(repo.dir, 'origin.git'), 'branch', '-D', 'feature')
  git(join(repo.dir, 'origin.git'), 'branch', '-D', 'done')
  repo.git('fetch', '-q', '--prune')
  await fx.scan()
  let rows = await fx.syncs()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].title, '上游已删除：feature', 'done 已合并到 main，是陈旧分支，不报')
  let round = (await detailOf(fx, 'w1', rows[0].id)).rounds[0]
  assert.deepEqual(round.action.params, { branch: 'feature', ahead: 0, behind: 0, kind: 'gone' })
  assert.match(round.action.description, /确认该分支（feature）是否应删除或重新发布/)
  assert.equal(round.action.argv, undefined)
  // 切回 main：feature 变成「其他分支」，仍然报（聚合在工作区的 sync 单里）
  repo.git('checkout', '-q', 'main')
  await fx.scan()
  rows = await fx.syncs('pending')
  assert.equal(rows.length, 1)
  round = (await detailOf(fx, 'w1', rows[0].id)).rounds[0]
  assert.match(round.content, /feature 的上游 origin\/feature 已被删除/)
})

test('其他本地分支每个工作区聚合成一张 sync 单：列前几条，超出写「另有 N 项」；陈旧已合并分支不算', async (t) => {
  const repo = await makeRepo(t)
  const fx = await fixture(t, repo)
  for (const name of ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7']) {
    repo.git('checkout', '-q', '-b', name, 'main')
    await repo.commit(name + '.txt', name + '\n', 'work ' + name)
  }
  repo.git('checkout', '-q', 'main')
  repo.git('branch', 'stale-merged', 'main')
  await fx.scan()
  const rows = await fx.syncs()
  assert.equal(rows.length, 1, '七个分支只有一张单')
  assert.equal(rows[0].title, '分支同步：7 个分支需要处理')
  const round = (await detailOf(fx, 'w1', rows[0].id)).rounds[0]
  assert.equal(MAX_SHOWN, 5)
  assert.match(round.content, /有 7 个分支需要同步（按上次 fetch（/)
  for (const name of ['b1', 'b2', 'b3', 'b4', 'b5']) assert.ok(round.content.includes(name + ' 没有上游分支'), name)
  assert.equal(round.content.includes('b6 没有上游'), false)
  assert.ok(round.content.includes('另有 2 项'))
  assert.equal(round.content.includes('stale-merged'), false)
  assert.equal(round.action.params.kind, 'many')
  assert.equal(round.action.params.branches, 7)
  assert.equal(round.action.argv, undefined)
  assert.match(round.action.description, /落后的只用 git pull --ff-only 快进；分叉的先说明情况与可选做法（合并或变基）/)
  assert.equal(round.origin.related.length, 7)
  assert.ok(round.content.length <= 1000)
  const sources = (await state(fx)).sources.git
  assert.deepEqual(sources.sync, { created: 1, revised: 0, withdrawn: 0 })
  assert.deepEqual((await state(fx)).workspaces.w1.branches, { checked: 9, problems: 7 })
})

test('状态变化即新 key：同一张待审 sync 单改版本，不另建；已同步自动撤销（系统决定，不触发返工）', async (t) => {
  const repo = await makeRepo(t)
  const host = makeSessionHost()
  const fx = await fixture(t, repo, { sessionHost: () => host })
  await localCommit(repo)
  await pushFile(repo, 'r1.txt', 'remote one')
  repo.git('fetch', '-q')
  await fx.scan()
  const first = (await fx.syncs())[0]
  const key1 = (await detailOf(fx, 'w1', first.id)).source.key
  await pushFile(repo, 'r2.txt', 'remote two')
  repo.git('fetch', '-q')
  await fx.scan()
  const rows = await fx.syncs()
  assert.deepEqual(rows.map((r) => [r.id, r.status]), [[first.id, 'pending']], '同一个仓库范围只有一张 sync 单')
  assert.deepEqual((await state(fx)).sources.git.sync, { created: 0, revised: 1, withdrawn: 0 })
  const fresh = rows[0]
  const key2 = (await detailOf(fx, 'w1', fresh.id)).source.key
  assert.notEqual(key1, key2)
  assert.equal(fresh.title, '分支分叉：main 领先 1、落后 2')
  // 已同步（快进）：撤销
  repo.git('reset', '-q', '--hard', 'origin/main')
  await fx.scan()
  const after = await fx.syncs()
  assert.deepEqual(after.map((r) => r.status), ['withdrawn'])
  const entry = (await detailOf(fx, 'w1', fresh.id)).rounds[0].decisions.at(-1)
  assert.deepEqual([entry.decision, entry.by.kind, entry.comment], ['withdrawn', 'system', '对象已变化，自动撤销'])
  assert.equal((await detailOf(fx, 'w1', fresh.id)).rounds[0].rework, null)
  assert.deepEqual([host.log.created.length, host.log.delivered.length], [0, 0])
  assert.deepEqual((await state(fx)).sources.git.sync, { created: 0, revised: 0, withdrawn: 1 }, '本轮撤销 1 张')
})

test('已通过但还没执行的 sync 单，对象消失也不撤销；驳回过的同 key 不再创建，新的状态在同一张上追加一轮', async (t) => {
  const repo = await makeRepo(t)
  const fx = await fixture(t, repo, { sessionHost: () => makeSessionHost() })
  await localCommit(repo)
  await pushFile(repo, 'r1.txt', 'remote one')
  repo.git('fetch', '-q')
  await fx.scan()
  const id = (await fx.syncs())[0].id
  await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: id, decision: 'rejected', comment: '先不处理', rework: 'none' })
  await fx.scan()
  await fx.scan()
  assert.equal((await fx.syncs()).length, 1, '驳回过的同 key 不再创建')
  await pushFile(repo, 'r2.txt', 'remote two')
  repo.git('fetch', '-q')
  await fx.scan()
  assert.deepEqual((await fx.syncs()).map((r) => [r.id, r.status]), [[id, 'pending']], '驳回过的单遇到新状态：同一张重新待审')
  const pending = (await fx.syncs('pending'))[0]
  await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: pending.id, decision: 'approved' })
  repo.git('reset', '-q', '--hard', 'origin/main')
  await fx.scan()
  assert.deepEqual((await fx.syncs()).map((r) => r.status), ['approved'])
})

test('检查失败不撤销：读分支失败（git 失败或超时）时 sync 单保持待审，原因记在扫描状态里', async (t) => {
  const repo = await makeRepo(t)
  const real = createGit()
  let mode = null
  const wrapped = async (args, options) => {
    if (mode && args[0] === 'for-each-ref') return { ok: false, code: mode === 'timeout' ? null : 128, stdout: '', stderr: 'fatal', truncated: false, timedOut: mode === 'timeout', error: null }
    return real(args, options)
  }
  const fx = await fixture(t, repo, { scanOptions: { git: wrapped } })
  await localCommit(repo)
  await pushFile(repo, 'r1.txt', 'remote one')
  repo.git('fetch', '-q')
  await fx.scan()
  assert.equal((await fx.syncs('pending')).length, 1)
  repo.git('reset', '-q', '--hard', 'origin/main') // 实际上已经同步了，但检查失败时不能据此撤销
  for (const failure of ['git-failed', 'timeout']) {
    mode = failure === 'timeout' ? 'timeout' : 'fail'
    await fx.scan()
    assert.equal((await fx.syncs('pending')).length, 1, failure)
    assert.equal((await state(fx)).workspaces.w1.notes.sync, failure)
  }
  mode = null
  await fx.scan()
  assert.equal((await fx.syncs('pending')).length, 0)
  assert.equal((await fx.syncs('withdrawn')).length, 1, '检查恢复后才撤销')
})

test('AI 描述对 sync 单不启用：保持模板，不调用便宜模型', async (t) => {
  const repo = await makeRepo(t)
  const port = { enabled: true, calls: 0, run: async () => { port.calls += 1; return { text: '{"description":"x","risks":[],"verdict":"pass","reason":"ok"}', route: 'p/m' } } }
  const fx = await fixture(t, repo, { describer: port })
  await localCommit(repo)
  await pushFile(repo, 'r1.txt', 'remote one')
  repo.git('fetch', '-q')
  await fx.board.scanner.scanNow()
  await fx.board.scanner.describing
  assert.equal(port.calls, 0)
  assert.deepEqual(await fx.board.scanSink().listDescribable('w1'), [])
  const round = (await detailOf(fx, 'w1', (await fx.syncs())[0].id)).rounds[0]
  assert.equal(round.describer, undefined)
  assert.match(round.content, /落后/)
})

test('scan.fetch：默认完全不执行 fetch（扫描不联网）', async (t) => {
  const repo = await makeRepo(t)
  const real = createGit()
  const calls = []
  const counting = async (args, options) => { calls.push(args); return real(args, options) }
  const fx = await fixture(t, repo, { scanOptions: { git: counting } })
  await localCommit(repo)
  await pushFile(repo, 'r1.txt', 'remote one')
  await fx.scan()
  await fx.scan()
  assert.equal(calls.filter((args) => args[0] === 'fetch').length, 0)
  assert.equal((await fx.syncs()).length, 0, '没有 fetch：本地记录里没有落后')
  assert.deepEqual((await state(fx)).sources.git.fetch, { enabled: false })
})

test('scan.fetch 开启：每轮每个仓库只 fetch 一次（--prune --quiet、20 秒超时），之后落后可见；同一仓库的多个工作区不重复 fetch', async (t) => {
  const repo = await makeRepo(t)
  const real = createGit()
  const fetches = []
  const counting = async (args, options) => {
    if (args[0] === 'fetch') fetches.push({ args, cwd: options.cwd, timeoutMs: options.timeoutMs })
    return real(args, options)
  }
  const trees = join(repo.dir, 'trees')
  await mkdir(trees)
  repo.git('worktree', 'add', '-q', '-b', 'side', join(trees, 'side'))
  const fx = await makeFixture(t, { workspaces: [ws('w1', repo.work), ws('w2', join(trees, 'side'))], scan: { fetch: true }, scanOptions: { git: counting } })
  await localCommit(repo)
  await pushFile(repo, 'r1.txt', 'remote one')
  await fx.board.scanner.scanNow()
  assert.equal(fetches.length, 1, '两个工作区是同一个仓库，只 fetch 一次')
  assert.deepEqual(fetches[0].args, [...FETCH_ARGS])
  assert.deepEqual(FETCH_ARGS, ['fetch', '--prune', '--quiet'])
  assert.equal(fetches[0].cwd, repo.work)
  assert.ok(fetches[0].timeoutMs <= FETCH_TIMEOUT_MS && fetches[0].timeoutMs > 1000)
  assert.equal(FETCH_TIMEOUT_MS, 20_000)
  assert.equal((await reviews(fx, 'w1', { type: 'sync' })).length, 1, 'fetch 之后看得到落后')
  const summary = (await state(fx)).sources.git.fetch
  assert.deepEqual([summary.enabled, summary.status, summary.ok, summary.failed], [true, 'ok', 1, 0])
  await fx.board.scanner.scanNow()
  assert.equal(fetches.length, 2, '每一轮扫描 fetch 一次')
  assert.equal((await fx.board.scanStatus(OWNER)).fetch, true)
})

test('scan.fetch 失败：静默记入 sources.git.fetch；同一仓库 30 分钟内不再试；不影响扫描和其它仓库的 fetch', async (t) => {
  const bad = await makeRepo(t)
  const good = await makeRepo(t)
  const real = createGit()
  const fetches = []
  const clock = { t: Date.now() }
  const wrapped = async (args, options) => {
    if (args[0] === 'fetch') {
      fetches.push(options.cwd)
      if (options.cwd === bad.work) return { ok: false, code: 128, stdout: '', stderr: 'fatal: unable to access https://user:secret@example.invalid/', truncated: false, timedOut: false, error: null }
    }
    return real(args, options)
  }
  const fx = await makeFixture(t, { workspaces: [ws('bad', bad.work), ws('good', good.work)], scan: { gitChanges: true, fetch: true }, scanOptions: { git: wrapped, clock: () => clock.t } })
  await bad.commit('a.txt', 'a\n', 'ahead')
  await localCommit(good)
  await pushFile(good, 'r1.txt', 'remote one')
  await fx.board.scanner.scanNow()
  assert.deepEqual(fetches, [bad.work, good.work], '一个仓库失败，另一个照常 fetch')
  let summary = (await state(fx)).sources.git.fetch
  assert.deepEqual([summary.status, summary.ok, summary.failed, summary.reason], ['partial', 1, 1, 'fetch-failed'])
  assert.equal(JSON.stringify(await state(fx)).includes('secret'), false, '不记录 git 的错误输出')
  assert.deepEqual((await reviews(fx, 'bad')).map((r) => r.type), ['push'], '失败的仓库仍照常扫描')
  assert.deepEqual((await reviews(fx, 'good')).map((r) => r.type), ['sync'])
  clock.t += FETCH_BACKOFF_MS - 60_000
  await fx.board.scanner.scanNow()
  assert.deepEqual(fetches, [bad.work, good.work, good.work], '30 分钟内不再试失败的仓库')
  summary = (await state(fx)).sources.git.fetch
  assert.deepEqual([summary.ok, summary.backoff], [1, 1])
  clock.t += 120_000
  await fx.board.scanner.scanNow()
  assert.equal(fetches.filter((cwd) => cwd === bad.work).length, 2, '过了 30 分钟再试')
  assert.equal(FETCH_BACKOFF_MS, 30 * 60_000)
})
