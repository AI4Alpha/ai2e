import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSlotStore } from '../src/model-route.js'
import { createModelRouteField } from '../src/model-picker.js'

const direct = { provider: 'p', model: 'custom' }
const first = { provider: 'p', model: 'new', reasoningEffort: 'low' }
const marker = { followGlobal: true }

test('inheritance is explicit, reads the live global route, and does not rewrite direct choices', () => {
  let global = null
  let saved = JSON.stringify({ format: 'choice@1', inherited: marker, local: direct })
  const options = { format: 'choice@1', slots: ['inherited', 'local'], io: { read: () => saved, write: (next) => { saved = next } }, getGlobalModel: () => global }
  const store = createSlotStore(options)
  assert.deepEqual(store.read(), { inherited: marker, local: direct })
  assert.deepEqual(store.missing(), ['inherited'])
  global = first
  assert.deepEqual(store.pick('inherited'), first)
  assert.equal(store.route('inherited'), 'p/new')
  assert.deepEqual(store.pick('local'), direct)
  assert.ok(store.ready())
  global = { provider: 'p', model: 'changed' }
  assert.equal(store.pick('inherited').model, 'changed')
  store.write({ inherited: marker })
  assert.deepEqual(createSlotStore(options).read().inherited, marker)
  global = null
  assert.equal(store.pick('inherited'), null)
  assert.throws(() => store.write({ inherited: { followGlobal: true, extra: true } }), /invalid model/)
})

test('source switch emits marker and null; followed fields are locked and explain unavailable defaults', () => {
  const React = { createElement: (type, props, ...children) => ({ type, props, children }), useState: (initial) => [initial, () => {}], useEffect() {} }
  const Select = () => null
  const { ModelRouteField } = createModelRouteField(React, Select)
  const changes = []
  const props = { catalog: { ok: true, providers: [] }, labels: { provider: 'Provider' }, onChange: (v) => changes.push(v) }
  const independent = ModelRouteField({ ...props, value: direct, followGlobal: { route: first } })
  independent.children[0].children[1].props.onClick()
  const following = ModelRouteField({ ...props, value: marker, followGlobal: { route: first, unavailable: true } })
  assert.equal(following.props['data-wb-model-source'], 'global')
  assert.ok(following.children[1].children.every((child) => child.props.disabled))
  assert.equal(following.children[2].props.role, 'status')
  following.children[0].children[1].props.onClick()
  assert.deepEqual(changes, [marker, null])
})
