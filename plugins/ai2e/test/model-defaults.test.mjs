import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { apply } from '../index.js'
import { createModelDefaults, modelDefaultsHandler, MODEL_DEFAULTS_ROUTE } from '../lib/model-defaults.js'

const route = { provider: 'test', model: 'org/model', reasoningEffort: 'high' }
const llm = { listProviders: () => [{ id: 'test' }], listModels: () => [{ id: 'org/model', reasoning: { efforts: [{ id: 'high' }] } }] }
const request = (method, body) => new Request('http://localhost' + MODEL_DEFAULTS_ROUTE, { method, ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })
function setup(t) {
  const home = mkdtempSync(join(tmpdir(), 'wb-model-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return home
}

test('global model can be saved, read live, then cleared; invalid selections do not change it', async (t) => {
  const file = join(setup(t), 'models', 'settings.json')
  let catalog = llm
  const store = createModelDefaults(file)
  const handler = modelDefaultsHandler(store, () => catalog)
  assert.equal((await (await handler(request('GET'))).json()).route, null)
  assert.deepEqual(await (await handler(request('POST', { route }))).json(), { ok: true, route, available: true })
  assert.deepEqual(createModelDefaults(file).read(), route)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(statSync(dirname(file)).mode & 0o777, 0o700)
  for (const [body, status] of [[{ route, secret: 'sentinel' }, 400], [{ route: { ...route, secret: 'sentinel' } }, 400], [{ route: { followGlobal: true } }, 400], [{ route: { ...route, reasoningEffort: 'unknown' } }, 422]]) {
    const rejected = await handler(request('POST', body))
    assert.equal(rejected.status, status)
    assert.doesNotMatch(await rejected.text(), /sentinel/)
    assert.deepEqual(store.read(), route)
  }
  catalog = { ...llm, listModels: () => [] }
  assert.equal((await (await handler(request('GET'))).json()).available, false)
  assert.equal((await handler(request('POST', { route: null }))).status, 200)
  assert.equal(store.read(), null)
})

test('Host registers a read-only internal service and exact settings HTTP route without a peer allowance', async (t) => {
  const dir = join(setup(t), 'profiles', 'web')
  const routes = new Map()
  let service
  apply({
    get: (key) => key === 'profileContext' ? { dir, name: 'web' } : key === 'llm' ? llm : undefined,
    effect: (fn) => fn(), inject() {},
    connection: { fetch: { register(spec) { routes.set(spec.path, spec) } } },
    provide(key, value) { assert.equal(key, 'workbenchModelDefaults'); service = value },
  })
  const spec = routes.get(MODEL_DEFAULTS_ROUTE)
  assert.deepEqual(Object.keys(spec).sort(), ['fetch', 'methods', 'path', 'requestBody'])
  assert.deepEqual(spec.methods, ['GET', 'POST'])
  assert.deepEqual(Object.keys(service), ['read'])
  assert.equal(service.read(), null)
  assert.equal((await spec.fetch(request('POST', { route }))).status, 200)
  assert.deepEqual(service.read(), route)
})
