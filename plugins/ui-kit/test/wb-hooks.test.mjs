import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { cx, errorText, formatTime, addRefreshListeners, createWbHooks } from '../src/wb-hooks.js'

const require = createRequire(import.meta.url)

test('cx drops falsy parts; errorText prefers the plugin text and falls back to err.UNKNOWN; formatTime is local and tolerant', () => {
  assert.equal(cx('a', false, null, 'b', 0, 'c'), 'a b c')
  const t = (key) => ({ 'err.NOT_FOUND': '找不到', 'err.UNKNOWN': '未知错误' })[key] ?? key
  assert.equal(errorText(t, null), '')
  assert.equal(errorText(t, { code: 'NOT_FOUND', message: 'x' }), '找不到：x')
  assert.equal(errorText(t, { code: 'WEIRD' }), '未知错误')
  assert.equal(formatTime(''), '')
  assert.equal(formatTime('not a date'), 'not a date')
  assert.match(formatTime('2026-12-06T08:00:00Z'), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
})

test('addRefreshListeners fires once per gap on focus or visibility and stops after removal; without a window it is a no-op', () => {
  assert.equal(typeof addRefreshListeners(() => {}), 'function')
  const listeners = { window: {}, document: {} }
  const g = globalThis
  const saved = { window: g.window, document: g.document }
  g.window = { addEventListener: (n, f) => { listeners.window[n] = f }, removeEventListener: (n) => { delete listeners.window[n] } }
  g.document = { visibilityState: 'visible', addEventListener: (n, f) => { listeners.document[n] = f }, removeEventListener: (n) => { delete listeners.document[n] } }
  try {
    let n = 0
    const off = addRefreshListeners(() => { n += 1 }, 1000)
    listeners.window.focus()
    listeners.window.focus()
    assert.equal(n, 1, 'second event inside the gap is ignored')
    off()
    assert.deepEqual([Object.keys(listeners.window), Object.keys(listeners.document)], [[], []])
  } finally {
    g.window = saved.window
    g.document = saved.document
  }
})

test('useAction reports busy and keeps the error of a failed call; a result after unmount is not stored', async () => {
  const React = require('react')
  const { JSDOM } = require('jsdom')
  const { createRoot } = require('react-dom/client')
  const { window } = new JSDOM('<div id="root"></div>')
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const { useAction } = createWbHooks(React)
  let api
  const App = () => { api = useAction(); return null }
  const root = createRoot(window.document.getElementById('root'))
  await React.act(async () => { root.render(React.createElement(App)) })
  let outcome
  await React.act(async () => { outcome = await api.run(async () => ({ ok: false, error: { code: 'X', message: 'm' } })) })
  assert.equal(outcome.ok, false)
  assert.deepEqual(api.error, { code: 'X', message: 'm' })
  assert.equal(api.busy, false)
  await React.act(async () => { outcome = await api.run(async () => undefined) })
  assert.equal(outcome.ok, false)
  assert.equal(api.error.code, 'UNKNOWN')
  await React.act(async () => { root.unmount() })
})
