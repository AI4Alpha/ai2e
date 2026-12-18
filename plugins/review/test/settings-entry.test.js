import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'

// Exercise the shipped client without adding development dependencies or calling a real Host.
function harness({ globalSettings = true, language = 'zh' } = {}) {
  const entries = new Map(), injections = new Set(), timers = new Set(), calls = []
  const disposers = [], waiting = new Set()
  let loaded, dictionaries
  const sandbox = {
    window: { __ModuleLoader__: { load: (mod) => { loaded = mod } } },
    setInterval: (fn) => { timers.add(fn); return fn },
    clearInterval: (fn) => timers.delete(fn),
  }
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), sandbox)
  const plugin = loaded.factory((name) => {
    assert.equal(name, 'react')
    return { createElement: (type, props) => ({ type, props }) }
  })
  const slots = {
    inject(name, register) {
      injections.add(name)
      let off
      const start = () => { off = register() }
      if (name === 'settings.section' && !globalSettings) waiting.add(start)
      else start()
      const dispose = () => { waiting.delete(start); off?.(); off = undefined }
      disposers.push(dispose)
      return dispose
    },
    register(meta, component) {
      const key = meta.name + ':' + (meta.key || meta.id)
      assert.equal(entries.has(key), false, 'a slot identity must only be registered once')
      const entry = { meta, component }
      entries.set(key, entry)
      return () => { if (entries.get(key) === entry) entries.delete(key) }
    },
  }
  const remote = {
    getPendingCounts: async () => ({ ok: true, value: { total: 0 } }),
    getModels: async (input) => { calls.push(['getModels', input]); return { ok: true, value: {} } },
    setModels: async (input) => { calls.push(['setModels', input]); return { ok: true, value: {} } },
  }
  const ctx = {
    slots,
    locale: { register: (_ns, value) => { dictionaries = value; return () => {} }, bind: () => (key) => dictionaries[language][key] },
    remote: { $mount: async () => {} },
    get: (name) => name === 'remote.review' ? remote : undefined,
    inject() {}, // Optional right-sidebar services are not supplied.
    effect: (fn) => { const off = fn(); if (typeof off === 'function') disposers.push(off) },
    layout: { panelInfo: { getSnapshot: () => ({}) } },
  }
  return {
    entries, injections, timers, calls, plugin,
    apply: () => plugin.apply(ctx),
    provideSettings() { globalSettings = true; for (const start of [...waiting]) { waiting.delete(start); start() } },
    dispose() { while (disposers.length) disposers.pop()() },
    entry: (name, id) => entries.get(name + ':' + id),
  }
}

const PKG = '@dsh-local/review'

test('global settings reuses the exact plugin renderer and closed-over API, translation and styles', async (t) => {
  const host = harness()
  t.after(() => host.dispose())
  await host.apply()
  const global = host.entry('settings.section', PKG)
  assert.ok(host.injections.has('settings.section'))
  assert.equal(global.meta.id, PKG)
  assert.equal(global.meta.order, 110)
  assert.equal(global.meta.locale, 'dshLocal.review')
  assert.equal(global.meta.label(), '审核')
  const form = { mutate() { throw new Error('must not use plugin volatile settings storage') } }
  const rendered = global.component({ form })
  assert.equal(rendered.type.name, 'ModelSettingsForm')
  for (const [slot, id] of [
    ['workbench.component.settings', 'review'],
    ['plugins.row.config', '@dsh-local/workbench#review'],
    ['plugins.row.config', '@dsh-local/review#review'],
  ]) {
    const existing = host.entry(slot, id)
    assert.equal(global.component, existing.component)
    assert.equal(global.meta.inject, existing.meta.inject, 'all surfaces use the same closure, not divergent injection')
    const page = existing.component({ view: 'page', form })
    assert.equal(rendered.type, page.type)
    for (const key of ['api', 'tBound', 'STYLES']) assert.equal(rendered.props[key], page.props[key], key)
    assert.equal(existing.component({ view: 'summary', form }), '风险阈值、模型并发与审核模型')
  }
  assert.equal(rendered.props.api, host.entry('main', PKG + ':board').meta.inject().api)
  assert.equal(Object.hasOwn(rendered.props, 'form'), false)
  const input = { settings: { reviewer: { provider: 'example', model: 'example' } } }
  await rendered.props.api.getModels({})
  await rendered.props.api.setModels(input)
  assert.deepEqual(host.calls, [['getModels', {}], ['setModels', input]])
  host.dispose()
  assert.equal(host.entries.size, 0)
  assert.equal(host.timers.size, 0)
})

test('global settings label follows the plugin locale', async (t) => {
  const host = harness({ language: 'en' })
  t.after(() => host.dispose())
  await host.apply()
  assert.equal(host.entry('settings.section', PKG).meta.label(), 'Review')
})

test('missing older-host settings slot stays optional; late registration and reload leave no duplicates', async (t) => {
  const host = harness({ globalSettings: false })
  t.after(() => host.dispose())
  await host.apply()
  assert.equal(host.entry('settings.section', PKG), undefined)
  assert.ok(host.entry('workbench.component.settings', 'review'))
  assert.deepEqual(Array.from(host.plugin.inject), ['slots', 'locale', 'layout', 'remote'])
  host.provideSettings()
  host.provideSettings()
  assert.equal([...host.entries.values()].filter((entry) => entry.meta.name === 'settings.section').length, 1)
  host.dispose()
  assert.equal(host.entries.size, 0)
  await host.apply()
  assert.equal([...host.entries.values()].filter((entry) => entry.meta.name === 'settings.section').length, 1)
  host.dispose()
  assert.equal(host.entries.size, 0)
})

test('unloading before the optional settings slot arrives cancels pending registration', async () => {
  const host = harness({ globalSettings: false })
  await host.apply()
  host.dispose()
  host.provideSettings()
  assert.equal(host.entries.size, 0)
  assert.equal(host.timers.size, 0)
})

test('shipped popup snapshot updates sidebar badge immediately; dismissal is not a count mutation', async t => {
  const host=harness();t.after(()=>host.dispose());await host.apply()
  const overlay=host.entry('shell.overlay',PKG+':confirmation').meta.inject()
  const icon=host.entry('sidebar.panellist',PKG+':board').component({})
  const pending=icon.props.pending
  let changes=0;const off=pending.subscribe(()=>{changes++});t.after(off)
  overlay.onSnapshot({reviews:[{id:'a',status:'pending'},{id:'b',status:'pending'}]})
  assert.equal(pending.get().total,2);assert.equal(changes,1)
  overlay.queue.dismiss(overlay.queue.getSnapshot().token)
  assert.equal(pending.get().total,2)
  overlay.onSnapshot({reviews:[{id:'a',status:'approved'},{id:'b',status:'withdrawn'}]})
  assert.equal(pending.get().total,0);assert.equal(changes,2)
})
