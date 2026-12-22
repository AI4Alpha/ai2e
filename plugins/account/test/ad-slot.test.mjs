// FDE-8：只在 AI2E 账户页末尾放 Workbench 广告位；账号菜单弹窗和输入框下方不放（workbenchAds.AdSlot）；没有服务时都不显示。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const AdSlot = function AdSlot(props) { return { type: 'aside', props: { 'data-ad': props.placement }, children: [] } }
const service = { AdSlot }

function load(services) {
  const React = {
    Fragment: 'fragment',
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat() }),
    // The Launcher's only boolean state is `open`: render it open.
    useState: (init) => [init === false ? true : (typeof init === 'function' ? init() : init), () => {}],
    useRef: (v) => ({ current: v ?? null }), useId: () => 'id', useCallback: (f) => f, useMemo: (f) => f(), useEffect() {}, useLayoutEffect() {},
    useSyncExternalStore: (_s, get) => get(),
    createContext(value) { const c = { value }; c.Provider = (p) => p.children; return c },
    useContext: (c) => c.value,
  }
  let module
  vm.runInNewContext(source, {
    AbortController, setTimeout, clearTimeout, setInterval: (fn, ms) => setInterval(fn, ms).unref(), clearInterval, URL, URLSearchParams, Intl, Date,
    fetch: async () => ({ ok: true, json: async () => ({ ok: false, reason: 'error' }) }),
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    document: { visibilityState: 'visible', createElement: () => ({ dataset: {}, remove() {} }), head: { appendChild() {} }, addEventListener() {}, removeEventListener() {}, body: {} },
    window: { __DSH_BOOT__: { release: { version: '0.2.2' } }, addEventListener() {}, removeEventListener() {}, innerWidth: 1200, innerHeight: 800, __ModuleLoader__: { load(m) { module = m } } },
  })
  const plugin = module.factory((name) => (name === 'react' ? React : name === 'react-dom' ? { createPortal: (x) => x } : {}))
  const registrations = []
  const ctx = {
    effect: (fn) => fn(),
    locale: { register() {}, bind: () => (k) => k, subscribe: () => () => {}, getSnapshot: () => 0 },
    slots: { inject: (_n, fn) => fn(), register: (options, component) => { registrations.push({ options, component }); return () => {} } },
    connection: { rpc: { call: async () => ({ ok: true, value: { connected: false } }) } },
    inject(_names, cb) { cb({ get: () => undefined, effect: (fn) => fn() }) },
    get: (name) => services[name],
  }
  plugin.apply(ctx)
  return { registrations, React }
}

const find = (node, pred, out = []) => {
  if (Array.isArray(node)) { node.forEach((n) => find(n, pred, out)); return out }
  if (!node || typeof node !== 'object') return out
  if (pred(node)) out.push(node)
  for (const child of node.children || []) find(child, pred, out)
  return out
}
// Expand function components one level at a time (enough for the page tree).
const expand = (node) => {
  if (Array.isArray(node)) return node.map(expand)
  if (!node || typeof node !== 'object') return node
  if (typeof node.type === 'function') return expand(node.type({ ...node.props, children: node.children }))
  return { ...node, children: (node.children || []).map(expand) }
}

test('the account menu has no ad', () => {
  const { registrations } = load({ workbenchAds: service })
  const launcher = registrations.find((r) => r.options.name === 'settings.launcher')
  const tree = launcher.component({ wide: true, settingsOpen: false, openSettings() {} })
  assert.equal(find(tree, (n) => n.type === AdSlot).length, 0)
})

test('the AI2E account page ends with the ad, and has none without the service', () => {
  for (const [services, expected] of [[{ workbenchAds: service }, 'ai2e-account'], [{}, null]]) {
    const { registrations } = load(services)
    const main = registrations.find((r) => r.options.name === 'main')
    const page = expand(main.component({}))
    const ads = find(page, (n) => n.props && n.props['data-ad'])
    if (!expected) { assert.equal(ads.length, 0); continue }
    assert.equal(ads.length, 1)
    assert.equal(ads[0].props['data-ad'], expected)
    const root = find(page, (n) => n.props && n.props.className === 's2aa')[0]
    const last = root.children.filter(Boolean).at(-1)
    assert.ok(find(last, (n) => n.props && n.props['data-ad']).length === 1, 'the ad is the last block of the page')
    assert.equal(last.props.className, 's2aa-ad')
    const css = find(page, (n) => n.type === 'style').map((n) => n.children.join('')).join('\n')
    assert.match(css, /\.s2aa\{[^}]*min-height:100%/, 'page column fills the height')
    assert.match(css, /\.s2aa-ad\{margin-top:auto;/, 'the recommendation sits at the bottom of the page')
  }
})
