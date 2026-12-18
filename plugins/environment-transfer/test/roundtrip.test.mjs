import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { applyPlan } from '../lib/apply.js'
import { exportPackage } from '../lib/exporter.js'
import { buildInventory, dataGroups } from '../lib/inventory.js'
import { defaultOptions, normalizeOptions, planMigration, planRollback } from '../lib/plan.js'
import { stagePackage } from '../lib/stage.js'
import { exists, makeMachine, read, tmpdir, write } from './helpers.mjs'

const fullSelection = { profile: true, localPlugins: true, data: ['dsh/review', 'dsh/storages/ssh_ops_settings.json', 'home/.workbench'], workspaces: { ws1: { files: true, sessions: true } }, unassignedSessions: true }

test('清单：排除秘密、缓存、日志，列出本地插件分组与工作区', async () => {
  const src = await makeMachine(await tmpdir())
  const inv = await buildInventory(src.env)
  assert.equal(inv.profile.available, true)
  assert.equal(inv.profile.localGroups.length, 1)
  assert.deepEqual(inv.profile.localGroups[0].plugins.map((p) => p.name).sort(), ['@x/alpha', '@x/beta'])
  assert.ok(!inv.profile.files.some((f) => f.rel.includes('node_modules') || f.rel.includes('.bak') || f.rel.includes('secret')))
  const ids = inv.data.map((g) => g.id)
  assert.ok(ids.includes('dsh/review'))
  assert.ok(ids.includes('home/.workbench'))
  assert.ok(!ids.some((id) => /cache|session_projcache|credentials|profiles|sessions|attachments/.test(id)))
  assert.ok(inv.excluded.some((e) => e.path === '~/.dsh/.credentials.yaml' && e.reason === 'secret'))
  const ws = inv.workspaces.find((w) => w.id === 'ws1')
  assert.equal(ws.sessions, 1)
  assert.deepEqual(ws.excludedSecrets, ['.env'])
  assert.equal(inv.sessions.unassigned, 1)
})

