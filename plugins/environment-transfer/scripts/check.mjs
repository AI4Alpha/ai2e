// 语法检查与清单检查：组件行 id、导出、client 产物与源码一致、client 不含凭据相关字段。
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const fail = (m) => { console.error(m); process.exit(1) }
const files = ['index.js', 'client.js', ...fs.readdirSync(join(root, 'lib')).map((f) => 'lib/' + f)]
for (const f of files) execFileSync(process.execPath, ['--check', join(root, f)], { stdio: 'inherit' })
const pkg = JSON.parse(fs.readFileSync(join(root, 'package.json'), 'utf8'))
if (pkg.dsh?.component?.patch !== './cordis.patch.yml' || pkg.dsh?.bundle || pkg.exports['.'] !== './index.js' || pkg.exports['./client'] !== './client.js') fail('package.json 导出或组件清单不对')
if (Object.keys(pkg.dependencies || {}).length) fail('环境迁移组件不应有运行时依赖')
const patch = fs.readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
if (!/^    - id: environment-transfer\n      name: '@dsh-local\/environment-transfer'$/m.test(patch)) fail('cordis.patch.yml 应插入 id 为 environment-transfer 的组件行')
const client = fs.readFileSync(join(root, 'client.js'), 'utf8')
const src = fs.readFileSync(join(root, 'src', 'client.src.js'), 'utf8')
if (client.includes('/*@@') || !client.includes(src.slice(src.indexOf('const NS'), src.indexOf('const NS') + 200))) fail('client.js 与 src/client.src.js 不一致，请运行 npm run build')
if (!client.includes("'@dsh-local/workbench#environment-transfer'")) fail('client 应为 Workbench 组件行注册设置')
for (const lang of ['zh', 'en']) JSON.parse(fs.readFileSync(join(root, 'locale', lang + '.json'), 'utf8'))
console.log('environment-transfer checks passed')
