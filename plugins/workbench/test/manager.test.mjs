import { FULL_REPO } from './full-repo.mjs'
// 管理器：临时 DSH_HOME 的 profile + 本仓库的真实插件目录（只读）；宿主 pluginManager 用磁盘模拟，pnpm 用假脚本。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createHandler, createManager, statusForTool } from '../index.js'
import { discoverPlugins } from '../lib/catalog.js'
import { describeHostError, KEEP_BACKUPS, WorkbenchManager } from '../lib/manager.js'
import { calls, fakePluginManager, makeHome, readPkg, writePkg } from './helpers.mjs'

import { processPatches as maintainedPatches } from '../../workbench-patches/maintenance/apply.mjs'

test('runtime patch status binds maintained module directly, not the legacy cached shim', () => {
  const source = fs.readFileSync(new URL('../lib/manager.js', import.meta.url), 'utf8')
  assert.ok(source.includes("from './maintenance.js'"))
  assert.ok(!source.includes("from '../../patches/apply.mjs'"))
  const manager = new WorkbenchManager({ dataDir: '/unused' })
  const options = { roots: [], mode: 'check' }
  assert.deepEqual(manager.patches(options), maintainedPatches(options))
})

const catalog = discoverPlugins()
const byId = (id) => catalog.find((p) => p.id === id)
const defaults = catalog.filter((p) => !p.optional && !p.self)
const SELF = '@dsh-local/workbench'

function setup(t, opts = {}) {
  const h = makeHome()
  t.after(() => fs.rmSync(h.home, { recursive: true, force: true }))
  // 引导脚本已装好 Workbench 自己
  const pkg = readPkg(h.dir)
  pkg.dependencies[SELF] = 'link:' + byId('workbench').dir
  pkg.dsh.profile.bundles.push(SELF)
  writePkg(h.dir, pkg)
  fs.mkdirSync(join(h.dir, 'node_modules', '@dsh-local'), { recursive: true })
  fs.symlinkSync(byId('workbench').dir, join(h.dir, 'node_modules', '@dsh-local', 'workbench'))
  const svc = opts.noService ? undefined : fakePluginManager(h.dir, opts)
  const patchCalls = []
  const m = new WorkbenchManager({
    profileDir: h.dir,
    profileName: 'desktop',
    dataDir: join(h.home, 'workbench'),
    pluginManager: () => svc,
    pnpm: () => ({ command: process.execPath, prefix: [h.fake], env: { FAKE_PNPM_LOG: h.log }, source: 'test', display: 'fake' }),
    hmr: () => true,
    sleep: async () => {},
    reloadWaitMs: 0,
    patches: opts.patches || ((args) => { patchCalls.push(args.mode); return [{ pkg: 'dsh-ssh-ops', version: '0.4.10', state: args.mode === 'apply' ? 'done' : 'pending' }] }),
    logger: { warn() {} },
  })
  return { h, m, svc, patchCalls }
}
const row = (m, id) => m.status().plugins.find((p) => p.id === id)

test('状态：未装、自身、可选、计数', FULL_REPO, (t) => {
  const { m } = setup(t)
  const s = m.status()
  assert.equal(s.mode, 'manager')
  assert.equal(s.hmr, true)
  assert.equal(s.plugins.length, catalog.length)
  assert.equal(row(m, 'workbench').state, 'installed')
  assert.deepEqual(row(m, 'workbench').actions, [])
  assert.equal(row(m, 'config-board').state, 'missing')
  assert.deepEqual(row(m, 'config-board').actions, ['install'])
  assert.equal(row(m, 'config-board').repoVersion, byId('config-board').version)
  assert.equal(s.counts.installable, defaults.length)
  assert.equal(s.counts.updatable, 0)
  assert.equal(s.patches[0].state, 'pending')
})

test('全部安装：只装默认插件，经宿主服务，先备份，应用补丁，记录结果；重复运行无改动', async (t) => {
  const { h, m, svc, patchCalls } = setup(t)
  const original = fs.readFileSync(join(h.dir, 'package.json'), 'utf8')
  const r = await m.run('installAll')
  assert.equal(r.ok, true, JSON.stringify(r.items))
  assert.deepEqual(svc.log.map((x) => x[0]), defaults.map(() => 'install'))
  for (const p of defaults) assert.equal(row(m, p.id).state, 'installed', p.id)
  assert.equal(row(m, 'workbench-patches').state, 'missing')
  assert.ok(patchCalls.includes('apply'))
  assert.ok(r.items.some((i) => i.action === 'patch' && i.message === 'done'))
  assert.equal(r.restart, true)
  const backups = m.listBackups()
  assert.equal(backups.length, 1)
  assert.equal(backups[0].op, 'installAll')
  assert.equal(fs.readFileSync(join(h.home, 'workbench', 'backups', backups[0].id, 'package.json'), 'utf8'), original)
  assert.equal(fs.statSync(join(h.home, 'workbench', 'backups', backups[0].id, 'package.json')).mode & 0o777, 0o600)
  assert.equal(m.status().last.op, 'installAll')
  assert.equal(m.status().counts.installable, 0)
  const again = await m.run('installAll', {})
  assert.equal(again.items.filter((i) => i.action !== 'patch').length, 0)
  assert.equal(m.listBackups().length, 1, '没有改动时不备份')
})

