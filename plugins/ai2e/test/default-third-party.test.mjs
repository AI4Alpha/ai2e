// 默认随装第三方清单：临时 profile、假 pnpm，不访问 registry，不触碰真实 DSH。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { run, parseArgs, SELF } from '../bootstrap.mjs'
import { DEFAULTS, hostVersion } from '../lib/third-party.js'
import { runPnpm } from '../lib/profile.js'
import { makeHome, readPkg, writePkg, snapshot } from './helpers.mjs'
const fixed = DEFAULTS.filter(p => p.source.type !== 'host'), hosted = DEFAULTS.filter(p => p.source.type === 'host')
function fixture(t, profile = 'desktop') {
  const h = makeHome({ profile })
  t.after(() => fs.rmSync(h.home, { recursive: true, force: true }))
  const install = (name, version) => {
    const dir = join(h.dir, 'node_modules', name)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version }))
  }
  const commands = []
  const pnpm = async (invocation, args, cwd, options) => {
    commands.push(args)
    const local = args.filter(a => a.startsWith('link:'))
    if (local.length) { const r = await runPnpm(invocation, ['add', ...local], cwd, options); if (!r.ok) return r }
    const pkg = readPkg(h.dir)
    for (const a of args.filter(a => !a.startsWith('link:') && !a.startsWith('--') && a !== 'add')) {
      const at = a.lastIndexOf('@'), name = a.slice(0, at), spec = a.slice(at + 1)
      const known = fixed.find(p => p.name === name)
      install(name, known ? known.version : spec); pkg.dependencies[name] = spec
    }
    writePkg(h.dir, pkg)
    return { ok: true }
  }
  const cli = async (args = [], extra = {}) => {
    const lines = []
    const code = await run(['--dsh-home', h.home, '--profile', profile, '--pnpm', h.fake, ...args], { out: s => lines.push(s), err: s => lines.push(s), runPnpm: pnpm, patchRows: () => [], ...extra })
    return { code, text: lines.join('\n') }
  }
  return { ...h, install, commands, pnpm, cli }
}

test('list covers the fifteen requested plugins; skip flag takes no value', () => {
  assert.equal(DEFAULTS.length, 15); assert.equal(hosted.length, 2)
  assert.equal(parseArgs([]).defaults, true); assert.equal(parseArgs(['--skip-default-third-party']).defaults, false)
  assert.throws(() => parseArgs(['--skip-default-third-party=false']))
})
test('default install on desktop adds missing fixed packages, selects them, then is a no-op', async t => {
  const h = fixture(t), r = await h.cli()
  assert.equal(r.code, 0, r.text); assert.match(r.text, /无法确定宿主版本/)
  const pkg = readPkg(h.dir)
  for (const p of fixed) { assert.equal(pkg.dependencies[p.name], p.source.spec); assert.ok(pkg.dsh.profile.bundles.includes(p.name)) }
  for (const p of hosted) { assert.equal(pkg.dependencies[p.name], undefined); assert.ok(!pkg.dsh.profile.bundles.includes(p.name)) }
  assert.ok(pkg.dsh.profile.bundles.includes(SELF)); assert.equal(h.commands.length, 1); assert.ok(h.commands[0].includes('--save-exact'))
  const before = snapshot(h.dir); assert.equal((await h.cli()).code, 0); assert.deepEqual(snapshot(h.dir), before); assert.equal(h.commands.length, 1)
})
test('host-coupled packages follow the single installed @deepseek-ai version', async t => {
  const h = fixture(t); h.install('@deepseek-ai/dsh-sdk-protocol', '0.2.1-rc.4')
  assert.equal(hostVersion(h.dir), '0.2.1-rc.4')
  assert.equal((await h.cli()).code, 0)
  for (const p of hosted) assert.equal(readPkg(h.dir).dependencies[p.name], '0.2.1-rc.4')
  h.install('@deepseek-ai/dsh-other', '0.2.2-rc.3'); assert.equal(hostVersion(h.dir), null)
})
test('installed other versions, unselected and declared packages are left untouched', async t => {
  const h = fixture(t); h.install('dsh-genui', '9.9.9')
  const pkg = readPkg(h.dir); pkg.dependencies['dsh-genui'] = '^9.0.0'; pkg.dependencies['dsh-db-tool'] = '^1.0.0'; writePkg(h.dir, pkg)
  const r = await h.cli(); assert.equal(r.code, 0, r.text)
  const after = readPkg(h.dir)
  assert.equal(after.dependencies['dsh-genui'], '^9.0.0'); assert.equal(after.dependencies['dsh-db-tool'], '^1.0.0')
  assert.ok(!after.dsh.profile.bundles.includes('dsh-genui')); assert.ok(!after.dsh.profile.bundles.includes('dsh-db-tool'))
  assert.ok(!h.commands[0].some(a => a.startsWith('dsh-genui@') || a.startsWith('dsh-db-tool@')))
  assert.equal(JSON.parse(fs.readFileSync(join(h.dir, 'node_modules/dsh-genui/package.json'), 'utf8')).version, '9.9.9')
})
test('dry run and skip flag install nothing from the registry', async t => {
  const h = fixture(t), before = snapshot(h.dir)
  const dry = await h.cli(['--dry-run']); assert.equal(dry.code, 0, dry.text); assert.match(dry.text, /将安装 .*dsh-remote@1\.6\.5/)
  assert.deepEqual(snapshot(h.dir), before); assert.deepEqual(h.commands, [])
  assert.equal((await h.cli(['--skip-default-third-party'])).code, 0)
  assert.ok(h.commands.flat().every(a => a === 'add' || a.startsWith('link:')))
  for (const p of fixed) assert.equal(readPkg(h.dir).dependencies[p.name], undefined)
})
test('pnpm failure or wrong installed version restores the manifest and removes added packages', async t => {
  for (const fail of [async (...a) => { await h.pnpm(...a); return { ok: false, reason: 'private-token', tail: 'private-token' } }, async (...a) => { await h.pnpm(...a); h.install(fixed[0].name, '9.9.9'); return { ok: true } }]) {
    var h = fixture(t)
    const before = fs.readFileSync(join(h.dir, 'package.json'), 'utf8')
    const r = await h.cli([], { runPnpm: fail })
    assert.equal(r.code, 1); assert.doesNotMatch(r.text, /private-token/)
    assert.equal(fs.readFileSync(join(h.dir, 'package.json'), 'utf8'), before)
    for (const p of fixed) assert.ok(!fs.existsSync(join(h.dir, 'node_modules', p.name)))
  }
})
