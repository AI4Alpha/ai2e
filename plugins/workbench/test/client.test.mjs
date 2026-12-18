import { FULL_REPO } from './full-repo.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { test } from 'node:test'
import { buildClient } from '../build.mjs'
import { componentRows } from '../lib/components.js'
import { discoverPlugins } from '../lib/catalog.js'

const SELF = '@dsh-local/workbench'
const ROW = '@dsh-local/experiment-board:main'
const SLOT = 'workbench.component.settings'
const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
test('same page can reload Workbench client without leaking inline modules', () => {
  const registrations = []
  const context = vm.createContext({ window: { __ModuleLoader__: { load(module) { registrations.push(module) } } } })
  vm.runInContext(source, context, { filename: 'initial-workbench.js' })
  vm.runInContext(source, context, { filename: 'reloaded-workbench.js' })
  assert.deepEqual(registrations.map(module => module.id), [SELF, SELF])
  assert.equal(vm.runInContext('typeof WbCss + ":" + typeof WbSelectKit + ":" + typeof ModelPickerKit', context), 'undefined:undefined:undefined')
  // Prove factories can also initialize independently, not just register.
  const React = { createElement() {} }
  for (const module of registrations) assert.deepEqual(Array.from(module.factory(() => React).inject), ['slots', 'locale', 'layout'])
})

function harness({ native = true, shared = true, navigation = true, declared = true } = {}) {
  const cleanups = [], effects = [], slotListeners = new Map(), entries = new Map(), provided = new Map(), calls = []
  const React = {
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useSyncExternalStore(_subscribe, snapshot) { return snapshot() },
    useState(value) { return [value, () => {}] },
    useEffect(fn) { effects.push(fn) },
  }
  let plugin, registration, globalSettings, panel = 'experiment', panelListener
  vm.runInNewContext(source, { window: { __ModuleLoader__: { load(module) { plugin = module.factory(name => { assert.equal(name, 'react'); return React }) } } }, queueMicrotask })
  const put = (slot, key) => entries.set(slot, [{ options: { key } }])
  if (native) put('plugins.row.config', SELF + '#' + ROW)
  if (shared) put(SLOT, ROW)
  if (navigation) provided.set('pluginNavigation', {
    openBundle(name) { calls.push(['bundle', name]); panel = 'plugins'; panelListener?.() },
    openList() { calls.push(['list']) },
  })
  const ctx = {
    get(name) { return provided.get(name) },
    reflect: { provide(name, value) { provided.set(name, value); return () => provided.delete(name) } },
    effect(fn) { const dispose = fn(); cleanups.push(dispose); return dispose },
    locale: { register() { return () => {} } },
    layout: {
      selectPanel(value) { calls.push(['panel', value]); panel = value; panelListener?.() },
      panelInfo: { getSnapshot() { return { activePanelId: panel } }, subscribe(fn) { panelListener = fn; return () => { panelListener = null } } },
    },
    slots: {
      inject(name, fn) {
        assert.ok(['plugins.bundle.config', 'settings.section', 'settings.section.icon'].includes(name))
        if (!declared) return
        const result = fn()
        const disposers = typeof result === 'function' ? [result] : [...result]
        cleanups.push(() => disposers.reverse().forEach(dispose => dispose()))
      },
      register(options, component) {
        if (options.name === 'settings.section.icon') { assert.equal(options.id, SELF); return () => {} }
        if (options.name === 'settings.section') { globalSettings = { options, component }; return () => { globalSettings = null } }
        registration = { options, component }; return () => { registration = null }
      },
      entriesOfSlot(name) { return entries.get(name) || [] },
      subscribe(name, fn) { slotListeners.set(name, fn); return () => slotListeners.delete(name) },
      renderSlot() { throw new Error('ctx-level non-root render forbidden') },
    },
  }
  Object.defineProperty(ctx, 'connection', { get() { throw new Error('bridge must not read APIs or secrets') } })
  plugin.apply(ctx)
  const nav = provided.get('workbenchSettingsNavigation')
  const t = (key, params) => key === 'language' ? 'zh' : params?.name || key
  const render = () => registration.component({ ctx, bridge: registration.options.inject().bridge, t, view: 'page', renderSlot(name, owner, options) {
    assert.ok(Object.hasOwn(registration.options.children, name), 'renderer owns the child slot')
    calls.push(['render', name, owner, options]); return { shared: true }
  } })
  return { plugin, nav, calls, ctx, effects, entries, slotListeners, provided, render,
    get registration() { return registration },
    get globalSettings() { return globalSettings },
    flushEffects() { return effects.splice(0).map(fn => fn()).filter(Boolean) },
    leave() { ctx.layout.selectPanel(null) },
    dispose() { cleanups.reverse().forEach(dispose => dispose()) },
  }
}
const text = node => typeof node === 'string' ? node : (node?.children || []).map(text).join(' ')
const buttons = node => [node, ...(node?.children || []).flatMap(child => typeof child === 'object' ? buttons(child) : [])].filter(node => node?.type === 'button')

