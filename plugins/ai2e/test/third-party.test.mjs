// Every profile is temporary; no registry, pnpm downloads, or real DSH writes.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { run, parseArgs, SELF } from '../bootstrap.mjs'
import { BASELINE, thirdPartyPlan } from '../lib/third-party.js'
import { readProfile, runPnpm, findPnpm } from '../lib/profile.js'
import { PATCHES, processPatches, sha256 } from '../../workbench-patches/maintenance/apply.mjs'
import { makeHome, readPkg, writePkg, snapshot } from './helpers.mjs'
const required = BASELINE.packages.filter(p => !p.optional)
const original = 'export const value = 1;\n', output = 'export const value = 2;\n'
function fixture(t) {
  const h = makeHome({ profile: 'web' })
  t.after(() => fs.rmSync(h.home, { recursive: true, force: true }))
  const entries = PATCHES.filter(e => required.some(p => p.name === e.pkg && p.version === e.version)).map((e, i) => {
    const file = 'fixture-' + i + '.patch'
    fs.writeFileSync(join(h.home, file), e.files.map(f => '--- a/' + f + '\n+++ b/' + f + '\n@@ -1 +1 @@\n-' + original + '+' + output).join(''))
    return { ...e, file, hashes: Object.fromEntries(e.files.map(f => [f, { sha256: sha256(original), patchedSha256: sha256(output) }])) }
  })
  const patches = args => processPatches({ ...args, entries: entries.filter(e => args.entries.some(x => x.pkg === e.pkg)), definitionDir: h.home })
  const install = (p, patched = false) => {
    const dir = join(h.dir, 'node_modules', p.name)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: p.name, version: p.version, type: 'module' }))
    for (const file of entries.find(e => e.pkg === p.name)?.files || []) { fs.mkdirSync(join(dir, file, '..'), { recursive: true }); fs.writeFileSync(join(dir, file), patched ? output : original) }
  }
  const commands = []
  const pnpm = async (invocation, args, cwd, options) => {
    commands.push(args)
    const local = args.filter(a => a.startsWith('link:'))
    if (local.length) { const r = await runPnpm(invocation, ['add', ...local], cwd, options); if (!r.ok) return r }
    assert.ok(args.includes('--save-exact'))
    const pkg = readPkg(h.dir)
    for (const p of BASELINE.packages) if (args.includes(p.name + '@' + p.source.spec)) { install(p); pkg.dependencies[p.name] = p.source.spec }
    writePkg(h.dir, pkg)
    return { ok: true }
  }
  const cli = async (args = [], extra = {}) => {
    const lines = []
    const code = await run(['--dsh-home', h.home, '--profile', 'web', '--pnpm', h.fake, '--skip-default-third-party', '--with-third-party', ...args], {
      out: s => lines.push(s), err: s => lines.push(s), runPnpm: pnpm, processPatches: patches,
      patchRows: dir => patches({ roots: [dir], mode: 'check', entries }), ...extra,
    })
    return { code, text: lines.join('\n') }
  }
  return { ...h, entries, patches, install, cli, commands, pnpm }
}
const noBackups = h => assert.ok(!fs.readdirSync(h.dir).some(n => n.includes('.bak-')))

