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
  const ctx = { effect(fn) { fn() }, locale: { register(_ns, value) { dictionaries = value }, bind() { return key => dictionaries.zh[key] }, subscribe() {}, getSnapshot() { return 0 } },
    connection: { rpc: { call: async (_path, action, params, signal) => ({ ok: true, value: await (rpc?.(action.split('/')[1], params.args, signal) || {}) }) } },
    slots: { inject(name, fn) { injects.push(name); if (unknownIcon && name === 'settings.section.icon') throw Error('unknown slot'); scope = name; fn(); scope = null }, register(meta, render) { entries.push({ meta, render, scope }) } },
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

test('image unchanged, invalid, retry and unmount guard every write response', async () => {
  let fail = false, saves = 0, signal, resolveSave
  const state = { ok: true, maxDimension: 1600, min: 512, max: 8000, default: 2000, effective: 1600, live: true }
  const ui = fixture({ fetch: async (_url, options) => { if (options.method === 'GET') return { ok: true, json: async () => state }; saves++; signal = options.signal; if (fail) throw Error('/private/SECRET'); return new Promise(r => { resolveSave = r }) } })
  ui.render(); await tick(); let tree = ui.render(); submit(tree); assert.equal(saves, 0)
  const save = () => nodes(tree).find(n => n.props.type === 'submit')
  const error = () => nodes(tree).find(n => n.props.className === 'wb-setting-err').children.join('')
  assert.equal(error(), ''); assert.equal(save().props.disabled, true)
  for (const [text, message] of [['5', '不能小于 512'], ['9000', '不能大于 8000'], ['1200.5', '应为整数'], ['1200.0', '应为整数'], ['abc', '应为整数'], ['', '必填']]) {
    input(tree).props.onChange({ target: { value: text } }); tree = ui.render()
    assert.equal(error(), message, text); assert.equal(save().props.disabled, true); assert.equal(nodes(tree).find(n => n.props.className === 'wb-setting-row').props['data-invalid'], 'true')
    submit(tree); assert.equal(saves, 0)
  }
  nodes(tree).find(n => n.type === 'button' && n.children.includes('撤销')).props.onClick(); tree = ui.render(); assert.equal(input(tree).props.value, '1600'); assert.equal(error(), '')
  assert.equal(nodes(tree).find(n => n.props.text !== undefined && n.props.className === undefined && typeof n.type === 'function').props.text, ui.t('hint'))
  input(tree).props.onChange({ target: { value: '1200' } }); tree = ui.render(); fail = true; submit(tree); await tick(); tree = ui.render(); assert.match(JSON.stringify(tree), /保存失败/); assert.doesNotMatch(JSON.stringify(tree), /private|SECRET/); assert.equal(input(tree).props.value, '1200')
  fail = false; submit(tree); ui.dispose(); assert.equal(signal.aborted, true); resolveSave({ ok: true, json: async () => ({ ...state, maxDimension: 1200 }) }); await tick(); assert.equal(ui.changedAfterUnmount, 0)
})

test('image failed initial read can be retried without saving', async () => {
  let fail = true, writes = 0
  const ui = fixture({ fetch: async (_url, options) => { if (options.method !== 'GET') writes++; if (fail) throw Error('unavailable'); return { ok: true, json: async () => ({ ok: true, maxDimension: 1600, min: 512, max: 8000, default: 2000 }) } } })
  let tree = ui.render(); assert.equal(nodes(tree).find(n => n.type === 'button' && n.children.includes('重试')), undefined, 'no retry button unless the read failed')
  await tick(); tree = ui.render(); assert.equal(input(tree).props.disabled, true)
  const retry = nodes(tree).find(n => n.type === 'button' && n.children.includes('重试')); assert.ok(retry); fail = false; retry.props.onClick(); ui.render(); await tick(); tree = ui.render(); assert.equal(input(tree).props.disabled, false); assert.equal(writes, 0)
})
