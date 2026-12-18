import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTipMarkdown, parseTipInline } from '../src/wb-tip.js'

test('tip markdown: paragraphs, bullet and numbered lists, line breaks', () => {
  const blocks = parseTipMarkdown('**标题**\n一行\n\n- a\n- b\n\n1. x\n2. y')
  assert.deepEqual(blocks.map(b => b.type + (b.ordered ? ':ol' : '')), ['p', 'list', 'list:ol'])
  assert.deepEqual(blocks[0].lines, ['**标题**', '一行'])
  assert.deepEqual(blocks[1].items, ['a', 'b'])
  assert.deepEqual(blocks[2].items, ['x', 'y'])
})

test('tip markdown: inline bold and code, no HTML interpretation, empty input', () => {
  assert.deepEqual(parseTipInline('a **b** `c` d').map(p => p.type), ['text', 'b', 'text', 'code', 'text'])
  assert.deepEqual(parseTipInline('<b>x</b>'), [{ type: 'text', value: '<b>x</b>' }])
  assert.deepEqual(parseTipMarkdown(''), [])
  assert.deepEqual(parseTipMarkdown(null), [])
})
