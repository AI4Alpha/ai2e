import { FULL_REPO } from './full-repo.mjs'
// All installation writes are isolated in temporary DSH_HOME profiles.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { run, parseArgs, SELF } from '../bootstrap.mjs'
import { buildComponents, componentRows } from '../lib/components.js'
import { discoverPlugins } from '../lib/catalog.js'
import { compositionPlan, migratedPatch, misplacedTargets, selfIndex } from '../lib/composition.js'
import { readProfile, findPnpm } from '../lib/profile.js'
import { makeHome, readPkg, writePkg, snapshot, calls } from './helpers.mjs'
const plugins = discoverPlugins().filter((p) => p.inCatalog)
const byId = (id) => plugins.find((p) => p.id === id)
function setup(t) {
  const h = makeHome()
  t.after(() => fs.rmSync(h.home, { recursive: true, force: true }))
  return h
}
async function cli(h, args = [], opts = {}) {
  const lines = []
  const code = await run(['--dsh-home', h.home, '--pnpm', h.fake, '--skip-default-third-party', ...args], { env: { ...process.env, FAKE_PNPM_LOG: h.log, ...opts.env }, out: (s) => lines.push(s), err: (s) => lines.push(s), ...opts })
  return { code, text: lines.join('\n') }
}
function selected(h, ids, disabled = []) {
  const p = readPkg(h.dir)
  for (const id of [...ids, ...disabled]) p.dependencies[byId(id).name] = 'link:' + byId(id).dir
  p.dsh.profile.bundles.push(...ids.map((id) => byId(id).name))
  writePkg(h.dir, p)
}
test('arguments and dry run have zero side effects', FULL_REPO, async (t) => {
  assert.equal(parseArgs([]).profile, 'desktop')
  assert.throws(() => parseArgs(['--profile', '../x']))
  assert.throws(() => parseArgs(['--uninstall', '--reload', 'x']))
  const h = setup(t), before = snapshot(h.dir)
  const r = await cli(h, ['--dry-run'])
  assert.equal(r.code, 0, r.text)
  assert.match(r.text, /20 行/)
  assert.deepEqual(snapshot(h.dir), before)
  assert.deepEqual(calls(h.log), [])
})
test('generated patch preserves original rows and config-board remote root; unique 20 native declarations', FULL_REPO, () => {
  const rows = plugins.flatMap(componentRows)
  assert.equal(plugins.some((p) => p.name === '@dsh-local/polybot'), false, 'retired plugin is not installable through the catalog')
  assert.equal(rows.some((r) => r.moduleName === '@dsh-local/polybot'), false)
  assert.equal(rows.length, 20)
  assert.equal(new Set(rows.map((r) => r.rowId)).size, 20)
  const generated = buildComponents()
  assert.equal(generated, fs.readFileSync(new URL('../components.patch.yml', import.meta.url), 'utf8'))
  for (const p of plugins.filter((p) => !p.self && !p.optional)) assert.ok(generated.includes(fs.readFileSync(join(p.dir, 'cordis.patch.yml'), 'utf8').trimEnd()))
  assert.match(generated, /- id: config-board-remote\n      name: '@dsh-local\/config-board\/remote'\n    - id: config-board/)
  assert.equal((generated.match(/disabled: true/g) || []).length, 1, 'only the optional workbench-patches row ships disabled')
  assert.equal(plugins.some(p => p.id === 'backup-sync'), false, 'retired backup component is not installable')
  assert.doesNotMatch(generated, /@dsh-local\/backup-sync/)
})
test('install repeat upgrade relink and reload preserve an existing user review skill byte-for-byte', async t => {
  const h = setup(t), dir = join(h.home, 'skills', 'review-policy'), file = join(dir, 'SKILL.md')
  fs.mkdirSync(dir, { recursive: true })
  const content = Buffer.from('---\nname: review-policy\ndescription: User rules\n---\n用户自行维护，不应覆盖。\n')
  fs.writeFileSync(file, content, { mode: 0o600 })
  const check = () => { assert.deepEqual(fs.readFileSync(file), content); assert.equal(fs.statSync(file).mode & 0o777, 0o600) }
  assert.equal((await cli(h)).code, 0); check()
  assert.equal((await cli(h)).code, 0); check()
  const pkg = readPkg(h.dir); pkg.dependencies[byId('review').name] = '0.0.0'; writePkg(h.dir, pkg)
  const upgraded = await cli(h); assert.equal(upgraded.code, 0, upgraded.text); check()
  const reloaded = await cli(h, ['--reload', 'review', '--reload-wait', '0']); assert.equal(reloaded.code, 0, reloaded.text); check()
})

