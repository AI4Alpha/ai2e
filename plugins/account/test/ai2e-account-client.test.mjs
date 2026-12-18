// Renders the built account page (A4A-2137) in a vm with a minimal hook runtime and a fake
// account route, so every view is exercised against the shipped client.js.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { offerSections } from '../lib/ai2e-data.js'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const tick = () => new Promise(setImmediate)

function runtime() {
  const stores = new Map()
  let path = ''
  let cursor = 0
  let pending = []
  const slot = () => { const key = path + '#' + cursor++; if (!stores.has(key)) stores.set(key, {}); return stores.get(key) }
  const React = {
    Fragment: 'fragment',
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState(initial) { const s = slot(); if (!('v' in s)) s.v = typeof initial === 'function' ? initial() : initial; return [s.v, (next) => { s.v = typeof next === 'function' ? next(s.v) : next }] },
    useRef(initial) { const s = slot(); if (!('v' in s)) s.v = { current: initial }; return s.v },
    useMemo(fn) { return fn() },
    useCallback(fn, deps) { const s = slot(); if (!s.deps || deps.some((d, i) => d !== s.deps[i])) { s.fn = fn; s.deps = deps } return s.fn },
    useSyncExternalStore(_sub, get) { return get() },
    useEffect(fn, deps) { const s = slot(); if (!s.deps || deps.some((d, i) => d !== s.deps[i])) { s.deps = deps; pending.push(() => { s.cleanup?.(); s.cleanup = fn() }) } },
    useLayoutEffect() {},
    // Depth-first synchronous render: a Provider's value holds for the subtree rendered after it.
    createContext(value) { const c = { value }; c.Provider = function Provider(props) { c.value = props.value; return props.children }; return c },
    useContext(c) { return c.value },
  }
  function expand(node, at) {
    if (Array.isArray(node)) return node.map((n, i) => expand(n, at + '.' + i))
    if (!node || typeof node !== 'object') return node
    if (typeof node.type === 'function') {
      const saved = [path, cursor]
      path = at + ':' + (node.type.name || 'fn') + (node.props.key ?? '')
      cursor = 0
      const out = node.type({ ...node.props, children: node.children })
      ;[path, cursor] = saved
      return expand(out, at + '>')
    }
    return { ...node, children: node.children.map((c, i) => expand(c, at + '.' + i)) }
  }
  return {
    React,
    unmount() { for (const s of stores.values()) s.cleanup?.(); stores.clear(); pending = []; },
    render(element) { const tree = expand(element, 'r'); const run = pending; pending = []; run.forEach((fn) => fn()); return tree },
  }
}
const texts = (tree) => !tree || typeof tree !== 'object' ? (tree == null || tree === false ? [] : [String(tree)]) : Array.isArray(tree) ? tree.flatMap(texts) : tree.children.flatMap(texts)
const find = (tree, pred) => { const out = []; const walk = (n) => { if (Array.isArray(n)) n.forEach(walk); else if (n && typeof n === 'object') { if (pred(n)) out.push(n); n.children.forEach(walk) } }; walk(tree); return out }

const PLAN = (id, name, platform, price, originalPrice, months, daily, weekly, monthly) => ({ id, name, platform, price, originalPrice, currency: 'USD', months, rate: 0.2, limits: { daily, weekly, monthly }, groupIds: [] })
// The route sends the plans and the offer cards built from them; tests derive the cards the same way.
const withOffers = (overview) => ({ ...overview, offers: offerSections(overview.plans) })
const OVERVIEW = withOffers({
  ok: true, plans: { plans: [
    PLAN('claude-basic', 'Claude Basic Monthly Plan', 'anthropic', 10, 20, 1, 5, 10, 20),
    PLAN('claude-pro-quarterly', 'Claude Pro Quarterly Plan', 'anthropic', 180, 600, 3, 50, 100, 200),
    PLAN('codex-standard', 'Codex Standard Monthly Plan', 'openai', 22.5, 50, 1, 12.5, 25, 50),
  ] },
  payment: { available: true, state: 'enabled' }, links: { recharge: 'https://s2a.example/purchase', renew: 'https://s2a.example/purchase', noFrame: [] },
  writable: true, subscriptions: [{ id: 1, groupId: 5, groupName: 'Claude Basic', platform: 'anthropic', status: 'active', active: true, expiresAt: '2099-01-01T00:00:00.000Z', daily: { used: 1, limit: 5 }, weekly: { used: undefined, limit: 10 }, monthly: { used: 3, limit: 20 } }],
  current: ['claude-basic'], wallet: { balance: 0 }, fetchedAt: Date.now(),
})
const USAGE = {
  ok: true, range: { preset: '7d', days: 7, start: '2026-11-18', end: '2026-11-24', timeZone: 'Asia/Shanghai' },
  total: { requests: 5, tokens: 50, cost: 0.5, plan: 0.3, wallet: 0.2 }, unknownRequests: 1,
  models: [{ model: 'claude', requests: 2, tokens: 20, cost: 0.3, plan: 0.25, wallet: 0.05, unknownRequests: 0 }, { model: 'gpt', requests: 1, tokens: 10, cost: 0, plan: 0, wallet: 0, unknownRequests: 1 }],
  keys: [{ id: 3, name: 'DSH · Claude', dsh: true, requests: 3, tokens: 30, cost: 0.3 }],
  days: [{ date: '2026-11-24', requests: 3, tokens: 30, cost: 0.3 }],
  groups: [{ id: 20, name: 'Pay As You Go', requests: 1, tokens: 10, cost: 0.2, plan: 0, wallet: 0.2 }],
  rest: { models: { requests: 2, tokens: 20, cost: 0.2 }, keys: { requests: 2, tokens: 20, cost: 0.2 }, days: { requests: 2, tokens: 20, cost: 0.2 }, groups: { requests: 4, tokens: 40, cost: 0.3, plan: 0.3, wallet: 0 } },
  check: { state: 'match' }, fetchedAt: Date.now(),
}
const AGENTS = {
  ok: true, writable: true, complete: true, fetchedAt: Date.now(),
  agents: [
    { id: 3, name: 'DSH · Claude', dsh: true, status: 'quota_exhausted', groupName: 'Claude', platform: 'anthropic', fiveHour: { limit: 1, used: 0.25 }, budget: { limit: 5, used: 5 }, daily: { limit: undefined, used: 0 }, weekly: { limit: undefined }, lastUsedAt: '2026-11-24T01:00:00.000Z' },
    { id: 4, name: 'manual', dsh: false, status: 'active', budget: { limit: undefined, used: 1.2 }, daily: { limit: 2, used: 0.5 }, weekly: { limit: undefined } },
  ],
  groups: [{ id: 10, name: 'GPT', platform: 'openai', routeSupported: true, routeProtocol: 'openai-completions' }],
}
const GROUPS = [{ id: 10, name: 'GPT', platform: 'openai', routeSupported: true, routeProtocol: 'openai-completions' }, { id: 11, name: 'Codex Plus', platform: 'openai', subscription: true, routeSupported: true, routeProtocol: 'openai-completions' }, { id: 12, name: 'Claude Max', platform: 'anthropic', routeSupported: true, routeProtocol: 'anthropic-messages' }, { id: 13, name: 'Gemini', platform: 'gemini', routeSupported: false }]

