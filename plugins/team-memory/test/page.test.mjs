import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { test } from 'node:test'
const require = createRequire(import.meta.url)
const React = require('react')
const { JSDOM } = require('jsdom')
// React DOM decides at load whether the input event exists: load it with a DOM in place so typing reaches onChange.
const boot = new JSDOM('')
for (const [k, v] of Object.entries({ window: boot.window, document: boot.window.document })) Object.defineProperty(globalThis, k, { value: v, configurable: true })
const { createRoot } = require('react-dom/client')

// 「记忆」页：先显示本机缓存再按服务端更新、无缓存时延迟出现的安静占位、空间卡片与「管理记忆」抽屉、成员的管理员角色与离开。
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ME = uuid(1), OTHER = uuid(2), TEAM = uuid(10), PERSONAL = uuid(11)
const CACHE_KEY = 'wb-cache:team-memory:v1:page'
const overview = (teamLabel = '量化组') => ({
  ok: true, configured: true, endpoint: 'https://memory.example', status: { state: 'ok' }, review: { enabled: true, last: null },
  me: { id: ME, email: 'me@example.com' },
  scopes: [{ id: PERSONAL, scope: 'personal', label: '个人全局', owned: true }, { id: TEAM, scope: 'team', label: teamLabel, owned: true }],
})
const members = (otherRole = 'writer') => [{ id: ME, email: 'me@example.com', role: 'admin' }, { id: OTHER, email: 'other@example.com', role: otherRole }]
const summary = (otherRole) => ({ ok: true, scopes: { [PERSONAL]: { count: 3 }, [TEAM]: { count: 2, members: members(otherRole) } } })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Render the sidebar page with a scripted Host: `handle(body)` returns the reply payload (or a promise of it). */
async function mount({ handle, cache, embedded = false }) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://workbench.test' })
  const keys = ['window', 'document', 'navigator', 'IS_REACT_ACT_ENVIRONMENT']
  const previous = Object.fromEntries(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const [k, v] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, k, { value: v, configurable: true })
  if (cache) dom.window.localStorage.setItem(CACHE_KEY, JSON.stringify({ v: 1, at: Date.now(), value: cache }))
  const requests = []
  const fetch = async (_input, init) => {
    const body = JSON.parse(init.body)
    requests.push(body)
    const payload = await handle(body)
    return { ok: true, status: payload.ok === false ? 409 : 200, json: async () => payload }
  }
  let plugin
  dom.window.__ModuleLoader__ = { load: (mod) => { plugin = mod.factory(() => React) } }
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
    window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, __DSH_TRANSPORT__: { fetch },
    AbortController, queueMicrotask, setTimeout, clearTimeout, URL, console,
  })
  const registrations = {}
  plugin.apply({
    get: () => undefined, effect() {}, inject() {},
    locale: { register() {}, bind: () => (k, vars) => (vars ? k + JSON.stringify(vars) : k) },
    layout: { panelInfo: { getSnapshot: () => ({}) }, selectPanel() {} },
    slots: { inject(_name, fn) { fn() }, register(options, component) { registrations[options.name + ':' + (options.key || options.id || '')] = { options, component }; return () => {} } },
  })
  const main = Object.values(registrations).find((r) => r.options.name === 'main')
  const root = createRoot(document.getElementById('root'))
  await React.act(async () => { root.render(React.createElement(main.component, { ...main.options.inject(), embedded })) })
  const $ = (selector) => document.querySelector(selector)
  const $$ = (selector) => [...document.querySelectorAll(selector)]
  const settle = async (ms = 0) => { await React.act(async () => { await sleep(ms) }) }
  const click = async (node) => { await React.act(async () => { node.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) }); await settle() }
  const type = async (node, value) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value').set
    await React.act(async () => { setter.call(node, value); node.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
  }
  const unmount = async () => {
    await React.act(async () => root.unmount())
    for (const [k, d] of Object.entries(previous)) d ? Object.defineProperty(globalThis, k, d) : delete globalThis[k]
  }
  return { dom, requests, $, $$, settle, click, type, unmount, storage: dom.window.localStorage }
}