test('one-step clean install links ALL modules, selects only Workbench, repeat is byte-identical', async (t) => {
  const h = setup(t), before = fs.readFileSync(join(h.dir, 'package.json'), 'utf8')
  const r = await cli(h)
  assert.equal(r.code, 0, r.text)
  const p = readPkg(h.dir)
  assert.equal(Object.keys(p.dependencies).length, plugins.length)
  assert.deepEqual(p.dsh.profile.bundles, ['@deepseek-ai/dsh-base', SELF])
  assert.equal(p.dsh.profile.workbenchComposition, 1)
  for (const plugin of plugins) assert.equal(fs.realpathSync(join(h.dir, 'node_modules', plugin.name)), fs.realpathSync(plugin.dir))
  const backups = fs.readdirSync(h.dir).filter((n) => n.includes('.bak-'))
  assert.equal(backups.length, 1)
  assert.equal(fs.readFileSync(join(h.dir, backups[0]), 'utf8'), before)
  assert.equal(fs.statSync(join(h.dir, backups[0])).mode & 0o777, 0o600)
  const snap = snapshot(h.dir)
  assert.match((await cli(h)).text, /无改动/)
  assert.deepEqual(snapshot(h.dir), snap)
  assert.equal(calls(h.log).length, 1)
})
test('previous standalone organizer is replaced by the repository component without dual rows or layout loss', async (t) => {
  const h = setup(t)
  assert.equal((await cli(h)).code, 0)
  const plugin = byId('sidebar-organizer')
  const pkg = readPkg(h.dir)
  pkg.dependencies[plugin.name] = '0.11.2'
  pkg.dsh.profile.bundles.push(plugin.name)
  writePkg(h.dir, pkg)
  const installed = join(h.dir, 'node_modules', plugin.name)
  fs.unlinkSync(installed)
  fs.mkdirSync(installed, { recursive: true })
  fs.writeFileSync(join(installed, 'package.json'), JSON.stringify({ name: plugin.name, version: '0.11.2' }))
  const layout = join(h.dir, 'storages/dsh-sidebar-organizer/layout.json')
  fs.mkdirSync(join(h.dir, 'storages/dsh-sidebar-organizer'), { recursive: true })
  const preserved = JSON.stringify({ custom: ['existing-user-layout'] })
  fs.writeFileSync(layout, preserved)
  const override = '- id: sidebar-organizer\n  name: dsh-sidebar-organizer\n  disabled: true\n'
  fs.writeFileSync(join(h.dir, 'cordis.patch.yml'), override)
  const result = await cli(h)
  assert.equal(result.code, 0, result.text)
  assert.equal(fs.realpathSync(installed), fs.realpathSync(plugin.dir))
  assert.equal(readPkg(h.dir).dependencies[plugin.name], 'link:' + plugin.dir)
  assert.deepEqual(readPkg(h.dir).dsh.profile.bundles, ['@deepseek-ai/dsh-base', SELF])
  assert.equal(fs.readFileSync(layout, 'utf8'), preserved)
  assert.equal(fs.readFileSync(join(h.dir, 'cordis.patch.yml'), 'utf8'), override)
  const rows = plugins.flatMap(componentRows).filter(row => row.rowId === 'sidebar-organizer')
  assert.equal(rows.length, 1)
  const beforeRepeat = snapshot(h.dir)
  assert.equal((await cli(h)).code, 0)
  assert.deepEqual(snapshot(h.dir), beforeRepeat)
})