test('baseline is separate, fixed, optional toolbox only, full task-board commit', () => {
  assert.equal(BASELINE.profile, 'web'); assert.equal(required.length, 5)
  assert.deepEqual(required.map(p => p.version), ['1.1.5', '0.85.1', '0.34.3', '0.12.5', '0.4.10'])
  assert.match(required[0].source.spec, /#a4fb549560b619b8881512c8cc52d8843bb20a21$/)
  assert.equal(BASELINE.packages.filter(p => p.optional)[0].version, '1.12.0')
  const catalog = fs.readFileSync(new URL('../catalog.json', import.meta.url), 'utf8')
  for (const p of BASELINE.packages) assert.ok(!catalog.includes(p.name))
})
test('third-party flags require explicit Web and cannot reload/uninstall', () => {
  for (const args of [['--with-third-party'], ['--with-toolbox'], ['--apply-third-party-patches'], ['--profile', 'desktop', '--with-third-party'], ['--profile', 'web', '--with-third-party', '--uninstall'], ['--profile', 'web', '--with-third-party', '--reload', 'workbench']]) assert.throws(() => parseArgs(args))
  assert.equal(parseArgs(['--profile=web', '--with-third-party']).thirdParty, true)
})
test('empty profile dry run lists fixed missing packages, no writes or pnpm discovery', async t => {
  const h = fixture(t), before = snapshot(h.home)
  const r = await h.cli(['--dry-run', '--with-toolbox', '--apply-third-party-patches', '--pnpm', '/not-present'])
  assert.equal(r.code, 0, r.text); assert.match(r.text, /将安装/); assert.match(r.text, /dsh-toolbox-ui@1.12.0/)
  assert.deepEqual(snapshot(h.home), before); assert.deepEqual(h.commands, [])
})
test('clean fixed install without patch opt-in installs packages but reports pending patches', async t => {
  const h = fixture(t), r = await h.cli()
  assert.equal(r.code, 1, r.text); assert.match(r.text, /补丁未应用/)
  const p = readPkg(h.dir)
  assert.deepEqual(p.dsh.profile.bundles, ['@deepseek-ai/dsh-base', SELF, ...required.map(p => p.name)])
  for (const x of required) assert.equal(p.dependencies[x.name], x.source.spec)
  assert.equal(p.dependencies['dsh-toolbox-ui'], undefined)
  assert.equal(h.commands.length, 1); assert.ok(h.commands[0].every(a => typeof a === 'string'))
  const before = snapshot(h.dir); assert.equal((await h.cli()).code, 1); assert.deepEqual(snapshot(h.dir), before); assert.equal(h.commands.length, 1)
})
test('opt-in patch application uses maintenance then repeats byte-identically', async t => {
  const h = fixture(t), r = await h.cli(['--apply-third-party-patches'])
  assert.equal(r.code, 0, r.text)
  const before = snapshot(h.dir)
  assert.equal((await h.cli(['--apply-third-party-patches'])).code, 0)
  assert.deepEqual(snapshot(h.dir), before); assert.equal(h.commands.length, 1)
  for (const e of h.entries) for (const file of e.files) assert.equal(fs.readFileSync(join(h.dir, 'node_modules', e.pkg, file), 'utf8'), output)
})
test('correct installed versions reuse floating declarations, bundles, disabled overrides and private literal bytes', async t => {
  const h = fixture(t)
  for (const p of required) h.install(p, true)
  const pkg = readPkg(h.dir); for (const p of required) pkg.dependencies[p.name] = '^' + p.version
  pkg.dsh.profile.bundles.push('unrelated', required[0].name); writePkg(h.dir, pkg)
  const patch = '- id: context\n  disabled: true\n  config:\n    key: !!js privateSecretMarker()\n'
  fs.writeFileSync(join(h.dir, 'cordis.patch.yml'), patch)
  const r = await h.cli(['--apply-third-party-patches']); assert.equal(r.code, 0, r.text)
  const after = readPkg(h.dir)
  for (const p of required) assert.equal(after.dependencies[p.name], '^' + p.version)
  assert.deepEqual(after.dsh.profile.bundles, ['@deepseek-ai/dsh-base', 'unrelated', required[0].name, SELF])
  assert.equal(fs.readFileSync(join(h.dir, 'cordis.patch.yml'), 'utf8'), patch)
  assert.doesNotMatch(r.text, /privateSecretMarker/)
})
test('wrong installed version fails closed before all writes and pnpm', async t => {
  const h = fixture(t); h.install({ ...required[0], version: '9.9.9' })
  const before = snapshot(h.dir), r = await h.cli(['--apply-third-party-patches'])
  assert.equal(r.code, 1); assert.match(r.text, /不自动升级或降级/)
  assert.deepEqual(snapshot(h.dir), before); assert.deepEqual(h.commands, []); noBackups(h)
})
test('unknown installed hash fails early even without apply flag and never leaks file contents', async t => {
  const h = fixture(t); h.install(required[0]); fs.writeFileSync(join(h.dir, 'node_modules', required[0].name, h.entries[0].files[0]), 'secret-value-marker')
  const before = snapshot(h.dir), r = await h.cli()
  assert.equal(r.code, 1); assert.doesNotMatch(r.text, /secret-value-marker/); assert.deepEqual(snapshot(h.dir), before); assert.deepEqual(h.commands, []); noBackups(h)
})
test('declared exact but missing package is repaired without enabling its disabled bundle', async t => {
  const h = fixture(t), pkg = readPkg(h.dir); pkg.dependencies[required[0].name] = required[0].source.spec; writePkg(h.dir, pkg)
  assert.equal((await h.cli(['--apply-third-party-patches'])).code, 0)
  assert.ok(!readPkg(h.dir).dsh.profile.bundles.includes(required[0].name))
})
test('declared unresolved wrong or floating spec fails closed without leaking it', async t => {
  const h = fixture(t), pkg = readPkg(h.dir); pkg.dependencies[required[0].name] = 'https://secret-token@example.invalid/package'; writePkg(h.dir, pkg)
  const before = snapshot(h.dir), r = await h.cli()
  assert.equal(r.code, 1); assert.doesNotMatch(r.text, /secret-token/); assert.deepEqual(snapshot(h.dir), before); assert.deepEqual(h.commands, [])
})
test('missing required post-install package cannot succeed and new packages rollback', async t => {
  const h = fixture(t), before = fs.readFileSync(join(h.dir, 'package.json'), 'utf8')
  const r = await h.cli([], { runPnpm: async (...args) => { await h.pnpm(...args); fs.rmSync(join(h.dir, 'node_modules', required[1].name), { recursive: true }); return { ok: true } } })
  assert.equal(r.code, 1); assert.match(r.text, /缺失/); assert.equal(fs.readFileSync(join(h.dir, 'package.json'), 'utf8'), before)
  for (const p of required) assert.ok(!fs.existsSync(join(h.dir, 'node_modules', p.name)))
})
test('network/pnpm failure restores manifest lock patch bytes and removes newly created packages without output secrets', async t => {
  const h = fixture(t); fs.writeFileSync(join(h.dir, 'pnpm-lock.yaml'), 'old-lock'); fs.writeFileSync(join(h.dir, 'cordis.patch.yml'), '[]\n')
  const before = snapshot(h.dir)
  const r = await h.cli([], { runPnpm: async (...args) => { await h.pnpm(...args); fs.writeFileSync(join(h.dir, 'pnpm-lock.yaml'), 'partial'); return { ok: false, reason: 'private-token', tail: 'private-token' } } })
  assert.equal(r.code, 1); assert.doesNotMatch(r.text, /private-token/)
  for (const [path, value] of Object.entries(before)) assert.equal(snapshot(h.dir)[path], value)
  for (const p of required) assert.ok(!fs.existsSync(join(h.dir, 'node_modules', p.name)))
})
test('mid-group maintenance failure restores prior applied and pending files, never silently leaves partial patches', async t => {
  const h = fixture(t); for (const p of required) h.install(p, p === required[0])
  const before = snapshot(h.dir)
  const r = await h.cli(['--apply-third-party-patches'], { processPatches: args => args.mode === 'apply' ? h.patches({ ...args, entries: args.entries.slice(0, 2) }).concat({ pkg: required[2].name, state: 'failed' }) : h.patches(args) })
  assert.equal(r.code, 1); assert.match(r.text, /本次第三方补丁文件已恢复/)
  for (const [path, value] of Object.entries(before)) assert.equal(snapshot(h.dir)[path], value)
})
test('external patch symlink is rejected before profile writes', async t => {
  const h = fixture(t); for (const p of required) h.install(p)
  const e = h.entries[0], path = join(h.dir, 'node_modules', e.pkg, e.files[0]), external = join(h.home, 'external.js')
  fs.renameSync(path, external); fs.symlinkSync(external, path)
  const before = snapshot(h.dir), r = await h.cli(['--apply-third-party-patches'])
  assert.equal(r.code, 1); assert.match(r.text, /独占 profile/); assert.deepEqual(snapshot(h.dir), before); noBackups(h)
})
test('optional toolbox is never in maintenance entries and unknown optional hash refuses early', async t => {
  const h = fixture(t), toolbox = BASELINE.packages.find(p => p.optional); h.install(toolbox)
  const plan = thirdPartyPlan(h.dir, readProfile(h.dir), { toolbox: true })
  assert.ok(plan.entries.every(e => e.pkg !== toolbox.name))
  const before = snapshot(h.dir), r = await h.cli(['--with-toolbox', '--apply-third-party-patches'])
  assert.equal(r.code, 1); assert.match(r.text, /文件哈希未知/); assert.deepEqual(snapshot(h.dir), before); noBackups(h)
})

test('external node_modules symlink is refused before all profile writes', async t => {
  const h = fixture(t); for (const p of required) h.install(p)
  const external = join(h.home, 'shared-node-modules'), modules = join(h.dir, 'node_modules')
  fs.renameSync(modules, external); fs.symlinkSync(external, modules)
  const before = snapshot(h.home), r = await h.cli(['--apply-third-party-patches'])
  assert.equal(r.code, 1); assert.match(r.text, /node_modules 不在独占 profile/)
  assert.deepEqual(snapshot(h.home), before); noBackups(h)
})
test('external maintenance backup symlink is refused before all profile writes', async t => {
  const h = fixture(t); for (const p of required) h.install(p)
  const external = join(h.home, 'shared-backups'); fs.mkdirSync(external)
  fs.symlinkSync(external, join(h.dir, 'node_modules', required[0].name, '.workbench-patches-backups'))
  const before = snapshot(h.home), r = await h.cli(['--apply-third-party-patches'])
  assert.equal(r.code, 1); assert.match(r.text, /补丁备份不在独占 profile/)
  assert.deepEqual(snapshot(h.home), before); noBackups(h)
})
test('one patch restoration failure still restores other files manifest lock and removes added packages', async t => {
  const h = fixture(t); h.install(required[0]); h.install(required[1])
  fs.writeFileSync(join(h.dir, 'pnpm-lock.yaml'), 'original-lock')
  const before = fs.readFileSync(join(h.dir, 'package.json'), 'utf8'), restored = []
  const r = await h.cli(['--apply-third-party-patches'], {
    processPatches: args => args.mode === 'apply' ? h.patches({ ...args, entries: args.entries.slice(0, 2) }).concat({ pkg: required[2].name, state: 'failed' }) : h.patches(args),
    restorePatchFile: (path, bytes) => { restored.push(path); if (restored.length === 1) throw Error('secret-restore-failure'); fs.writeFileSync(path, bytes) },
  })
  assert.equal(r.code, 1); assert.match(r.text, /回滚未完整完成：第三方补丁文件/)
  assert.doesNotMatch(r.text, /secret-restore-failure|已恢复 profile/)
  assert.equal(fs.readFileSync(join(h.dir, 'package.json'), 'utf8'), before)
  assert.equal(fs.readFileSync(join(h.dir, 'pnpm-lock.yaml'), 'utf8'), 'original-lock')
  assert.ok(restored.length > 1)
  assert.equal(fs.readFileSync(join(h.dir, 'node_modules', required[1].name, h.entries[1].files[0]), 'utf8'), original)
  for (const p of required.slice(2)) assert.ok(!fs.existsSync(join(h.dir, 'node_modules', p.name)))
})

test('new opt-in flags reject false, zero and empty equals values', () => {
  for (const flag of ['--with-third-party', '--with-toolbox', '--apply-third-party-patches']) for (const value of ['false', '0', '']) assert.throws(() => parseArgs(['--profile', 'web', '--with-third-party', flag + '=' + value]))
})
test('pnpm replacing reused package symlink cannot upgrade it and original entry is restored', async t => {
  const h = fixture(t); h.install(required[0], true)
  const path = join(h.dir, 'node_modules', required[0].name), retained = join(h.home, 'retained-taskboard')
  fs.renameSync(path, retained); fs.symlinkSync(retained, path)
  const pkg = readPkg(h.dir); pkg.dependencies[required[0].name] = '^' + required[0].version; writePkg(h.dir, pkg)
  const before = fs.readFileSync(join(h.dir, 'package.json'), 'utf8')
  const r = await h.cli([], { runPnpm: async (...args) => {
    await h.pnpm(...args)
    const upgraded = join(h.home, 'upgraded-taskboard'); fs.mkdirSync(upgraded)
    fs.writeFileSync(join(upgraded, 'package.json'), JSON.stringify({ name: required[0].name, version: '9.9.9' }))
    fs.unlinkSync(path); fs.symlinkSync(upgraded, path)
    return { ok: true }
  } })
  assert.equal(r.code, 1); assert.equal(fs.readlinkSync(path), retained)
  assert.equal(JSON.parse(fs.readFileSync(join(path, 'package.json'), 'utf8')).version, required[0].version)
  assert.equal(fs.readFileSync(join(h.dir, 'package.json'), 'utf8'), before)
})

test('outside package directory with files linked back inside is refused before maintenance lock writes', async t => {
  const h = fixture(t); for (const p of required) h.install(p)
  const e = h.entries[0], dir = join(h.dir, 'node_modules', e.pkg), external = join(h.home, 'external-package')
  fs.renameSync(dir, external); fs.symlinkSync(external, dir)
  for (const [i, file] of e.files.entries()) {
    const local = join(h.dir, 'node_modules', 'local-patch-file-' + i)
    fs.renameSync(join(external, file), local); fs.symlinkSync(local, join(external, file))
  }
  const before = snapshot(h.home), r = await h.cli(['--apply-third-party-patches'])
  assert.equal(r.code, 1); assert.match(r.text, /补丁包目录不在独占 profile/)
  assert.deepEqual(snapshot(h.home), before); noBackups(h)
})
test('non-exact new dependency declaration cannot commit aggregate selection', async t => {
  const h = fixture(t), before = fs.readFileSync(join(h.dir, 'package.json'), 'utf8')
  const r = await h.cli([], { runPnpm: async (...args) => { await h.pnpm(...args); const pkg = readPkg(h.dir); pkg.dependencies[required[1].name] = '^' + required[1].version; writePkg(h.dir, pkg); return { ok: true } } })
  assert.equal(r.code, 1); assert.match(r.text, /未精确固定/)
  assert.equal(fs.readFileSync(join(h.dir, 'package.json'), 'utf8'), before)
})
const bundledPnpm = findPnpm({ env: { PATH: '' }, dshHome: '/nonexistent' })
test('bundled pnpm save-exact saves a local tarball version without range or network', { skip: !bundledPnpm }, async t => {
  const h = fixture(t), src = join(h.home, 'archive-source'), pkg = join(src, 'package'), archive = join(h.home, 'baseline-fixture.tgz')
  fs.mkdirSync(pkg, { recursive: true }); fs.writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'baseline-fixture', version: '1.2.3' }))
  const packed = spawnSync('tar', ['-czf', archive, '-C', src, 'package'], { encoding: 'utf8' })
  assert.equal(packed.status, 0)
  const r = await runPnpm(bundledPnpm, ['add', '--save-exact', '--offline', '--ignore-scripts', archive], h.dir)
  assert.equal(r.ok, true, r.reason)
  // For a tarball argument pnpm retains its path instead of converting it to a semver range.
  assert.equal(readPkg(h.dir).dependencies['baseline-fixture'], 'file:' + archive)
  assert.equal(JSON.parse(fs.readFileSync(join(h.dir, 'node_modules/baseline-fixture/package.json'), 'utf8')).version, '1.2.3')
})
