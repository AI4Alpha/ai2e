import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { test } from 'node:test'
import { buildClient } from '../build.mjs'

const require = createRequire(import.meta.url)
const React = require('react')
const { createRoot } = require('react-dom/client')
const { JSDOM } = require('jsdom')
const SELF = '@dsh-local/workbench'
const BASE = { provider: 'p', model: 'm' }
const NEXT = { provider: 'q', model: 'new' }
const catalog = { ok: true, providers: [{ id: 'p', models: [{ id: 'm', reasoning: null }] }, { id: 'q', models: [{ id: 'new', reasoning: null }] }] }
const reply = (route = BASE) => ({ ok: true, json: async () => ({ ok: true, route, available: Boolean(route), catalog }) })
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }

async function harness(t, fetchImpl, { unknownIcon = false } = {}) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://workbench.test' })
  const previous = Object.fromEntries(['window', 'document', 'navigator', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, key, { value, configurable: true })
  const root = createRoot(document.getElementById('root'))
  const calls = [], registrations = new Map(), cleanups = [], modules = []
  const fetch = (path, init) => { const call = { path, ...init, method: init.method || 'GET' }; calls.push(call); return fetchImpl(call, calls) }
  dom.window.__ModuleLoader__ = { load: module => modules.push(module) }
  const context = vm.createContext({ window: dom.window, document: dom.window.document, __DSH_TRANSPORT__: { fetch }, AbortController, queueMicrotask })
  const bundle = buildClient()
  const ctx = {
    get() {},
    effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanups.push(cleanup) },
    locale: { register: () => () => {}, bind: () => key => key },
    reflect: { provide: () => () => {} },
    layout: { panelInfo: { subscribe: () => () => {} } },
    slots: {
      inject(name, fn) {
        if (unknownIcon && name === 'settings.section.icon') throw new Error('Unknown slot settings.section.icon')
        const result = fn()
        const releases = typeof result === 'function' ? [result] : result ? [...result] : []
        cleanups.push(...releases.filter(value => typeof value === 'function'))
      },
      register(options, component) { const key = options.name + ':' + (options.id || options.key); registrations.set(key, { options, component }); return () => registrations.delete(key) },
      entriesOfSlot: () => [], subscribe: () => () => {},
    },
  }
  function load() { vm.runInContext(bundle, context); const plugin = modules.at(-1).factory(name => { assert.equal(name, 'react'); return React }); plugin.apply(ctx); return plugin }
  load()
  async function render() {
    const entry = registrations.get('settings.section:' + SELF)
    assert.ok(entry)
    await React.act(async () => root.render(React.createElement(entry.component, { t: key => key })))
  }
  async function unmountPage() { await React.act(async () => root.render(null)) }
  async function choose(label, text) {
    await React.act(async () => document.querySelector('[role="combobox"][aria-label="' + label + '"]').click())
    const option = [...document.querySelectorAll('[role="option"]')].find(node => node.textContent === text)
    assert.ok(option, text)
    await React.act(async () => option.click())
  }
  async function changeDraft() { await choose('modelTitle · modelProvider', 'q'); await choose('modelTitle · modelName', 'new') }
  const submit = () => document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
  const status = () => document.querySelector('[role="status"]').textContent
  const button = text => [...document.querySelectorAll('button')].find(node => node.textContent === text)
  t.after(async () => {
    await React.act(async () => root.unmount())
    cleanups.reverse().forEach(fn => fn())
    dom.window.close()
    for (const [key, descriptor] of Object.entries(previous)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  })
  return { calls, registrations, modules, load, render, unmountPage, changeDraft, submit, status, button }
}