test('cached spaces, counts and members show at once; the service answer replaces them and is cached', async () => {
  let answer
  const pending = new Promise((resolve) => { answer = resolve })
  const page = await mount({
    cache: { overview: overview('缓存团队'), summary: summary().scopes },
    handle: (body) => (body.op === 'overview' ? pending : body.op === 'summary' ? { ok: true, scopes: { [PERSONAL]: { count: 5 }, [TEAM]: { count: 7, members: members('admin') } } } : { ok: true }),
  })
  try {
    // Before the service answers: the cached copy, no placeholder.
    assert.match(page.$(`[data-scope="${TEAM}"] .tmm-name`).textContent, /缓存团队/)
    assert.equal(page.$(`[data-scope="${TEAM}"] .tmm-count`).textContent, 'count{"n":2}')
    assert.equal(page.$$(`[data-scope="${TEAM}"] .tmm-member`).length, 2)
    assert.equal(page.$('.tmm-skel'), null)
    answer(overview('量化组'))
    await page.settle(10)
    assert.match(page.$(`[data-scope="${TEAM}"] .tmm-name`).textContent, /量化组/)
    assert.equal(page.$(`[data-scope="${TEAM}"] .tmm-count`).textContent, 'count{"n":7}')
    const saved = JSON.parse(page.storage.getItem(CACHE_KEY)).value
    assert.equal(saved.overview.scopes[1].label, '量化组')
    assert.equal(saved.summary[TEAM].count, 7)
    assert.deepEqual(page.requests.map((r) => r.op), ['overview', 'summary'])
  } finally { await page.unmount() }
})

test('without a cache a quiet placeholder appears only after a short wait', async () => {
  let answer
  const pending = new Promise((resolve) => { answer = resolve })
  const page = await mount({ handle: (body) => (body.op === 'overview' ? pending : summary()) })
  try {
    assert.equal(page.$('.tmm-skel'), null, 'no flash on a fast answer')
    assert.equal(page.$('.tmm-card'), null)
    await page.settle(260)
    assert.equal(page.$$('.tmm-skel').length, 3)
    answer(overview())
    await page.settle(450)
    assert.equal(page.$('.tmm-skel'), null)
    assert.equal(page.$$('.tmm-card').length, 2)
  } finally { await page.unmount() }
})

test('manage memories opens a drawer with the list, a search of that space and delete; members stay on the page', async () => {
  const items = [{ id: uuid(20), text: '第一条', createdAt: '2026-12-06T12:00:00', author: 'me@example.com' }, { id: uuid(21), text: '第二条', createdAt: null, author: null }]
  const page = await mount({
    handle: (body) => {
      if (body.op === 'overview') return overview()
      if (body.op === 'summary') return summary()
      if (body.op === 'items') return { ok: true, items }
      if (body.op === 'search') return { ok: true, results: [{ datasetId: TEAM, id: uuid(21), text: '第二条', scope: { scope: 'team', label: '量化组' } }] }
      return { ok: true }
    },
  })
  try {
    await page.settle(10)
    assert.equal(page.$('.wb-drawer'), null)
    assert.equal(page.$$('.tmm-item').length, 0, 'memory lists are not on the page')
    assert.equal(page.$$(`[data-scope="${TEAM}"] .tmm-member`).length, 2)
    await page.click(page.$(`[data-scope="${TEAM}"] [data-action=manage]`))
    await page.settle(10)
    const drawer = page.$('.wb-drawer')
    assert.ok(drawer)
    assert.equal(drawer.getAttribute('role'), 'dialog')
    assert.match(page.$('.wb-drawer-title').textContent, /量化组/)
    assert.deepEqual(page.$$('.wb-drawer .tmm-item .tmm-item-title').map((n) => n.textContent), ['第一条', '第二条'])
    assert.ok(page.requests.some((r) => r.op === 'items' && r.datasetId === TEAM))
    await page.type(page.$('.wb-drawer input[type=search]'), '第二')
    await React.act(async () => { page.$('.wb-drawer form').dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true })) })
    await page.settle(10)
    assert.deepEqual(page.requests.find((r) => r.op === 'search'), { op: 'search', query: '第二', datasetIds: [TEAM] })
    assert.deepEqual(page.$$('.wb-drawer .tmm-result').map((n) => n.textContent), ['第二条'])
    assert.match(page.$('.wb-drawer-foot').textContent, /deleteScope/, 'an admin can delete the whole space')
    await page.click(page.$('.wb-drawer-close'))
    assert.equal(page.$('.wb-drawer'), null)
  } finally { await page.unmount() }
})

