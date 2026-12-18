// 右侧栏面板（Linear A4A-2203）：注册只在 sidebarRightTabs 与 slots 同时存在时发生；类型 / 卡片 / 面板的 id、
// 卸载时两者一起释放；面板渲染 WorkspaceTab 并带会话 id；「已读」只在面板可见时算；会话头部标签照常注册。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { makeFixture, COMMIT } from './helpers.js'
import { defineReviewRemote } from '../lib/host/remote-core.js'
import { readyModels } from './helpers.js'

const require = createRequire(import.meta.url)
const { createViewingClaims } = require('../client/src/viewing-claims.js')
const { registerRightSidebar, SEAT_ID, SEAT_KIND, GUIDE_ORDER, SLOT } = require('../client/src/sidebar-seat.js')
const { createApi } = require('../client/src/api.js')
const { zh } = require('../client/src/i18n.js')

// ---- 假宿主：ctx.inject 等服务出现、ctx.effect 收集清理、slots / sidebarRightTabs 记录注册 ---------------------------------
function fakeHost({ withTabs = true, withSlots = true, extraServices = {} } = {}) {
  const log = { types: [], bodies: [], off: [], injected: [] }
  const tabs = {
    register(descriptor) {
      log.types.push(descriptor)
      return () => { log.off.push('type'); log.types.splice(log.types.indexOf(descriptor), 1) }
    },
  }
  const slots = {
    inject(name, factory) {
      log.injected.push(name)
      const off = factory()
      return () => { off() }
    },
    register(meta, component) {
      const entry = { meta, component }
      log.bodies.push(entry)
      return () => { log.off.push('body'); log.bodies.splice(log.bodies.indexOf(entry), 1) }
    },
  }
  const services = { ...extraServices }
  if (withTabs) services.sidebarRightTabs = tabs
  if (withSlots) services.slots = slots
  const disposers = []
  const waiting = []
  const child = { get: (name) => services[name], effect: (fn) => { const d = fn(); if (typeof d === 'function') disposers.push(d) } }
  const ctx = {
    get: (name) => services[name],
    effect: child.effect,
    inject(names, callback) {
      const ready = () => names.every((n) => services[n] !== undefined)
      if (ready()) callback(child)
      else waiting.push({ ready, callback })
      return { dispose() {} }
    },
  }
  return {
    ctx, log, services, tabs, slots,
    provide(name, value) { services[name] = value; for (const w of waiting.splice(0)) { if (w.ready()) w.callback(child); else waiting.push(w) } },
    disposeAll() { while (disposers.length) disposers.pop()() },
  }
}

function makeDeps(dot) {
  const claims = createViewingClaims(dot || { setViewing() {} })
  return { ns: 'dshLocal.review', tBound: (key) => zh[key] ?? key, claims, shared: { api: {}, tBound: (key) => zh[key] ?? key } }
}

test('服务齐全：注册一个右侧栏类型（id / kind / 卡片 / 保持挂载）和一个面板 slot（同 id、locale）', () => {
  const host = fakeHost()
  registerRightSidebar(host.ctx, makeDeps())
  assert.equal(host.log.types.length, 1)
  const type = host.log.types[0]
  assert.equal(type.id, '@dsh-local/review/right')
  assert.equal(SEAT_ID, '@dsh-local/review/right')
  assert.equal(type.kind, 'workbench-review')
  assert.equal(SEAT_KIND, 'workbench-review')
  assert.equal(type.keepMounted, true)
  assert.equal(type.title(), '审核')
  assert.equal(type.guide.length, 1)
  const [guide] = type.guide
  assert.equal(guide.id, 'review')
  assert.equal(guide.order, 33)
  assert.equal(GUIDE_ORDER, 33)
  assert.equal(guide.title(), '审核')
  assert.equal(guide.description(), '', '卡片没有说明文字')
  assert.equal(typeof guide.icon, 'function')
  assert.ok(guide.icon({ size: 20 }) && guide.icon().props.size === 16 && guide.icon({ size: 20 }).props.size === 20)
  assert.deepEqual(host.log.injected, [SLOT])
  assert.equal(SLOT, 'sidebar.right.pane.tab')
  assert.equal(host.log.bodies.length, 1)
  assert.deepEqual(host.log.bodies[0].meta, { name: 'sidebar.right.pane.tab', key: '@dsh-local/review/right', locale: 'dshLocal.review' })
})