test('migration preserves optional enabled, disabled bundles ALL rows, overrides and literal JS unchanged', FULL_REPO, async (t) => {
  const h = setup(t)
  selected(h, ['workbench', 'workbench-patches'], ['config-board'])
  const patch = "# user override\n- id: config-board\n  config:\n    root: !!js 'doNotExecute()'\n- id: \\\"@local/ai2e-balance:main\\\"\n  disabled: true\n".replaceAll('\\\"', '"')
  fs.writeFileSync(join(h.dir, 'cordis.patch.yml'), patch)
  const plan = compositionPlan(readProfile(h.dir), plugins)
  assert.deepEqual(plan.after.map((r) => r.rowId).slice(0, 2), ['config-board-remote', 'config-board'])
  assert.equal(plan.before.length, 1)
  assert.equal((await cli(h)).code, 0)
  const result = fs.readFileSync(join(h.dir, 'cordis.patch.yml'), 'utf8')
  assert.ok(result.includes(patch))
  assert.ok(result.indexOf('disabled: false') < result.indexOf('# user override'))
  assert.ok(result.lastIndexOf('disabled: true') > result.indexOf(patch))
  assert.deepEqual(readPkg(h.dir).dsh.profile.bundles, ['@deepseek-ai/dsh-base', SELF])
  const snap = snapshot(h.dir)
  assert.equal((await cli(h)).code, 0)
  assert.deepEqual(snapshot(h.dir), snap)
})
test('unsafe YAML shapes fail closed before pnpm, no leaked content or writes', FULL_REPO, async (t) => {
  const h = setup(t)
  selected(h, [], ['config-board'])
  for (const text of ['{}', '[{"id":"private-test"}]', '---\n- id: x\n---\n- id: y', '&root\n- id: x', '%YAML 1.2\n- id: x']) {
    fs.writeFileSync(join(h.dir, 'cordis.patch.yml'), text)
    const before = snapshot(h.dir)
    const r = await cli(h)
    assert.equal(r.code, 1)
    assert.match(r.text, /安全拼接/)
    assert.ok(!r.text.includes(text))
    assert.deepEqual(snapshot(h.dir), before)
  }
  assert.deepEqual(calls(h.log), [])
})
test('pnpm failure restores profile bytes and no private process output escapes', async (t) => {
  const h = setup(t)
  fs.writeFileSync(join(h.dir, 'cordis.patch.yml'), '# original\n')
  const before = readPkg(h.dir)
  const r = await cli(h, [], { env: { FAKE_PNPM_FAIL: '1' } })
  assert.equal(r.code, 1)
  assert.ok(!r.text.includes('ERR_FAKE'))
  assert.deepEqual(readPkg(h.dir), before)
  assert.equal(fs.readFileSync(join(h.dir, 'cordis.patch.yml'), 'utf8'), '# original\n')
})
test('marker and reselected child bundle normalize without duplicate migration overrides', FULL_REPO, async (t) => {
  const h = setup(t)
  assert.equal((await cli(h)).code, 0)
  const p = readPkg(h.dir)
  p.dsh.profile.bundles.push(byId('config-board').name)
  writePkg(h.dir, p)
  assert.equal((await cli(h)).code, 0)
  assert.deepEqual(readPkg(h.dir).dsh.profile.bundles, ['@deepseek-ai/dsh-base', SELF])
  assert.equal(fs.existsSync(join(h.dir, 'cordis.patch.yml')), false)
})
test('reload child refreshes aggregate only and preserves component overrides', FULL_REPO, async (t) => {
  const h = setup(t)
  await cli(h)
  fs.writeFileSync(join(h.dir, 'cordis.patch.yml'), '- id: config-board\n  disabled: true\n')
  const patch = fs.readFileSync(join(h.dir, 'cordis.patch.yml'), 'utf8')
  const r = await cli(h, ['--reload', 'config-board', '--reload-wait', '0'], { sleep: async () => assert.ok(!readPkg(h.dir).dsh.profile.bundles.includes(SELF)) })
  assert.equal(r.code, 0, r.text)
  assert.deepEqual(readPkg(h.dir).dsh.profile.bundles, ['@deepseek-ai/dsh-base', SELF])
  assert.equal(fs.readFileSync(join(h.dir, 'cordis.patch.yml'), 'utf8'), patch)
})
test('uninstall stops aggregate, keeps child links/config/data/patches and unrelated bundles', async (t) => {
  const h = setup(t)
  await cli(h)
  const p = readPkg(h.dir); p.dsh.profile.bundles.push('@x/other'); writePkg(h.dir, p)
  fs.writeFileSync(join(h.dir, 'cordis.patch.yml'), '# preserved\n')
  const r = await cli(h, ['--uninstall'])
  assert.equal(r.code, 0, r.text)
  assert.deepEqual(readPkg(h.dir).dsh.profile.bundles, ['@deepseek-ai/dsh-base', '@x/other'])
  assert.equal(Object.keys(readPkg(h.dir).dependencies).length, plugins.length - 1)
  assert.equal(fs.readFileSync(join(h.dir, 'cordis.patch.yml'), 'utf8'), '# preserved\n')
  assert.ok(!r.text.includes('其他插件不动'))
})
test('empty sequence patches are safely replaced and never evaluated', () => {
  assert.equal(migratedPatch('[]\n', { before: [], after: [{ rowId: 'x', moduleName: 'm', disabled: true }] }), '- id: "x"\n  name: "m"\n  disabled: true\n')
  // A freshly created DSH profile: comment header above an empty flow list.
  const fresh = '# Your patch layer for this dsh profile\n# a top-level YAML array\n[]\n'
  assert.equal(migratedPatch(fresh, { before: [], after: [{ rowId: 'x', moduleName: 'm', disabled: true }] }), '# Your patch layer for this dsh profile\n# a top-level YAML array\n- id: "x"\n  name: "m"\n  disabled: true\n')
  assert.equal(migratedPatch(fresh, { before: [], after: [] }), fresh)
  assert.throws(() => migratedPatch('# c\n[a]\n', { before: [], after: [] }), /不是可安全拼接/)
})
const realPnpm = findPnpm({ env: { PATH: '' }, dshHome: '/nonexistent' })
test('real bundled pnpm: clean temporary DSH_HOME one-command install + repeat + uninstall', { skip: !realPnpm, timeout: 180000 }, async (t) => {
  const h = setup(t)
  const r = await cli(h, ['--pnpm', realPnpm.prefix[0]])
  assert.equal(r.code, 0, r.text)
  assert.ok(fs.existsSync(join(h.dir, 'pnpm-lock.yaml')))
  const snap = snapshot(h.dir)
  assert.equal((await cli(h, ['--pnpm', realPnpm.prefix[0]])).code, 0)
  assert.deepEqual(snapshot(h.dir), snap)
  assert.equal((await cli(h, ['--uninstall', '--pnpm', realPnpm.prefix[0]])).code, 0)
  assert.deepEqual(readPkg(h.dir).dsh.profile.bundles, ['@deepseek-ai/dsh-base'])
})

