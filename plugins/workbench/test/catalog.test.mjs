import { FULL_REPO } from './full-repo.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { CATALOG_FILE, discoverPlugins, loadCatalog, missingFiles, PLUGIN_DIR, PLUGINS_ROOT } from '../lib/catalog.js'

const catalog = discoverPlugins()
const byId = (id) => catalog.find((p) => p.id === id)

test('清单：覆盖 plugins/ 下每个 DSH 插件，且清单里没有不存在的目录', () => {
  const dirs = fs.readdirSync(PLUGINS_ROOT, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(join(PLUGINS_ROOT, e.name, 'package.json')))
    .filter((e) => JSON.parse(fs.readFileSync(join(PLUGINS_ROOT, e.name, 'package.json'), 'utf8')).dsh?.component || JSON.parse(fs.readFileSync(join(PLUGINS_ROOT, e.name, 'package.json'), 'utf8')).dsh?.bundle)
    .map((e) => e.name).sort()
  assert.deepEqual(catalog.map((p) => p.id).sort(), dirs)
  for (const p of catalog) assert.ok(p.inCatalog, '未写入 catalog.json：' + p.id)
  for (const id of Object.keys(loadCatalog())) assert.ok(dirs.includes(id), 'catalog.json 里的 ' + id + ' 不存在')
})

test('清单：默认安装与可选、自身、首次配置入口', FULL_REPO, () => {
  for (const id of ['architecture-map', 'config-board', 'connector', 'experiment-board', 'linear-agent', 'monitor-panel', 'workbench-skills', 'workflow']) {
    assert.ok(byId(id) && !byId(id).optional, id)
  }
  assert.equal(byId('ai2e-balance'), undefined, 'merged into account')
  assert.deepEqual(byId('account').legacyNames, ['@dsh-local/account', '@local/sub2api-balance', '@local/ai2e-balance'])
  assert.ok(byId('workbench-patches').optional)
  assert.ok(byId('workbench').self)
  assert.equal(byId('workbench').dir, PLUGIN_DIR)
  assert.equal(catalog[0].id, 'workbench')
  assert.equal(byId('linear-agent').setup.panel, '@ai4a/linear-agent:page')
  assert.equal(byId('linear-agent').title.zh, 'Linear 委托')
  for (const p of catalog.filter((x) => !x.self)) assert.ok(p.setup.hint, '缺少首次配置说明：' + p.id)
  for (const p of catalog) assert.deepEqual(missingFiles(p), [], p.id)
})

test('清单：未写入 catalog.json 的插件视为可选并排在最后', (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), 'wb-catalog-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  for (const id of ['b', 'a']) {
    fs.mkdirSync(join(root, id))
    fs.writeFileSync(join(root, id, 'package.json'), JSON.stringify({ name: '@x/' + id, version: '1.0.0', dsh: { bundle: { patch: './p.yml' } } }))
  }
  fs.mkdirSync(join(root, 'plain'))
  fs.writeFileSync(join(root, 'plain', 'package.json'), JSON.stringify({ name: 'plain' }))
  const list = discoverPlugins({ root, catalog: { b: { default: true } } })
  assert.deepEqual(list.map((p) => [p.id, p.optional, p.inCatalog]), [['b', false, true], ['a', true, false]])
  assert.deepEqual(missingFiles(list[0]), ['./p.yml'])
  assert.ok(fs.existsSync(CATALOG_FILE))
})
