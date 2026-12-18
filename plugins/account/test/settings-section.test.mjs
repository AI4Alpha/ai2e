import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

// Execute the shipped client, modeling optional slot availability and the
// injection scope that owns registrations until slot or plugin disposal.
function harness({ globalSettings = true } = {}) {
  let module, language = 'zh'
  const dictionaries = {}
  const entries = new Set()
  const injections = new Set()
  const React = { createElement: (type, props, ...children) => ({ type, props, children }) }
  vm.runInNewContext(source, {
    window: { __ModuleLoader__: { load: value => { module = value } }, addEventListener() {}, removeEventListener() {} },
    document: { createElement: () => ({ dataset: {}, remove() {} }), head: { appendChild() {} } },
    setTimeout, clearTimeout, AbortController,
  })
  const plugin = module.factory(name => { assert.ok(name === 'react' || name === 'react-dom'); return name === 'react' ? React : {} })
  let activeScope
  const activate = injection => {
    if (injection.cleanups || (injection.name === 'settings.section' && !globalSettings)) return
    injection.cleanups = []
    activeScope = injection.cleanups
    try { injection.callback() } finally { activeScope = undefined }
  }
  const deactivate = injection => {
    for (const cleanup of (injection.cleanups || []).reverse()) cleanup()
    injection.cleanups = undefined
  }
  return {
    entries: name => [...entries].filter(entry => entry.options.name === name),
    language: value => { language = value },
    toggleGlobal: enabled => {
      globalSettings = enabled
      for (const injection of injections) if (injection.name === 'settings.section') {
        if (enabled) activate(injection)
        else deactivate(injection)
      }
    },
    mount: () => {
      const cleanups = []
      const ctx = {
        effect: callback => { const cleanup = callback(); if (typeof cleanup === 'function') cleanups.push(cleanup) },
        locale: {
          register: (ns, value) => { if (ns === 'dshLocal.account') Object.assign(dictionaries, value) },
          bind: () => key => dictionaries[language][key],
        },
        slots: {
          inject: (name, callback) => {
            const injection = { name, callback }
            injections.add(injection)
            activate(injection)
            cleanups.push(() => { deactivate(injection); injections.delete(injection) })
          },
          register: (options, component) => {
            // The balance and AI2E account page part of the merged component has its own tests.
            if (options.id === '@dsh-local/account:ai2e' || options.locale === 'ai2e-balance') return () => {}
            const entry = { options, component }
            entries.add(entry)
            assert.ok(activeScope, 'registration is inside an optional slot lifecycle')
            activeScope.push(() => entries.delete(entry))
          },
        },
        connection: { rpc: { call: async () => ({ ok: true, value: { connected: false, inFlight: false } }) } },
      }
      plugin.apply(ctx)
      return () => { for (const cleanup of cleanups.reverse()) cleanup() }
    },
  }
}

test('global account settings uses the exact existing renderer, injection and localized title', () => {
  const ui = harness()
  const dispose = ui.mount()
  try {
    const [global] = ui.entries('settings.section')
    assert.equal(ui.entries('settings.section').length, 1)
    assert.equal(global.options.id, '@dsh-local/account')
    assert.equal(global.options.order, 160)
    assert.equal(global.options.label(), 'AI4A账号')
    ui.language('en')
    assert.equal(global.options.label(), 'AI4A Account')
    const existing = [...ui.entries('workbench.component.settings'), ...ui.entries('plugins.row.config')]
    assert.equal(existing.length, 3)
    for (const entry of existing) {
      assert.equal(global.component, entry.component)
      assert.equal(global.options.locale, entry.options.locale)
      assert.equal(global.options.inject, entry.options.inject, 'all surfaces use the same closure, without injected props')
      const props = { view: 'page', form: { marker: 'host-form-not-storage' } }
      assert.deepEqual(global.component(props), entry.component(props))
      assert.deepEqual(global.component({}), entry.component(props), 'global default props render the same settings component')
    }
  } finally { dispose() }
  assert.equal(ui.entries('settings.section').length, 0)
})

test('optional global slot absence, unload and reload leave no duplicate account settings entries', () => {
  const ui = harness({ globalSettings: false })
  let dispose = ui.mount()
  try {
    assert.equal(ui.entries('settings.section').length, 0, 'older hosts still load plugin config')
    assert.equal(ui.entries('plugins.row.config').length, 2)
    for (let i = 0; i < 2; i++) {
      ui.toggleGlobal(true)
      ui.toggleGlobal(true)
      assert.equal(ui.entries('settings.section').length, 1)
      ui.toggleGlobal(false)
      assert.equal(ui.entries('settings.section').length, 0)
    }
    ui.toggleGlobal(true)
    dispose()
    assert.equal(ui.entries('settings.section').length, 0)
    assert.equal(ui.entries('plugins.row.config').length, 0)
    dispose = ui.mount()
    assert.equal(ui.entries('settings.section').length, 1, 'plugin remount has one entry')
  } finally { dispose() }
  assert.equal(ui.entries('settings.section').length, 0)
})
