import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { layoutFileOf, loadDefaultLayout, seedLayout } from '../lib/organizer.js'

const tmp = (t) => { const d = fs.mkdtempSync(join(os.tmpdir(), 'wb-org-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d }

test('默认布局：创建宿主文档，已有文件不覆盖，--dry-run 不写', (t) => {
  const home = tmp(t)
  assert.equal(seedLayout(home, { dryRun: true }), 'would-create')
  assert.equal(fs.existsSync(layoutFileOf(home)), false)
  assert.equal(seedLayout(home, { now: () => 123 }), 'created')
  const doc = JSON.parse(fs.readFileSync(layoutFileOf(home), 'utf8'))
  assert.equal(doc.version, 1)
  assert.equal(doc.updatedAt, 123)
  assert.deepEqual(doc.layout, loadDefaultLayout())
  assert.equal(fs.statSync(layoutFileOf(home)).mode & 0o777, 0o600)
  fs.writeFileSync(layoutFileOf(home), '{"mine":true}')
  assert.equal(seedLayout(home), 'exists')
  assert.equal(fs.readFileSync(layoutFileOf(home), 'utf8'), '{"mine":true}')
})

test('默认布局内容：不含左侧栏，右侧栏与各区域有条目', () => {
  const { scopes, drag } = loadDefaultLayout()
  assert.equal(scopes.sidebar, undefined)
  for (const key of ['tabs', 'composer', 'header', 'settings', 'right']) assert.ok(scopes[key].order.length, key)
  assert.equal(drag.right, true)
})
