// 工作树扫描：同一仓库的其他 git 工作树（git worktree list --porcelain）也扫，单据登记在所属工作区，
// 标题与内容只写工作树目录名、key 带范围 wt-<目录名>、任何字段不含绝对路径；跳过 bare、prunable、路径不存在；上限；失败不撤销。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createGit } from '../lib/scan/git.js'
import { MAX_WORKTREES, assignLabels, parseWorktrees } from '../lib/scan/repo.js'
import { OWNER, git, makeFixture, makeRepo } from './helpers.js'

const ws = (id, path) => ({ id, title: id, path, sessionIds: [] })
const reviews = async (fx, workspaceId, filter = {}) => (await fx.board.list(OWNER, { workspaceId, ...filter })).reviews
const state = async (fx) => JSON.parse(await readFile(join(fx.root, '_scan', 'state.json'), 'utf8'))
const detailOf = async (fx, workspaceId, reviewId) => (await fx.board.get(OWNER, { workspaceId, reviewId })).review
const byType = (rows) => rows.map((r) => r.type).sort()

async function fixture(t, repo, options = {}) {
  const fx = await makeFixture(t, { workspaces: [ws('w1', repo.work)], ...options, scan: { gitChanges: true, ...options.scan } })
  return { ...fx, repo, scan: () => fx.board.scanner.scanNow(), rows: (filter) => reviews(fx, 'w1', filter), state: () => state(fx) }
}

/** 在仓库旁建一个工作树（新分支）；返回它的路径。parent 缺省 <dir>/trees。 */
async function addTree(repo, name, { branch = name + '-branch', parent = join(repo.dir, 'trees'), commit = false } = {}) {
  await mkdir(parent, { recursive: true })
  const path = join(parent, name)
  repo.git('worktree', 'add', '-q', '-b', branch, path)
  if (commit) {
    await writeFile(join(path, name + '.txt'), name + '\n')
    git(path, 'add', '-A')
    git(path, 'commit', '-q', '-m', 'work in ' + name)
  }
  return path
}

test('解析与标签：git worktree list --porcelain；标签取目录名（不含冒号斜杠空白），同名的加路径哈希前 4 位区分', () => {
  const entries = parseWorktrees('worktree /r/main\nHEAD aaa\nbranch refs/heads/main\n\nworktree /r/x/a b:c\nHEAD bbb\ndetached\nlocked\n\nworktree /r/bare.git\nbare\n\nworktree /r/gone\nHEAD ccc\nbranch refs/heads/g\nprunable gitdir file points to non-existent location\n')
  assert.deepEqual(entries.map((e) => [e.branch, e.detached, e.bare, e.prunable, e.locked]), [['refs/heads/main', false, false, false, false], [null, true, false, false, true], [null, false, true, false, false], ['refs/heads/g', false, false, true, false]])
  assert.deepEqual(assignLabels(entries.slice(0, 2)), ['main', 'a_b_c'])
  const dup = assignLabels([{ path: '/p1/dup' }, { path: '/p2/dup' }, { path: '/p3/solo' }])
  assert.match(dup[0], /^dup~[0-9a-f]{4}$/)
  assert.match(dup[1], /^dup~[0-9a-f]{4}$/)
  assert.notEqual(dup[0], dup[1])
  assert.equal(dup[2], 'solo')
  assert.equal(MAX_WORKTREES, 20)
})

