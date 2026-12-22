import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { test } from 'node:test'
const require = createRequire(import.meta.url)
const React = require('react')
const { createRoot } = require('react-dom/client')
const { JSDOM } = require('jsdom')

const PNG = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64')
const classic = (n) => ({ token: String(n).repeat(24).slice(0, 24), format: 'classic', link: 'https://srv.buysellads.com/ads/click/x/' + n, viaLink: 'https://discover.buysellads.com/carbon', company: 'Acme', description: 'No vendor lock-in ' + n, image: { mime: 'image/png', data: PNG, width: 130, height: 100 } })
const COVER = { token: 'c'.repeat(24), format: 'cover', link: 'https://srv.buysellads.com/ads/click/x/B', viaLink: 'https://discover.buysellads.com/carbon', company: 'Google Cloud', description: 'Build agents.', tagline: 'Agent Platform', callToAction: 'Start Free', backgroundColor: '#9295A0', image: { mime: 'image/png', data: PNG, width: 180, height: 180 }, logo: { mime: 'image/png', data: PNG, width: 125, height: 50 } }
const PROMOS = [
  { id: 'aliyun-ecs', title: '阿里云服务器', text: 'ECS · 轻量应用服务器', offer: '新用户特惠', url: 'https://www.aliyun.com/minisite/goods?userCode=a', titleEn: 'Alibaba Cloud servers', textEn: 'ECS', offerEn: 'New-user offers' },
  { id: 'tencent-lighthouse', title: '腾讯云服务器', text: '轻量应用服务器特惠', url: 'https://curl.qcloud.com/b' },
]

async function mount({ slot, serve = () => ({ ok: true, enabled: true, ad: null }), placement = 'review-list', language = 'zh' }) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://workbench.test', pretendToBeVisual: true })
  const keys = ['window', 'document', 'navigator', 'IS_REACT_ACT_ENVIRONMENT']
  const previous = Object.fromEntries(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const [k, v] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, k, { value: v, configurable: true })
  const observers = []
  class FakeIO { constructor(cb) { this.cb = cb; observers.push(this) } observe(el) { this.el = el } disconnect() { this.off = true } }
  const intervals = new Set()
  const fakeSetInterval = (fn) => { const id = { fn }; intervals.add(id); return id }
  const fakeClearInterval = (id) => intervals.delete(id)
  const created = [], revoked = []
  const U = { createObjectURL: () => { const u = 'blob:test/' + created.length; created.push(u); return u }, revokeObjectURL: (u) => revoked.push(u) }
  const calls = []
  let serves = 0
  const fetch = async (path, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    const answer = body.op === 'slot' ? slot : body.op === 'serve' ? serve(serves++) : { ok: true }
    return { ok: true, json: async () => answer }
  }
  let plugin
  dom.window.__ModuleLoader__ = { load: mod => { plugin = mod.factory(() => React) } }
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window: dom.window, document: dom.window.document, __DSH_TRANSPORT__: { fetch }, AbortController, queueMicrotask, URL: U, Blob, atob, IntersectionObserver: FakeIO, setTimeout, clearTimeout, setInterval: fakeSetInterval, clearInterval: fakeClearInterval })
  const provided = new Map()
  plugin.apply({
    get: (name) => provided.get(name), effect(fn) { fn() },
    locale: { register() {}, bind: () => (k) => k === 'adLabel' ? (language === 'en' ? 'Recommended' : '推荐') : k === 'language' ? language : k },
    reflect: { provide(name, value) { provided.set(name, value); return () => provided.delete(name) } },
    layout: { panelInfo: { subscribe() { return () => {} } } },
    slots: { inject() {}, register() { return () => {} }, entriesOfSlot() { return [] }, subscribe() { return () => {} } },
  })
  const { AdSlot } = provided.get('workbenchAds')
  const root = createRoot(document.getElementById('root'))
  const settle = async () => { for (let i = 0; i < 4; i++) await React.act(async () => {}) }
  await React.act(async () => { root.render(React.createElement(AdSlot, { placement })) })
  await settle()
  const entry = (ratio) => [{ intersectionRatio: ratio, boundingClientRect: { width: 300, height: 120 } }]
  const env = {
    dom, calls, observers, created, revoked,
    shown: () => { const a = document.querySelector('.wb-ad-link'); return a ? (a.dataset.promo || a.getAttribute('href')) : null },
    async setVisible(ratio) { await React.act(async () => { for (const io of observers.filter(o => !o.off)) io.cb(entry(ratio)) }) },
    async tick(n) { for (let i = 0; i < n; i++) await React.act(async () => { for (const id of [...intervals]) id.fn() }); await settle() },
    async cleanup() {
      await React.act(async () => root.unmount())
      for (const [k, d] of Object.entries(previous)) d ? Object.defineProperty(globalThis, k, d) : delete globalThis[k]
    },
  }
  return env
}

