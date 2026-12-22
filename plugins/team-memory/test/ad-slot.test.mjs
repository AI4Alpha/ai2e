import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { test } from 'node:test'
const require = createRequire(import.meta.url)
const React = require('react')
const { createRoot } = require('react-dom/client')
const { JSDOM } = require('jsdom')

// FDE-8：侧栏「记忆」页末尾放 Workbench 广告位；设置页里嵌入的同一页面不放；Workbench 没提供服务时不显示。
async function render({ embedded, service }) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://workbench.test' })
  const keys = ['window', 'document', 'navigator', 'IS_REACT_ACT_ENVIRONMENT']
  const previous = Object.fromEntries(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const [k, v] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, k, { value: v, configurable: true })
  const fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, configured: true, scopes: [], status: { state: 'ok' } }) })
  let plugin
  dom.window.__ModuleLoader__ = { load: mod => { plugin = mod.factory(() => React) } }
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window: dom.window, document: dom.window.document, __DSH_TRANSPORT__: { fetch }, AbortController, queueMicrotask, setTimeout, clearTimeout, URL, console })
  const registrations = {}
  plugin.apply({
    get: (name) => name === 'workbenchAds' ? service : undefined,
    effect() {}, inject() {},
    locale: { register() {}, bind: () => (k) => k },
    layout: { panelInfo: { getSnapshot: () => ({}) }, selectPanel() {} },
    slots: { inject(_name, fn) { fn() }, register(options, component) { registrations[options.name + ':' + (options.key || options.id || '')] = { options, component }; return () => {} } },
  })
  const main = Object.values(registrations).find(r => r.options.name === 'main')
  const root = createRoot(document.getElementById('root'))
  await React.act(async () => { root.render(React.createElement(main.component, { ...main.options.inject(), embedded })) })
  await React.act(async () => {})
  const html = document.getElementById('root').innerHTML
  await React.act(async () => root.unmount())
  for (const [k, d] of Object.entries(previous)) d ? Object.defineProperty(globalThis, k, d) : delete globalThis[k]
  return html
}

const service = { AdSlot: ({ placement }) => React.createElement('aside', { 'data-ad': placement }) }

test('the memory page ends with the Workbench ad slot', async () => {
  assert.match(await render({ embedded: false, service }), /data-ad="memory-page"/)
})

test('the same page embedded in settings has no ad, nor does a missing service', async () => {
  assert.doesNotMatch(await render({ embedded: true, service }), /data-ad=/)
  assert.doesNotMatch(await render({ embedded: false, service: undefined }), /data-ad=/)
})

test('the per-turn memory bar shows no recommendation, collapsed or expanded', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://workbench.test' })
  const keys = ['window', 'document', 'navigator', 'IS_REACT_ACT_ENVIRONMENT']
  const previous = Object.fromEntries(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const [k, v] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, k, { value: v, configurable: true })
  const fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, activity: { recalled: [{ name: '个人', text: '记忆', datasetId: 'd' }], writes: [], searches: 0, resident: 0 } }) })
  let plugin
  dom.window.__ModuleLoader__ = { load: mod => { plugin = mod.factory(() => React) } }
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window: dom.window, document: dom.window.document, __DSH_TRANSPORT__: { fetch }, AbortController, queueMicrotask, setTimeout, clearTimeout, URL, console })
  const registrations = []
  plugin.apply({
    get: (name) => name === 'workbenchAds' ? service : undefined,
    effect() {}, inject() {},
    locale: { register() {}, bind: () => (k) => k },
    layout: { panelInfo: { getSnapshot: () => ({}) }, selectPanel() {} },
    slots: { inject(_name, fn) { fn() }, register(options, component) { registrations.push({ options, component }); return () => {} } },
  })
  const bar = registrations.find(r => r.options.name === 'conversation.chat.turnTail')
  const root = createRoot(document.getElementById('root'))
  try {
    await React.act(async () => { root.render(React.createElement(bar.component, { ...bar.options.inject('s1'), turn: { turn: 1, status: 'closed' } })) })
    await React.act(async () => {})
    assert.ok(document.querySelector('.tmm-bar'))
    assert.equal(document.querySelector('[data-ad]'), null, 'collapsed: no ad')
    await React.act(async () => { document.querySelector('.tmm-bar-head').click() })
    assert.ok(document.querySelector('.tmm-bar-list'), 'expanded')
    assert.equal(document.querySelector('[data-ad]'), null, 'expanded: no recommendation either')
  } finally {
    await React.act(async () => root.unmount())
    for (const [k, d] of Object.entries(previous)) d ? Object.defineProperty(globalThis, k, d) : delete globalThis[k]
  }
})