function load(replies, { sidebarRight, desktop, layout } = {}) {
  const { React, render, unmount } = runtime()
  const requests = []
  const fetch = async (url, init = {}) => {
    requests.push({ url, method: init.method ?? 'GET', body: init.body && JSON.parse(init.body) })
    const view = /view=(\w+)/.exec(url)?.[1] ?? (init.body && JSON.parse(init.body).action)
    return { ok: true, json: async () => (typeof replies[view] === 'function' ? replies[view](init.body && JSON.parse(init.body)) : replies[view]) ?? { ok: false, reason: 'error' } }
  }
  let plugin
  vm.runInNewContext(source, {
    // The page polls after a purchase link; the harness never unmounts, so its timers must not hold the process.
    AbortController, fetch, setTimeout, clearTimeout, setInterval: (fn, ms) => setInterval(fn, ms).unref(), clearInterval, Intl, Date, URLSearchParams, URL,
    ...(desktop ? { dshDesktop: { protocolVersion: 1, browser: {} } } : {}),
    document: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {}, body: {} },
    window: { __DSH_BOOT__: { release: { version: '0.2.2' } }, addEventListener() {}, removeEventListener() {}, __ModuleLoader__: { load(m) { plugin = m.factory((name) => (name === 'react' ? React : name === 'react-dom' ? { createPortal: (x) => x } : {})) } } },
  })
  let dict
  const registered = { slots: [] }
  const slots = { inject: (_name, fn) => fn(), register: (meta, render) => { registered.slots.push({ meta, render }); return () => {} } }
  const services = { slots, layout }
  const ctx = {
    effect(fn) { fn() },
    locale: { register(_ns, value) { dict = value }, bind: () => (key, params) => String(dict.zh[key] ?? key).replace(/\{(\w+)\}/g, (_m, k) => params?.[k]) },
    slots,
    inject(names, cb) { cb({ get: (n) => services[n], effect: (fn) => fn() }) },
    get: (n) => (n === 'sidebarRight' ? sidebarRight : n === 'layout' ? layout : undefined),
  }
  plugin.parts.balance.apply(ctx)
  const element = registered.slots.find((s) => s.meta.name === 'main').render({})
  return { render: () => render(element), unmount, invalidate: plugin.parts.balance.invalidateAccountViews, requests, registered, dict }
}

async function settleKeys(ui) { find(await settle(ui), (n) => n.props.role === 'tab' && texts(n).join('') === '密钥')[0].props.onClick(); return settle(ui) }
async function settle(ui) { ui.render(); await new Promise((r) => setTimeout(r, 30)); ui.render(); await new Promise((r) => setTimeout(r, 30)); return ui.render() }

test('the AI2E account page is a main page opened from the account menu: no sidebar entry, no settings section', () => {
  const ui = load({})
  const main = ui.registered.slots.find((s) => s.meta.name === 'main')
  assert.equal(main.meta.key, '@dsh-local/account:ai2e')
  for (const name of ['sidebar.panellist', 'settings.section', 'sidebar.right.pane.tab']) assert.ok(!ui.registered.slots.some((s) => s.meta.name === name), name)
  assert.ok(ui.dict.zh['account.title'] && ui.dict.en['account.title'])
  assert.deepEqual(Object.keys(ui.dict.zh).filter((k) => !(k in ui.dict.en)), [])
})

test('account header uses injected page layout with title and timestamp left of refresh', async () => {
  const ui = load({ overview: OVERVIEW })
  const tree = await settle(ui)
  const header = find(tree, n => n.props.className === 'wb-page-head')[0]
  assert.ok(header)
  assert.equal(header.children[0].props.className, 's2aa-heading')
  assert.ok(texts(header.children[0]).join('').includes('更新于'))
  assert.equal(header.children[1].props.className, 'wb-page-actions')
  assert.ok(find(header.children[1], n => n.type === 'button').length)
  ui.unmount()
})

test('plan view: independent wallet, compact subscriptions, one more-plans link and no duplicate summary', async () => {
  const ui = load({ overview: OVERVIEW })
  const tree = await settle(ui)
  const all = texts(tree).join('|')
  for (const s of ['余额', '订阅', 'Claude Basic', '$0.00', '充值', '更多套餐']) assert.ok(all.includes(s), s)
  for (const s of ['续费', '开通套餐', '以官网价格为准', '倍率']) assert.ok(!all.includes(s), s + ' is gone')
  const links = find(tree, (n) => n.type === 'a')
  assert.ok(links.every((a) => a.props.target === '_blank' && /noopener/.test(a.props.rel)))
  assert.equal(ui.requests[0].url, 'api/ai2e.account?view=overview')
  const recharge = find(tree, (n) => n.type === 'a' && texts(n).join('') === '充值')
  assert.equal(recharge.length, 1, 'one top-up, no separate renew')
  // A separate wallet header owns the top-up; zero balance is normal, not an error.
  const balance = find(tree, (n) => n.props.className === 's2aa-wallet')
  assert.equal(balance.length, 1)
  assert.ok(texts(balance[0]).join('|').includes('充值') && texts(balance[0]).join('|').includes('$0.00'))
  const more = find(tree, (n) => n.type === 'a' && texts(n).join('') === '更多套餐')
  assert.equal(more.length, 1)
  assert.equal(more[0].props.href, 'https://s2a.example/purchase')
  assert.equal(find(tree, (n) => n.props.className === 's2aa-card s2aa-tier').length, 0)
  assert.equal(find(tree, (n) => n.props.role === 'tab').length, 3)
})

