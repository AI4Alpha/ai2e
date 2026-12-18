// 语法检查与清单检查：组件行 id、client 注册的设置 key、包导出。
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
for (const f of ['index.js', 'client.js', 'lib/limits.js']) execFileSync(process.execPath, ['--check', join(root, f)], { stdio: 'inherit' })
const pkg = JSON.parse(fs.readFileSync(join(root, 'package.json'), 'utf8'))
const fail = (m) => { console.error(m); process.exit(1) }
if (pkg.dsh?.component?.patch !== './cordis.patch.yml' || pkg.dsh?.bundle || pkg.exports['.'] !== './index.js' || pkg.exports['./client'] !== './client.js') fail('package.json 导出或 bundle 清单不对')
const patch = fs.readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
if (!/^    - id: image-limits\n      name: '@dsh-local\/image-limits'$/m.test(patch)) fail('cordis.patch.yml 应插入 id 为 image-limits 的组件行')
if (/id: attachment-local/.test(patch)) fail('不再用 bundle 覆盖 attachment-local')
const client = fs.readFileSync(join(root, 'client.js'), 'utf8')
if (!client.includes("'@dsh-local/workbench#image-limits'")) fail('client 应为 Workbench 组件行注册设置')
console.log('image-limits checks passed')