test('工作树里的未提交改动与分支同步被扫到：登记在所属工作区，标题与内容写工作树目录名，key 带范围，任何字段不含绝对路径', async (t) => {
  const repo = await makeRepo(t)
  const alpha = await addTree(repo, 'alpha', { branch: 'alpha-b', commit: true })
  await writeFile(join(alpha, 'dirty.txt'), 'x\n')
  const fx = await fixture(t, repo)
  await fx.scan()
  const rows = await fx.rows()
  assert.deepEqual(byType(rows), ['commit', 'sync'])
  const commit = await detailOf(fx, 'w1', rows.find((r) => r.type === 'commit').id)
  const sync = await detailOf(fx, 'w1', rows.find((r) => r.type === 'sync').id)
  assert.match(commit.source.key, /^commit:wt-alpha:[0-9a-f]{16}$/)
  assert.match(sync.source.key, /^sync:wt-alpha:[0-9a-f]{16}$/)
  assert.equal(commit.title, '未提交改动（工作树 alpha）：1 项')
  assert.equal(sync.title, '分支未发布：alpha-b（工作树 alpha）')
  for (const review of [commit, sync]) {
    const round = review.rounds[0]
    assert.ok(round.content.includes('工作树「alpha」'), round.content)
    assert.ok(round.origin.reason.includes('工作树「alpha」'))
    assert.equal(round.action.argv, undefined)
  }
  assert.deepEqual(sync.rounds[0].action.params, { branch: 'alpha-b', ahead: 0, behind: 0, kind: 'unpublished', worktree: 'alpha' })
  assert.match(sync.rounds[0].action.description, /工作树「alpha」/)
  assert.match(commit.rounds[0].evidence, /\?\? dirty\.txt/)
  const everything = JSON.stringify([await fx.board.list(OWNER), commit, sync, await state(fx), await fx.board.scanStatus(OWNER)])
  assert.equal(everything.includes(repo.dir), false, '没有任何绝对路径')
  assert.equal(everything.includes('/trees/'), false)
  // 登记在工作区 w1，工作树的分支不会再出现在工作区自己的聚合单里
  assert.equal(rows.filter((r) => r.type === 'sync').length, 1)
  const st = await state(fx)
  assert.deepEqual(st.workspaces.w1.worktrees, { listed: 2, checked: 1, failed: 0, skipped: {} })
  assert.equal(st.sources.git.worktrees, 1)
  assert.deepEqual(st.sources.git.sync, { created: 1, revised: 0, withdrawn: 0 })
  // 重复扫描不重复创建
  await fx.scan()
  assert.equal((await fx.rows()).length, 2)
})

test('工作树里领先上游的提交 → push 单（key 带范围，动作里写工作树目录名）；分叉的工作树不建 push 单', async (t) => {
  const repo = await makeRepo(t)
  const alpha = await addTree(repo, 'alpha', { branch: 'alpha-b', commit: true })
  git(alpha, 'push', '-q', '-u', 'origin', 'alpha-b')
  await writeFile(join(alpha, 'more.txt'), 'm\n')
  git(alpha, 'add', '-A')
  git(alpha, 'commit', '-q', '-m', 'unpushed in alpha')
  const head = git(alpha, 'rev-parse', 'HEAD').trim()
  const fx = await fixture(t, repo)
  await fx.scan()
  const rows = await fx.rows()
  assert.deepEqual(byType(rows), ['push'])
  const push = await detailOf(fx, 'w1', rows[0].id)
  assert.equal(push.source.key, 'push:wt-alpha:' + head)
  assert.equal(push.title, '未推送提交（工作树 alpha）：alpha-b 领先 origin/alpha-b 1 个')
  assert.deepEqual(push.rounds[0].action.argv, ['git', 'push', 'origin', 'HEAD:refs/heads/alpha-b'])
  assert.equal(push.rounds[0].action.params.worktree, 'alpha')
  assert.match(push.rounds[0].action.description, /工作树「alpha」/)
  assert.equal(JSON.stringify(push).includes(repo.dir), false)
  // 远端也有新提交 → 分叉：不再建 push 单，由 sync 单承担
  const other = join(repo.dir, 'other')
  git(repo.dir, 'clone', '-q', join(repo.dir, 'origin.git'), 'other')
  git(other, 'checkout', '-q', 'alpha-b')
  git(other, 'commit', '-q', '--allow-empty', '-m', 'remote on alpha-b')
  git(other, 'push', '-q', 'origin', 'alpha-b')
  git(alpha, 'fetch', '-q')
  await fx.scan()
  assert.deepEqual((await fx.rows()).map((r) => [r.type, r.status]).sort(), [['push', 'withdrawn'], ['sync', 'pending']])
  const sync = (await fx.rows({ type: 'sync' }))[0]
  assert.equal(sync.title, '分支分叉：alpha-b 领先 1、落后 1（工作树 alpha）')
})