test('subscriptions own their expiry and periods, with normal zero wallet and no aggregate plan heading', async () => {
  const second = { ...OVERVIEW.subscriptions[0], id: 2, groupName: 'Codex Plus', expiresAt: '2099-02-01T00:00:00.000Z', daily: undefined, weekly: { used: 0, limit: undefined } }
  const tree = await settle(load({ overview: { ...OVERVIEW, subscriptions: [...OVERVIEW.subscriptions, second] } }))
  const cards = find(tree, (n) => n.props.className === 's2aa-subscription')
  assert.equal(cards.length, 2)
  for (const [i, name] of ['Claude Basic', 'Codex Plus'].entries()) {
    assert.equal(texts(tree).filter((s) => s === name).length, 1)
    assert.ok(texts(cards[i]).join('|').includes(name))
    assert.ok(texts(cards[i]).join('|').includes(i ? '2099/02/01' : '2099/01/01'))
  }
  assert.ok(!texts(tree).includes('当前套餐'))
  const wallet = find(tree, (n) => n.props.className === 's2aa-wallet')[0]
  assert.equal(find(wallet, (n) => /s2aa-err/.test(n.props.className ?? '')).length, 0)
  assert.ok(texts(cards[0]).includes('— / $10.00'))
  assert.ok(texts(cards[1]).includes('$0.00 / 不限'))
  assert.ok(source.includes('.s2aa-subscriptions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))'))
  assert.ok(source.includes('@container s2aapage (max-width:700px){.s2aa-subscriptions{grid-template-columns:minmax(0,1fr)}'))
})

test('a failed refresh keeps the last data and offers a retry; match is not narrated', async () => {
  const replies = { usage: USAGE }
  const ui = load(replies)
  let tree = await settle(ui)
  find(tree, (n) => n.props.role === 'tab' && texts(n).join('') === '用量')[0].props.onClick()
  tree = await settle(ui)
  assert.ok(!texts(tree).join('|').includes('合计一致'))
  replies.usage = { ok: false, reason: 'error' }
  find(tree, (n) => n.props['aria-label'] === '刷新')[0].props.onClick()
  tree = await settle(ui)
  const all = texts(tree).join('|')
  assert.ok(all.includes('$0.20') && all.includes('读取失败') && all.includes('重试'))
})

test('without payment, plan view shows only the notice: no balance, plan or purchase links', async () => {
  const off = { ...OVERVIEW, payment: { available: false, state: 'disabled' }, subscriptions: undefined, current: undefined, wallet: undefined }
  const tree = await settle(load({ overview: off }))
  const all = texts(tree).join('|')
  assert.ok(all.includes('支付暂不可用'))
  assert.ok(!all.includes('当前套餐') && !all.includes('$0.00') && !all.includes('更多套餐'))
  assert.equal(find(tree, (n) => n.type === 'a').length, 0)
})

test('failure reasons render fixed copy with retry only for errors', async () => {
  const login = texts(await settle(load({ overview: { ok: false, reason: 'login' } }))).join('|')
  assert.ok(login.includes('登录 AI4A'))
  assert.ok(login.includes('重试'))
  const error = texts(await settle(load({}))).join('|')
  assert.ok(error.includes('重试'))
})

test('usage and Agent views render without runtime errors and mark unknown prices', async () => {
  const ui = load({ overview: OVERVIEW, usage: USAGE, agents: AGENTS, 'agent.update': { ok: true } })
  let tree = await settle(ui)
  const tab = (label) => find(tree, (n) => n.type === 'button' && texts(n).join('') === label)[0]
  tab('用量').props.onClick()
  tree = await settle(ui)
  let all = texts(tree).join('|')
  for (const s of ['按分组', 'Pay As You Go', '订阅分组', '余额扣减', '$0.20', '套餐用量', '$0.30', '$0.05', '套餐 $0.25', '价格未知', '按模型', '按密钥', '按天', 'DSH · Claude', '未知', '未细分', '其他', '2026-11-24']) assert.ok(all.includes(s), s)
  assert.ok(!all.includes('一致'))
  assert.ok(ui.requests.some((r) => r.url === 'api/ai2e.account?view=usage&range=7d'))
  tab('密钥').props.onClick()
  tree = await settle(ui)
  all = texts(tree).join('|')
  for (const s of ['预算用尽', '$5.00 / $5.00', '未设预算 · 已用 $1.20', '创建密钥', '预算']) assert.ok(all.includes(s), s)
  assert.ok(!all.includes('添加密钥') && !all.includes('充值') && !all.includes('提高预算'))
  // One compact row per key; the last-call time sits in the hover text, not in a card.
  assert.equal(find(tree, (n) => n.props.className === 's2aa-key').length, 2)
  assert.ok(find(tree, (n) => n.type === 'td' && n.props.title?.includes('最近调用')).length)
  assert.deepEqual(find(tree, (n) => n.type === 'th').map((n) => texts(n).join('')), ['', '名称', 'Agent 协议', '状态', '总预算', '限额', '操作'])
  assert.ok(all.includes('每日上限 · $0.50 / $2.00'))
  assert.ok(all.includes('5 小时上限 · $0.25 / $1.00'))
  // Protocol tag from the group's platform; a key without one shows none.
  const tags = (row) => find(row, (n) => /^wb-tag\b/.test(n.props.className ?? '')).map((n) => texts(n).join(''))
  assert.deepEqual(tags(find(tree, (n) => n.props.className === 's2aa-key')[0]), ['Anthropic', '预算用尽'])
  assert.deepEqual(tags(find(tree, (n) => n.props.className === 's2aa-key')[1]), ['运行中'])
  const switches = find(tree, (n) => n.props.role === 'switch')
  assert.equal(switches.length, 2)
  assert.equal(switches[0].props.disabled, true) // exhausted: raise the budget instead
  let stopped = false
  switches[1].props.onClick({ stopPropagation() { stopped = true } })
  assert.ok(stopped)
  assert.equal(find(await settle(ui), (n) => n.type === 'dialog').length, 0)
  await tick()
  assert.deepEqual(ui.requests.at(-1 - (ui.requests.at(-1).method === 'GET' ? 1 : 0)).body, { action: 'agent.update', id: 4, status: 'inactive' })
})

