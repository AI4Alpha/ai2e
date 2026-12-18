// 静态检查：包清单、导出目标、files 列表、locale、补丁行、图标、catalog.json 覆盖所有插件、JS 语法、
// client.js 与源码一致且不含凭据形态的字符串或外部地址。
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildClient, buildComponents } from '../build.mjs'
import { discoverPlugins, loadCatalog } from '../lib/catalog.js'
import { compatProblems } from '../lib/compat.js'
import { BASELINE, DEFAULTS } from '../lib/third-party.js'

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
check(pkg.name === '@dsh-local/workbench', 'package name')
check(pkg.type === 'module' && pkg.private === true, 'type module / private')
check(JSON.stringify(pkg.dsh?.bundle?.patch) === JSON.stringify(['./cordis.patch.yml', './components.patch.yml']), 'dsh.bundle.patch')
check(pkg.exports['./client'] === './client.js', 'configuration client export')
check(JSON.stringify(pkg.dsh?.client?.inject) === JSON.stringify(['@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-renderer', '@deepseek-ai/dsh-client-ui-layout']), 'configuration-only client dependencies')
check(!pkg.dependencies && !pkg.peerDependencies && !pkg.devDependencies, '没有依赖')
for (const [key, target] of Object.entries(pkg.exports)) {
  if (key.includes('*')) {
    const dir = dirname(target)
    for (const f of readdirSync(join(root, dir)).filter((x) => x.endsWith('.json'))) {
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
const lib = readdirSync(join(root, 'lib')).map((f) => 'lib/' + f)
const covered = (rel) => pkg.files.some((p) => p === rel || (p.includes('*') && new RegExp('^' + p.replace(/\./g, '\\.').replace(/\*/g, '[^/]*') + '$').test(rel)))
for (const rel of ['client.js', 'index.js', 'catalog.json', 'ads.json', 'third-party-baseline.json', 'default-layout.json', 'bootstrap.mjs', 'cordis.patch.yml', 'components.patch.yml', 'icon.svg', 'README.md', 'locale/zh.json', 'locale/en.json', ...lib]) {
  check(isFile(rel), `缺少 ${rel}`)
  check(covered(rel), `files 没有覆盖 ${rel}`)
}
const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
check(patch.includes("name: '@dsh-local/workbench'"), 'patch 行引用包名')
const icon = readFileSync(join(root, 'icon.svg'), 'utf8')
check(icon.startsWith('<svg') && icon.trim().endsWith('</svg>') && icon.includes('currentColor'), 'icon.svg 应为线条 SVG')

// 默认布局：能解析，tabs / right 的先后与 ui-kit 的标签顺序表一致，不含绝对路径。
{
  const { TAB_ORDER } = await import('../../ui-kit/src/tab-order.js')
  const text = readFileSync(join(root, 'default-layout.json'), 'utf8')
  check(!/\/Users\/|\/home\/|[A-Za-z]:\\/.test(text), 'default-layout.json 不得含绝对路径')
  const layout = JSON.parse(text).layout
  const ids = { taskboard: 'taskboard', fleet: 'fleet', git: 'ide-git', 'architecture-map': 'architecture-map', 'experiment-board': '@dsh-local/experiment-board:workspace', context: 'context' }
  const want = Object.entries(TAB_ORDER.conversation).filter(([k]) => ids[k]).sort((a, b) => a[1] - b[1]).map(([k]) => ids[k])
  const got = (layout.scopes.tabs?.order || []).filter((id) => want.includes(id))
  check(JSON.stringify(got) === JSON.stringify(want), 'default-layout.json 的 tabs 先后 (' + got.join(' < ') + ') 与 tab-order.js (' + want.join(' < ') + ') 不一致')
  check(layout.scopes.tabs?.order?.at(-1) === 'host:ssh', 'default-layout.json 的 tabs 里 SSH 按钮必须排最后')
  const kinds = { 'architecture-map': 'workbench-architecture-map', 'experiment-board': 'workbench-experiment-board' }
  const wantRight = Object.entries(TAB_ORDER.sidebarRight).sort((a, b) => a[1] - b[1]).map(([k]) => kinds[k])
  check(JSON.stringify(layout.scopes.right?.order) === JSON.stringify(wantRight), 'default-layout.json 的 right 与 tab-order.js 的 sidebarRight 不一致')
}
check(BASELINE.schemaVersion === 1 && BASELINE.profile === 'web', 'third-party baseline schema/profile')
check(JSON.stringify(BASELINE.packages.map(p => [p.name, p.version, p.optional])) === JSON.stringify([
  ['@etony668/dsh-task-board', '1.1.5', false], ['dsh-context', '0.85.1', false], ['dsh-ide-git', '0.34.3', false],
  ['dsh-git-worktree', '0.12.5', false], ['dsh-ssh-ops', '0.4.10', false], ['dsh-toolbox-ui', '1.12.0', true],
]), 'third-party fixed versions and optional toolbox')
for (const p of BASELINE.packages) {
  check(p.source.type === 'npm' ? p.source.spec === p.version && p.source.metadata === 'https://registry.npmjs.org/' + p.name + '/' + p.version && /^sha512-[A-Za-z0-9+/]+=*$/.test(p.source.integrity) : p.source.type === 'github' && p.source.commit === 'a4fb549560b619b8881512c8cc52d8843bb20a21' && p.source.spec === 'github:etony668/dsh-task-board#' + p.source.commit, 'third-party fixed source: ' + p.name)
}
check(JSON.stringify(DEFAULTS.map(p => p.name).sort()) === JSON.stringify([
  '@deepseek-ai/dsh-subagent-claude-code', '@deepseek-ai/dsh-subagent-codex', '@etony668/dsh-task-board', '@michengai/dsh-agency-agents', '@nanmicoder/dsh-agent-teams',
  'dsh-client-ui-quote', 'dsh-context', 'dsh-context7', 'dsh-db-tool', 'dsh-genui', 'dsh-model-think-level', 'dsh-office-kit', 'dsh-remote', 'dsh-ssh-ops', 'dsh-univer-office',
]), 'default third-party list')
for (const p of BASELINE.defaults) {
  check(!BASELINE.packages.some(x => x.name === p.name) && typeof p.license === 'string' && p.license, 'default third-party entry: ' + p.name)
  check(p.source.type === 'host' ? p.name.startsWith('@deepseek-ai/') && p.version === 'host' : p.source.type === 'npm' && /^\d+\.\d+\.\d+$/.test(p.version) && p.source.spec === p.version && p.source.metadata === 'https://registry.npmjs.org/' + p.name + '/' + p.version && /^sha512-[A-Za-z0-9+/]+=*$/.test(p.source.integrity), 'default third-party fixed source: ' + p.name)
}
const catalog = loadCatalog()
const found = discoverPlugins()
for (const p of found) check(catalog[p.id], `catalog.json 缺少插件 ${p.id}`)
for (const p of found) for (const message of compatProblems(p.pkg)) problems.push(`${p.id}: DSH 版本兼容：${message}`)
for (const id of Object.keys(catalog)) check(found.some((p) => p.id === id), `catalog.json 里的 ${id} 不是仓库插件`)

check(readFileSync(join(root, 'components.patch.yml'), 'utf8') === buildComponents(), 'components.patch.yml must be rebuilt')
const client = readFileSync(join(root, 'client.js'), 'utf8')
check(client === buildClient(), 'client.js must be rebuilt')
check(!/sidebar\.panellist|name: ['"]main['"]|openRow|localStorage|sessionStorage/.test(client), 'configuration client must not own panels, private navigation or browser storage')
check(!/querySelector/.test(readFileSync(join(root, 'src/client.src.js'), 'utf8')), 'only the shared settings-icon compatibility adapter may inspect DOM')
const js = ['client.js', 'src/client.src.js', 'index.js', 'bootstrap.mjs', 'build.mjs', 'scripts/check.mjs', ...lib, ...readdirSync(join(root, 'test')).map((f) => 'test/' + f)]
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
console.log(`check ok (${js.length} files, ${found.length} plugins)`)