test('prunable 与路径不存在的工作树跳过（只记计数），不报错也不影响其它工作树；bare 条目跳过', async (t) => {
  const repo = await makeRepo(t)
  const beta = await addTree(repo, 'beta')
  const gamma = await addTree(repo, 'gamma')
  const delta = await addTree(repo, 'delta', { commit: true })
  await writeFile(join(delta, 'dirty.txt'), 'x\n')
  repo.git('worktree', 'lock', gamma)
  await rm(beta, { recursive: true, force: true }) // 未锁定：prunable
  await rm(gamma, { recursive: true, force: true }) // 已锁定：不是 prunable，但路径不存在
  const fx = await fixture(t, repo)
  await fx.scan()
  assert.deepEqual(byType(await fx.rows()), ['commit', 'sync'], '只有 delta 被扫到')
  const wt = (await fx.state()).workspaces.w1.worktrees
  assert.deepEqual(wt, { listed: 4, checked: 1, failed: 0, skipped: { prunable: 1, 'path-missing': 1 } })
  assert.equal(JSON.stringify(await fx.state()).includes(repo.dir), false)

  // bare 仓库的工作树：清单里有 bare 条目，跳过
  const bare = join(repo.dir, 'bare.git')
  git(repo.dir, 'clone', '-q', '--bare', join(repo.dir, 'origin.git'), bare)
  const bw = join(repo.dir, 'bw')
  git(bare, 'worktree', 'add', '-q', bw, 'main')
  const bfx = await makeFixture(t, { workspaces: [ws('b1', bw)] })
  await bfx.board.scanner.scanNow()
  const st = (await state(bfx)).workspaces.b1
  assert.equal(st.status, 'ok')
  assert.deepEqual(st.worktrees, { listed: 2, checked: 0, failed: 0, skipped: { bare: 1 } })
})

test('工作树被删除：登记在它名下的待审单自动撤销；列表读取失败时不撤销（检查失败不算消失）', async (t) => {
  const repo = await makeRepo(t)
  const alpha = await addTree(repo, 'alpha', { branch: 'alpha-b', commit: true })
  await writeFile(join(alpha, 'dirty.txt'), 'x\n')
  const real = createGit()
  let listBroken = false
  const wrapped = async (args, options) => {
    if (listBroken && args[0] === 'worktree') return { ok: false, code: 128, stdout: '', stderr: 'fatal', truncated: false, timedOut: false, error: null }
    return real(args, options)
  }
  const fx = await fixture(t, repo, { scanOptions: { git: wrapped } })
  await fx.scan()
  assert.deepEqual((await fx.rows({ status: 'pending' })).map((r) => r.type).sort(), ['commit', 'sync'])
  repo.git('worktree', 'remove', '--force', alpha)
  listBroken = true
  await fx.scan()
  assert.equal((await fx.rows({ status: 'pending' })).length, 2, '工作树清单读取失败：不能据此撤销')
  assert.equal((await fx.state()).workspaces.w1.notes.worktrees, 'git-failed')
  listBroken = false
  await fx.scan()
  assert.deepEqual((await fx.rows()).map((r) => r.status).sort(), ['pending', 'withdrawn', 'withdrawn'])
  // 工作树里的分支已不被检出：alpha-b 现在是工作区的「其他分支」（有提交、没上游），由工作区自己的 sync 单承担
  assert.deepEqual(byType(await fx.rows({ status: 'pending' })), ['sync'])
})

