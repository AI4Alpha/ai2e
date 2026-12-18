import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { WB_CSS } from '../../ui-kit/src/wb-css.js'
import { WB_SETTINGS_CSS } from '../../ui-kit/src/wb-settings.js'
import { buildClient } from '../scripts/build.mjs'
const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const tick = () => new Promise(setImmediate)
const nodes = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...(tree.children || []).flat(Infinity).flatMap(nodes)]
function fixture({ version = '0.2.2', unknownIcon = false, fetch, rpc } = {}) {
  let plugin, dictionaries, scope, values = [], cursor = 0, changedAfterUnmount = 0, unmounted = false
  const effects = [], deps = [], cleanups = [], entries = [], injects = []
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState(initial) { const i = cursor++; if (!(i in values)) values[i] = initial; return [values[i], next => { if (unmounted) changedAfterUnmount++; values[i] = typeof next === 'function' ? next(values[i]) : next }] },
    useRef(initial) { const i = cursor++; return values[i] ??= { current: initial } },
    useSyncExternalStore(_sub, get) { return get() },
    useEffect(fn, next) { const i = cursor++; if (!deps[i] || next.some((v, k) => v !== deps[i][k])) { effects.push(() => { cleanups[i]?.(); cleanups[i] = fn() }); deps[i] = next } },
  }
  vm.runInNewContext(source, { AbortController, fetch, setTimeout: (fn, ms) => { if (ms === 1500) queueMicrotask(fn); return 1 }, clearTimeout() {},
    document: { createElement: () => ({ dataset: {}, remove() {} }), head: { appendChild() {} } },
    window: { __DSH_BOOT__: { release: { version } }, addEventListener() {}, removeEventListener() {}, __ModuleLoader__: { load(module) { plugin = module.factory(name => name === 'react' ? React : {}) } } },
  })
  const ctx = { effect(fn) { fn() }, locale: { register(ns, value) { if (ns === 'dshLocal.account') dictionaries = value }, bind() { return key => dictionaries.zh[key] }, subscribe() {}, getSnapshot() { return 0 } },
    connection: { rpc: { call: async (_path, action, params, signal) => ({ ok: true, value: await (rpc?.(action.split('/')[1], params.args, signal) || {}) }) } },
    slots: { inject(name, fn) { injects.push(name); if (unknownIcon && name === 'settings.section.icon') throw Error('unknown slot'); scope = name; fn(); scope = null }, register(meta, render) { if (meta.id === '@dsh-local/account:ai2e' || meta.locale === 'ai2e-balance') return; entries.push({ meta, render, scope }) } },
  }
  plugin.apply(ctx)
  const global = entries.find(e => e.meta.name === 'settings.section')
  const element = global.render({ view: 'page', ...global.meta.inject?.() })
  const render = () => { cursor = 0; const tree = element.type(element.props); effects.splice(0).forEach(fn => fn()); return tree }
  return { entries, injects, render, t: ctx.locale.bind(), dispose() { unmounted = true; cleanups.forEach(fn => fn?.()) }, get changedAfterUnmount() { return changedAfterUnmount } }
}
test('shipped bundle is the current build and inlines the shared wb controls and settings frame without runtime dependencies', async () => {
  assert.equal(source, await buildClient())
  assert.ok(source.includes(JSON.stringify(WB_CSS)))
  assert.ok(source.includes(WB_SETTINGS_CSS))
  assert.doesNotMatch(source, /\/\*@@|https?:\/\/[^'"\s]*\.(?:css|woff2?)\b/)
})
test('business navigation icon honors size, optional rc4 and unknown-slot fallback', () => {
  const ui = fixture()
  const icon = ui.entries.find(e => e.meta.name === 'settings.section.icon')
  assert.equal(icon.meta.id, ui.entries.find(e => e.meta.name === 'settings.section').meta.id)
  assert.equal(icon.render({ size: 17, active: true }).props.width, 17)
  assert.equal(fixture({ version: '0.2.1-rc.4' }).entries.some(e => e.meta.name === 'settings.section.icon'), false)
  assert.equal(fixture({ version: '', unknownIcon: true }).entries.some(e => e.meta.name === 'settings.section'), true)
})

const input = tree => nodes(tree).find(n => n.type === 'input')
const submit = tree => nodes(tree).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })

