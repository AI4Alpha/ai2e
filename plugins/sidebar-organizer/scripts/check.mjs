import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = dirname(dirname(fileURLToPath(import.meta.url)))
const fail = (m) => { console.error(m); process.exit(1) }
for (const f of ['lib/index.js', 'lib/client.js']) execFileSync(process.execPath, ['--check', join(root, f)], { stdio: 'inherit' })
const pkg = JSON.parse(fs.readFileSync(join(root, 'package.json'), 'utf8'))
if (pkg.name !== 'dsh-sidebar-organizer' || pkg.license !== 'MIT') fail('包名与许可必须保持上游原样')
if (pkg.dsh?.bundle || pkg.dsh?.component?.patch !== './cordis.patch.yml') fail('应为组件，不是独立 bundle')
for (const f of ['LICENSE', 'NOTICE.md', 'NOTICE.en.md', 'README.upstream.md']) if (!fs.existsSync(join(root, f))) fail('缺少 ' + f)
const patch = fs.readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
if (!/^    - id: sidebar-organizer\n      name: 'dsh-sidebar-organizer'$/m.test(patch)) fail('cordis.patch.yml 组件行不对')
const client = fs.readFileSync(join(root, 'lib/client.js'), 'utf8')
if ((client.match(/Workbench change:/g) || []).length !== 1) fail('lib/client.js 应恰有一处 Workbench 改动标记')
if (!client.includes('const VERSION = "0.11.2";') || pkg.version !== '0.11.2') fail('版本与上游发行文件不一致')
console.log('sidebar-organizer checks passed')