test('已同步后自动撤销；工作树里 git 检查失败不撤销；驳回过的同 key 不再创建', async (t) => {
  const repo = await makeRepo(t)
  const alpha = await addTree(repo, 'alpha', { branch: 'alpha-b', commit: true })
  await writeFile(join(alpha, 'dirty.txt'), 'x\n')
  const real = createGit()
  let breakStatus = false
  const wrapped = async (args, options) => {
    if (breakStatus && args[0] === 'status' && options.cwd === alpha) return { ok: false, code: 128, stdout: '', stderr: '', truncated: false, timedOut: true, error: null }
    return real(args, options)
  }
  const fx = await fixture(t, repo, { scanOptions: { git: wrapped } })
  await fx.scan()
  const commitId = (await fx.rows({ type: 'commit' }))[0].id
  const syncId = (await fx.rows({ type: 'sync' }))[0].id
  // 驳回 commit 单：同一对象不再创建
  await fx.board.decide(OWNER, { workspaceId: 'w1', reviewId: commitId, decision: 'rejected', comment: '先放着', rework: 'none' })
  await fx.scan()
  await fx.scan()
  assert.equal((await fx.rows({ type: 'commit' })).length, 1)
  // sync 单：分支发布后撤销
  git(alpha, 'push', '-q', '-u', 'origin', 'alpha-b')
  await fx.scan()
  assert.equal((await fx.rows({ type: 'sync' }))[0].status, 'withdrawn')
  assert.equal((await detailOf(fx, 'w1', syncId)).rounds[0].decisions.at(-1).by.kind, 'system')
  // 新的未提交文件集合 → 新 key 的 commit 单；此时工作树里 status 失败：旧单不撤销，也不创建
  await rm(join(alpha, 'dirty.txt'))
  await writeFile(join(alpha, 'second.txt'), 'y\n')
  await fx.scan()
  const pendingCommit = (await fx.rows({ type: 'commit', status: 'pending' }))[0]
  assert.ok(pendingCommit)
  await rm(join(alpha, 'second.txt'))
  breakStatus = true
  await fx.scan()
  assert.equal((await fx.rows({ type: 'commit', status: 'pending' })).length, 1, 'status 失败：不算对象消失')
  assert.equal((await fx.state()).workspaces.w1.worktrees.failed, 1)
  breakStatus = false
  await fx.scan()
  assert.equal((await fx.rows({ type: 'commit', status: 'pending' })).length, 0, '检查恢复后撤销')
})

test('工作树数量上限：默认 20，超出的跳过并记 limit；上限内的照常扫', async (t) => {
  const repo = await makeRepo(t)
  for (const name of ['t1', 't2', 't3', 't4']) {
    const dir = await addTree(repo, name, { branch: name + '-b' })
    await writeFile(join(dir, 'dirty.txt'), name + '\n')
  }
  const fx = await fixture(t, repo, { scanOptions: { maxWorktrees: 2 } })
  await fx.scan()
  const wt = (await fx.state()).workspaces.w1.worktrees
  assert.deepEqual(wt, { listed: 5, checked: 2, failed: 0, skipped: { limit: 2 } })
  assert.equal((await fx.rows({ type: 'commit' })).length, 2)
  assert.equal(fx.board.scanner.maxWorktrees, 2)
  const normal = await makeFixture(t, { workspaces: [ws('w1', repo.work)] })
  assert.equal(normal.board.scanner.maxWorktrees, 20)
})