test('禁用、启用、重新加载、卸载、自身与非本仓库链接', FULL_REPO, async (t) => {
  const { h, m, svc } = setup(t)
  await m.run('install', { id: 'config-board' })
  await m.run('disable', { id: 'config-board' })
  assert.equal(row(m, 'config-board').state, 'disabled')
  assert.deepEqual(row(m, 'config-board').actions, ['enable', 'uninstall'])
  await m.run('enable', { id: 'config-board' })
  assert.equal(row(m, 'config-board').state, 'installed')
  svc.log.length = 0
  await m.run('reload', { id: 'config-board' })
  assert.deepEqual(svc.log, [['disable', '@dsh-local/config-board'], ['enable', '@dsh-local/config-board']])
  await m.run('uninstall', { id: 'config-board' })
  assert.equal(row(m, 'config-board').state, 'missing')
  assert.equal(readPkg(h.dir).dependencies['@dsh-local/config-board'], undefined)
  assert.equal(m.start('uninstall', { id: 'workbench' }).error.code, 'self')
  assert.equal(m.start('install', { id: 'nope' }).error.code, 'unknown-plugin')
  assert.equal(m.start('rm -rf', {}).error.code, 'invalid-op')
  const pkg = readPkg(h.dir)
  pkg.dependencies['@dsh-local/experiment-board'] = 'link:/elsewhere/experiment-board'
  pkg.dsh.profile.bundles.push('@dsh-local/experiment-board')
  writePkg(h.dir, pkg)
  const elsewhere = row(m, 'experiment-board')
  assert.equal(elsewhere.state, 'outdated')
  assert.deepEqual(elsewhere.reasons, ['elsewhere'])
  assert.equal(elsewhere.linkedTo, 'link:/elsewhere/experiment-board')
  assert.ok(!elsewhere.actions.includes('uninstall'), '不卸载非本仓库的链接')
  const r = await m.run('uninstall', { id: 'experiment-board' })
  assert.equal(r.ok, false)
  assert.match(r.items[0].message, /不是本仓库的链接/)
})

test('需要更新：链接到别处、文件变化；全部更新重新链接与重新加载', FULL_REPO, async (t) => {
  const { h, m, svc } = setup(t)
  await m.run('install', { id: 'workflow' })
  const pkg = readPkg(h.dir)
  pkg.dependencies['@dsh-local/connector'] = 'link:/elsewhere/connector'
  pkg.dsh.profile.bundles.push('@dsh-local/connector')
  writePkg(h.dir, pkg)
  assert.equal(row(m, 'workflow').state, 'installed')
  // 文件在加载之后变化
  m.baseline.set('@dsh-local/workflow', 'old')
  assert.deepEqual(row(m, 'workflow').reasons, ['changed'])
  assert.equal(m.status().counts.updatable, 2)
  svc.log.length = 0
  const r = await m.run('updateAll')
  assert.equal(r.ok, true, JSON.stringify(r.items))
  assert.deepEqual(svc.log.filter((x) => x[1].includes('connector')), [['remove', '@dsh-local/connector'], ['install', 'link:' + byId('connector').dir]])
  assert.deepEqual(svc.log.filter((x) => x[1].includes('workflow')), [['disable', '@dsh-local/workflow'], ['enable', '@dsh-local/workflow']])
  assert.equal(row(m, 'connector').state, 'installed')
  assert.equal(row(m, 'workflow').state, 'installed')
  assert.equal(m.status().counts.updatable, 0)
})

test('宿主拒绝时记录原因，其余插件继续', async (t) => {
  const { m } = setup(t, { failInstall: { code: 'incompatible-version' } })
  const r = await m.run('installAll')
  assert.equal(r.ok, false)
  assert.equal(r.items.filter((i) => !i.ok).length, defaults.length)
  assert.match(r.items[0].message, /不兼容（incompatible-version）/)
  assert.equal(m.status().last.ok, false)
  assert.equal(describeHostError({ message: 'boom' }), 'boom')
})