test('default model initial GET failure retries in the mounted generated bundle without premature POST', async t => {
  let reads = 0
  const H = await harness(t, async () => ++reads === 1 ? { ok: false } : reply())
  await H.render()
  assert.equal(H.status(), 'modelLoadFailed')
  assert.equal(H.button('modelSave').disabled, true)
  assert.ok([...document.querySelectorAll('[role="combobox"]')].every(node => node.disabled || node.getAttribute('aria-disabled') === 'true'))
  await React.act(async () => H.button('modelRetry').click())
  assert.equal(H.calls.length, 2)
  assert.ok(H.calls.every(call => call.method === 'GET' && call.path === '/api/workbench/model-defaults'))
  assert.equal(H.calls[0].signal.aborted, true, 'retry cleans the previous request lifetime')
  assert.equal(H.status(), '')
  assert.equal(H.button('modelSave').disabled, true)
  await H.changeDraft()
  assert.equal(H.button('modelSave').disabled, false)
})

test('failed POST preserves the edited route and retries on explicit Save; concurrent submit is suppressed', async t => {
  let writes = 0
  const pending = deferred()
  const H = await harness(t, async call => {
    if (call.method === 'GET') return reply()
    if (++writes === 1) return { ok: false }
    return pending.promise
  })
  await H.render(); await H.changeDraft()
  await React.act(async () => H.submit())
  assert.equal(H.status(), 'modelSaveFailed')
  assert.equal(H.button('modelSave').disabled, false)
  assert.equal(document.querySelector('[aria-label="modelTitle · modelName"]').textContent, 'new')
  assert.deepEqual(JSON.parse(H.calls.at(-1).body), { route: NEXT })
  await React.act(async () => { H.submit(); H.submit() })
  assert.equal(writes, 2)
  assert.equal(H.button('modelSave').disabled, true)
  assert.deepEqual(JSON.parse(H.calls.at(-1).body), { route: NEXT })
  await React.act(async () => pending.resolve(reply(NEXT)))
  assert.equal(H.status(), 'modelSaved')
  assert.equal(H.button('modelSave').disabled, true)
})

test('unmount aborts pending GET and ignores its late response after a new form mounts', async t => {
  const pending = deferred()
  const H = await harness(t, (_call, calls) => calls.length === 1 ? pending.promise : Promise.resolve(reply(NEXT)))
  await H.render()
  const first = H.calls[0]
  await H.unmountPage()
  assert.equal(first.signal.aborted, true)
  await H.render()
  await React.act(async () => pending.resolve(reply(BASE)))
  assert.equal(document.querySelector('[aria-label="modelTitle · modelName"]').textContent, 'new')
  assert.equal(H.status(), '')
})

for (const finish of ['resolve', 'reject']) {
  test('unmount aborts pending POST and ignores late ' + finish + ' on a replacement form', async t => {
    const pending = deferred()
    const H = await harness(t, async call => call.method === 'POST' ? pending.promise : reply())
    await H.render(); await H.changeDraft()
    await React.act(async () => H.submit())
    const save = H.calls.at(-1)
    await H.unmountPage()
    assert.equal(save.signal.aborted, true)
    await H.render()
    await React.act(async () => { if (finish === 'resolve') pending.resolve(reply(NEXT)); else pending.reject(new Error('late transport failure')) })
    assert.equal(document.querySelector('[aria-label="modelTitle · modelName"]').textContent, 'm')
    assert.equal(H.status(), '')
    assert.equal(H.button('modelSave').disabled, true)
    await H.unmountPage()
  })
}

test('same-page bundle reload and rc.4 unknown optional icon slot preserve native and plugin-detail registration', async t => {
  const H = await harness(t, async () => reply(), { unknownIcon: true })
  assert.ok(H.registrations.has('settings.section:' + SELF))
  assert.ok(H.registrations.has('plugins.bundle.config:' + SELF))
  assert.equal(H.registrations.has('settings.section.icon:' + SELF), false)
  await H.render()
  assert.ok(document.querySelector('form[aria-label="modelTitle"]'))
  await H.unmountPage()
  H.load()
  assert.equal(H.modules.length, 2)
  await H.render()
  assert.equal(H.calls.length, 2)
  assert.ok(H.registrations.has('plugins.bundle.config:' + SELF))
})