test('missing module verification fails before aggregate selection and restores newly-created links', async (t) => {
  const h = setup(t), before = readPkg(h.dir)
  const r = await cli(h, [], { runPnpm: async () => ({ ok: true }) })
  assert.equal(r.code, 1)
  assert.match(r.text, /链接核对失败/)
  assert.deepEqual(readPkg(h.dir), before)
  assert.equal(fs.existsSync(join(h.dir, 'cordis.patch.yml')), false)
})
test('failure between patch and manifest commit restores bytes and original symlinks, marker absent', FULL_REPO, async (t) => {
  const h = setup(t)
  selected(h, [], ['config-board'])
  const patch = '# keep private expression literal\n- id: config-board\n  config:\n    root: !!js secretSource()\n'
  fs.writeFileSync(join(h.dir, 'cordis.patch.yml'), patch)
  const before = readPkg(h.dir)
  const r = await cli(h, [], { writeManifest: () => { throw new Error('private-test') } })
  assert.equal(r.code, 1)
  assert.ok(!r.text.includes('private-test'))
  assert.equal(fs.readFileSync(join(h.dir, 'cordis.patch.yml'), 'utf8'), patch)
  assert.deepEqual(readPkg(h.dir), before)
  assert.equal(readPkg(h.dir).dsh.profile.workbenchComposition, undefined)
  for (const p of plugins) assert.equal(fs.existsSync(join(h.dir, 'node_modules', p.name)), false)
})
test('backup rollback recovers exact original selection and patch, pnpm can reconstruct links', FULL_REPO, async (t) => {
  const h = setup(t)
  selected(h, ['workbench', 'config-board'], ['workbench-patches'])
  fs.writeFileSync(join(h.dir, 'cordis.patch.yml'), '# original\r\n- id: config-board\r\n  config: { root: /test }\r\n')
  const before = readPkg(h.dir), patch = fs.readFileSync(join(h.dir, 'cordis.patch.yml'), 'utf8')
  assert.equal((await cli(h)).code, 0)
  const backups = fs.readdirSync(h.dir).filter((n) => n.includes('.bak-'))
  for (const name of ['package.json', 'cordis.patch.yml']) fs.copyFileSync(join(h.dir, backups.find((n) => n.startsWith(name + '.bak-'))), join(h.dir, name))
  assert.deepEqual(readPkg(h.dir), before)
  assert.equal(fs.readFileSync(join(h.dir, 'cordis.patch.yml'), 'utf8'), patch)
})

test('image-limits is a component row with its own settings; no bundle override of the built-in attachment store', () => {
  const image = plugins.find((p) => p.id === 'image-limits')
  if (!image) return
  assert.deepEqual(componentRows(image), [{ rowId: 'image-limits', moduleName: '@dsh-local/image-limits' }])
  const text = buildComponents()
  assert.ok(!/^- id: attachment-local/m.test(text) && !/    - id: attachment-local/.test(text))
  const profile = { json: { dsh: { profile: {} } }, deps: {}, bundles: [SELF, '@deepseek-ai/dsh-base', image.name] }
  assert.deepEqual(compositionPlan(profile, plugins).bundles, ['@deepseek-ai/dsh-base', SELF])
})

