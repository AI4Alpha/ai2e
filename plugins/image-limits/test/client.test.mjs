import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

function loadClient(fetch = async () => { throw new Error('unexpected request') }) {
  const entries = []
  const pending = []
  let plugin
  let language = 'en'
  let dictionaries
  let values = []
  let cursor = 0
  let mounted = false
  const effects = []
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(initial) {
      const index = cursor++
      if (!(index in values)) values[index] = initial
      return [values[index], value => { values[index] = value }]
    },
    useRef(initial) { const index = cursor++; return values[index] ??= { current: initial } },
    useEffect(effect) { if (!mounted) effects.push(effect) },
  }
  const t = key => dictionaries[language][key]
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
    fetch, AbortController, window: { __ModuleLoader__: { load(module) {
      assert.equal(module.id, '@dsh-local/image-limits')
      plugin = module.factory(name => { assert.equal(name, 'react'); return React })
    } } },
  })
  plugin.apply({
    effect: effect => effect(),
    locale: {
      register(namespace, value) { assert.equal(namespace, 'image-limits'); dictionaries = value },
      bind(namespace) { assert.equal(namespace, 'image-limits'); return t },
    },
    slots: {
      inject(name, register) { pending.push({ name, register }) },
      register(options, renderer) { entries.push({ options, renderer }); return () => {} },
    },
  })
  return {
    entries, t,
    activate(name) { for (const slot of pending.filter(slot => slot.name === name)) slot.register() },
    language(value) { language = value },
    mount(element) {
      values = []; mounted = false
      return this.render(element)
    },
    render(element) {
      cursor = 0
      const tree = element.type(element.props)
      for (const effect of effects.splice(0)) effect()
      mounted = true
      return tree
    },
  }
}

const tick = () => new Promise(resolve => setImmediate(resolve))
const all = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...(tree.children || []).flatMap(all)]
const find = (tree, type) => {
  if (!tree || typeof tree !== 'object') return null
  if (tree.type === type) return tree
  return tree.children?.map(child => find(child, type)).find(Boolean)
}

test('global and component slots share native settings renderer, props and translations', () => {
  const client = loadClient()
  // The global section must register without waiting for either plugin-detail slot.
  client.activate('settings.section')
  assert.equal(client.entries.length, 1)
  const global = client.entries[0]
  assert.equal(global.options.id, '@dsh-local/image-limits')
  assert.equal(global.options.order, 170)
  assert.equal(global.options.label(), 'Image long-edge limit')
  client.language('zh')
  assert.equal(global.options.label(), '图片长边上限')
  client.activate('workbench.component.settings')
  client.activate('plugins.row.config')
  assert.equal(client.entries.length, 4)
  const component = client.entries.find(entry => entry.options.name === 'workbench.component.settings')
  assert.equal(component.options.key, 'image-limits')
  const natives = client.entries.filter(entry => entry.options.name === 'plugins.row.config')
  assert.deepEqual(natives.map(entry => entry.options.key), [
    '@dsh-local/workbench#image-limits', '@dsh-local/image-limits#image-limits',
  ])
  const form = { mutate() { throw new Error('native form must not save settings') } }
  const native = natives[0].renderer({ view: 'page', form, t: client.t })
  for (const entry of client.entries) {
    assert.equal(entry.options.locale, 'image-limits')
    assert.equal(entry.options.inject().t, client.t)
    assert.equal(entry.renderer, natives[0].renderer)
    assert.equal(entry.renderer({ view: 'summary', t: client.t }), null)
    const element = entry.renderer({ view: 'page', form, ...entry.options.inject() })
    assert.equal(element.type, native.type)
    assert.equal(element.props.t, client.t)
    assert.equal(element.props.form, form)
    assert.equal(Object.hasOwn(element.props, 'view'), false)
  }
})

test('global and component settings reuse the image API for load, save, reset and unavailable state', async () => {
  for (const slot of ['settings.section', 'workbench.component.settings']) {
    const requests = []
    let unavailable = false
    let maxDimension = 1600
    const client = loadClient(async (route, options) => {
      requests.push({ route, ...options })
      if (unavailable) return { ok: false, status: 404, json: async () => ({ ok: false }) }
      if (options.method === 'POST') maxDimension = JSON.parse(options.body).maxDimension
      return { ok: true, json: async () => ({ ok: true, maxDimension, effective: maxDimension, live: true, min: 512, max: 8000, default: 2000 }) }
    })
    client.activate(slot)
    const entry = client.entries[0]
    const element = entry.renderer({ view: 'page', ...entry.options.inject() })
    client.mount(element)
    await tick()
    let tree = client.render(element)
    assert.equal(find(tree, 'input').props.value, '1600')
    find(tree, 'input').props.onChange({ target: { value: '1200' } })
    tree = client.render(element)
    find(tree, 'form').props.onSubmit({ preventDefault() {} })
    await tick()
    tree = client.render(element)
    assert.equal(find(tree, 'input').props.value, '1200')
    assert.equal(all(tree).some(node => node.type === 'button' && node.children.includes('Default')), false, 'no reset button')
    assert.deepEqual(requests.map(request => [request.route, request.method]), [
      ['api/image-limits', 'GET'], ['api/image-limits', 'POST'],
    ])
    assert.deepEqual(requests.slice(1).map(request => JSON.parse(request.body)), [{ maxDimension: 1200 }])
    assert.ok(requests.slice(1).every(request => request.headers['content-type'] === 'application/json'))
    unavailable = true
    client.mount(element)
    await tick()
    tree = client.render(element)
    assert.equal(find(tree, 'input').props.disabled, true)
    assert.ok(all(tree).filter(node => node.type === 'button' && !node.children.includes('Retry')).every(button => button.props.disabled))
    assert.equal(all(tree).find(node => node.type === 'button' && node.children.includes('Retry')).props.disabled ?? false, false)
    assert.match(JSON.stringify(tree), /Cannot read the settings; make sure the component is enabled/)
    assert.equal(requests.length, 3, 'an unavailable component must not save settings')
    assert.equal(requests[2].method, 'GET')
  }
})