test('服务缺一个：什么也不注册、不报错；服务后到时才注册', () => {
  for (const options of [{ withTabs: false }, { withSlots: false }, { withTabs: false, withSlots: false }]) {
    const host = fakeHost(options)
    registerRightSidebar(host.ctx, makeDeps())
    assert.equal(host.log.types.length, 0)
    assert.equal(host.log.bodies.length, 0)
  }
  const host = fakeHost({ withTabs: false })
  registerRightSidebar(host.ctx, makeDeps())
  assert.equal(host.log.types.length, 0)
  host.provide('sidebarRightTabs', host.tabs)
  assert.equal(host.log.types.length, 1, '服务出现后注册')
  assert.equal(host.log.bodies.length, 1)
  // 服务对象不可用（没有 register / inject）时同样静默
  const broken = fakeHost({ extraServices: {} })
  broken.services.sidebarRightTabs = {}
  broken.services.slots = { inject: 1 }
  registerRightSidebar(broken.ctx, makeDeps())
  assert.equal(broken.log.types.length, 0)
})

test('卸载：类型与面板 slot 一起释放，重复释放不抛', () => {
  const host = fakeHost()
  registerRightSidebar(host.ctx, makeDeps())
  assert.equal(host.log.types.length + host.log.bodies.length, 2)
  host.disposeAll()
  assert.equal(host.log.types.length, 0)
  assert.equal(host.log.bodies.length, 0)
  assert.deepEqual([...host.log.off].sort(), ['body', 'type'])
})

test('「正在查看」按句柄计数：头部标签与右侧栏同时打开时，一个关掉不会让另一个失效', () => {
  const calls = []
  const claims = createViewingClaims({ setViewing: (v) => calls.push(v) })
  const a = claims.claim()
  const b = claims.claim()
  a.setViewing(true)
  b.setViewing(true)
  assert.equal(claims.count(), 2)
  a.setViewing(false)
  assert.equal(claims.count(), 1)
  assert.equal(calls.at(-1), true, '仍有一个在看')
  b.setViewing(false)
  assert.equal(calls.at(-1), false)
  b.setViewing(false)
  assert.equal(claims.count(), 0)
})

test('入口：服务齐全时头部标签与右侧栏都注册；没有右侧栏服务时头部标签照常注册', async (t) => {
  const { NAMESPACE } = require('../client/src/contract.js')
  const entry = require('../client/src/entry.js')
  const run = async (hostOptions) => {
    const host = fakeHost(hostOptions)
    const registered = []
    const slotsFake = {
      inject(name, factory) { return factory() },
      register(meta, component) { registered.push({ meta, component }); return () => {} },
    }
    if (host.services.slots) host.services.slots = slotsFake
    const remote = { getPendingCounts: async () => ({ ok: true, value: { total: 0 } }) }
    const types = []
    if (host.services.sidebarRightTabs) host.services.sidebarRightTabs = { register(d) { types.push(d); return () => {} } }
    const ctx = {
      ...host.ctx,
      slots: slotsFake,
      locale: { register: () => () => {}, bind: () => (key) => key },
      layout: { panelInfo: { getSnapshot: () => ({}) }, selectPanel() {} },
      remote: { $mount: async () => {} },
      get: (name) => (name === 'remote.' + NAMESPACE ? remote : name === 'slots' ? slotsFake : host.services[name]),
    }
    const disposers = []
    ctx.effect = (fn) => { const d = fn(); if (typeof d === 'function') disposers.push(d) }
    // ctx.inject 按本测试的服务表工作
    ctx.inject = (names, cb) => { const ok = names.every((n) => ctx.get(n) !== undefined); if (ok) cb({ get: ctx.get, effect: ctx.effect }) }
    await entry.apply(ctx)
    t.after(() => { while (disposers.length) disposers.pop()() })
    return { registered, types }
  }
  const full = await run({})
  assert.ok(full.registered.some((r) => r.meta.name === 'conversation.view' && r.meta.id === '@dsh-local/review:workspace'))
  assert.ok(full.registered.some((r) => r.meta.name === 'sidebar.right.pane.tab' && r.meta.key === '@dsh-local/review/right'))
  assert.equal(full.types.length, 1)
  assert.equal(full.types[0].guide[0].order, 33)
  const bare = await run({ withTabs: false })
  assert.ok(bare.registered.some((r) => r.meta.name === 'conversation.view'), '头部标签照常注册')
  assert.equal(bare.registered.some((r) => r.meta.name === 'sidebar.right.pane.tab'), false)
  assert.equal(bare.types.length, 0)
})

