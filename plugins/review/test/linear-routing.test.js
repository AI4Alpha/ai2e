// Linear Human Review 审核单按 issue 所属项目的本机目录（linearReview 的 projectPath）登记到对应工作区。假 linearReview，真临时目录。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { finishLinearObject, inspectLinear, matchWorkspace, normalizePath, pathOf } from '../lib/scan/linear.js'
import { OWNER, makeDir, makeFixture } from './helpers.js'

const ws = (id, path, title = id) => ({ id, title, path, sessionIds: [] })
const reviews = async (fx, workspaceId) => (await fx.board.list(OWNER, { workspaceId })).reviews
const state = async (fx) => JSON.parse(await readFile(join(fx.root, '_scan', 'state.json'), 'utf8'))
const detailOf = async (fx, workspaceId, reviewId) => (await fx.board.get(OWNER, { workspaceId, reviewId })).review
const ISSUE = { identifier: 'A4A-2300', title: '按项目归属', url: 'https://linear.invalid/a4a/issue/A4A-2300', state: 'Human Review', updatedAt: '2026-11-20T07:15:00.000Z', projectName: 'workbench', projectPath: null, assigneeName: '我' }
const issue = (n, over = {}) => ({ ...ISSUE, identifier: 'A4A-' + n, title: 'issue ' + n, ...over })
const ok = (issues) => ({ ok: true, issues, fetchedAt: '2026-11-20T07:20:00.000Z' })

function linearPort(result) {
  const port = { result }
  port.get = () => ({ async listHumanReview() { return port.result } })
  return port
}

/** 一组真实目录：base 下 a、b、c（c 里有 sub），workspaces 默认登记 a、b、c。 */
async function layout(t, { register = ['a', 'b', 'c'], scan, port = linearPort(ok([])) } = {}) {
  const base = await makeDir(t, 'review-route-')
  const dirs = { base, a: join(base, 'a'), b: join(base, 'b'), c: join(base, 'c'), sub: join(base, 'c', 'sub') }
  for (const dir of [dirs.a, dirs.b, dirs.sub]) await mkdir(dir, { recursive: true })
  const fx = await makeFixture(t, { reviewer: { auto: false }, workspaces: register.map((name) => ws('w-' + name, dirs[name], name)), scan, scanOptions: { linear: port.get } })
  return { ...fx, dirs, port, scan: () => fx.board.scanner.scanNow() }
}
const where = async (fx, names = ['a', 'b', 'c']) => Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await reviews(fx, 'w-' + name)).map((r) => r.title.replace(/^Human Review：/, '').split(' ')[0]).sort()])))

test('项目目录匹配到第二个工作区：登记在那里，不再是第一个工作区；reason 说明来源且不含路径', async (t) => {
  const fx = await layout(t)
  fx.port.result = ok([issue(1, { projectPath: fx.dirs.b }), issue(2, { projectPath: fx.dirs.a })])
  await fx.scan()
  assert.deepEqual(await where(fx), { a: ['A4A-2'], b: ['A4A-1'], c: [] })
  const row = (await reviews(fx, 'w-b'))[0]
  const round = (await detailOf(fx, 'w-b', row.id)).rounds[0]
  assert.match(round.origin.reason, /Linear 项目「workbench」对应的工作区「b」/)
  assert.equal(round.origin.reason.includes(fx.dirs.base), false)
  const linear = (await state(fx)).sources.linear
  assert.deepEqual([linear.status, linear.created, linear.mapped, linear.fallback, linear.unmapped], ['ok', 2, 2, 0, []])
})

test('路径相同优先于包含；包含时取最长的工作区路径（工作区在项目目录之下 / 之上都算）', async (t) => {
  // 工作区 c 与 c/sub：项目目录 = c → 相同的 c 优先（即使 sub 更长）
  const fx = await layout(t, { register: ['a', 'sub', 'c'] })
  fx.port.result = ok([issue(1, { projectPath: fx.dirs.c })])
  await fx.scan()
  assert.deepEqual(await where(fx, ['a', 'sub', 'c']), { a: [], sub: [], c: ['A4A-1'] })
  // 项目目录在工作区之下：c/sub/deeper 同时被 c 与 c/sub 包含 → 取更长的 sub
  const deeper = join(fx.dirs.sub, 'deeper')
  fx.port.result = ok([issue(2, { projectPath: deeper })])
  await fx.scan()
  assert.deepEqual(await where(fx, ['a', 'sub', 'c']), { a: [], sub: ['A4A-2'], c: ['A4A-1'] })
  // 工作区在项目目录之下：项目目录 = base 包含 a、sub、c；取路径最长的 sub
  const up = await layout(t, { register: ['a', 'sub', 'c'] })
  up.port.result = ok([issue(3, { projectPath: up.dirs.base })])
  await up.scan()
  assert.deepEqual(await where(up, ['a', 'sub', 'c']), { a: [], sub: ['A4A-3'], c: [] })
  // 只有一个包含关系时就是它
  const one = await layout(t, { register: ['a', 'b'] })
  one.port.result = ok([issue(4, { projectPath: one.dirs.base })])
  await one.scan()
  assert.deepEqual(await where(one, ['a', 'b']), { a: ['A4A-4'], b: [] }, '同长取工作区顺序里靠前的')
  // 前缀相似但不是子目录（/x/ab 与 /x/a）不算包含
  const near = await layout(t, { register: ['a', 'b'] })
  const ab = join(near.dirs.base, 'a-extra')
  await mkdir(ab)
  near.port.result = ok([issue(5, { projectPath: ab })])
  await near.scan()
  assert.deepEqual(await where(near, ['a', 'b']), { a: ['A4A-5'], b: [] }, '不匹配 → 退回第一个工作区')
  assert.deepEqual([(await state(near)).sources.linear.mapped, (await state(near)).sources.linear.fallback], [0, 1])
})