test('promotions share one box and rotate every 30 visible seconds', async () => {
  const env = await mount({ slot: { ok: true, carbon: false, promotions: PROMOS } })
  try {
    assert.deepEqual(env.calls.map(c => c.op), ['slot'], 'no Carbon request when Carbon is off')
    const first = env.shown()
    assert.ok(PROMOS.some(p => p.id === first))
    const link = document.querySelector('.wb-ad-link')
    assert.equal(link.getAttribute('rel'), 'sponsored noopener')
    assert.equal(link.getAttribute('target'), '_blank')
    assert.equal(document.querySelector('aside.wb-ad-slot').getAttribute('aria-label'), '推荐')
    assert.equal(document.querySelector('.wb-ad-tag').textContent, '推荐', 'labelled 推荐, no Carbon attribution on our own promotion')
    assert.equal(document.body.textContent.includes('广告'), false)
    assert.equal(document.querySelectorAll('.wb-ad-card').length, 1)
    await env.tick(40)
    assert.equal(env.shown(), first, 'hidden or out of view: no rotation')
    await env.setVisible(0.6)
    await env.tick(29)
    assert.equal(env.shown(), first)
    await env.tick(1)
    const second = env.shown()
    assert.notEqual(second, first)
    assert.ok(PROMOS.some(p => p.id === second))
    await env.tick(30)
    assert.equal(env.shown(), first, 'cycles back')
  } finally { await env.cleanup() }
})

test('Carbon comes first, is requested fresh each time it comes around, and shares the box with promotions', async () => {
  const env = await mount({ slot: { ok: true, carbon: true, promotions: [PROMOS[0]] }, serve: (n) => ({ ok: true, enabled: true, ad: classic(n + 1) }) })
  try {
    assert.equal(env.shown(), classic(1).link)
    assert.match(document.querySelector('.wb-ad-tag').textContent, /^推荐·ads via Carbon$/)
    const via = [...document.querySelectorAll('.wb-ad-tag a')].find(a => a.textContent === 'ads via Carbon')
    assert.ok(via && !document.querySelector('.wb-ad-link').contains(via), 'attribution is a separate link')
    assert.equal(document.querySelector('.wb-ad-title').textContent, 'Acme')
    assert.equal(document.querySelector('.wb-ad-desc').textContent, 'No vendor lock-in 1')
    const img = document.querySelector('.wb-ad-logo img')
    await React.act(async () => { img.dispatchEvent(new env.dom.window.Event('load')); img.dispatchEvent(new env.dom.window.Event('load')) })
    assert.equal(env.calls.filter(c => c.op === 'rendered').length, 1)
    await env.setVisible(0.6)
    await env.tick(30)
    assert.equal(env.shown(), 'aliyun-ecs')
    assert.equal(document.querySelectorAll('.wb-ad-card').length, 1)
    assert.ok(env.revoked.includes(env.created[0]), 'image URL released when the Carbon ad leaves')
    await env.setVisible(0.6)
    await env.tick(30)
    assert.equal(env.shown(), classic(2).link)
    assert.equal(env.calls.filter(c => c.op === 'serve').length, 2, 'one request per Carbon ad shown, no cached response')
  } finally { await env.cleanup() }
})

test('Carbon without fill falls back to our promotion and is not requested again', async () => {
  const env = await mount({ slot: { ok: true, carbon: true, promotions: PROMOS }, serve: () => ({ ok: true, enabled: true, ad: null, reason: 'empty' }) })
  try {
    assert.ok(PROMOS.some(p => p.id === env.shown()))
    await env.setVisible(0.6)
    await env.tick(90)
    assert.equal(env.calls.filter(c => c.op === 'serve').length, 1)
  } finally { await env.cleanup() }
})