test('a space opened before shows its kept list at once; the service list replaces it and is kept per account', async () => {
  const kept = [{ id: uuid(30), text: '上次的记忆', createdAt: null, author: null }]
  const fresh = [{ id: uuid(31), text: '新记忆', createdAt: null, author: null }, ...kept]
  let answer
  const pending = new Promise((resolve) => { answer = resolve })
  const ITEMS_KEY = `wb-cache:team-memory:v1:items:${ME}:${TEAM}`
  const page = await mount({
    cache: { overview: overview(), summary: summary().scopes },
    handle: (body) => (body.op === 'overview' ? overview() : body.op === 'summary' ? summary() : body.op === 'items' ? pending : { ok: true }),
  })
  try {
    page.storage.setItem(ITEMS_KEY, JSON.stringify({ v: 1, at: Date.now(), value: kept }))
    await page.settle(10)
    await page.click(page.$(`[data-scope="${TEAM}"] [data-action=manage]`))
    // Before the service answers: the kept list, no placeholder.
    assert.deepEqual(page.$$('.wb-drawer .tmm-item .tmm-item-title').map((n) => n.textContent), ['上次的记忆'])
    assert.equal(page.$('.wb-drawer .tmm-skel-item'), null)
    answer({ ok: true, items: fresh })
    await page.settle(10)
    assert.deepEqual(page.$$('.wb-drawer .tmm-item .tmm-item-title').map((n) => n.textContent), ['新记忆', '上次的记忆'])
    assert.deepEqual(JSON.parse(page.storage.getItem(ITEMS_KEY)).value.map((i) => i.text), ['新记忆', '上次的记忆'])
    assert.equal(page.storage.getItem(`wb-cache:team-memory:v1:items:${OTHER}:${TEAM}`), null, 'kept under this account only')
  } finally { await page.unmount() }
})

test('an admin makes a member admin or plain member; a plain member sees no management', async () => {
  let role = 'writer'
  const page = await mount({
    handle: (body) => {
      if (body.op === 'overview') return overview()
      if (body.op === 'summary') return summary(role)
      if (body.op === 'setRole') { role = body.role; return { ok: true, members: members(role) } }
      return { ok: true }
    },
  })
  try {
    await page.settle(10)
    const row = () => page.$(`[data-member="${OTHER}"]`)
    assert.equal(row().querySelector('.tmm-member-role').textContent, 'writer')
    await page.click(row().querySelector('[data-action=make-admin]'))
    assert.deepEqual(page.requests.find((r) => r.op === 'setRole'), { op: 'setRole', datasetId: TEAM, userId: OTHER, role: 'admin' })
    assert.equal(row().querySelector('.tmm-member-role').textContent, 'admin')
    await page.click(row().querySelector('[data-action=drop-admin]'))
    assert.equal(page.requests.filter((r) => r.op === 'setRole')[1].role, 'writer')
    assert.equal(row().querySelector('.tmm-member-role').textContent, 'writer')
  } finally { await page.unmount() }

  const member = await mount({
    handle: (body) => (body.op === 'overview' ? overview() : body.op === 'summary'
      ? { ok: true, scopes: { [TEAM]: { count: 0, members: [{ id: OTHER, email: 'other@example.com', role: 'admin' }, { id: ME, email: 'me@example.com', role: 'writer' }] } } } : { ok: true }),
  })
  try {
    await member.settle(10)
    assert.equal(member.$('[data-action=make-admin]'), null)
    assert.equal(member.$('[data-action=drop-admin]'), null)
    assert.equal(member.$(`[data-scope="${TEAM}"] form`), null, 'no add-member form')
    assert.ok(member.$(`[data-scope="${TEAM}"] .tmm-members-foot button`), 'a member can still leave')
  } finally { await member.unmount() }
})

test('leaving and removing ask twice; the last admin gets a clear refusal', async () => {
  let left = false
  const page = await mount({
    handle: (body) => {
      if (body.op === 'overview') return left ? { ...overview(), scopes: overview().scopes.slice(0, 1) } : overview()
      if (body.op === 'summary') return summary()
      if (body.op === 'leave') return { ok: false, error: { code: 'LAST_ADMIN' } }
      if (body.op === 'removeMember') return { ok: true, members: members().slice(0, 1) }
      return { ok: true }
    },
  })
  try {
    await page.settle(10)
    const leave = () => page.$(`[data-scope="${TEAM}"] .tmm-members-foot button`)
    assert.equal(leave().textContent, 'leave{"kind":"scope.team"}')
    await page.click(leave())
    assert.equal(leave().textContent, 'confirmLeave')
    assert.equal(page.requests.filter((r) => r.op === 'leave').length, 0, 'first click only arms')
    await page.click(leave())
    assert.deepEqual(page.requests.find((r) => r.op === 'leave'), { op: 'leave', datasetId: TEAM })
    assert.equal(page.$('.tmm-notice').textContent, 'err.LAST_ADMIN')
    assert.equal(page.$('.tmm-notice').getAttribute('role'), 'alert')

    const remove = () => page.$(`[data-member="${OTHER}"] [data-armed], [data-member="${OTHER}"] .tmm-btn-danger`)
    await page.click(remove())
    assert.equal(page.requests.filter((r) => r.op === 'removeMember').length, 0)
    await page.click(remove())
    assert.deepEqual(page.requests.find((r) => r.op === 'removeMember'), { op: 'removeMember', datasetId: TEAM, userId: OTHER })
    assert.equal(page.$(`[data-member="${OTHER}"]`), null)
  } finally { await page.unmount() }
})