// ---- DOM：面板主体 -------------------------------------------------------------------------------------------------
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

async function mountSeat(t, opts = {}) {
  const { useTabInfo } = opts
  const sessionId = 'sessionId' in opts ? opts.sessionId : 's-beta'
  const fx = await makeFixture(t)
  const Cls = defineReviewRemote({ Base: FakeBase, Remote: () => () => {}, modelSettings: readyModels(), registry: () => fx.registry, clock: fx.clock.date })
  const remote = new Cls({ typert: { register() {} }, invocation: { peer: { principal: { kind: 'owner' } } } }, { root: fx.root })
  const board = await remote.localService()
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const { createRoot } = require('react-dom/client')
  const viewing = []
  const dot = { setViewing: (v) => viewing.push(v) }
  const host = fakeHost()
  const tBound = (key) => zh[key] ?? key
  registerRightSidebar(host.ctx, { ns: 'dshLocal.review', tBound, claims: createViewingClaims(dot), shared: { api: createApi(remote), tBound } })
  const Body = host.log.bodies[0].component
  const root = createRoot(document.getElementById('root'))
  const settle = async () => { for (let i = 0; i < 80; i += 1) await React.act(async () => { await new Promise((r) => setTimeout(r, 10)) }) }
  const render = async (props) => { await React.act(async () => root.render(React.createElement(Body, props))); await settle() }
  await render({ sessionId, useTabInfo })
  t.after(() => { root.unmount(); dom.window.close() })
  // Real-time settle alone is too short on a loaded machine: poll for the expected state (up to 15s) instead of failing on timing.
  const until = async (check) => { const end = Date.now() + 15000; for (;;) { try { return check() } catch (error) { if (Date.now() > end) throw error } await React.act(async () => { await new Promise((r) => setTimeout(r, 50)) }) } }
  return { board, remote, viewing, render, until, $: (s) => document.querySelector(s), $$: (s) => [...document.querySelectorAll(s)], settle }
}

test('面板主体：渲染 WorkspaceTab，按 tabProps.sessionId 只显示该会话工作区的审核单', options, async (t) => {
  const page = await mountSeat(t, { sessionId: 's-beta' })
  await page.board.submit({ kind: 'ai', sessionId: 's-alpha' }, { workspaceId: 'ws-alpha', ...COMMIT, title: 'A' })
  await page.board.submit({ kind: 'ai', sessionId: 's-beta' }, { workspaceId: 'ws-beta', ...COMMIT, title: 'B' })
  await React.act(async () => { page.$('button[aria-label="刷新"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  await page.settle()
  assert.ok(page.$('[data-rvw-seat] .rvw-page'))
  await page.until(() => assert.deepEqual(page.$$('.rvw-item-name').map((n) => n.textContent), ['B']))
  // 换会话：整个作用域重建，看到另一个工作区
  await page.render({ sessionId: 's-alpha' })
  await React.act(async () => { page.$('button[aria-label="刷新"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  await page.settle()
  await page.until(() => assert.deepEqual(page.$$('.rvw-item-name').map((n) => n.textContent), ['A']))
})

test('面板主体：没有会话 id 时不渲染', options, async (t) => {
  const page = await mountSeat(t, { sessionId: undefined })
  assert.equal(page.$('.rvw-page') === null, true)
  assert.equal(page.$('[data-rvw-seat]') === null, true)
})

test('已读只在面板可见时算：挂载但不可见、没有 useTabInfo 都不设 viewing；可见时设置，隐藏时放手', options, async (t) => {
  let info = { tab: { visible: false } }
  const useTabInfo = () => info
  const page = await mountSeat(t, { useTabInfo })
  assert.deepEqual(page.viewing, [], '挂载在后台：没有设置过 viewing')
  info = { tab: { visible: true } }
  await page.render({ sessionId: 's-beta', useTabInfo })
  assert.equal(page.viewing.at(-1), true, '可见：算已读')
  info = { tab: { visible: false } }
  await page.render({ sessionId: 's-beta', useTabInfo })
  assert.equal(page.viewing.at(-1), false, '隐藏：放手')
  const noInfo = await mountSeat(t, {})
  assert.deepEqual(noInfo.viewing, [], '宿主没有提供 useTabInfo：不算已读')
})