test('views are prefetched once the first one loads, so switching tabs needs no new request', async () => {
  const ui = load({ overview: OVERVIEW, usage: USAGE, agents: AGENTS })
  let tree = await settle(ui)
  const urls = ui.requests.map((r) => r.url)
  assert.deepEqual(urls, ['api/ai2e.account?view=overview', 'api/ai2e.account?view=usage&range=7d', 'api/ai2e.account?view=agents', 'api/ai2e.account?view=usage&range=today', 'api/ai2e.account?view=usage&range=30d'])
  find(tree, (n) => n.props.role === 'tab' && texts(n).join('') === '用量')[0].props.onClick()
  tree = ui.render()
  assert.ok(texts(await settle(ui)).join('|').includes('按模型'))
  find(await settle(ui), (n) => n.props.role === 'tab' && texts(n).join('') === '密钥')[0].props.onClick()
  assert.ok(texts(await settle(ui)).join('|').includes('创建密钥'))
  assert.equal(ui.requests.length, 5)
})

test('the page opens on the plan tab with its own title, filling the width', async () => {
  const tree = await settle(load({ overview: OVERVIEW }))
  assert.ok(texts(tree).join('|').includes('订阅'))
  assert.equal(find(tree, (n) => n.props.className === 's2aa-page').length, 1)
  assert.deepEqual(find(tree, (n) => n.props.className === 'wb-page-title').map((n) => texts(n).join('')), ['AI2E 账户'])
})

test('the details popup opens the page by selecting its panel, and shows no link without a layout', () => {
  const entry = (layout) => load({}, { layout }).registered.slots.find((s) => s.meta.name === 'conversation.composer.dock').meta.inject('s1')
  assert.equal(entry(undefined).openAccount, undefined)
  const calls = []
  entry({ selectPanel: (id) => calls.push(id), panelInfo: { getSnapshot: () => ({}) } }).openAccount()
  assert.deepEqual(calls, ['@dsh-local/account:ai2e'])
})

test('a DSH Agent is titled by the group it bills to now, not by its key name', async () => {
  const renamed = { ...AGENTS, agents: [{ ...AGENTS.agents[0], name: 'DSH · Codex Cost Plan', groupName: 'Codex 计费', status: 'active', budget: { limit: undefined, used: 0 } }] }
  const all = texts(await settleKeys(load({ agents: renamed }))).join('|')
  assert.ok(all.includes('Codex 计费'))
  assert.ok(!all.includes('DSH · Codex Cost Plan'))
})

const click = (tree, label, nth = 0) => find(tree, (n) => n.type === 'button' && texts(n).join('') === label)[nth].props.onClick()
const posts = (ui) => ui.requests.filter((r) => r.method === 'POST').map((r) => r.body)
async function pick(ui, tree, aria, option) {
  find(tree, (n) => n.props.role === 'combobox' && n.props['aria-label'] === aria)[0].props.onClick()
  const open = await settle(ui)
  find(open, (n) => n.props.role === 'option' && texts(n).join('') === option)[0].props.onClick()
  return settle(ui)
}
const typeIn = (tree, placeholder, value, nth = 0) => find(tree, (n) => n.type === 'input' && n.props.placeholder === placeholder)[nth].props.onChange({ target: { value } })
const submit = (tree, cls) => find(tree, (n) => n.type === 'form' && n.props.className === cls)[0].props.onSubmit({ preventDefault() {} })

test('the key tab has no top-up area, add-key group list or per-group balance badge', async () => {
  const agents = { ...AGENTS, wallet: { balance: 0 }, links: { recharge: 'https://s2a.example/purchase', noFrame: [] }, groups: GROUPS }
  const all = texts(await settleKeys(load({ agents }))).join('|')
  for (const s of ['充值', '添加', '余额不足', '提高预算']) assert.ok(!all.includes(s), s)
  assert.ok(all.includes('创建密钥'))
})

test('create modal has a scroll body, fixed footer, full-width controls and honest editable drafts', async () => {
  const ui = load({ agents: { ...AGENTS, groups: GROUPS } })
  let tree = await settleKeys(ui)
  click(tree, '创建密钥')
  tree = await settle(ui)
  const dialog = find(tree, (n) => n.type === 'dialog')[0]
  assert.equal(dialog.props.className, 's2aa-dialog s2aa-editor-dialog')
  const form = find(dialog, (n) => n.type === 'form')[0]
  assert.equal(form.props.className, 's2aa-create')
  assert.equal(find(form, (n) => n.props.className === 's2aa-editor-body').length, 1)
  assert.deepEqual(texts(find(form, (n) => n.type === 'footer')[0]).filter(Boolean), ['取消', '创建'])
  assert.equal(find(form, n => n.type === 'details').length, 1)
  assert.equal(find(form, n => ['ipAllow', 'ipDeny', 'expiry'].includes(n.props.name)).length, 0)
  find(tree, n => n.props.name === 'name')[0].props.onChange({ target: { value: 'My key' } }); tree = await settle(ui);
  assert.deepEqual(posts(ui), [])
  await submit(tree, 's2aa-create'); await tick();
  assert.deepEqual(posts(ui), [{ action: 'key.create', groupId: 10, name: 'My key', quota: 0 }]);
  assert.match(source, /\.s2aa-create\{[^}]*flex-direction:column[^}]*overflow:hidden/)
  assert.match(source, /\.s2aa-create \.s2aa-field \.wb-input\{[^}]*width:100%/)
  assert.match(source, /\.s2aa-editor-footer\{[^}]*flex:none/)
})

test('key table is seven compact semantic columns with visible checks and switch edit delete order', async () => {
  const tree = await settleKeys(load({ agents: AGENTS }))
  assert.equal(find(tree, (n) => n.type === 'th').length, 7)
  for (const row of find(tree, (n) => n.props.className === 's2aa-key')) {
    assert.equal(find(row, (n) => n.type === 'td').length, 7)
    assert.equal(find(row, (n) => n.props.type === 'checkbox').length, 1)
    const actions = find(row, (n) => n.props.className === 's2aa-key-actions')[0]
    const buttons = find(actions, (n) => n.type === 'button')
    assert.equal(buttons.length, 3)
    assert.equal(buttons[0].props.role, 'switch')
    assert.match(buttons[1].props.className, /s2aa-key-edit/)
    assert.match(buttons[2].props.className, /s2aa-key-delete/)
  }
  assert.match(source, /padding:8px 10px;text-align:start/)
  assert.match(source, /\.s2aa-key-table th,\.s2aa-key-table td\{box-shadow:none\}/)
  assert.match(source, /\.s2aa-key-table \.s2aa-key-actions\{[^}]*opacity:1;visibility:visible/)
  assert.match(source, /\.s2aa-keys>\.s2aa-msg:empty\{display:none\}/)
  assert.equal(find(tree, (n) => n.props.className === 's2aa-limit-meter').length, 2)
})