test('导出 → 另一台机器导入 → 回滚', async () => {
  const src = await makeMachine(await tmpdir('et-src-'))
  const out = path.join(await tmpdir('et-out-'), 'pkg.tar.gz')
  const exported = await exportPackage(src.env, fullSelection, { file: out })
  const m = exported.manifest
  assert.ok(m.profile.files.includes('package.json'))
  assert.ok(!m.profile.files.some((f) => f.includes('node_modules')))
  assert.equal(m.localPlugins.groups[0].plugins.length, 2)
  assert.ok(!Object.keys(m.files).some((f) => f.includes('node_modules') || f.endsWith('.env') || f.endsWith('.log') || f.includes('credentials')))
  assert.equal(m.sessions.items.length, 2)
  assert.equal(m.attachments.items.length, 1)
  assert.equal(m.files['local-plugins/g1/alpha/run.sh'].exec, true)

  // 目标机：不同的 HOME，已有 profile 与一个会被覆盖的数据文件
  const dst = await makeMachine(await tmpdir('et-dst-'), { withContent: false })
  await write(path.join(dst.dshHome, 'storages', 'ssh_ops_settings.json'), '{"old":true}')
  const stage = await stagePackage(out, { workDir: dst.roots.workDir })
  const defaults = await defaultOptions(stage.manifest, dst.roots)
  assert.equal(defaults.localPluginTargets.g1.mode, 'unpack')
  assert.equal(defaults.localPluginTargets.g1.dir, path.join(dst.dshHome, 'local-plugins', 'plugins'))
  assert.equal(defaults.workspaceTargets.ws1, path.join(dst.home, 'Projects', 'site'))
  const options = normalizeOptions({ installDependencies: false }, defaults)
  const plan = await planMigration(stage, dst.env, options)
  assert.deepEqual(plan.blockers, [])
  assert.equal(plan.summary.registryMode, 'storage')
  assert.ok(plan.summary.totals.overwrite >= 2) // ssh_ops_settings.json、profile 文件
  const result = await applyPlan(stage, plan, dst.env)
  assert.equal(result.failed, null, JSON.stringify(result.failed))
  assert.equal(result.ok, true)

  // 本地插件解包并保留相对结构与可执行位，profile 依赖改写
  const unpack = path.join(dst.dshHome, 'local-plugins', 'plugins')
  assert.equal(await read(path.join(unpack, 'beta', 'bootstrap.mjs')), "import '../alpha/index.js'\n")
  assert.ok(!exists(path.join(unpack, 'alpha', 'node_modules')))
  assert.ok(fs.statSync(path.join(unpack, 'alpha', 'run.sh')).mode & 0o100)
  const pkg = JSON.parse(await read(path.join(dst.profileDir, 'package.json')))
  assert.equal(pkg.dependencies['@x/alpha'], 'link:' + path.join(unpack, 'alpha'))
  assert.equal(pkg.dependencies['@x/beta'], 'link:' + path.join(unpack, 'beta'))
  assert.equal(pkg.dependencies.reg, '^1.2.3')
  assert.deepEqual(pkg.dsh.profile.bundles, ['@deepseek-ai/dsh-base', '@x/beta'])
  // 仓库根不是本地插件分组根，按主目录映射
  assert.equal(await read(path.join(dst.profileDir, 'cordis.patch.yml')), '- id: x\n  config:\n    dir: ' + path.join(dst.home, 'Projects', 'wb') + '\n')
  assert.ok(!exists(path.join(dst.profileDir, 'dsh-redline', 'instance.secret')))

  // 插件数据：路径改写；秘密与缓存未导入
  const review = JSON.parse(await read(path.join(dst.dshHome, 'review', 'ws1', 'r1.json')))
  assert.equal(review.cwd, path.join(dst.home, 'Projects', 'site'))
  assert.ok(!exists(path.join(dst.dshHome, '.credentials.yaml')))
  assert.ok(!exists(path.join(dst.dshHome, 'review', 'app.log')))
  assert.equal(await read(path.join(dst.dshHome, 'storages', 'ssh_ops_settings.json')), '{"a":1}')
  assert.equal(await read(path.join(dst.home, '.workbench', 'config-board', 'workspaces', 'ws1', 'config.json')), '{"k":"v"}')

  // 工作区文件与登记（保留原 ID）
  const site = path.join(dst.home, 'Projects', 'site')
  assert.equal(await read(path.join(site, 'index.html')), '<h1>site</h1>')
  assert.ok(!exists(path.join(site, '.env')))
  const storage = JSON.parse(await read(path.join(dst.dshHome, 'storages', 'workspace.json')))
  assert.equal(storage.tables.workspaces.ws1.path, site)
  assert.deepEqual(storage.tables.workspaces.ws1.sessionIds, ['s1'])
  assert.ok(storage.global.workspaceIds.includes('ws1'))
  assert.deepEqual(storage.global.pinnedSessionIds, ['s1'])

  // 对话：cwd 映射，事件不改写；附件对象复制
  const s1 = dst.persistence.sessions.get('s1')
  assert.equal(s1.header.cwd, site)
  assert.deepEqual(s1.events, src.persistence.sessions.get('s1').events)
  assert.equal(dst.persistence.sessions.get('s2').header.cwd, '/elsewhere')
  assert.ok(exists(path.join(dst.dshHome, 'attachments', 'v1', 'objects', src.digest.slice(0, 2), src.digest)))

  // 再导入一次：全部相同或已存在，不重复写
  const stage2 = await stagePackage(out, { workDir: dst.roots.workDir })
  const plan2 = await planMigration(stage2, dst.env, normalizeOptions({ installDependencies: false }, await defaultOptions(stage2.manifest, dst.roots)))
  assert.deepEqual(plan2.blockers, [])
  assert.deepEqual(plan2.ops.filter((o) => o.action === 'create').map((o) => o.dest), [])
  assert.equal(plan2.summary.totals.overwrite, 0)
  assert.equal(plan2.summary.categories.sessions.existing, 2)
  assert.equal(plan2.summary.categories.localPlugins[0].same > 0, true)

  // 回滚包恢复被覆盖的文件
  assert.ok(result.rollback.files >= 2)
  const rb = await stagePackage(result.rollback.file, { workDir: dst.roots.workDir })
  assert.equal(rb.manifest.kind, 'rollback')
  const rbPlan = await planRollback(rb, dst.env)
  assert.deepEqual(rbPlan.blockers, [])
  const rbResult = await applyPlan(rb, rbPlan, dst.env)
  assert.equal(rbResult.failed, null)
  assert.equal(await read(path.join(dst.dshHome, 'storages', 'ssh_ops_settings.json')), '{"old":true}')
  const restored = JSON.parse(await read(path.join(dst.profileDir, 'package.json')))
  assert.deepEqual(Object.keys(restored.dependencies), ['other'])
  const restoredStorage = JSON.parse(await read(path.join(dst.dshHome, 'storages', 'workspace.json')))
  assert.deepEqual(restoredStorage.tables.workspaces, {})
})