test('宿主服务不可用时直接运行 pnpm（假 pnpm）', async (t) => {
  const { h, m } = setup(t, { noService: true })
  assert.equal(m.status().mode, 'pnpm')
  const r = await m.run('install', { id: 'workbench-skills' })
  assert.equal(r.ok, true, JSON.stringify(r.items))
  assert.deepEqual(calls(h.log), [['add', 'link:' + byId('workbench-skills').dir]])
  assert.equal(row(m, 'workbench-skills').state, 'installed')
  const before = readPkg(h.dir).dsh.profile.bundles
  await m.run('reload', { id: 'workbench-skills' })
  assert.deepEqual(readPkg(h.dir).dsh.profile.bundles, before)
  await m.run('uninstall', { id: 'workbench-skills' })
  assert.deepEqual(calls(h.log).at(-1), ['remove', '@dsh-local/workbench-skills'])
  assert.equal(row(m, 'workbench-skills').state, 'missing')
})

test('还原：回到备份时的 package.json，并运行 pnpm install 重建链接；还原前也备份', async (t) => {
  const { h, m } = setup(t)
  const original = fs.readFileSync(join(h.dir, 'package.json'), 'utf8')
  await m.run('install', { id: 'linear-agent' })
  const backup = m.listBackups()[0]
  assert.notEqual(fs.readFileSync(join(h.dir, 'package.json'), 'utf8'), original)
  const r = await m.run('restore', { backupId: backup.id })
  assert.equal(r.ok, true, JSON.stringify(r.items))
  assert.equal(fs.readFileSync(join(h.dir, 'package.json'), 'utf8'), original)
  assert.deepEqual(calls(h.log).at(-1), ['install'])
  assert.equal(m.listBackups()[0].op, 'restore')
  assert.equal(m.start('restore', { backupId: 'nope' }).error.code, 'no-backup')
})

test('备份最多保留 ' + KEEP_BACKUPS + ' 份', async (t) => {
  const { m } = setup(t)
  let n = 0
  m.now = () => new Date(2026, 0, 1, 0, 0, n++)
  for (let i = 0; i < KEEP_BACKUPS + 3; i++) m.backup('install', 'x')
  assert.equal(m.listBackups().length, KEEP_BACKUPS)
})

test('后台执行：忙时拒绝，结束后可读到结果；补丁版本不符只报告不改文件（真实 processPatches）', async (t) => {
  const { h } = setup(t)
  const reviewer = join(h.dir, 'node_modules', 'dsh-ssh-ops')
  fs.mkdirSync(join(reviewer, 'lib'), { recursive: true })
  fs.writeFileSync(join(reviewer, 'package.json'), JSON.stringify({ name: 'dsh-ssh-ops', version: '0.4.0' }))
  fs.writeFileSync(join(reviewer, 'lib', 'client.js'), '// 原文件\n')
  const m = new WorkbenchManager({ profileDir: h.dir, profileName: 'desktop', dataDir: join(h.home, 'workbench'), pluginManager: () => fakePluginManager(h.dir), logger: { warn() {} } })
  const patches = m.status().patches
  assert.equal(patches.find((p) => p.pkg === 'dsh-ssh-ops').state, 'version-mismatch')
  assert.equal(patches.find((p) => p.pkg === '@etony668/dsh-task-board').state, 'not-installed')
  const started = m.start('applyPatches')
  assert.equal(started.ok, true)
  assert.equal(m.start('applyPatches').error.code, 'busy')
  while (m.busy) await new Promise((r) => setTimeout(r, 10))
  assert.equal(m.status().last.op, 'applyPatches')
  assert.equal(fs.readFileSync(join(reviewer, 'lib', 'client.js'), 'utf8'), '// 原文件\n')
})

test('Host 组装：profileContext、路由处理、只读工具视图；没有 profile 时报告', FULL_REPO, async (t) => {
  const { h } = setup(t)
  const ctx = { get: (name) => ({ profileContext: { dir: h.dir, name: 'desktop' }, pluginManager: fakePluginManager(h.dir) })[name] }
  const m = createManager(ctx, { logger: { warn() {} } })
  assert.equal(m.dataDir, join(h.home, 'workbench'))
  const handle = createHandler(m)
  const state = await handle({ op: 'state' })
  assert.equal(state.ok, true)
  assert.equal(state.profile.name, 'desktop')
  const tool = statusForTool(state)
  assert.equal(tool.plugins.find((p) => p.id === 'config-board').state, 'missing')
  assert.match(tool.note, /本工具只读/)
  assert.equal((await handle({ op: 'nope' })).error.code, 'invalid-op')
  for (const op of ['applyPatches', 'installAll', 'updateAll', 'restore', 'enable']) assert.equal((await handle({ op })).error.code, 'read-only')
  const none = createManager({ get: () => undefined }, { dataDir: join(h.home, 'wb2') }).status()
  assert.equal(none.mode, 'unavailable')
  assert.equal(none.error.code, 'no-profile')
})