test('工作树本身也登记为工作区：由那个工作区自己扫，不在所属工作区重复创建；同仓库只有第一个工作区扫未登记的工作树', async (t) => {
  const repo = await makeRepo(t)
  const alpha = await addTree(repo, 'alpha', { branch: 'alpha-b', commit: true })
  const beta = await addTree(repo, 'beta', { branch: 'beta-b', commit: true })
  await writeFile(join(alpha, 'dirty.txt'), 'x\n')
  await writeFile(join(beta, 'dirty.txt'), 'y\n')
  const fx = await makeFixture(t, { scan: { gitChanges: true }, workspaces: [ws('w1', repo.work), ws('w2', alpha)] })
  await fx.board.scanner.scanNow()
  const st = (await state(fx)).workspaces
  assert.deepEqual(st.w1.worktrees, { listed: 3, checked: 1, failed: 0, skipped: { 'other-workspace': 1 } })
  assert.deepEqual(st.w2.worktrees, { listed: 3, checked: 0, failed: 0, skipped: { 'other-workspace': 2 } }, '非所有者不扫未登记的工作树')
  const w1 = await reviews(fx, 'w1')
  const w2 = await reviews(fx, 'w2')
  assert.ok(w1.every((r) => r.title.includes('beta')), '所有者只扫 beta：' + w1.map((r) => r.title))
  assert.deepEqual(byType(w2), ['commit', 'sync'])
  const own = await detailOf(fx, 'w2', w2.find((r) => r.type === 'commit').id)
  assert.match(own.source.key, /^commit:[0-9a-f]{16}$/, '工作区自己的对象沿用旧 key，不带范围')
  assert.equal(own.title, '未提交改动：1 项')
})

test('同名目录的工作树用路径哈希区分标签（key 不冲突）；目录名里的特殊字符被清洗', async (t) => {
  const repo = await makeRepo(t)
  const one = await addTree(repo, 'dup', { branch: 'dup1', parent: join(repo.dir, 'p1') })
  const two = await addTree(repo, 'dup', { branch: 'dup2', parent: join(repo.dir, 'p2') })
  const odd = await addTree(repo, 'my:tree x', { branch: 'odd' })
  for (const dir of [one, two, odd]) await writeFile(join(dir, 'dirty.txt'), 'x\n')
  const fx = await fixture(t, repo)
  await fx.scan()
  const keys = []
  for (const row of await fx.rows({ type: 'commit' })) keys.push((await detailOf(fx, 'w1', row.id)).source.key)
  assert.equal(keys.length, 3)
  assert.equal(new Set(keys).size, 3)
  assert.ok(keys.some((key) => /^commit:wt-dup~[0-9a-f]{4}:/.test(key)))
  assert.ok(keys.some((key) => /^commit:wt-my_tree_x:/.test(key)), keys.join(' '))
  assert.equal(JSON.stringify(await fx.board.list(OWNER)).includes(repo.dir), false)
})

test('工作树里的 commit 单不走 AI 描述（读的是工作区主目录的 diff）；工作区自己的照常', async (t) => {
  const repo = await makeRepo(t)
  const alpha = await addTree(repo, 'alpha')
  await writeFile(join(alpha, 'dirty.txt'), 'x\n')
  await writeFile(join(repo.work, 'main-dirty.txt'), 'y\n')
  const prompts = []
  const port = { enabled: true, run: async (prompt) => { prompts.push(prompt); return { text: JSON.stringify({ description: '新增一个文件。', risks: [], verdict: 'pass', reason: '正常' }), route: 'p/m' } } }
  const fx = await fixture(t, repo, { describer: port })
  await fx.scan()
  await fx.board.scanner.describing
  assert.equal(prompts.length, 1, '只有工作区自己的 commit 单被描述')
  assert.ok(prompts[0].user.includes('main-dirty.txt'))
  const rows = await fx.rows({ type: 'commit' })
  assert.equal(rows.length, 2)
  const details = await Promise.all(rows.map((r) => detailOf(fx, 'w1', r.id)))
  const described = details.filter((d) => d.rounds[0].describer)
  assert.equal(described.length, 1)
  assert.doesNotMatch(described[0].source.key, /wt-/)
  assert.deepEqual((await fx.board.scanSink().listDescribable('w1')).filter((item) => item.key.includes('wt-')), [])
})