test('a member who leaves sees the space disappear', async () => {
  let left = false
  const page = await mount({
    handle: (body) => {
      if (body.op === 'overview') return left ? { ...overview(), scopes: overview().scopes.slice(0, 1) } : overview()
      if (body.op === 'summary') return { ok: true, scopes: { [TEAM]: { count: 0, members: [{ id: OTHER, email: 'other@example.com', role: 'admin' }, { id: ME, email: 'me@example.com', role: 'writer' }] } } }
      if (body.op === 'leave') { left = true; return { ok: true } }
      return { ok: true }
    },
  })
  try {
    await page.settle(10)
    const leave = page.$(`[data-scope="${TEAM}"] .tmm-members-foot button`)
    await page.click(leave)
    await page.click(leave)
    await page.settle(10)
    assert.equal(page.$(`[data-scope="${TEAM}"]`), null)
    assert.deepEqual(page.requests.slice(-3).map((r) => r.op), ['leave', 'overview', 'summary'])
  } finally { await page.unmount() }
})

test('a memory shows title, description, times and author; opening it shows the body and source conversations', async () => {
  const items = [{ id: uuid(40), format: 2, title: '滑点设置', description: '回测用的滑点', text: '滑点按 2 个基点', author: 'me@example.com',
    createdAt: '2026-12-01T02:00:00.000Z', updatedAt: '2026-12-05T02:00:00.000Z', sessionIds: ['sess-1'], sourcePaths: [], origin: null }]
  const page = await mount({ handle: (body) => (body.op === 'overview' ? overview() : body.op === 'summary' ? summary() : body.op === 'items' ? { ok: true, items } : { ok: true }) })
  try {
    await page.settle(10)
    await page.click(page.$(`[data-scope="${TEAM}"] [data-action=manage]`))
    await page.settle(10)
    assert.equal(page.$('.wb-drawer .tmm-item-title').textContent, '滑点设置')
    assert.equal(page.$('.wb-drawer .tmm-item-desc').textContent, '回测用的滑点')
    assert.match(page.$('.wb-drawer .tmm-item-meta span').textContent, /^created\{"time":"2026-12-01 \d\d:00"\} · updated\{"time":"2026-12-05 \d\d:00"\} · me@example\.com$/)
    assert.equal(page.$('.wb-drawer .tmm-item-body'), null, 'the body shows only when opened')
    assert.equal(page.$('.wb-drawer .tmm-banner'), null, 'no upgrade offer when every memory has its fields')
    await page.click(page.$('.wb-drawer .tmm-item-head'))
    assert.equal(page.$('.wb-drawer .tmm-item-body').textContent, '滑点按 2 个基点')
    assert.match(page.$('.wb-drawer .tmm-facts').textContent, /sessions.*sess-1/)
  } finally { await page.unmount() }
})

