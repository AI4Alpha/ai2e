#!/usr/bin/env node
// 打包发布用的预构建插件包（GitHub Release 附件，插件市场条目的 tarball 指向它）。
//   node scripts/release.mjs [--out dist]
// 组合包（ai2e）：每个组件先各自打包，再解压进组合包的 node_modules，作为 bundleDependencies 一起发布成一个包
// （DSH 自带的 pnpm 不允许网址形式的子依赖，组件不能指向 Release 附件）；
// 独立包（ai2e-auth）：插件目录本身就是插件包，直接打包。
// 解压后核对每个包（含组合包里的组件）：导出目标、patch、相对 import 与 new URL(...) 引用的文件都在包内。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const rootPkg = readJson(join(root, 'package.json'))
const { repo, bundle, mode, asset } = rootPkg.ai2e
const version = rootPkg.version
const tag = 'v' + version
const base = `https://github.com/${repo}/releases/download/${tag}/`
const at = process.argv.indexOf('--out')
const dist = resolve(root, at > 0 ? process.argv[at + 1] : 'dist')
const tmp = fs.mkdtempSync(join(os.tmpdir(), 'ai2e-release-'))

fs.rmSync(dist, { recursive: true, force: true })
fs.mkdirSync(dist, { recursive: true })

/** 复制插件目录到临时目录并补上公开元数据，再用 npm pack 打包（按 files 过滤、不运行脚本）。prepare 在打包前处理临时目录。 */
function pack(dir, { edit = () => {}, rename, dest = dist, prepare = () => {} } = {}) {
  const stage = join(tmp, 'stage-' + dir.split(sep).pop())
  fs.rmSync(stage, { recursive: true, force: true })
  fs.cpSync(dir, stage, { recursive: true, filter: (src) => !src.split(sep).includes('node_modules') })
  const file = join(stage, 'package.json')
  const pkg = readJson(file)
  pkg.license = 'MIT'
  pkg.repository = { type: 'git', url: `git+https://github.com/${repo}.git`, directory: relative(root, dir).split(sep).join('/') }
  edit(pkg)
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n')
  prepare(stage)
  fs.mkdirSync(dest, { recursive: true })
  const [result] = JSON.parse(execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', dest], { cwd: stage, encoding: 'utf8', timeout: 300000, maxBuffer: 1 << 26 }))
  let name = result.filename.replace(/^@/, '').replace('/', '-')
  if (!fs.existsSync(join(dest, name))) name = result.filename
  if (rename) {
    fs.renameSync(join(dest, name), join(dest, rename))
    name = rename
  }
  return { name, pkg, file: join(dest, name) }
}

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|new URL\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g

/** 核对一个已解压的包内文件是否完整。 */
function verifyDir(pkgDir, name) {
  const pkg = readJson(join(pkgDir, 'package.json'))
  const problems = []
  const has = (rel) => fs.existsSync(join(pkgDir, rel))
  for (const [key, target] of Object.entries(pkg.exports || {})) {
    if (typeof target !== 'string') continue
    if (target.includes('*')) {
      if (!fs.existsSync(join(pkgDir, dirname(target)))) problems.push(`导出 ${key} 的目录不存在`)
    } else if (!has(target)) problems.push(`导出 ${key} → ${target} 不在包内`)
  }
  const manifest = pkg.dsh?.bundle || pkg.dsh?.component
  if (!manifest) problems.push('缺少 dsh.bundle / dsh.component')
  for (const patch of [].concat(manifest?.patch || [])) if (!has(patch)) problems.push(`patch ${patch} 不在包内`)
  // 从导出的 JS 入口出发，沿相对 import 与 new URL(...) 走一遍运行时会加载的文件。
  // vendor/ 是打包好的第三方代码，字符串里的 ./module 之类不是本包的模块引用，不往里走。
  const queue = Object.values(pkg.exports || {}).filter((t) => typeof t === 'string' && !t.includes('*') && /\.(m?js|cjs)$/.test(t)).map((t) => join(pkgDir, t))
  const seen = new Set()
  while (queue.length) {
    const file = queue.shift()
    if (seen.has(file) || !fs.existsSync(file)) continue
    seen.add(file)
    if (!/\.(m?js|cjs)$/.test(file) || relative(pkgDir, file).split(sep).includes('vendor')) continue
    for (const m of fs.readFileSync(file, 'utf8').matchAll(SPECIFIER)) {
      let target = resolve(dirname(file), m[1])
      if (!target.startsWith(pkgDir + sep)) continue
      if (!fs.existsSync(target) && fs.existsSync(target + '.js')) target += '.js'
      if (!fs.existsSync(target)) problems.push(`${relative(pkgDir, file)} 引用的 ${m[1]} 不在包内`)
      else queue.push(target)
    }
  }
  if (problems.length) throw new Error(`${name}:\n- ` + problems.join('\n- '))
  return pkg
}

/** 解压发布包，核对它和它带的每个组件。 */
function verify(name) {
  const dir = join(tmp, 'verify-' + name)
  fs.mkdirSync(dir, { recursive: true })
  execFileSync('tar', ['-xzf', join(dist, name), '-C', dir], { timeout: 120000 })
  const pkgDir = join(dir, 'package')
  const pkg = verifyDir(pkgDir, name)
  for (const dep of pkg.bundleDependencies || []) {
    const depDir = join(pkgDir, 'node_modules', dep)
    if (!fs.existsSync(join(depDir, 'package.json'))) throw new Error(`${name}: 缺少内置组件 ${dep}`)
    verifyDir(depDir, `${name} → ${dep}`)
  }
  return pkg
}

// 对外发布的主包：可以发到 npm（去掉 private、公开访问），版本与仓库版本一致；组件随主包内置，不单独发布。
const publishable = (p) => { delete p.private; p.version = version; p.publishConfig = { access: 'public' } }
// 主包的 README 用仓库首页 README（npm 页面和 DSH 插件详情都显示它），相对链接改成指向 GitHub 的绝对地址。
function useRepoReadme(stage) {
  const text = fs.readFileSync(join(root, 'README.md'), 'utf8')
    .replace(/\]\((?!https?:|#|mailto:)([^)\s]+)\)/g, (_, path) => `](https://github.com/${repo}/blob/develop/${path.replace(/^\.\//, '')})`)
  fs.writeFileSync(join(stage, 'README.md'), text)
}
const assets = []
const bundled = []
try {
  if (mode === 'aggregate') {
    const bundleDir = join(root, 'plugins', bundle)
    const catalog = readJson(join(bundleDir, 'catalog.json')).plugins
    const components = []
    for (const [id, item] of Object.entries(catalog)) {
      if (item.self) continue
      components.push(pack(join(root, 'plugins', id), { dest: join(tmp, 'components') }))
    }
    const { name, pkg } = pack(bundleDir, {
      rename: `${asset}-${version}.tgz`,
      edit: (p) => {
        publishable(p)
        p.dependencies = Object.fromEntries(components.map((c) => [c.pkg.name, c.pkg.version]))
        p.bundleDependencies = components.map((c) => c.pkg.name)
      },
      prepare: (stage) => {
        useRepoReadme(stage)
        for (const c of components) {
          const unpack = join(tmp, 'unpack-' + c.name)
          fs.mkdirSync(unpack, { recursive: true })
          execFileSync('tar', ['-xzf', c.file, '-C', unpack], { timeout: 120000 })
          const target = join(stage, 'node_modules', ...c.pkg.name.split('/'))
          fs.mkdirSync(dirname(target), { recursive: true })
          fs.renameSync(join(unpack, 'package'), target)
        }
      },
    })
    assets.unshift({ name, pkg: pkg.name, version: pkg.version, main: true })
    bundled.push(...components.map((c) => ({ pkg: c.pkg.name, version: c.pkg.version })))
  } else {
    const { name, pkg } = pack(join(root, 'plugins', bundle), { rename: `${asset}-${version}.tgz`, edit: publishable, prepare: useRepoReadme })
    assets.unshift({ name, pkg: pkg.name, version: pkg.version, main: true })
  }
  for (const a of assets) verify(a.name)
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

const sums = assets.map((a) => createHash('sha256').update(fs.readFileSync(join(dist, a.name))).digest('hex') + '  ' + a.name).join('\n') + '\n'
fs.writeFileSync(join(dist, 'SHA256SUMS'), sums)
const main = assets.find((a) => a.main)
fs.writeFileSync(join(dist, 'RELEASE_NOTES.md'), [
  `安装：在 DSH「插件 → 添加插件」填入下面的地址，或运行 \`dsh plugin add ${base}${main.name}\`。`,
  '',
  `npm：\`dsh plugin add ${main.pkg}@${version}\`（npm 上的同一个包）。`,
  '',
  `Install: add \`${base}${main.name}\` in DSH Plugins → Add plugin, or run \`dsh plugin add ${base}${main.name}\`.`,
  '',
  '| 包 / Package | 版本 / Version |',
  '|---|---|',
  ...[...assets, ...bundled].map((a) => `| \`${a.pkg}\` | ${a.version} |`),
  '',
].join('\n'))
process.stdout.write(`${main.name}（含 ${bundled.length} 个组件）→ ${dist}\n`)