test('vendor cards retain unsupported categories and group choice without accidental submit', async () => {
  const ui = load({ agents: { ...AGENTS, groups: GROUPS } }); let tree = await settleKeys(ui);
  click(tree, '创建密钥'); tree = await settle(ui);
  const radios = find(tree, n => n.props.name === 'category');
  assert.deepEqual(radios.map(n => n.props.value), ['openai', 'anthropic', 'gemini']);
  radios[2].props.onChange(); tree = await settle(ui);
  assert.ok(texts(tree).join('').includes('可创建密钥'));
  assert.equal(find(tree, n => n.props.type === 'submit')[0].props.disabled, false);
  submit(tree, 's2aa-create'); await tick(); assert.deepEqual(posts(ui), []);
  assert.equal(find(tree, n => n.props.role === 'combobox' && n.props['aria-label'] === '分组').length, 1);
});

test('the Agent protocol choice lists the protocols the chosen group accepts and is sent with the key', async () => {
  const groups = [
    { id: 10, name: 'GPT', platform: 'openai', routeSupported: true, routeProtocol: 'openai-completions', protocols: ['openai-completions', 'openai-responses'] },
    { id: 12, name: 'Claude Max', platform: 'anthropic', routeSupported: true, routeProtocol: 'anthropic-messages', protocols: ['anthropic-messages', 'openai-responses'] },
    { id: 14, name: 'Claude Code', platform: 'anthropic', routeSupported: true, routeProtocol: 'anthropic-messages', protocols: ['anthropic-messages'] },
  ];
  const ui = load({ agents: { ...AGENTS, groups }, 'key.create': { ok: true, created: true, id: 99, name: 'My key', limits: 'saved' } }); let tree = await settleKeys(ui);
  click(tree, '创建密钥'); tree = await settle(ui);
  const protocolSelect = () => find(tree, n => n.props.role === 'combobox' && n.props['aria-label'] === 'Agent 协议')[0];
  // The OpenAI group defaults to Chat Completions and also accepts Codex.
  assert.deepEqual(texts(protocolSelect()), ['Chat Completions']);
  protocolSelect().props.onClick();
  assert.deepEqual(find(await settle(ui), n => n.props.role === 'option').map(n => texts(n).join('')), ['Chat Completions', 'Codex']);
  tree = await pick(ui, tree, 'Agent 协议', 'Codex');
  // A group with a single protocol shows it without a choice.
  find(tree, n => n.props.name === 'category' && n.props.value === 'anthropic')[0].props.onChange(); tree = await settle(ui);
  tree = await pick(ui, tree, '分组', 'Claude Code');
  assert.deepEqual(texts(protocolSelect()), ['Claude']);
  assert.equal(protocolSelect().props['aria-disabled'] ?? protocolSelect().props.disabled, true);
  tree = await pick(ui, tree, '分组', 'Claude Max');
  tree = await pick(ui, tree, 'Agent 协议', 'Codex');
  find(tree, n => n.props.name === 'name')[0].props.onChange({ target: { value: 'My key' } }); tree = await settle(ui);
  await submit(tree, 's2aa-create'); tree = await settle(ui);
  assert.deepEqual(posts(ui), [{ action: 'key.create', groupId: 12, name: 'My key', quota: 0, protocol: 'openai-responses' }]);
});

test('a key shows the protocol its model route speaks', async () => {
  const agents = [{ ...AGENTS.agents[1], protocol: 'openai-responses', routeState: 'enabled' }];
  const tree = await settleKeys(load({ agents: { ...AGENTS, agents } }));
  assert.ok(find(tree, n => /^wb-tag\b/.test(n.props.className ?? '')).some(n => texts(n).join('') === 'Codex'));
});

test('creation sends actual name and quota through independent endpoint', async () => {
  const ui = load({ agents: { ...AGENTS, groups: GROUPS }, 'key.create': { ok: true, created: true, id: 99, name: 'My key', limits: 'saved' } }); let tree = await settleKeys(ui);
  click(tree, '创建密钥'); tree = await settle(ui);
  find(tree, n => n.props.name === 'name')[0].props.onChange({ target: { value: 'My key' } });
  typeIn(tree, '不限', '7.5'); tree = await settle(ui); await submit(tree, 's2aa-create'); tree = await settle(ui);
  assert.deepEqual(posts(ui), [{ action: 'key.create', groupId: 10, name: 'My key', quota: 7.5 }]);
  assert.ok(texts(tree).join('').includes('已创建密钥：My key'));
})

test('created partial success closes create without replay; failure preserves input', async () => {
  for (const reply of [{ ok: true, created: true, id: 99, name: 'Personal', limits: 'failed', sync: { status: 'failed' } }, { ok: false, reason: 'readonly' }]) {
    const ui = load({ agents: { ...AGENTS, groups: GROUPS }, 'key.create': reply }); let tree = await settleKeys(ui);
    click(tree, '创建密钥'); tree = await settle(ui);
    find(tree, n => n.props.name === 'name')[0].props.onChange({ target: { value: 'Personal' } }); tree = await settle(ui);
    await submit(tree, 's2aa-create'); tree = await settle(ui);
    assert.equal(posts(ui).length, 1); assert.equal(posts(ui)[0].action, 'key.create');
    assert.equal(find(tree, n => n.props.className === 's2aa-create').length, reply.ok ? 0 : 1);
    if (!reply.ok) assert.equal(find(tree, n => n.props.name === 'name')[0].props.value, 'Personal');
    else assert.ok(texts(tree).join('').includes('不要重复创建'));
  }
})

