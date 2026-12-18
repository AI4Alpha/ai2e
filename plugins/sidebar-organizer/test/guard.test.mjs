import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
const client = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
const body = client.slice(client.indexOf('function collectSidebar(ctx) {'))
test('Workbench 侧栏在时 collectSidebar 先返回 null，其余逻辑不变', () => {
  const guard = body.indexOf('aria-label="面板"')
  assert.ok(guard > 0 && guard < body.indexOf('const outlet = document.querySelector'))
  assert.match(body.slice(0, body.indexOf('const outlet')), /return null;/)
})
