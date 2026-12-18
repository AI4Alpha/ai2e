// 静态检查：包清单、导出目标、files 列表、locale、补丁行、图标、JS 语法；client.js 与源码一致且不含外链或凭据形态的字符串。
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const NAME = '@dsh-local/review'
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

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
check(pkg.name === NAME, 'package name')
check(pkg.type === 'module' && pkg.private === true, 'type module / private')
check(pkg.dsh?.component?.patch === './cordis.patch.yml' && !pkg.dsh?.bundle, 'dsh.component.patch (Workbench component, not a standalone bundle)')
check(pkg.dsh?.client?.platform === 'web', 'dsh.client.platform')
check(!pkg.dependencies && !pkg.devDependencies, '没有运行时依赖')
check(pkg.exports?.['.'] === './index.js' && pkg.exports?.['./remote'] === './remote.js' && pkg.exports?.['./client'] === './client.js', 'exports . / ./remote / ./client')
for (const [key, target] of Object.entries(pkg.exports)) {
  if (key.includes('*')) {
    for (const lang of ['zh', 'en']) {
      try {
        const meta = JSON.parse(readFileSync(join(root, 'locale', lang + '.json'), 'utf8')).meta
        check(meta?.title && meta?.description, 'locale ' + lang + ' 缺 meta.title/description')
      } catch (e) {
        problems.push('locale ' + lang + ': ' + e.message)
      }
    }
  } else {
    check(isFile(target), 'export ' + key + ' -> 缺少 ' + target)
  }
}
const covered = (rel) => pkg.files.some((p) => p === rel || (p.endsWith('/**') && rel.startsWith(p.slice(0, -2))) || (p.includes('*') && !p.includes('**') && new RegExp('^' + p.replace(/\./g, '\\.').replace(/\*/g, '[^/]*') + '$').test(rel)))
for (const rel of ['index.js', 'remote.js', 'contract.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'locale/zh.json', 'locale/en.json', 'lib/index.js', 'lib/model.js', 'lib/store.js', 'lib/service.js', 'lib/reviewer.js', 'lib/host/tools.js', 'lib/host/remote-core.js', 'lib/host/guidance.js', 'lib/scan/scanner.js', 'lib/scan/leader.js', 'lib/scan/inspect.js', 'lib/scan/git.js', 'lib/scan/files.js', 'third_party/lucide/LICENSE']) {
  check(isFile(rel), '缺少 ' + rel)
  check(covered(rel), 'files 没有覆盖 ' + rel)
}
const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
check(patch.includes("name: '" + NAME + "/remote'") && patch.includes("name: '" + NAME + "'"), 'patch 行引用包名与 remote')
check(/- id: review-remote\n {6}name: /.test(patch) && /- id: review\n {6}name: /.test(patch), 'patch 两行 id')
const icon = readFileSync(join(root, 'icon.svg'), 'utf8')
check(icon.startsWith('<svg') && icon.trim().endsWith('</svg>') && icon.length < 4096, 'icon.svg 应为小的 SVG')

// client.js 必须与源码构建结果一致，且不含外链、网络请求与凭据形态的字符串。
const client = readFileSync(join(root, 'client.js'), 'utf8')
check(!/fetch\(|XMLHttpRequest|WebSocket|https?:\/\//.test(client.replace(/xmlns="[^"]*"/g, '')), 'client.js 不发请求、不含外链')
check(!/(lin_api_|lin_oauth_|sk-[A-Za-z0-9]{20}|BEGIN [A-Z ]*PRIVATE KEY)/.test(client), 'client.js 不含凭据形态的字符串')
try {
  execFileSync(process.execPath, [join(root, 'client', 'build.mjs'), '--check'], { stdio: 'pipe' })
} catch (error) {
  problems.push('client.js 构建检查失败：' + (error.stderr?.toString().trim() || error.message))
}

if (problems.length > 0) {
  console.error(problems.map((p) => '✖ ' + p).join('\n'))
  process.exit(1)
}
console.log('review: static checks passed')