test('configuration client has no sidebar/main, keeps 20 original rows and self-contained build', FULL_REPO, () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)))
  assert.equal(pkg.exports['./client'], './client.js')
  assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-renderer', '@deepseek-ai/dsh-client-ui-layout'])
  assert.equal(source, buildClient())
  assert.equal(discoverPlugins().filter(p => p.inCatalog).flatMap(componentRows).length, 20)
  assert.doesNotMatch(source, /sidebar\.panellist|name: ['"]main['"]|openRow|localStorage|sessionStorage|form\.mutate|pluginManager|require\(['"](?:node:|https?:)/)
  assert.doesNotMatch(fs.readFileSync(new URL('../src/client.src.js', import.meta.url), 'utf8'), /querySelector/)
  const h = harness()
  assert.deepEqual(Array.from(h.plugin.inject), ['slots', 'locale', 'layout'])
  assert.equal(h.globalSettings.options.id, SELF)
  assert.equal(h.globalSettings.options.order, 90)
  assert.equal(h.globalSettings.component, h.render().type, 'global page and plugin detail use the identical model form')
  assert.equal(h.registration.options.name, 'plugins.bundle.config')
  assert.equal(h.registration.options.key, SELF)
  assert.equal(h.registration.options.children[SLOT].kind, 'keyed')
  assert.equal(h.registration.options.children[SLOT].scope, 'root')
  h.dispose()
  assert.equal(h.globalSettings, null, 'global entry leaves with the plugin')
})

test('opens exact known row inside native Workbench bundle through owned root slot', FULL_REPO, () => {
  const h = harness()
  assert.equal(h.render().type.name, 'GlobalSettings')
  assert.equal(h.nav.openComponent(ROW), true)
  assert.equal(h.calls[0][0], 'bundle')
  assert.equal(h.calls[0][1], SELF)
  const page = h.render()
  assert.ok(text(page).includes('实验面板'))
  const rendered = h.calls.find(call => call[0] === 'render')
  assert.equal(rendered[1], SLOT)
  assert.equal(rendered[2].view, 'page')
  assert.equal(rendered[3].entryKey, ROW)
  assert.equal(Object.hasOwn(rendered[2], 'form'), false, 'cross-plugin settings keep their own API/store')
  h.dispose()
})

test('each open request scrolls the settings section to the top once; header controls use the shared wb- styles', FULL_REPO, () => {
  const h = harness()
  const scrolls = []
  const element = { scrollIntoView: options => scrolls.push(options) }
  h.nav.openComponent(ROW)
  let page = h.render()
  page.props.ref(element)
  page.props.ref(element)
  assert.equal(scrolls.length, 1, 'a re-render of the same request does not scroll again')
  assert.equal(scrolls[0].block, 'start')
  h.nav.openComponent(ROW)
  page = h.render()
  page.props.ref(null)
  page.props.ref(element)
  assert.equal(scrolls.length, 2, 'clicking settings again while the section is mounted scrolls again')
  const [back, close] = buttons(page)
  assert.match(back.props.className, /\bwb-btn\b/)
  assert.match(close.props.className, /\bwb-btn-ghost\b/)
  assert.equal(page.children.some(child => child?.type === 'style' && /\.wb-btn\b/.test(child.children[0])), true, 'shared control styles are included')
  h.dispose()
})

test('component settings wrapper stays in normal flow and leaves child settings geometry untouched', FULL_REPO, () => {
  const h = harness()
  h.nav.openComponent(ROW)
  const page = h.render()
  const css = page.children.find(child => child?.type === 'style').children[0]
  const root = '[data-workbench-component-settings]'
  const declarations = selector => {
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(match => match[1].trim() === selector)
    assert.equal(rules.length, 1, selector)
    return Object.fromEntries(rules[0][2].split(';').filter(Boolean).map(item => item.split(':').map(part => part.trim())))
  }
  const section = declarations(root)
  assert.equal(section.height, 'auto', 'the Host places its component list after the complete settings section')
  assert.equal(section['min-height'], undefined, 'short settings must not reserve a viewport-sized gap')
  const frame = declarations(root + '>.wb-settings')
  assert.equal(frame.height, 'auto')
  assert.equal(frame.overflow, 'visible')
  const body = declarations(root + '>.wb-settings>.wb-component-body')
  assert.equal(body.display, 'block', 'slot output and expanded details contribute their natural block height')
  assert.equal(body.flex, 'none', 'the child settings page must not be shrunk below its content')
  assert.equal(body.overflow, 'visible', 'only the Host detail page owns scrolling')
  assert.doesNotMatch(css, /\.wb-component-body\s*>\s*\*/, 'do not impose flex sizing on arbitrary slot output')
  assert.equal(page.children[1].children[1].props.className, 'wb-settings-body wb-component-body')
  h.dispose()
})