test('退回：没有项目 / 没有映射 / 映射目录没登记为工作区 → scan.linearWorkspace，再退回第一个工作区；记 fallback 与 unmapped（只有项目名）', async (t) => {
  const fx = await layout(t, { scan: { linearWorkspace: 'w-c' } })
  const stray = await makeDir(t, 'review-stray-')
  fx.port.result = ok([
    issue(1, { projectName: null, projectPath: null }),
    issue(2, { projectName: 'alpha-proj', projectPath: null }),
    issue(3, { projectName: 'gamma-proj', projectPath: stray }),
    issue(4, { projectName: 'alpha-proj', projectPath: null }),
    issue(5, { projectPath: fx.dirs.b }),
  ])
  await fx.scan()
  assert.deepEqual(await where(fx), { a: [], b: ['A4A-5'], c: ['A4A-1', 'A4A-2', 'A4A-3', 'A4A-4'] })
  const reasons = {}
  for (const review of await reviews(fx, 'w-c')) reasons[review.title.replace(/^Human Review：/, '').split(' ')[0]] = (await detailOf(fx, 'w-c', review.id)).rounds[0].origin.reason
  assert.match(reasons['A4A-1'], /没有所属项目，登记在默认工作区「c」/)
  assert.match(reasons['A4A-2'], /项目「alpha-proj」没有配置本机目录，登记在默认工作区「c」/)
  assert.match(reasons['A4A-3'], /项目「gamma-proj」的本机目录没有登记为工作区，登记在默认工作区「c」/)
  for (const reason of Object.values(reasons)) assert.equal(reason.includes(stray), false)
  const linear = (await state(fx)).sources.linear
  assert.deepEqual([linear.mapped, linear.fallback, linear.unmapped], [1, 4, ['alpha-proj', 'gamma-proj']])
  assert.equal(JSON.stringify(linear).includes(stray), false)
  // 没配置 linearWorkspace → 第一个工作区
  const first = await layout(t)
  first.port.result = ok([issue(6, { projectPath: null })])
  await first.scan()
  assert.deepEqual(await where(first), { a: ['A4A-6'], b: [], c: [] })
  // 配置了不存在的 linearWorkspace → 也是第一个
  const bad = await layout(t, { scan: { linearWorkspace: 'gone' } })
  bad.port.result = ok([issue(7, { projectPath: null })])
  await bad.scan()
  assert.deepEqual(await where(bad), { a: ['A4A-7'], b: [], c: [] })
})

test('unmapped 去重并限长限数；项目名清洗', async (t) => {
  const fx = await layout(t)
  fx.port.result = ok([...Array.from({ length: 14 }, (_v, i) => issue(100 + i, { projectName: 'p' + i + '\u0007', projectPath: null })), issue(200, { projectName: 'p0', projectPath: null })])
  await fx.scan()
  const { unmapped, fallback } = (await state(fx)).sources.linear
  assert.equal(fallback, 15)
  assert.equal(unmapped.length, 10)
  assert.equal(new Set(unmapped).size, 10)
  assert.ok(unmapped.every((name) => !/[\u0000-\u001f]/.test(name)))
})