test('Workbench is placed after bundles whose rows a component overrides, even when such a bundle was re-added later', () => {
  // No current component overrides another bundle's rows; a catalog entry with `after` stands in.
  const withOverride = [...plugins, { id: 'override-example', name: '@dsh-local/override-example', after: ['dsh-mnemon'] }]
  assert.deepEqual(misplacedTargets(['@deepseek-ai/dsh-base', SELF, 'dsh-mnemon'], plugins), [])
  const json = { dsh: { profile: { workbenchComposition: 1 } } }
  // An update re-adds dsh-mnemon at the end, behind Workbench: the override would be skipped.
  const updated = { json, deps: {}, bundles: ['@deepseek-ai/dsh-base', 'dsh-a', SELF, 'dsh-b', 'dsh-mnemon'] }
  assert.deepEqual(misplacedTargets(updated.bundles, withOverride), ['dsh-mnemon'])
  const plan = compositionPlan(updated, withOverride)
  assert.deepEqual(plan.bundles, ['@deepseek-ai/dsh-base', 'dsh-a', 'dsh-b', 'dsh-mnemon', SELF])
  assert.equal(plan.changed, true)
  assert.deepEqual(misplacedTargets(plan.bundles, withOverride), [])
  // Already after it: the position is kept and nothing changes.
  const ok = { json, deps: {}, bundles: ['@deepseek-ai/dsh-base', 'dsh-mnemon', SELF, 'dsh-b'] }
  assert.deepEqual(compositionPlan(ok, withOverride).bundles, ok.bundles)
  assert.equal(compositionPlan(ok, withOverride).changed, false)
  // Without dsh-mnemon installed the rule does not apply.
  assert.equal(selfIndex(['@deepseek-ai/dsh-base', 'dsh-a'], withOverride, 1), 1)
})

test('explicitly disabled override-only bundle rejects migration before any profile or pnpm change', async (t) => {
  const overrideOnly = plugins.find((p) => !p.self && !componentRows(p).length)
  if (!overrideOnly) return
  const h = setup(t)
  selected(h, [], [overrideOnly.id])
  const before = snapshot(h.dir)
  const r = await cli(h)
  assert.equal(r.code, 1)
  assert.match(r.text, /原先未选中/)
  assert.deepEqual(snapshot(h.dir), before)
  assert.deepEqual(calls(h.log), [])
})

test('patch gate: a third-party version without a patch, or an unapplied patch, fails the install and names the plugin', async (t) => {
  const h = setup(t)
  const rows = [
    { pkg: 'dsh-ide-git', title: 'Git', state: 'version-mismatch', installed: '9.9.9' },
    { pkg: 'dsh-context', title: '上下文', state: 'pending' },
    { pkg: 'dsh-ssh-ops', title: 'SSH', state: 'applied' },
    { pkg: 'dsh-git-worktree', title: 'Worktree', state: 'not-installed' },
  ]
  const r = await cli(h, [], { patchRows: () => rows })
  assert.equal(r.code, 1, r.text)
  assert.match(r.text, /dsh-ide-git（Git）：版本 9\.9\.9 没有对应补丁/)
  assert.match(r.text, /dsh-context（上下文）：补丁未应用/)
  assert.doesNotMatch(r.text, /dsh-ssh-ops|dsh-git-worktree/)
  assert.match(r.text, /标签顺序会回到上游默认/)
  // The install itself still happened; the gate only reports.
  assert.deepEqual(readPkg(h.dir).dsh.profile.bundles, ['@deepseek-ai/dsh-base', SELF])
  const again = await cli(h, [], { patchRows: () => rows })
  assert.equal(again.code, 1, again.text)
})
test('patch gate: applied or not-installed patches pass; --dry-run reports without changing files', async (t) => {
  const h = setup(t)
  const ok = [{ pkg: 'dsh-ssh-ops', title: 'SSH', state: 'applied' }, { pkg: 'dsh-context', title: '上下文', state: 'not-installed' }]
  assert.equal((await cli(h, [], { patchRows: () => ok })).code, 0)
  const h2 = setup(t), before = snapshot(h2.dir)
  const r = await cli(h2, ['--dry-run'], { patchRows: () => [{ pkg: 'dsh-ide-git', title: 'Git', state: 'conflict' }] })
  assert.equal(r.code, 1, r.text)
  assert.match(r.text, /dsh-ide-git（Git）：文件与已知版本不符/)
  assert.deepEqual(snapshot(h2.dir), before)
})