test('slow creation keeps inline pending feedback and single submission until success or failure', async () => {
  for (const ok of [true, false]) {
    const response = deferred();
    const ui = load({ agents: { ...AGENTS, groups: GROUPS }, 'key.create': () => response.promise });
    let tree = await settleKeys(ui);
    click(tree, '创建密钥'); tree = await settle(ui);
    find(tree, n => n.props.name === 'name')[0].props.onChange({ target: { value: 'Slow key' } });
    tree = await settle(ui);
    const form = find(tree, n => n.props.className === 's2aa-create')[0];
    const submission = form.props.onSubmit({ preventDefault() {} });
    await form.props.onSubmit({ preventDefault() {} });
    tree = await settle(ui);
    const pendingForm = find(tree, n => n.props.className === 's2aa-create')[0];
    assert.equal(pendingForm.props['aria-busy'], true);
    const status = find(pendingForm, n => n.props['aria-live'] === 'polite')[0];
    assert.equal(status.props.role, 'status');
    assert.equal(status.props['aria-atomic'], true);
    assert.ok(texts(status).join('').includes('创建中…'));
    assert.equal(find(status, n => n.props.className === 's2aa-create-dots' && n.props['aria-hidden'] === true).length, 1);
    assert.equal(find(pendingForm, n => n.props.type === 'submit')[0].props.disabled, true);
    await new Promise(resolve => setTimeout(resolve, 350));
    tree = await settle(ui);
    assert.equal(find(tree, n => n.props.className === 's2aa-create-pending').length, 1);
    response.resolve(ok ? { ok: true, name: 'Slow key', created: true } : { ok: false, reason: 'error' });
    await submission; tree = await settle(ui);
    assert.equal(posts(ui).length, 1);
    assert.equal(find(tree, n => n.props.className === 's2aa-create-pending').length, 0);
    if (!ok) {
      const restored = find(tree, n => n.props.className === 's2aa-create')[0];
      assert.equal(restored.props['aria-busy'], false);
      assert.equal(find(restored, n => n.props.type === 'submit')[0].props.disabled, false);
      assert.equal(find(restored, n => n.props.name === 'name')[0].props.value, 'Slow key');
    }
    ui.unmount();
  }
  assert.match(source, /s2aa-create-submit\{min-width:104px/);
  assert.match(source, /s2aa-create-pending\{[^}]*visibility:hidden;animation:s2aa-pending-reveal 0s 300ms forwards/);
  assert.match(source, /prefers-reduced-motion:reduce\)\{\.s2aa-create-dots>span\{animation:none/);
});

test('missing model routes use DSH settings synchronization wording in both languages', () => {
  assert.ok(source.includes("'agent.route.missing': '未同步到 DSH 的“设置－模型”'"));
  assert.ok(source.includes("'agent.route.missing': 'Not synced to DSH Settings → Models'"));
  assert.ok(!source.includes('模型线路未导入'));
  assert.ok(!source.includes('Model route not imported'));
});

test('only the edit icon opens vertical settings and posts exactly four limits plus status', async () => {
  const ui = load({ agents: AGENTS, 'agent.update': { ok: true } })
  let tree = await settleKeys(ui)
  for (const node of find(tree, (n) => n.type === 'td' || n.type === 'tr' || n.props.className === 's2aa-key-name')) {
    assert.equal(node.props.onClick, undefined, 'rows, cells and names never open the editor')
    node.props.onClick?.({ stopPropagation() {} })
  }
  tree = await settle(ui)
  assert.equal(find(tree, (n) => n.type === 'dialog').length, 0)
  const edit = find(tree, (n) => n.props.className === 'wb-icon-btn s2aa-key-edit')[1]
  assert.equal(edit.props.title, '编辑设置 · manual')
  assert.equal(edit.props['aria-label'], edit.props.title)
  assert.equal(find(edit, (n) => n.type === 'svg' && n.props['aria-hidden'] === true).length, 1)
  let stopped = false
  edit.props.onClick({ stopPropagation() { stopped = true } })
  assert.ok(stopped)
  tree = await settle(ui)
  const form = find(tree, (n) => n.type === 'form' && n.props.className === 's2aa-editor')
  assert.equal(form.length, 1)
  assert.equal(find(tree, (n) => n.type === 'dialog').length, 1)
  // The budget dialog belongs only to its invoking key.
  const rows = find(tree, (n) => n.props.className === 's2aa-key')
  assert.equal(find(tree, (n) => n.type === 'td' && n.props.colSpan === 7).length, 1)
  assert.equal(find(rows[0], (n) => n.type === 'form').length, 0)
  assert.equal(find(form[0], n => n.type === 'input').length, 4)
  assert.equal(find(form[0], n => n.props.name === 'ipAllow' || n.props.name === 'expiry').length, 0)
  assert.equal(find(form[0], n => n.props.className === 's2aa-muted s2aa-inline-used').length, 4)
  assert.match(source, /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/)
  assert.match(source, /@container \(max-width:420px\).*grid-template-columns:minmax\(0,1fr\)/)
  assert.equal(find(form[0], (n) => n.type === 'select').length, 1)
  assert.equal(find(form[0], (n) => n.props.className === 's2aa-editor-body').length, 1)
  assert.equal(find(form[0], (n) => n.type === 'footer').length, 1)
  assert.deepEqual(find(form[0], (n) => n.type === 'footer').flatMap(texts).filter(Boolean), ['取消', '仅保存状态与额度'])
  assert.match(source, /\.s2aa-editor-body\{[^}]*overflow:auto/)
  assert.match(source, /\.s2aa-editor \.s2aa-field \.wb-input\{[^}]*width:100%/)
  typeIn(tree, '不限', '9', 0)
  tree = await settle(ui)
  submit(tree, 's2aa-editor')
  await tick()
  tree = await settle(ui)
  assert.ok(texts(tree).join('').includes('已保存。'))
  assert.equal(find(tree, n => n.props.name === 'name').length, 0)
  assert.deepEqual(posts(ui), [{ action: 'agent.update', id: 4, quota: 9, rate_limit_5h: 0, rate_limit_1d: 2, rate_limit_7d: 0, status: 'active' }])
})

test('missing route offers direct per-row sync and unsupported routes cannot retry', async () => {
  const agents = { ...AGENTS, agents: AGENTS.agents.map((row, i) => ({ ...row, routeState: 'missing', routeReason: i ? 'unsupported-protocol' : 'network' })) }
  const ui = load({ overview: OVERVIEW, agents, 'key.sync': { ok: true, sync: { status: 'synced' } } })
  let tree = await settleKeys(ui)
  const buttons = find(tree, n => n.type === 'button' && texts(n).join('') === '重试同步')
  assert.equal(buttons.length, agents.agents.length)
  assert.equal(buttons[0].props.disabled, false); assert.equal(buttons[1].props.disabled, true)
  await buttons[0].props.onClick()
  tree = await settle(ui)
  assert.deepEqual(posts(ui), [{ action: 'key.sync', id: agents.agents[0].id }])
  assert.ok(texts(tree).join('').includes('已保存。'))
  ui.unmount()
})

test('purchase links open in the in-app Browser signed in through a one-time ai2e link', async () => {
  const opened = []
  const sidebarRight = { openTab: (kind, options) => { opened.push([kind, options.params.url]) } }
  const ui = load({ overview: OVERVIEW, 'web.login': { ok: true, url: 'https://s2a.example/api/v1/auth/mcp/web-login?ticket=t1' } }, { sidebarRight, desktop: true })
  const tree = await settle(ui)
  let prevented = false
  find(tree, (n) => n.type === 'a' && texts(n).join('') === '更多套餐')[0].props.onClick({ button: 0, preventDefault: () => { prevented = true } })
  assert.ok(prevented)
  await settle(ui)
  assert.deepEqual(ui.requests.find((r) => r.body?.action === 'web.login')?.body, { action: 'web.login', href: 'https://s2a.example/purchase' })
  assert.deepEqual(opened, [['browser', 'https://s2a.example/api/v1/auth/mcp/web-login?ticket=t1']])
})

test('on Web, a page that forbids framing keeps the new-window link', async () => {
  const opened = []
  const sidebarRight = { openTab: (kind, options) => { opened.push([kind, options.params.url]) } }
  const tree = await settle(load({ overview: { ...OVERVIEW, links: { ...OVERVIEW.links, noFrame: ['https://s2a.example/purchase'] } } }, { sidebarRight }))
  let prevented = false
  find(tree, (n) => n.type === 'a' && texts(n).join('') === '充值')[0].props.onClick({ button: 0, preventDefault: () => { prevented = true } })
  assert.equal(prevented, false)
  assert.deepEqual(opened, [])
})

test('deleting a key asks once in place, posts the delete and reads the list again', async () => {
  const ui = load({ agents: { ...AGENTS, deletable: true, removedRoutes: 1 }, 'agent.delete': { ok: true } })
  let tree = await settleKeys(ui)
  assert.ok(texts(tree).join('|').includes('1 条模型线路的密钥已在 AI2E 网站删除'))
  find(tree, (n) => n.type === 'input' && n.props.type === 'checkbox' && n.props['aria-label'] === '选择 manual')[0].props.onChange()
  tree = await settle(ui)
  click(tree, '删除 1 个密钥')
  tree = await settle(ui)
  assert.ok(texts(tree).join('|').includes('同时删除 AI2E 网站上的所选密钥'))
  const before = ui.requests.length
  find(tree, (n) => n.type === 'button' && texts(n).join('') === '确认删除')[0].props.onClick()
  await tick()
  await settle(ui)
  assert.deepEqual(ui.requests[before].body, { action: 'agent.delete', id: 4 })
  assert.ok(ui.requests.slice(before + 1).some((r) => r.url === 'api/ai2e.account?view=agents'))
  const hidden = await settleKeys(load({ agents: AGENTS }))
  assert.equal(find(hidden, (n) => n.type === 'button' && texts(n).join('') === '删除').length, 0)
})

const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done }); return { promise, resolve } }
const refreshPage = (tree) => find(tree, (n) => n.type === 'button' && n.props['aria-label'] === '刷新')[0].props.onClick()
const spinning = (tree) => find(tree, (n) => /(?:^| )s2ab-spin(?: |$)/.test(n.props.className ?? '')).length

