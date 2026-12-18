import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

/** 极简 React：函数组件按调用路径保存 hooks，effect 在渲染后执行一次（依赖变化时重跑）。 */
function miniReact() {
  const store = new Map()
  let path = []
  const pendingEffects = []
  const Fragment = Symbol('Fragment')
  const slot = () => {
    const key = path.join('/')
    if (!store.has(key)) store.set(key, { hooks: [] })
    return store.get(key)
  }
  let cursor = 0
  let current = null
  const React = {
    Fragment,
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children: children.flat() } }),
    useState(init) {
      const s = current; const i = cursor++
      if (!(i in s.hooks)) s.hooks[i] = { v: typeof init === 'function' ? init() : init }
      const cell = s.hooks[i]
      return [cell.v, (v) => { cell.v = typeof v === 'function' ? v(cell.v) : v }]
    },
    useRef(init) { const s = current; const i = cursor++; if (!(i in s.hooks)) s.hooks[i] = { current: init }; return s.hooks[i] },
    useEffect(fn, deps) {
      const s = current; const i = cursor++
      const prev = s.hooks[i]
      if (!prev || !deps || deps.some((d, k) => d !== prev.deps[k])) {
        s.hooks[i] = { deps }
        pendingEffects.push(fn)
      }
    },
  }
  function render(node, at = 'r') {
    if (node == null || node === false || typeof node === 'string' || typeof node === 'number') return node
    if (Array.isArray(node)) return node.map((n, i) => render(n, at + '.' + i))
    if (typeof node.type === 'function') {
      const saved = [path, cursor, current]
      path = [...path, at + ':' + node.type.name]
      current = slot(); cursor = 0
      const out = node.type(node.props)
      const result = render(out, at)
      ;[path, cursor, current] = saved
      return result
    }
    return { type: node.type, props: node.props, children: (node.props.children || []).map((c, i) => render(c, at + '.' + i)) }
  }
  return { React, render, flush: () => { for (const fn of pendingEffects.splice(0)) fn() } }
}

const text = (n) => (n == null || n === false ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(text).join('') : text(n.children))
function find(n, pred, out = []) {
  if (!n || typeof n !== 'object') return out
  if (Array.isArray(n)) { for (const c of n) find(c, pred, out); return out }
  if (pred(n)) out.push(n)
  for (const c of n.children || []) find(c, pred, out)
  return out
}

function load(fetch) {
  const { React, render, flush } = miniReact()
  let plugin
  let dicts
  const entries = []
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
    fetch, TextDecoder, setTimeout, clearTimeout, console, navigator: { language: 'zh-CN' }, Date, JSON, Promise, encodeURIComponent,
    window: { __ModuleLoader__: { load(m) { assert.equal(m.id, '@dsh-local/environment-transfer'); plugin = m.factory((n) => { assert.equal(n, 'react'); return React }) } } },
  })
  plugin.apply({
    effect: (fn) => fn(),
    locale: { register(ns, d) { assert.equal(ns, 'environment-transfer'); dicts = d }, bind: () => (k) => (k in dicts.zh ? dicts.zh[k] : '«' + k + '»') },
    slots: { inject: (_n, reg) => reg(), register: (options, renderer) => { entries.push({ options, renderer }); return () => {} } },
  })
  return { entries, dicts: () => dicts, render, flush, React }
}

const json = (body) => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => body })
const inventory = {
  source: {}, excluded: [{ path: '~/.dsh/.credentials.yaml', reason: 'secret' }],
  profile: { available: true, bundles: 3, dependencies: 5, size: 2048, localGroups: [{ id: 'g1', name: 'wb', root: '/u/wb', git: { branch: 'develop', commit: 'abcdef123', dirty: false }, plugins: [{ name: 'a' }], size: 100 }] },
  data: [{ id: 'dsh/review', label: 'review', root: 'dsh', size: 10 }],
  workspaces: [{ id: 'w1', title: 'site', path: '/u/site', exists: true, broad: false, git: null, size: 500, files: 3, excludedSecrets: ['.env'], sessions: 2, sessionBytes: 300 }],
  sessions: { available: true, total: 3, unassigned: 1, unassignedBytes: 10 },
}

test('注册设置入口，zh/en 词条齐全', () => {
  const c = load(async () => json({ ok: true }))
  assert.deepEqual(c.entries.map((e) => e.options.name).sort(), ['plugins.row.config', 'plugins.row.config', 'settings.section', 'settings.section.icon', 'workbench.component.settings'])
  const d = c.dicts()
  assert.deepEqual(Object.keys(d.zh).sort(), Object.keys(d.en).sort())
  const src = fs.readFileSync(new URL('../src/client.src.js', import.meta.url), 'utf8')
  for (const m of src.matchAll(/\bt\('([A-Za-z_]+)'\)/g)) assert.ok(m[1] in d.zh, '缺少词条 ' + m[1])
  for (const r of ['secret', 'log', 'cache', 'dependencies']) assert.ok('reason_' + r in d.zh)
  for (const p of ['profile', 'sessions', 'upload', 'extract', 'install']) assert.ok('phase_' + p in d.zh)
})

test('导出页：读取清单后渲染各类别，含隐私确认；导入页渲染选择器', async () => {
  const calls = []
  const c = load(async (url) => {
    calls.push(url)
    if (url.endsWith('inventory')) return json({ ok: true, inventory })
    return json({ ok: true, exports: [], rollbacks: [] })
  })
  const section = c.entries.find((e) => e.options.name === 'settings.section')
  const el = c.React.createElement(section.renderer, { view: 'full' })
  c.render(el); c.flush()
  await new Promise((r) => setTimeout(r, 10))
  const tree = c.render(el); c.flush()
  const all = text(tree)
  assert.ok(calls.some((u) => u.endsWith('inventory')))
  for (const s of ['Profile 配置', '本地插件源码', '~/.dsh/review', 'site', '对话 2', '文件 500 B', '1 个凭据文件不导出', '不属于任何工作区的对话', '导出迁移包', '我了解']) assert.ok(all.includes(s), '缺少：' + s)
  assert.ok(!all.includes('«'), '有未翻译词条：' + all.match(/«[^»]+»/))
  // 隐私确认前导出按钮禁用
  const btn = find(tree, (n) => n.type === 'button' && text(n) === '导出迁移包')[0]
  assert.equal(btn.props.disabled, true)
  // 切到导入页
  const importTab = find(tree, (n) => n.type === 'button' && text(n) === '导入')[0]
  importTab.props.onClick()
  const tree2 = c.render(el); c.flush()
  assert.ok(text(tree2).includes('选择迁移包'))
  assert.equal(c.render(c.React.createElement(section.renderer, { view: 'summary' })), null)
})
