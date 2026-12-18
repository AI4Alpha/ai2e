// 静态检查：包清单、导出目标、files 列表、locale、补丁行、图标、JS 语法；组件不自带运行时依赖。
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const NAME = '@dsh-local/account'
const problems = []
const check = (cond, msg) => {
  if (!cond) problems.push(msg)
}
const isFile = (rel) => {
  try {
    return statSync(join(root, rel)).isFile()
  } catch {
    return false
  }
}
const covered = (pkg, rel) => pkg.files.some((p) => p === rel || (p.includes('*') && new RegExp('^' + p.replace(/\./g, '\\.').replace(/\*/g, '[^/]*') + '$').test(rel)))

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
check(pkg.name === NAME, 'package name')
check(pkg.type === 'module' && pkg.private === true, 'type module / private')
check(pkg.dsh?.component?.patch === './cordis.patch.yml' && !pkg.dsh?.bundle, 'dsh.component.patch（Workbench 组件，不是独立组合包）')
check(pkg.dsh?.client?.platform === 'web', 'dsh.client.platform')
check(pkg.engines?.dsh === '>=0.2.1-rc.4 <0.4.0-0' && pkg.engines?.node === '>=22', 'engines：dsh 下限为已验证的桌面版 0.2.1-rc.4，上限与其他组件一致（<0.4.0-0）')
// Workbench 用 link: 链接组件，组件自己的依赖不会被安装；运行时模块从 DSH 解析（lib/runtime.js）。
check(!pkg.dependencies && !pkg.devDependencies, '组件不能自带依赖')
// link: 链接的组件只有在 package.json 的 peerDependencies 里声明了包名，DSH 才会把 @deepseek-ai/* 的裸导入路由到运行时自带的包
// （没有声明时在 rc.3 和 rc.4 上都报 Cannot find package）。因此每个被导入的 @deepseek-ai/* 包都必须在 peerDependencies 里。
for (const rel of ['index.js', ...readdirSync(join(root, 'lib')).filter((f) => f.endsWith('.js')).map((f) => `lib/${f}`)]) {
  for (const m of readFileSync(join(root, rel), 'utf8').matchAll(/^\s*import\b[^'"\n]*?['"](@deepseek-ai\/[^/'"]+)['"]/gm)) {
    check(typeof pkg.peerDependencies?.[m[1]] === 'string', `${rel} 导入 ${m[1]}，但 peerDependencies 没有声明它`)
  }
}
check(pkg.exports?.['.'] === './index.js' && pkg.exports?.['./client'] === './client.js', 'exports . 与 ./client')
for (const [key, target] of Object.entries(pkg.exports)) {
  if (key.includes('*')) {
    const dir = dirname(target)
    const files = readdirSync(join(root, dir)).filter((f) => f.endsWith('.json'))
    check(files.length > 0, `export ${key} 没有匹配文件`)
    for (const f of files) {
      try {
        const meta = JSON.parse(readFileSync(join(root, dir, f), 'utf8')).meta
        check(meta?.title && meta?.description, `locale ${f} 缺 meta.title/description`)
      } catch (e) {
        problems.push(`locale ${f}: ${e.message}`)
      }
    }
  } else {
    check(isFile(target), `export ${key} -> 缺少 ${target}`)
  }
}
const lib = readdirSync(join(root, 'lib')).filter((f) => f.endsWith('.js')).map((f) => `lib/${f}`)
for (const rel of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'locale/zh.json', 'locale/en.json', ...lib]) {
  check(isFile(rel), `缺少 ${rel}`)
  check(covered(pkg, rel), `files 没有覆盖 ${rel}`)
}
// locale/*.json 只放 meta（与其他组件一致）；界面文案内联在 client.js，中英键一致，标题与 meta 一致。
const zh = JSON.parse(readFileSync(join(root, 'locale/zh.json'), 'utf8'))
const en = JSON.parse(readFileSync(join(root, 'locale/en.json'), 'utf8'))
check(JSON.stringify(Object.keys(zh)) === '["meta"]' && JSON.stringify(Object.keys(en)) === '["meta"]', 'locale/*.json 只放 meta')
const client = readFileSync(join(root, 'client.js'), 'utf8')
check(client.includes(`id: '${NAME}'`), 'client.js 模块 id 应等于包名')
check(client.includes("const NS = 'dshLocal.account'"), 'locale 命名空间 dshLocal.account')
const inline = {}
for (const lang of ['zh', 'en']) {
  const m = new RegExp(`^    const ${lang} = (\\{.*\\});$`, 'm').exec(client)
  check(m !== null, `client.js 缺内联 ${lang} 字典`)
  if (m) inline[lang] = JSON.parse(m[1])
}
if (inline.zh && inline.en) {
  check(JSON.stringify(Object.keys(inline.zh).sort()) === JSON.stringify(Object.keys(inline.en).sort()), 'client.js 中英文案键不一致')
  for (const [lang, dict] of [['zh', zh], ['en', en]]) check(inline[lang]['meta.title'] === dict.meta.title && inline[lang]['meta.description'] === dict.meta.description, `client.js ${lang} 标题/描述与 locale meta 不一致`)
}
const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
check(patch.includes(`name: '${NAME}'`), 'patch 行引用包名')
check(/^    - id: account\n      name: /m.test(patch), 'patch 组件行 id 为 account')
check(!/^- id: /m.test(patch), 'patch 不覆盖 DSH 内置行（账号菜单靠插槽优先级替换）')
check(!/clientSecret|client_secret|apiKey:|password/i.test(patch.replace(/^\s*#.*$/gm, '')), 'patch 不含密钥')
const icon = readFileSync(join(root, 'icon.svg'), 'utf8')
check(icon.startsWith('<svg') && icon.trim().endsWith('</svg>') && icon.includes('currentColor') && icon.length < 4096, 'icon.svg 应为跟随主题的小线条 SVG')

const js = ['index.js', 'client.js', ...lib, ...readdirSync(join(root, 'scripts')).map((f) => `scripts/${f}`), ...readdirSync(join(root, 'test')).map((f) => `test/${f}`)]
for (const file of js) {
  try {
    execFileSync(process.execPath, ['--check', join(root, file)], { stdio: 'pipe' })
  } catch (e) {
    problems.push(`语法 ${file}: ${String(e.stderr || e.message).split('\n').slice(0, 4).join(' ')}`)
  }
}

if (problems.length > 0) {
  console.error(problems.map((p) => `- ${p}`).join('\n'))
  process.exit(1)
}
console.log(`check ok (${js.length} files)`)