test('cached view renders synchronously on remount and stalled refresh feedback stops within 200ms without changing the timestamp', async () => {
  const original = { ...OVERVIEW, fetchedAt: 1234567890000 }
  const replies = { overview: original }
  const ui = load(replies)
  let tree = await settle(ui)
  const stamp = texts(tree).filter((s) => s.startsWith('更新于'))
  assert.equal(stamp.length, 1)
  ui.unmount()
  tree = ui.render()
  assert.ok(texts(tree).includes('Claude Basic'), 'cache is present on first render, before effects resolve')
  const stalled = deferred()
  replies.overview = () => stalled.promise
  refreshPage(tree)
  ui.render()
  await new Promise((r) => setTimeout(r, 210))
  tree = ui.render()
  assert.ok(texts(tree).includes('Claude Basic'))
  assert.equal(spinning(tree), 0)
  assert.deepEqual(texts(tree).filter((s) => s.startsWith('更新于')), stamp)
  assert.ok(ui.requests.filter((r) => r.url.endsWith('view=overview')).length >= 2)
  stalled.resolve({ ...original, wallet: { balance: 17 }, fetchedAt: 1234567891000 })
  tree = await settle(ui)
  assert.ok(texts(tree).includes('$17.00'), 'real completion still updates the view')
})

test('older request cannot overwrite a newer response or repopulate cache after auth invalidation', async () => {
  const replies = { overview: OVERVIEW }
  const ui = load(replies)
  let tree = await settle(ui)
  const older = deferred()
  replies.overview = () => older.promise
  refreshPage(tree); ui.render()
  replies.overview = { ...OVERVIEW, wallet: { balance: 29 }, fetchedAt: 9876543210000 }
  refreshPage(ui.render()); tree = await settle(ui)
  older.resolve({ ...OVERVIEW, wallet: { balance: 1 } })
  tree = await settle(ui)
  assert.ok(texts(tree).includes('$29.00'))
  ui.unmount(); assert.ok(texts(ui.render()).includes('$29.00'))
  const late = deferred()
  replies.overview = () => late.promise
  refreshPage(ui.render()); ui.render()
  ui.invalidate(); ui.unmount()
  replies.overview = () => new Promise(() => {})
  assert.ok(!texts(ui.render()).includes('$29.00'))
  late.resolve(OVERVIEW)
  await tick(); assert.ok(!texts(ui.render()).includes('Claude Basic'))
})



