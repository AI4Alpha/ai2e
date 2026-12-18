import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { NativePermissionInfo } = require('../client/src/native-info.js')
const { zh } = require('../client/src/i18n.js')
const t = key => zh[key] ?? key
const native = { toolName: 'bash', callId: 'c1:ptc:1', requestedMode: 'danger-full-access', expiresAt: '2026-11-23T14:47:00.000Z', sessionId: 's1', command: 'rm -f ~/dsh-approval-test.txt', arguments: { command: 'rm -f ~/dsh-approval-test.txt', sandbox_permissions: 'danger-full-access', justification: '清理测试文件' } }

test('native permission info shows reason as Markdown, the real command, tool, scope, expiry and the full original request', () => {
  const html = renderToStaticMarkup(React.createElement(NativePermissionInfo, { t, native, reason: '- 删除 **测试文件**\n- 仅本次' }))
  assert.match(html, /<li>.*<strong>测试文件<\/strong>/)
  assert.match(html, /data-native-command="true"[^>]*>rm -f ~\/dsh-approval-test.txt</)
  for (const text of ['工具', 'bash', '申请范围', 'danger-full-access', '有效期至', '完整原始请求']) assert.ok(html.includes(text), text)
  const raw = /data-native-raw="true"[^>]*>([\s\S]*?)<\/pre>/.exec(html)[1].replace(/&quot;/g, '"')
  const parsed = JSON.parse(raw.replace(/&amp;/g, '&'))
  assert.equal(parsed.callId, 'c1:ptc:1'); assert.equal(parsed.arguments.sandbox_permissions, 'danger-full-access'); assert.equal(parsed.arguments.justification, '清理测试文件')
})
test('without a captured command the panel still shows tool, scope and reason', () => {
  const html = renderToStaticMarkup(React.createElement(NativePermissionInfo, { t, native: { toolName: 'bash', requestedMode: 'workspace-write' }, reason: '原因' }))
  assert.ok(!html.includes('data-native-command')); assert.ok(html.includes('workspace-write')); assert.ok(html.includes('原因'))
})
