// Linear FDE-8：Workbench 广告位。侧栏审核主页面（列表页）末尾放 review-list，会话「审核」标签末尾放 review-conversation；
// Workbench 没提供 workbenchAds 时不显示，设置页不显示。用发布的 client.js、真实 React 与真实 Remote（临时目录）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { COMMIT, makeFixture, readyModels } from './helpers.js'
import { defineReviewRemote } from '../lib/host/remote-core.js'

const require = createRequire(import.meta.url)
let JSDOM, React
try {
  ({ JSDOM } = require('jsdom'))
  React = require('react')
  require.resolve('react-dom/client')
} catch {
  JSDOM = null
}
const options = { skip: !JSDOM && 'development React / jsdom not installed' }

class FakeBase { constructor(ctx) { this.ctx = ctx } }
const SERVICE = { AdSlot: ({ placement }) => React.createElement('aside', { 'data-ad': placement }) }

async function mount(t, { service } = {}) {
  const fx = await makeFixture(t)
  const Cls = defineReviewRemote({ Base: FakeBase, Remote: () => () => {}, modelSettings: readyModels(), registry: () => fx.registry, clock: fx.clock.date })
  const remote = new Cls({ typert: { register() {} }, invocation: { peer: { principal: { kind: 'owner' } } } }, { root: fx.root })
  const board = await remote.localService()
  await board.submit({ kind: 'ai', sessionId: 's-alpha' }, { workspaceId: 'ws-alpha', ...COMMIT, title: 'A' })

  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' })
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']
  const previous = Object.fromEntries(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  let plugin
  dom.window.__ModuleLoader__ = { load: (mod) => { plugin = mod.factory(() => React) } }
  dom.window.eval(readFileSync(new URL('../client.js', import.meta.url), 'utf8'))

  const registered = []
  const disposers = []
  const ctx = {
    slots: {
      inject(_name, factory) { return factory() },
      register(meta, component) { registered.push({ meta, component }); return () => {} },
    },
    locale: { register: () => () => {}, bind: () => (key) => key },
    layout: { panelInfo: { getSnapshot: () => ({}) }, selectPanel() {} },
    remote: { $mount: async () => {} },
    get: (name) => (name === 'remote.review' ? remote : name === 'workbenchAds' ? service : undefined),
    inject() {},
    effect: (fn) => { const off = fn(); if (typeof off === 'function') disposers.push(off) },
  }
  await plugin.apply(ctx)
  const find = (name) => registered.find((r) => r.meta.name === name)

  const { createRoot } = require('react-dom/client')
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await React.act(async () => root.unmount())
    while (disposers.length) disposers.pop()()
    dom.window.close()
    for (const [k, d] of Object.entries(previous)) d ? Object.defineProperty(globalThis, k, d) : delete globalThis[k]
  })
  const settle = async () => { for (let i = 0; i < 20; i += 1) await React.act(async () => { await new Promise((r) => setTimeout(r, 10)) }) }
  const render = async (element) => {
    await React.act(async () => root.render(element))
    await settle()
  }
  const until = async (check) => {
    const end = Date.now() + 15000
    for (;;) {
      try { return check() } catch (error) { if (Date.now() > end) throw error }
      await React.act(async () => { await new Promise((r) => setTimeout(r, 50)) })
    }
  }
  const $ = (s) => document.querySelector(s)
  const $$ = (s) => [...document.querySelectorAll(s)]
  return { find, render, settle, until, $, $$ }
}

// 广告位必须是内容区最后一个元素（出现时不推动上方内容）。
function assertAdLast(page, placement) {
  const ads = page.$$('[data-ad]')
  assert.deepEqual(ads.map((n) => n.getAttribute('data-ad')), [placement])
  const content = page.$('.rvw-content')
  assert.equal(content.lastElementChild, ads[0].parentElement, 'ad wrapper is the last child of the content')
  const css = [...page.$$('style')].map((n) => n.textContent).join('\n')
  assert.match(css, /\.rvw-content\{[^}]*min-height:100%/, 'content fills the page height')
  assert.match(css, /\.rvw-ad\{margin-top:auto;/, 'the recommendation sits at the bottom of the page')
}

test('侧栏审核主页面：列表末尾出现 review-list 广告位；进入详情页不显示', options, async (t) => {
  const page = await mount(t, { service: SERVICE })
  const main = page.find('main')
  const props = main.meta.inject()
  await page.render(React.createElement(main.component, props))
  await page.until(() => assert.deepEqual(page.$$('.rvw-item-name').map((n) => n.textContent), ['A']))
  assertAdLast(page, 'review-list')
  await React.act(async () => props.routeStore.set({ route: { ...props.routeStore.get().route, name: 'detail', detailWorkspaceId: 'ws-alpha', reviewId: 'missing' } }))
  await page.settle()
  await page.until(() => assert.equal(page.$('[data-ad]'), null))
})

test('会话「审核」标签：内容末尾出现 review-conversation 广告位', options, async (t) => {
  const page = await mount(t, { service: SERVICE })
  const view = page.find('conversation.view')
  await page.render(React.createElement(view.component, view.meta.inject('s-alpha')))
  await page.until(() => assert.deepEqual(page.$$('.rvw-item-name').map((n) => n.textContent), ['A']))
  assertAdLast(page, 'review-conversation')
})

test('没有 workbenchAds 服务时主页面与会话标签都不显示广告位', options, async (t) => {
  const page = await mount(t, { service: undefined })
  const main = page.find('main')
  await page.render(React.createElement(main.component, main.meta.inject()))
  await page.until(() => assert.deepEqual(page.$$('.rvw-item-name').map((n) => n.textContent), ['A']))
  assert.equal(page.$('[data-ad]'), null)
  assert.equal(page.$('.rvw-ad'), null)
  const view = page.find('conversation.view')
  await page.render(React.createElement(view.component, view.meta.inject('s-alpha')))
  await page.until(() => assert.deepEqual(page.$$('.rvw-item-name').map((n) => n.textContent), ['A']))
  assert.equal(page.$('[data-ad]'), null)
})

test('设置页（settings.section / workbench.component.settings / plugins.row.config）不显示广告位', options, async (t) => {
  const page = await mount(t, { service: SERVICE })
  for (const name of ['settings.section', 'workbench.component.settings', 'plugins.row.config']) {
    const entry = page.find(name)
    await page.render(React.createElement(entry.component, { view: 'page' }))
    await page.until(() => assert.ok(page.$('#root').children.length > 0, name + ' renders'))
    assert.equal(page.$('[data-ad]'), null, name)
  }
})
