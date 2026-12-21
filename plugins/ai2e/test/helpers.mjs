// 测试用：临时 DSH_HOME + 最小 profile、假 pnpm（记录调用、按 link: 建符号链接）、模拟宿主 pluginManager。不触碰 ~/.dsh。
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const FAKE_PNPM = String.raw`import fs from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
if (process.env.FAKE_PNPM_LOG) fs.appendFileSync(process.env.FAKE_PNPM_LOG, JSON.stringify(args) + '\n');
if (process.env.FAKE_PNPM_FAIL) { console.error('ERR_FAKE 模拟失败'); process.exit(1); }
const file = join(process.cwd(), 'package.json');
const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
pkg.dependencies ||= {};
const [cmd, ...rest] = args;
const link = (name, target) => {
  const at = join(process.cwd(), 'node_modules', ...name.split('/'));
  fs.mkdirSync(join(at, '..'), { recursive: true });
  fs.rmSync(at, { force: true, recursive: true });
  fs.symlinkSync(target, at);
};
if (cmd === 'install') {
  for (const [name, spec] of Object.entries(pkg.dependencies)) if (spec.startsWith('link:')) link(name, spec.slice(5));
  process.exit(0);
}
for (const item of rest) {
  if (cmd === 'add') {
    const target = item.slice('link:'.length);
    const name = JSON.parse(fs.readFileSync(join(target, 'package.json'), 'utf8')).name;
    pkg.dependencies[name] = item;
    link(name, target);
  } else if (cmd === 'remove') {
    delete pkg.dependencies[item];
    fs.rmSync(join(process.cwd(), 'node_modules', ...item.split('/')), { force: true, recursive: true });
  }
}
fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
`

export function makeHome({ profile = 'desktop' } = {}) {
  const home = fs.mkdtempSync(join(tmpdir(), 'wb-home-'))
  const dir = join(home, 'profiles', profile)
  fs.mkdirSync(dir, { recursive: true })
  const pkg = { name: 'dsh-profile-' + profile, private: true, dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } } }
  fs.writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n', { mode: 0o600 })
  const fake = join(home, 'fake-pnpm.mjs')
  fs.writeFileSync(fake, FAKE_PNPM)
  return { home, dir, fake, log: join(home, 'pnpm.log') }
}

export const readPkg = (dir) => JSON.parse(fs.readFileSync(join(dir, 'package.json'), 'utf8'))
export const writePkg = (dir, pkg) => fs.writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
export const calls = (log) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])

export function snapshot(dir) {
  const out = {}
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      const r = rel + '/' + e.name
      if (e.isSymbolicLink()) out[r] = 'link:' + fs.readlinkSync(p)
      else if (e.isDirectory()) walk(p, r)
      else out[r] = fs.readFileSync(p, 'utf8')
    }
  }
  walk(dir, '')
  return out
}

/** 在磁盘上模拟宿主 pluginManager：install 写依赖、建链接、登记；remove 反之；setBundleEnabled 只改列表。 */
export function fakePluginManager(dir, { failInstall = null } = {}) {
  const log = []
  const edit = (fn) => {
    const pkg = readPkg(dir)
    pkg.dependencies ||= {}
    fn(pkg)
    writePkg(dir, pkg)
  }
  const linkPath = (name) => join(dir, 'node_modules', ...name.split('/'))
  return {
    log,
    async installBundle(spec) {
      log.push(['install', spec])
      if (failInstall) return { application: 'failed', error: failInstall }
      const target = spec.slice('link:'.length)
      const name = JSON.parse(fs.readFileSync(join(target, 'package.json'), 'utf8')).name
      if (readPkg(dir).dependencies?.[name]) return { application: 'failed', error: { code: 'already-installed' } }
      edit((pkg) => {
        pkg.dependencies[name] = spec
        if (!pkg.dsh.profile.bundles.includes(name)) pkg.dsh.profile.bundles.push(name)
      })
      fs.mkdirSync(join(linkPath(name), '..'), { recursive: true })
      fs.rmSync(linkPath(name), { force: true, recursive: true })
      fs.symlinkSync(target, linkPath(name))
      return { application: 'applied', changed: true }
    },
    async removeBundle(name) {
      log.push(['remove', name])
      edit((pkg) => {
        delete pkg.dependencies[name]
        pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter((n) => n !== name)
      })
      fs.rmSync(linkPath(name), { force: true, recursive: true })
      return { application: 'applied', changed: true }
    },
    async setBundleEnabled(name, enabled) {
      log.push([enabled ? 'enable' : 'disable', name])
      edit((pkg) => {
        const b = pkg.dsh.profile.bundles.filter((n) => n !== name)
        pkg.dsh.profile.bundles = enabled ? b.concat(name) : b
      })
      return { application: 'applied', changed: true }
    },
  }
}