test('account no-change guard, failure retains draft, the switch saves at once and keeps text drafts, unmount ignores late reply', async () => {
  let current = { baseUrl: 'https://example.invalid', issuer: 'https://login.invalid', clientId: 'public', openBrowser: true, editable: true }, fail = true, saves = 0, resolveSave, signal
  const ui = fixture({ rpc: async (method, args, requestSignal) => {
    if (method === 'connectionSettings') return current
    if (method === 'updateConnectionSettings') { saves++; signal = requestSignal; if (fail) throw Error('SECRET'); current = { ...current, ...args }; return { saved: true, ...current } }
  } })
  ui.render(); await tick(); let tree = ui.render()
  assert.equal(nodes(tree).find(n => n.props.type === 'submit').props.disabled, true)
  submit(tree); assert.equal(saves, 0)
  input(tree).props.onChange({ target: { value: 'https://changed.invalid' } }); tree = ui.render(); submit(tree); await tick(); tree = ui.render()
  assert.equal(input(tree).props.value, 'https://changed.invalid'); assert.match(JSON.stringify(tree), /保存失败/); assert.doesNotMatch(JSON.stringify(tree), /SECRET/)
  fail = false; submit(tree); await tick(); tree = ui.render(); assert.match(JSON.stringify(tree), /已保存/); assert.equal(nodes(tree).find(n => n.props.type === 'submit').props.disabled, true)
  // Text goes through the save bar (undo restores the saved value); the switch saves immediately with the saved text values.
  const button = (label) => nodes(tree).find(n => n.type === 'button' && n.children.includes(label))
  assert.equal(button('撤销').props.disabled, true)
  input(tree).props.onChange({ target: { value: 'https://draft.invalid' } }); tree = ui.render(); assert.equal(button('撤销').props.disabled, false)
  const before = saves
  nodes(tree).find(n => n.props.role === 'switch').props.onClick(); await tick(); tree = ui.render()
  assert.equal(saves, before + 1); assert.equal(current.openBrowser, false); assert.equal(current.baseUrl, 'https://changed.invalid', 'an unsaved text draft is not sent with the switch')
  assert.equal(nodes(tree).find(n => n.props.role === 'switch').props['aria-checked'], false); assert.equal(input(tree).props.value, 'https://draft.invalid')
  button('撤销').props.onClick(); tree = ui.render(); assert.equal(input(tree).props.value, 'https://changed.invalid'); assert.equal(nodes(tree).find(n => n.props.type === 'submit').props.disabled, true)
  for (const part of ['wb-settings-head', 'wb-settings-body', 'wb-settings-foot']) assert.ok(nodes(tree).some(n => n.props.className === part), part)
  ui.dispose(); assert.equal(ui.changedAfterUnmount, 0)
})
test('account failed read retries and late load cannot publish after unmount', async () => {
  let fail = true, resolveRead, late = false
  const ui = fixture({ rpc: async method => { if (method !== 'connectionSettings') return {}; if (fail) throw Error('unavailable'); if (late) return new Promise(r => { resolveRead = r }); return { editable: true, baseUrl: '', issuer: '', clientId: '', openBrowser: true } } })
  let tree = ui.render(); assert.equal(nodes(tree).find(n => n.type === 'button' && n.children.includes('重试')), undefined, 'no retry button unless the read failed')
  await tick(); tree = ui.render(); const retry = nodes(tree).find(n => n.type === 'button' && n.children.includes('重试')); assert.ok(retry); assert.equal(retry.props.disabled, false)
  fail = false; late = true; retry.props.onClick(); ui.dispose(); resolveRead({ editable: true, baseUrl: 'late' }); await tick(); assert.equal(ui.changedAfterUnmount, 0)
})

test('account pending save is aborted and cannot publish after unmount', async () => {
  let resolveWrite, signal
  const current = { baseUrl: 'https://example.invalid', issuer: 'https://login.invalid', clientId: 'public', openBrowser: true, editable: true }
  const ui = fixture({ rpc: (method, _args, nextSignal) => {
    if (method === 'connectionSettings') return current
    if (method === 'updateConnectionSettings') { signal = nextSignal; return new Promise(resolve => { resolveWrite = resolve }) }
    return {}
  } })
  ui.render(); await tick(); let tree = ui.render(); input(tree).props.onChange({ target: { value: 'https://changed.invalid' } }); tree = ui.render(); submit(tree)
  ui.dispose(); assert.equal(signal.aborted, true); resolveWrite({ saved: true, ...current }); await tick(); assert.equal(ui.changedAfterUnmount, 0)
})
