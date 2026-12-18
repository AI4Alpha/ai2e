// 语法与清单检查：包导出、组件行 id、locale。
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
for (const f of ['index.js', 'client.js', 'lib/rewrite.js', 'lib/settings.js']) execFileSync(process.execPath, ['--check', join(root, f)], { stdio: 'inherit' })
const pkg = JSON.parse(fs.readFileSync(join(root, 'package.json'), 'utf8'))
const fail = (m) => { console.error(m); process.exit(1) }
if (pkg.name !== '@dsh-local/prompt-rewrite' || pkg.type !== 'module' || pkg.private !== true) fail('包名、type 或 private 不对')
if (pkg.dsh?.component?.patch !== './cordis.patch.yml' || pkg.dsh?.bundle || pkg.exports['.'] !== './index.js' || pkg.exports['./client'] !== './client.js' || pkg.dsh?.client?.platform !== 'web') fail('package.json 导出或组件清单不对')
if (pkg.dependencies || pkg.devDependencies) fail('组件不能自带依赖')
const patch = fs.readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
if (!/^    - id: prompt-rewrite\n      name: '@dsh-local\/prompt-rewrite'$/m.test(patch)) fail('cordis.patch.yml 应插入 id 为 prompt-rewrite 的组件行')
for (const lang of ['zh', 'en']) {
  const meta = JSON.parse(fs.readFileSync(join(root, 'locale', `${lang}.json`), 'utf8')).meta
  if (!meta?.title || !meta?.description) fail(`locale/${lang}.json 缺 meta`)
}
const client = fs.readFileSync(join(root, 'client.js'), 'utf8')
if (!client.includes("'@dsh-local/workbench#prompt-rewrite'") || !client.includes("key: 'prompt-rewrite'")) fail('client 应为 Workbench 组件行注册设置页')
console.log('prompt-rewrite checks passed')
