import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { test } from 'node:test'
const require = createRequire(import.meta.url)
const React = require('react')
const { createRoot } = require('react-dom/client')
const { JSDOM } = require('jsdom')

test('Workbench native settings form loads, clears and saves only on explicit submit', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://workbench.test' })
  const previous = Object.fromEntries(['window', 'document', 'navigator', 'IS_REACT_ACT_ENVIRONMENT'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true })
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true })
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  const calls = []
  let registration, globalSettings, plugin
  let route = { provider: 'p', model: 'm' }
  const fetch = async (path, init) => {
    calls.push([path, init.method || 'GET', init.body])
    if (init.method === 'POST') route = JSON.parse(init.body).route
    return { ok: true, json: async () => ({ ok: true, route, available: Boolean(route), catalog: { ok: true, providers: [{ id: 'p', models: [{ id: 'm', reasoning: null }] }, { id: 'b', models: [{ id: 'other', reasoning: null }] }] } }) }
  }
  dom.window.__ModuleLoader__ = { load: mod => { plugin = mod.factory(() => React) } }
  const sandbox = { window: dom.window, document: dom.window.document, __DSH_TRANSPORT__: { fetch }, AbortController, queueMicrotask }
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), sandbox)
  const disposers = []
  const ctx = {
    get() {}, effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d) },
    locale: { register() {} }, reflect: { provide() {} },
    layout: { panelInfo: { subscribe() {} } },
    slots: { inject(_name, fn) { const result = fn(); const ds = typeof result === 'function' ? [result] : result ? [...result] : []; disposers.push(...ds.filter(d => typeof d === 'function')) }, register(options, component) { if (options.name === 'plugins.bundle.config') registration = { options, component }; if (options.name === 'settings.section') globalSettings = { options, component }; return () => {} }, entriesOfSlot() { return [] }, subscribe() { return () => {} } },
  }
  plugin.apply(ctx)
  const root = createRoot(document.getElementById('root'))
  try {
    await React.act(async () => {
      root.render(React.createElement(registration.component, { ...registration.options.inject(), t: k => k, view: 'page' }))
    })
    assert.ok(document.querySelector('form[aria-label="modelTitle"]'))
    assert.equal(calls.length, 1)
    assert.equal(calls[0][0], '/api/workbench/model-defaults')
    let buttons = [...document.querySelectorAll('button')]
    assert.equal(buttons.find(b => b.type === 'submit').disabled, true)
    assert.equal(buttons.some(b => b.textContent === 'modelClear'), false, 'no clear button')
    async function choose(label, text) {
      await React.act(async () => document.querySelector('[role="combobox"][aria-label="' + label + '"]').click())
      const option = [...document.querySelectorAll('[role="option"]')].find(el => el.textContent === text)
      assert.ok(option, text)
      await React.act(async () => option.click())
    }
    await choose('modelTitle · modelProvider', 'b')
    assert.equal(document.querySelector('button[type="submit"]').disabled, true, 'a provider alone is not a route')
    await React.act(async () => document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })))
    assert.equal(calls.length, 1, 'partial provider edit must never save the previous model')
    await choose('modelTitle · modelName', 'other')
    assert.equal(document.querySelector('button[type="submit"]').disabled, false)
    await React.act(async () => document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })))
    assert.deepEqual(JSON.parse(calls.at(-1)[2]), { route: { provider: 'b', model: 'other' } })
    const savedCalls = calls.length
    await React.act(async () => root.render(null))
    await React.act(async () => root.render(React.createElement(globalSettings.component, { t: k => k, view: 'page' })))
    assert.equal(calls.length, savedCalls + 1, 'global Settings reloads the same persisted route')
    assert.equal(calls.at(-1)[1], 'GET')
    assert.equal(document.querySelector('button[type="submit"]').disabled, true)
    assert.match(document.body.textContent, /other/)
  } finally {
    await React.act(async () => root.unmount())
    disposers.reverse().forEach(fn => fn())
    dom.window.close()
    for (const [key, descriptor] of Object.entries(previous)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})