test('导入预览：解包目录已有不同文件时阻断；工作区文件默认不覆盖', async () => {
  const src = await makeMachine(await tmpdir('et-src-'))
  const out = path.join(await tmpdir('et-out-'), 'pkg.tar.gz')
  await exportPackage(src.env, fullSelection, { file: out })
  const dst = await makeMachine(await tmpdir('et-dst-'), { withContent: false })
  const stage = await stagePackage(out, { workDir: dst.roots.workDir })
  const defaults = await defaultOptions(stage.manifest, dst.roots)
  const target = path.join(dst.home, 'mine')
  await write(path.join(target, 'alpha', 'index.js'), 'different')
  await write(path.join(dst.home, 'Projects', 'site', 'index.html'), 'local edit')
  const plan = await planMigration(stage, dst.env, normalizeOptions({ installDependencies: false, localPluginTargets: { g1: { mode: 'unpack', dir: target } } }, defaults))
  assert.equal(plan.blockers.length, 1)
  assert.match(plan.blockers[0], /有 1 个文件与迁移包不同/)
  const ws = plan.summary.categories.workspaces[0]
  assert.equal(ws.files.keep, 1)
  // 使用已有源码：目录内包名一致才允许
  const plan2 = await planMigration(stage, dst.env, normalizeOptions({ installDependencies: false, localPluginTargets: { g1: { mode: 'existing', dir: target } } }, defaults))
  assert.match(plan2.blockers.join('\n'), /找不到对应的插件包/)
  await write(path.join(target, 'alpha', 'package.json'), JSON.stringify({ name: '@x/alpha' }))
  await write(path.join(target, 'beta', 'package.json'), JSON.stringify({ name: '@x/beta' }))
  const plan3 = await planMigration(stage, dst.env, normalizeOptions({ installDependencies: false, localPluginTargets: { g1: { mode: 'existing', dir: target } } }, defaults))
  assert.deepEqual(plan3.blockers, [])
  await applyPlan(stage, plan3, dst.env)
  const pkg = JSON.parse(await read(path.join(dst.profileDir, 'package.json')))
  assert.equal(pkg.dependencies['@x/alpha'], 'link:' + path.join(target, 'alpha'))
  assert.equal(await read(path.join(target, 'alpha', 'index.js')), 'different')
  assert.equal(await read(path.join(dst.home, 'Projects', 'site', 'index.html')), 'local edit')
})

test('清单：读不了的 dsh 目录列为「无法读取」而不是当成空目录；目录不存在则不算', async () => {
  const src = await makeMachine(await tmpdir())
  const real = fs.promises.readdir
  const denied = path.join(src.dshHome, 'storages')
  fs.promises.readdir = async (dir, ...rest) => { if (dir === denied) throw Object.assign(new Error('denied'), { code: 'EACCES' }); return real(dir, ...rest) }
  try {
    const { excluded } = await dataGroups({ dshHome: src.dshHome, home: src.home }, { withFiles: false })
    assert.ok(excluded.some((e) => e.path === '~/.dsh/storages' && e.reason === 'unreadable'))
  } finally {
    fs.promises.readdir = real
  }
  const missing = await dataGroups({ dshHome: path.join(src.dshHome, 'nope'), home: src.home }, { withFiles: false })
  assert.ok(!missing.excluded.some((e) => e.reason === 'unreadable'))
})
