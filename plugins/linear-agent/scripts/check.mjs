// 静态检查：包清单、导出目标、files 列表、locale、补丁文件、JS 语法、client.js 不含凭据形态的字符串。
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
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
check(pkg.name === '@dsh-local/linear-agent', 'package name')
check(pkg.type === 'module' && pkg.private === true, 'type module / private')
check(pkg.dsh?.component?.patch === './cordis.patch.yml' && !pkg.dsh?.bundle, 'dsh.component.patch (Workbench component, not a standalone bundle)')
check(pkg.dsh?.client?.platform === 'web', 'dsh.client.platform')
check(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0, '没有运行时依赖')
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
check(isFile('cordis.patch.yml'), 'cordis.patch.yml')
const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
check(patch.includes("name: '@dsh-local/linear-agent'"), 'patch 引用包名')
check(!/secret\s*:/i.test(patch.replace(/^\s*#.*$/gm, '')), 'patch 里不能有 secret 配置项')

const js = ['index.js', 'build.mjs', 'client.js', 'scripts/check.mjs', 'scripts/smoke-client.cjs', ...readdirSync(join(root, 'lib')).map((f) => `lib/${f}`), ...readdirSync(join(root, 'test')).map((f) => `test/${f}`), ...readdirSync(join(root, 'src')).filter((f) => f !== 'client.src.js').map((f) => `src/${f}`), 'src/client.src.js']
for (const file of js.filter((f) => /\.(c|m)?js$/.test(f) && f !== 'src/client.src.js')) {
  try {
    execFileSync(process.execPath, ['--check', join(root, file)], { stdio: 'pipe' })
  } catch (e) {
    problems.push(`语法 ${file}: ${String(e.stderr || e.message).split('\n').slice(0, 4).join(' ')}`)
  }
}
const client = readFileSync(join(root, 'client.js'), 'utf8')
check(!/lin_(api|oauth)_[A-Za-z0-9]{8,}/.test(client), 'client.js 含 Linear 令牌形态的字符串')
check(!/api\.linear\.app/.test(client), 'client.js 不直接访问 Linear')

if (problems.length > 0) {
  console.error(problems.map((p) => `- ${p}`).join('\n'))
  process.exit(1)
}
console.log(`check ok (${js.length} files)`)