test('unavailable navigation, declaration, unknown row and disabled/missing settings return false without generic navigation', () => {
  for (const options of [{ navigation: false }, { declared: false }, { native: false }, { shared: false }]) {
    const h = harness(options)
    assert.equal(h.nav.openComponent(ROW), false)
    assert.equal(h.calls.length, 0)
    h.dispose()
  }
  const h = harness()
  for (const row of ['experiment-board', SELF + '#' + ROW, '__proto__', 'constructor', null, {}, { toString: () => ROW }, '@other/private:row']) {
    assert.equal(h.nav.openComponent(row), false)
  }
  assert.equal(h.calls.length, 0)
  h.dispose()
})

test('disabled renderer after opening gives actionable prompt and no enable/write calls', FULL_REPO, () => {
  const h = harness()
  h.nav.openComponent(ROW)
  h.entries.delete(SLOT)
  const page = h.render()
  assert.ok(text(page).includes('componentUnavailable'))
  assert.equal(h.calls.filter(call => call[0] === 'render').length, 0)
  h.dispose()
})

test('back, close, panel leave and wrapper unmount clear target; subscriptions release', FULL_REPO, async () => {
  for (const action of ['back', 'close', 'leave', 'unmount']) {
    const h = harness()
    h.nav.openComponent(ROW)
    const page = h.render()
    const releases = h.flushEffects()
    assert.equal(h.slotListeners.size, 2)
    if (action === 'back') buttons(page)[0].props.onClick()
    if (action === 'close') buttons(page)[1].props.onClick()
    if (action === 'leave') h.leave()
    if (action === 'unmount') releases.forEach(fn => fn())
    await Promise.resolve()
    assert.equal(h.render().type.name, 'GlobalSettings', action)
    releases.forEach(fn => fn())
    assert.equal(h.slotListeners.size, 0)
    h.dispose()
    assert.equal(h.provided.has('workbenchSettingsNavigation'), false)
    assert.equal(h.nav.openComponent(ROW), false, 'retained navigation is dead after cleanup')
  }
})

test('effect replay and a newer request survive old page cleanup', async () => {
  const h = harness()
  h.nav.openComponent(ROW)
  h.render()
  const releases = h.flushEffects()
  releases.forEach(fn => fn())
  h.render()
  const replayReleases = h.flushEffects()
  await Promise.resolve()
  assert.ok(h.render(), 'effect replay must not clear an active bridge')
  replayReleases.forEach(fn => fn())
  h.nav.openComponent(ROW)
  await Promise.resolve()
  assert.ok(h.render(), 'old cleanup cannot clear a new navigation request')
  h.dispose()
})

test('failed open clears a previous target without opening generic bundle details', FULL_REPO, () => {
  const h = harness()
  assert.equal(h.nav.openComponent(ROW), true)
  h.calls.length = 0
  assert.equal(h.nav.openComponent('unknown'), false)
  assert.equal(h.render().type.name, 'GlobalSettings')
  assert.equal(h.calls.length, 0)
  h.dispose()
})

test('navigation failure clears target rather than reporting false success', () => {
  const h = harness()
  h.provided.set('pluginNavigation', { openBundle() { throw new Error('permission revoked') } })
  assert.equal(h.nav.openComponent(ROW), false)
  assert.equal(h.render().type.name, 'GlobalSettings')
  h.dispose()
})

test('openGlobal opens the Workbench global settings (clearing a component target); GitHub section only when the deploy panel provides it', FULL_REPO, () => {
  const h = harness()
  assert.equal(h.nav.openComponent(ROW), true)
  h.calls.length = 0
  assert.equal(h.nav.openGlobal(), true)
  assert.deepEqual(h.calls[0], ['bundle', SELF])
  const page = h.render()
  assert.equal(page.type.name, 'GlobalSettings')
  const parts = page.type(page.props).children
  assert.equal(parts[0].type.name, 'DefaultModelSettings')
  assert.equal(parts[1], null, 'no GitHub section without the workbenchSync service')
  function GithubSettings() { return null }
  h.provided.set('workbenchSync', { GithubSettings })
  const withGithub = page.type(page.props).children[1]
  assert.equal(withGithub.props['aria-label'], 'githubTitle')
  h.dispose()
  assert.equal(h.nav.openGlobal(), false, 'dead after cleanup')
})

test('openGlobal returns false without plugin navigation', () => {
  const h = harness({ navigation: false })
  assert.equal(h.nav.openGlobal(), false)
  h.dispose()
})