test('symlink 与末尾斜杠：工作区经符号链接登记、projectPath 带斜杠 / 多余的 ./ 仍能匹配', async (t) => {
  const base = await makeDir(t, 'review-link-')
  const real = join(base, 'real')
  const link = join(base, 'link')
  await mkdir(real)
  await symlink(real, link)
  const other = join(base, 'other')
  await mkdir(other)
  const port = linearPort(ok([]))
  // 工作区 w-first 是别的目录，w-link 经符号链接登记；projectPath 写真实路径、带斜杠
  const fx = await makeFixture(t, { workspaces: [ws('w-first', other, 'first'), ws('w-link', link, 'link')], scanOptions: { linear: port.get } })
  port.result = ok([issue(1, { projectPath: real + '/' }), issue(2, { projectPath: link + '/./' }), issue(3, { projectPath: join(real, '..', 'real') })])
  await fx.board.scanner.scanNow()
  assert.deepEqual((await reviews(fx, 'w-link')).length, 3)
  assert.equal((await reviews(fx, 'w-first')).length, 0)
  // 单元：realpath 失败（目录不存在）时退回字符串规范化，斜杠与 .. 被折叠
  const missing = join(base, 'no', 'such')
  assert.equal(await normalizePath(missing + '/'), missing)
  assert.equal(await normalizePath(join(missing, '..', 'such')), missing)
  const found = await matchWorkspace(missing + '/', [{ id: 'x', path: join(missing, '.') }])
  assert.equal(found?.id, 'x')
  // realpath 抛错时也不抛
  assert.equal((await matchWorkspace(real, [{ id: 'y', path: real }], { realpathFn: async () => { throw new Error('EACCES') } }))?.id, 'y')
})

test('pathOf：只收绝对路径字符串；其它（相对、空、非字符串、含控制字符、过长）当作没有', () => {
  assert.equal(pathOf('/Users/x/Project/workbench'), '/Users/x/Project/workbench')
  for (const value of ['relative/dir', '', null, undefined, 42, {}, '/a\nb', '/' + 'x'.repeat(1100)]) assert.equal(pathOf(value), null)
})

test('projectPath 不出现在审核单、state.json、getScan 返回里；inspectLinear 的对象带它，登记前去掉', async (t) => {
  const fx = await layout(t)
  fx.port.result = ok([issue(1, { projectPath: fx.dirs.b })])
  const inspected = await inspectLinear(fx.port.get)
  assert.equal(inspected.objects[0].projectPath, fx.dirs.b)
  assert.equal(inspected.objects[0].projectName, 'workbench')
  assert.equal('reason' in inspected.objects[0], false, 'reason 在归属之后才写')
  const finished = finishLinearObject(inspected.objects[0], { workspace: { id: 'w-b', title: 'b' }, scannedAt: 0, via: 'project' })
  assert.equal('projectPath' in finished || 'projectName' in finished, false)
  await fx.scan()
  const row = (await reviews(fx, 'w-b'))[0]
  const review = await detailOf(fx, 'w-b', row.id)
  const everything = JSON.stringify([row, review, await fx.board.scanStatus(OWNER), await state(fx), await fx.board.list(OWNER, { workspaceId: 'w-b' })])
  assert.equal(everything.includes(fx.dirs.base), false, '任何输出都不含目录路径')
  assert.equal(everything.includes('projectPath'), false)
  // 磁盘上的审核单文件也不含路径
  const { readdir } = await import('node:fs/promises')
  const dump = async (dir) => {
    let text = ''
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      text += entry.isDirectory() ? await dump(full) : await readFile(full, 'utf8')
    }
    return text
  }
  assert.equal((await dump(fx.root)).includes(fx.dirs.base), false)
})

test('映射变化：同 key 的待审单已在别的工作区时不重复创建、也不搬动；新 key 按新映射登记', async (t) => {
  const fx = await layout(t)
  fx.port.result = ok([issue(1, { projectName: 'workbench', projectPath: null })])
  await fx.scan()
  assert.deepEqual(await where(fx), { a: ['A4A-1'], b: [], c: [] }, '当时没有映射，退回第一个工作区')
  // 映射配好了：同 key 不重复创建、不搬动
  fx.port.result = ok([issue(1, { projectPath: fx.dirs.b })])
  await fx.scan()
  await fx.scan()
  assert.deepEqual(await where(fx), { a: ['A4A-1'], b: [], c: [] })
  assert.equal((await reviews(fx, 'w-a'))[0].status, 'pending', '没有被撤销')
  // issue 再次更新 → 新 key：同一个 issue 只有一张申请，在原来登记的工作区 a 上改版本，不搬到 b、也不另建
  fx.port.result = ok([issue(1, { projectPath: fx.dirs.b, updatedAt: '2026-11-21T01:00:00.000Z' })])
  await fx.scan()
  assert.deepEqual(await where(fx), { a: ['A4A-1'], b: [], c: [] })
  assert.deepEqual((await reviews(fx, 'w-a')).map((r) => r.status), ['pending'])
  assert.deepEqual(await reviews(fx, 'w-b'), [])
  // issue 移出 Human Review：撤销
  fx.port.result = ok([])
  await fx.scan()
  assert.deepEqual((await reviews(fx, 'w-a')).map((r) => r.status), ['withdrawn'])
})

test('服务没给 projectPath（旧版 linear-agent）：与原来一样，登记在默认工作区且不报错', async (t) => {
  const fx = await layout(t)
  const { projectPath: _omit, ...legacy } = issue(1)
  fx.port.result = ok([legacy])
  await fx.scan()
  assert.deepEqual(await where(fx), { a: ['A4A-1'], b: [], c: [] })
  assert.equal((await state(fx)).sources.linear.fallback, 1)
})