test('batch delete preserves failed selection, locks duplicate submits and permits explicit retry', async () => {
  let release;
  const posts = [];
  const replies = { agents: { ...AGENTS, deletable: true }, 'agent.delete': (body) => {
    posts.push(body.id);
    return body.id === 3 ? new Promise((resolve) => { release = resolve }) : { ok: false, reason: 'error' };
  } };
  const ui = load(replies); let tree = await settleKeys(ui);
  find(tree, n => n.props['aria-label'] === '全选密钥')[0].props.onChange(); tree = await settle(ui);
  assert.ok(texts(find(tree, n => n.props.className === 's2aa-selection-bar')[0]).includes('已选 2 个'));
  assert.equal(find(tree, n => n.props['data-selected'] === true).length, 2);
  click(tree, '清除选择'); tree = await settle(ui);
  assert.equal(find(tree, n => n.props.className === 's2aa-selection-bar').length, 0);
  assert.equal(posts.length, 0);
  const toolbar = find(tree, n => n.props.className === 's2aa-toolbar')[0];
  assert.equal(find(toolbar, n => n.type === 'input').length, 0);
  assert.ok(!texts(toolbar).join('').includes('删除'));
  find(tree, n => n.props['aria-label'] === '全选密钥')[0].props.onChange(); tree = await settle(ui);
  click(tree, '删除 2 个密钥'); tree = await settle(ui);
  assert.equal(find(tree, n => n.type === 'dialog').length, 1);
  const before = ui.requests.filter(r => r.method === 'POST').length;
  const confirm = find(tree, n => n.type === 'button' && texts(n).join('') === '确认删除')[0];
  confirm.props.onClick(); confirm.props.onClick(); await tick(); tree = ui.render();
  assert.ok(find(tree, n => n.type === 'button' && texts(n).join('') === '删除中…')[0].props.disabled);
  assert.equal(ui.requests.filter(r => r.method === 'POST').length, before + 1);
  release({ ok: true }); await tick(); tree = await settle(ui);
  assert.deepEqual(posts, [3, 4]);
  assert.ok(texts(tree).join('|').includes('已删除 1 个，失败 1 个'));
  assert.equal(find(tree, n => n.type === 'dialog').length, 0);
  const checks = find(tree, n => n.type === 'input' && n.props.type === 'checkbox' && n.props['aria-label'] !== '全选密钥');
  assert.equal(checks.filter(n => n.props.checked).length, 1);
  assert.equal(checks.find(n => n.props.checked).props['aria-label'], '选择 manual');
  assert.equal(find(tree, n => n.props['data-selected'] === true).length, 1);
  assert.ok(texts(find(tree, n => n.props.className === 's2aa-selection-bar')[0]).includes('已选 1 个'));
  const indeterminate = {}; find(tree, n => n.props['aria-label'] === '全选密钥')[0].props.ref(indeterminate);
  assert.equal(indeterminate.indeterminate, true);
  replies['agent.delete'] = () => ({ok:true});
  click(tree, '删除 1 个密钥'); tree = await settle(ui); click(tree, '取消'); tree = await settle(ui);
  assert.equal(posts.length, 2, 'cancel does not delete');
});

test('uncached stalled first load remains loading rather than claiming ready or a fresh timestamp', async () => {
  const ui = load({ overview: () => new Promise(() => {}) })
  ui.render()
  await new Promise((r) => setTimeout(r, 320))
  const tree = ui.render()
  assert.ok(!texts(tree).includes('Claude Basic'))
  assert.ok(!texts(tree).some((s) => s.startsWith('更新于')))
  assert.ok(find(tree, (n) => n.props['aria-busy'] === true || /s2aa-skeleton/.test(n.props.className ?? '')).length)
})

test('individual trash confirms exactly one key independently of batch selection and cancel sends no POST', async () => {
  const ui = load({ agents: { ...AGENTS, deletable: true }, 'agent.delete': { ok: true } })
  let tree = await settleKeys(ui)
  find(tree, (n) => n.type === 'input' && n.props['aria-label'] === '选择 Claude')[0].props.onChange()
  tree = await settle(ui)
  const trash = () => find(tree, (n) => n.props.className === 'wb-icon-btn s2aa-key-delete')[1]
  assert.equal(trash().props.title, '删除 · manual')
  let stopped = false
  trash().props.onClick({ stopPropagation() { stopped = true } })
  assert.ok(stopped)
  tree = await settle(ui)
  assert.equal(find(tree, (n) => n.type === 'dialog').length, 1)
  assert.equal(find(tree, (n) => n.type === 'h3' && texts(n).join('') === '删除 1 个密钥？').length, 1)
  assert.deepEqual(posts(ui), [])
  click(tree, '取消')
  tree = await settle(ui)
  assert.equal(find(tree, (n) => n.type === 'dialog').length, 0)
  assert.deepEqual(posts(ui), [])
  trash().props.onClick({ stopPropagation() {} })
  tree = await settle(ui)
  click(tree, '确认删除')
  await tick()
  await settle(ui)
  assert.deepEqual(posts(ui), [{ action: 'agent.delete', id: 4 }])
})


test('settings failure stays open and busy blocks Escape/cancel', async () => {
  let resolve;
  const ui = load({ agents: { ...AGENTS, links: { settings: 'https://s2a.example/keys', noFrame: [] } }, 'agent.update': () => new Promise(r => { resolve = r }) });
  let tree = await settleKeys(ui);
  find(tree, n => n.props.className === 'wb-icon-btn s2aa-key-edit')[1].props.onClick({ stopPropagation() {} });
  tree = await settle(ui);
  assert.equal(find(tree, n => n.type === 'input' && n.props.inputMode === 'decimal').length, 4);
  const link = find(tree, n => n.type === 'a' && n.props.href === 'https://s2a.example/keys');
  assert.equal(link.length, 0, 'editor does not repeat website link narration');
  find(tree, n => n.type === 'select' && !n.props.name)[0].props.onChange({ target: { value: 'inactive' } });
  tree = await settle(ui);
  submit(tree, 's2aa-editor');
  tree = await settle(ui);
  assert.equal(find(tree, n => n.type === 'dialog')[0].props.closedby, 'none');
  assert.ok(find(tree, n => n.type === 'button' && texts(n).join('') === '取消')[0].props.disabled);
  find(tree, n => n.type === 'dialog')[0].props.onCancel({ preventDefault() {} });
  assert.equal(find(await settle(ui), n => n.type === 'dialog').length, 1);
  resolve({ ok: false, reason: 'error' });
  tree = await settle(ui);
  assert.ok(texts(tree).join('').includes('读取失败，请重试。'));
  assert.equal(find(tree, n => n.type === 'dialog').length, 1);
  assert.equal(find(tree, n => n.type === 'dialog')[0].props.closedby, 'closerequest');
  assert.deepEqual(posts(ui), [{ action: 'agent.update', id: 4, quota: 0, rate_limit_5h: 0, rate_limit_1d: 2, rate_limit_7d: 0, status: 'inactive' }]);
  find(tree, n => n.type === 'button' && texts(n).join('') === '取消')[0].props.onClick();
  assert.equal(find(await settle(ui), n => n.type === 'dialog').length, 0);
});
