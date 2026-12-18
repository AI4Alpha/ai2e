import assert from 'node:assert/strict'
import test from 'node:test'
import { validateField, validateMessage, validateAll } from '../src/wb-validate.js'

test('empty values fail only when required', () => {
  assert.equal(validateField('', { type: 'integer' }), null)
  assert.equal(validateField('  ', { type: 'integer', required: true }).code, 'required')
})
test('integer rejects decimals, text and out-of-range values', () => {
  const rule = { type: 'integer', min: 1, max: 16 }
  assert.equal(validateField('4', rule), null)
  assert.equal(validateField(4, rule), null)
  assert.equal(validateField('1.5', rule).code, 'integer')
  assert.equal(validateField('abc', rule).code, 'integer')
  assert.equal(validateField('1e3', rule).code, 'integer')
  assert.deepEqual(validateField('0', rule), { code: 'min', params: { min: 1 } })
  assert.deepEqual(validateField('17', rule), { code: 'max', params: { max: 16 } })
})
test('number accepts decimals', () => {
  assert.equal(validateField('0.25', { type: 'number', min: 0, max: 1 }), null)
  assert.equal(validateField('x', { type: 'number' }).code, 'number')
})
test('enum matches plain and object options', () => {
  assert.equal(validateField('b', { type: 'enum', options: ['a', 'b'] }), null)
  assert.equal(validateField(2, { type: 'enum', options: [{ value: 1 }, { value: 2 }] }), null)
  assert.equal(validateField('c', { type: 'enum', options: ['a', 'b'] }).code, 'enum')
})
test('timestamp accepts seconds, milliseconds and ISO dates', () => {
  assert.equal(validateField('1760000000', { type: 'timestamp' }), null)
  assert.equal(validateField('1760000000000', { type: 'timestamp' }), null)
  assert.equal(validateField('2026-12-03T06:00:00Z', { type: 'timestamp' }), null)
  assert.equal(validateField('12345', { type: 'timestamp' }).code, 'timestamp')
  assert.equal(validateField('2026-13-40', { type: 'timestamp' }).code, 'timestamp')
})
test('url checks shape and protocol', () => {
  assert.equal(validateField('https://api.example.com/v1', { type: 'url' }), null)
  assert.equal(validateField('example.com', { type: 'url' }).code, 'url')
  assert.equal(validateField('ftp://example.com', { type: 'url' }).code, 'protocol')
  assert.equal(validateField('http://127.0.0.1:8080', { type: 'url', protocols: ['https'] }).code, 'protocol')
})
test('messages are short and localized', () => {
  assert.equal(validateMessage(validateField('0', { type: 'integer', min: 1 }), 'zh-CN'), '不能小于 1')
  assert.equal(validateMessage(validateField('0', { type: 'integer', min: 1 }), 'en-US'), 'Must be at least 1')
  assert.equal(validateMessage(null), '')
})
test('validateAll returns only failing keys', () => {
  assert.deepEqual(Object.keys(validateAll({ a: '1', b: 'x' }, { a: { type: 'integer' }, b: { type: 'integer' } })), ['b'])
})
test('pattern checks text format', () => {
  const rule = { required: true, pattern: /^[A-Za-z0-9._~-]{4,200}$/ }
  assert.equal(validateField('abcd-1234', rule), null)
  assert.equal(validateField('ab', rule).code, 'format')
  assert.equal(validateField('has space', rule).code, 'format')
  assert.equal(validateMessage(validateField('ab', rule), 'zh'), '格式不正确')
})