test('viewed is reported once after a full second in view for a Carbon ad', async () => {
  const env = await mount({ slot: { ok: true, carbon: true, promotions: [] }, serve: () => ({ ok: true, enabled: true, ad: classic(1) }) })
  try {
    const entry = (ratio) => [{ intersectionRatio: ratio, boundingClientRect: { width: 300, height: 120 } }]
    const io = env.observers.find(o => !o.off)
    await React.act(async () => { io.cb(entry(0.6)) })
    await React.act(async () => { io.cb(entry(0.1)) })
    await new Promise(r => setTimeout(r, 1100))
    assert.equal(env.calls.filter(c => c.op === 'viewed').length, 0)
    await React.act(async () => { io.cb(entry(0.6)) })
    await React.act(async () => { await new Promise(r => setTimeout(r, 1100)) })
    assert.equal(env.calls.filter(c => c.op === 'viewed').length, 1)
    assert.equal(env.calls.filter(c => c.op === 'serve').length, 1, 'a single item never rotates')
  } finally { await env.cleanup() }
})

test('Cover ads use the same card with their logo and call to action; English promotion text follows the locale', async () => {
  let env = await mount({ slot: { ok: true, carbon: true, promotions: [] }, serve: () => ({ ok: true, enabled: true, ad: COVER }) })
  try {
    assert.equal(document.querySelector('.wb-ad-card').dataset.kind, 'carbon')
    assert.equal(document.querySelector('.wb-ad-title').textContent, 'Google Cloud')
    assert.equal(document.querySelector('.wb-ad-offer').textContent, '✦Start Free')
    assert.ok(document.querySelector('.wb-ad-logo img').getAttribute('src').startsWith('blob:'))
  } finally { await env.cleanup() }
  env = await mount({ slot: { ok: true, carbon: false, promotions: [PROMOS[0]] }, language: 'en' })
  try {
    assert.equal(document.querySelector('.wb-ad-title').textContent, 'Alibaba Cloud servers')
    assert.equal(document.querySelector('.wb-ad-offer').textContent, '✦New-user offers')
    assert.equal(document.querySelector('.wb-ad-tag').textContent, 'Recommended')
  } finally { await env.cleanup() }
})

test('a promotion card shows title, description and the highlighted offer; no offer means no offer line', async () => {
  let env = await mount({ slot: { ok: true, carbon: false, promotions: [PROMOS[0]] } })
  try {
    assert.equal(document.querySelector('.wb-ad-title').textContent, '阿里云服务器')
    assert.equal(document.querySelector('.wb-ad-desc').textContent, 'ECS · 轻量应用服务器')
    assert.equal(document.querySelector('.wb-ad-offer').textContent, '✦新用户特惠')
    assert.equal(document.querySelector('.wb-ad-link').getAttribute('aria-label'), '阿里云服务器 · ECS · 轻量应用服务器 · 新用户特惠')
  } finally { await env.cleanup() }
  env = await mount({ slot: { ok: true, carbon: false, promotions: [PROMOS[1]] } })
  try { assert.equal(document.querySelector('.wb-ad-offer'), null) } finally { await env.cleanup() }
})

test('nothing configured, a bad answer or a bad placement render nothing', async () => {
  for (const [slot, placement, serve] of [[{ ok: true, carbon: false, promotions: [] }], [{ ok: true, carbon: true, promotions: [] }, undefined, () => ({ ok: true, enabled: true, ad: { ...COVER, backgroundColor: 'red' } })], [{ ok: true, carbon: false, promotions: PROMOS }, 'Bad Name']]) {
    const env = await mount({ slot, placement, serve })
    try {
      assert.equal(document.getElementById('root').innerHTML, '')
      if (placement) assert.equal(env.calls.length, 0)
    } finally { await env.cleanup() }
  }
})

test('a promotion shows its site icon in the image area, and the cloud icon without one', async () => {
  const ICON = { mime: 'image/x-icon', data: Buffer.from('0000010001', 'hex').toString('base64') }
  let env = await mount({ slot: { ok: true, carbon: false, promotions: [{ ...PROMOS[0], icon: ICON }] } })
  try {
    const img = document.querySelector('.wb-ad-logo img')
    assert.ok(img && img.getAttribute('src').startsWith('blob:'))
    assert.equal(document.querySelector('.wb-ad-logo svg'), null)
  } finally { await env.cleanup() }
  assert.ok(env.revoked.length >= 1, 'icon object URL released')
  env = await mount({ slot: { ok: true, carbon: false, promotions: [PROMOS[1]] } })
  try { assert.ok(document.querySelector('.wb-ad-logo svg')) } finally { await env.cleanup() }
})