test('adding a memory: the AI drafts it from the user\'s words, the user edits and saves (as an update or as new)', async () => {
  const items = []
  const page = await mount({
    handle: (body) => {
      if (body.op === 'overview') return overview()
      if (body.op === 'summary') return summary()
      if (body.op === 'items') return { ok: true, items: [...items] }
      if (body.op === 'compose') return { ok: true, model: 'p/m', draft: { title: '滑点', description: '回测滑点', content: '滑点 3 个基点', replaces: { id: uuid(50), title: '旧滑点', description: '' } } }
      if (body.op === 'add') items.push({ id: uuid(70 + items.length), format: 2, title: body.title, description: body.description, text: body.text })
      return { ok: true }
    },
  })
  try {
    await page.settle(10)
    await page.click(page.$(`[data-scope="${TEAM}"] [data-action=manage]`))
    await page.settle(10)
    await page.type(page.$('.wb-drawer textarea'), '滑点改成 3 个基点了')
    await page.click([...page.$$('.wb-drawer button')].find((b) => b.textContent === 'compose'))
    await page.settle(10)
    assert.deepEqual(page.requests.find((r) => r.op === 'compose'), { op: 'compose', datasetId: TEAM, text: '滑点改成 3 个基点了' })
    assert.match(page.$('.tmm-draft').textContent, /draftBy\{"model":"p\/m"\}.*replaces\{"title":"旧滑点"\}/)
    const [title, description] = page.$$('.tmm-draft input')
    assert.deepEqual([title.value, description.value, page.$('.tmm-draft textarea').value], ['滑点', '回测滑点', '滑点 3 个基点'])
    await page.type(title, '滑点设置')
    await page.click([...page.$$('.tmm-draft button')].find((b) => b.textContent === 'save'))
    await page.settle(10)
    assert.deepEqual(page.requests.find((r) => r.op === 'add'), { op: 'add', datasetId: TEAM, title: '滑点设置', description: '回测滑点', text: '滑点 3 个基点', replaces: uuid(50) })
    // As new: the update target is dropped.
    await page.type(page.$('.wb-drawer textarea'), '另一条')
    await page.click([...page.$$('.wb-drawer button')].find((b) => b.textContent === 'compose'))
    await page.settle(10)
    await page.click([...page.$$('.tmm-draft button')].find((b) => b.textContent === 'asNew'))
    await page.click([...page.$$('.tmm-draft button')].find((b) => b.textContent === 'save'))
    await page.settle(10)
    assert.equal(page.requests.filter((r) => r.op === 'add')[1].replaces, undefined)
  } finally { await page.unmount() }
})

test('without a global default model the add says so and offers the global settings', async () => {
  const page = await mount({
    handle: (body) => (body.op === 'overview' ? overview() : body.op === 'summary' ? summary() : body.op === 'items' ? { ok: true, items: [] }
      : body.op === 'compose' ? { ok: false, error: { code: 'NO_DEFAULT_MODEL' } } : { ok: true }),
  })
  try {
    await page.settle(10)
    await page.click(page.$(`[data-scope="${TEAM}"] [data-action=manage]`))
    await page.settle(10)
    await page.type(page.$('.wb-drawer textarea'), '记一下')
    await page.click([...page.$$('.wb-drawer button')].find((b) => b.textContent === 'compose'))
    await page.settle(10)
    assert.equal(page.$('.wb-drawer [role=alert]').textContent, 'err.NO_DEFAULT_MODEL')
    assert.equal(page.$('.tmm-draft'), null)
  } finally { await page.unmount() }
})

test('old memories without a title: preview the upgrade, then apply it', async () => {
  let items = [{ id: uuid(60), text: '旧的一条', createdAt: null, author: null }]
  const page = await mount({
    handle: (body) => {
      if (body.op === 'overview') return overview()
      if (body.op === 'summary') return summary()
      if (body.op === 'items') return { ok: true, items }
      if (body.op === 'upgradePlan') return { ok: true, plan: [{ id: uuid(60), kind: 'dsh-mnemon', title: '笔记标题', description: '笔记简介', createdAt: '2026-11-29T17:55:25.172Z', updatedAt: '2026-11-29T17:55:25.172Z', sessions: 1, paths: 0, origin: { kind: 'dsh-mnemon', id: 'x' }, excerpt: '' }] }
      if (body.op === 'upgrade') { items = [{ id: uuid(61), format: 2, title: '笔记标题', description: '笔记简介', text: '正文' }]; return { ok: true, upgraded: 1, failed: [] } }
      return { ok: true }
    },
  })
  try {
    await page.settle(10)
    await page.click(page.$(`[data-scope="${TEAM}"] [data-action=manage]`))
    await page.settle(10)
    assert.match(page.$('.tmm-banner').textContent, /upgradeBanner\{"n":1\}/)
    await page.click([...page.$$('.tmm-banner button')].find((b) => b.textContent === 'upgradePreview'))
    await page.settle(10)
    assert.match(page.$('.tmm-plan-row').textContent, /笔记标题笔记简介kind\.dsh-mnemon/)
    const apply = [...page.$$('.wb-drawer button')].find((b) => /upgradeApply/.test(b.textContent))
    await page.click(apply)
    await page.click(apply)
    await page.settle(10)
    assert.deepEqual(page.requests.find((r) => r.op === 'upgrade'), { op: 'upgrade', datasetId: TEAM, ids: [uuid(60)] })
    assert.equal(page.$('.tmm-banner'), null)
    assert.equal(page.$('.wb-drawer .tmm-item-title').textContent, '笔记标题')
  } finally { await page.unmount() }
})
