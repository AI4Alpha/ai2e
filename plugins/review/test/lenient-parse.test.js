// 模型回复里有未转义引号时，初审与描述仍按字段解析，不退化成把原始 JSON 当正文（A4A-2195 验收中在真实页面发现）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseReviewReply } from '../lib/reviewer.js'
import { parseDescription } from '../lib/describer.js'

test('初审：comment 含未转义引号时仍取到 verdict 与 comment', () => {
  const reply = '{"verdict":"concern","comment":"标题含"AI 主动提交"而说明又说"无真实操作"，存在矛盾。"}'
  const parsed = parseReviewReply(reply)
  assert.equal(parsed.verdict, 'concern')
  assert.equal(parsed.comment, '标题含"AI 主动提交"而说明又说"无真实操作"，存在矛盾。')
})

test('初审：合法 JSON 不受影响；没有 verdict 的文字仍是 unknown 且保留原文', () => {
  assert.deepEqual(parseReviewReply('{"verdict":"pass","comment":"确认无误"}'), { verdict: 'pass', comment: '确认无误' })
  const plain = parseReviewReply('看起来没问题')
  assert.equal(plain.verdict, 'unknown')
  assert.equal(plain.comment, '看起来没问题')
})

test('初审：未知 verdict 值不会被宽容解析当成结论', () => {
  assert.equal(parseReviewReply('{"verdict":"maybe","comment":"x"y"}').verdict, 'unknown')
})

test('描述：description 含未转义引号时取出正文，不把整段 JSON 当描述', () => {
  const reply = '{"description":"## 总结\\n新增 "settings" 按钮。\\n\\n## 详细\\n- `a.js`（+1/-0）：新增","risks":["未写测试"],"verdict":"concern","reason":"缺测试"}'
  const parsed = parseDescription(reply)
  assert.ok(!parsed.description.includes('"description"'))
  assert.ok(parsed.description.includes('新增 "settings" 按钮'))
  assert.equal(parsed.verdict, 'concern')
  assert.equal(parsed.reason, '缺测试')
})

test('描述：合法 JSON 与纯文字行为不变', () => {
  const ok = parseDescription(JSON.stringify({ description: '## 总结\nx', risks: ['r'], verdict: 'pass', reason: 'ok' }))
  assert.equal(ok.verdict, 'pass')
  assert.deepEqual(ok.risks, ['r'])
  assert.equal(parseDescription('## 总结\n只有文字').verdict, 'unknown')
})
