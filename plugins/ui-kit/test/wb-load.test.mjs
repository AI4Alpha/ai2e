import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createWbLoad } from '../src/wb-load.js'
import { createLocalCache } from '../src/local-cache.js'

const require = createRequire(import.meta.url)
const React = require('react')
const { JSDOM } = require('jsdom')
const { createRoot } = require('react-dom/client')

async function mount(load, options, initial = {}, strict = false) {
  const { window } = new JSDOM('<div id="root"></div>')
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const useLoad = createWbLoad(React, { cache: { read: () => null, write() {}, subscribe: () => () => {} }, timeoutMs: 1000, ...options })
  const seen = { current: null }
  const App = (props) => { seen.current = useLoad(load, props.deps || [], props); return null }
  const root = createRoot(window.document.getElementById('root'))
  await React.act(async () => { root.render(strict ? React.createElement(React.StrictMode, null, React.createElement(App, initial)) : React.createElement(App, initial)) })
  return { seen, update: (props) => React.act(async () => { root.render(React.createElement(App, props)) }), close: () => React.act(async () => { root.unmount() }) }
}
const settle = () => React.act(async () => { await Promise.resolve(); await Promise.resolve() })

test('a silent refresh that fails keeps the content; a plain reload that fails shows the error', async () => {
  let mode = 'ok'
  const view = await mount(() => (mode === 'ok' ? { ok: true, value: { n: 1 } } : { ok: false, error: { code: 'DOWN', message: '' } }))
  await settle()
  assert.equal(view.seen.current.status, 'ready')
  mode = 'fail'
  await React.act(async () => { await view.seen.current.reload({ silent: true }) })
  assert.equal(view.seen.current.status, 'ready', 'background failure keeps the data')
  assert.equal(view.seen.current.value.n, 1)
  assert.equal(view.seen.current.error.code, 'DOWN')
  assert.equal(view.seen.current.refreshing, false)
  assert.equal(view.seen.current.stale, false)
  assert.equal(typeof view.seen.current.updatedAt, 'number')
  await React.act(async () => { await view.seen.current.reload() })
  assert.equal(view.seen.current.status, 'error')
  assert.equal(view.seen.current.error.code, 'DOWN')
  await view.close()
})

test('a silent refresh does not replace a request in flight, but force does; the older result is discarded', async () => {
  const resolvers = []
  let calls = 0
  const view = await mount(() => { calls += 1; return new Promise((resolve) => resolvers.push(resolve)) })
  assert.equal(calls, 1)
  view.seen.current.reload({ silent: true })
  assert.equal(calls, 1, 'reused the request in flight')
  await React.act(async () => { view.seen.current.reload({ silent: true, force: true }) })
  await settle()
  assert.equal(calls, 2)
  await React.act(async () => { resolvers[0]({ ok: true, value: 'old' }); await Promise.resolve() })
  assert.notEqual(view.seen.current.value, 'old', 'the superseded request is ignored')
  await React.act(async () => { resolvers[1]({ ok: true, value: 'new' }); await Promise.resolve() })
  await settle()
  assert.equal(view.seen.current.value, 'new')
  await view.close()
})

const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r }); return { promise, resolve } }
const complete = (request, value) => React.act(async () => { request.resolve({ ok: true, value }); await Promise.resolve() })

test('cached forced reload cannot overwrite newer data when requests finish in reverse order', async () => {
  const cache = createLocalCache({ storage: null })
  const requests = [deferred(), deferred()]
  let index = 0
  const view = await mount(() => requests[index++].promise, { cache }, { cache: 'key' })
  try {
    await React.act(async () => { view.seen.current.reload({ silent: true, force: true }) })
    await complete(requests[1], 'new')
    await complete(requests[0], 'old')
    assert.equal(cache.read('key').value, 'new')
    assert.equal(view.seen.current.value, 'new')
  } finally { await view.close() }
})

for (const change of ['unmount', 'deps', 'key']) {
  test('cached pending result is discarded after ' + change, async () => {
    const cache = createLocalCache({ storage: null })
    const requests = [deferred(), deferred()]
    let index = 0
    const view = await mount(() => requests[index++].promise, { cache }, { cache: 'a', deps: [1] })
    if (change === 'unmount') await view.close()
    else await view.update({ cache: change === 'key' ? 'b' : 'a', deps: [change === 'deps' ? 2 : 1] })
    try {
      if (change !== 'unmount') {
        assert.equal(index, 2)
        await complete(requests[1], 'new')
      }
      await complete(requests[0], 'old')
      assert.notEqual(cache.read('a')?.value, 'old')
      if (change !== 'unmount') assert.equal(view.seen.current.value, 'new')
    } finally { if (change !== 'unmount') await view.close() }
  })
}

test('two hook factories sharing a cache key reject the older request even after the newer hook unmounts', async () => {
  const cache = createLocalCache({ storage: null })
  const old = deferred(), fresh = deferred()
  const a = await mount(() => old.promise, { cache }, { cache: 'key' })
  const b = await mount(() => fresh.promise, { cache }, { cache: 'key' })
  try {
    await complete(fresh, 'new')
    await b.close()
    await complete(old, 'old')
    assert.equal(cache.read('key').value, 'new')
    assert.equal(a.seen.current.value, 'new')
    assert.equal(a.seen.current.refreshing, false)
  } finally { await a.close() }
})

test('StrictMode cleanup discards its first request without clearing the replayed shared request', async () => {
  const cache = createLocalCache({ storage: null })
  cache.write('key', 'kept')
  const requests = [deferred(), deferred()]
  let calls = 0
  const view = await mount(() => requests[calls++].promise, { cache }, { cache: 'key' }, true)
  try {
    assert.equal(calls, 2)
    assert.equal(view.seen.current.refreshing, true)
    await complete(requests[0], 'discarded')
    assert.equal(cache.read('key').value, 'kept')
    assert.equal(view.seen.current.refreshing, true)
    await React.act(async () => { requests[1].resolve({ ok: false, error: { code: 'DOWN' } }) })
    assert.equal(view.seen.current.status, 'ready')
    assert.equal(view.seen.current.error.code, 'DOWN')
    assert.equal(view.seen.current.refreshing, false)
  } finally { await view.close() }
})

test('cold shared-key failure reaches both hooks and an older success cannot revive loading or write cache', async () => {
  const cache = createLocalCache({ storage: null })
  const old = deferred(), fresh = deferred(), retry = deferred()
  const a = await mount(() => old.promise, { cache }, { cache: 'key' })
  let calls = 0
  const b = await mount(() => (calls++ ? retry : fresh).promise, { cache }, { cache: 'key' })
  try {
    await React.act(async () => { fresh.resolve({ ok: false, error: { code: 'DOWN' } }) })
    for (const view of [a, b]) {
      assert.equal(view.seen.current.status, 'error')
      assert.equal(view.seen.current.error.code, 'DOWN')
      assert.equal(view.seen.current.updatedAt, null)
    }
    await complete(old, 'discarded')
    assert.equal(cache.read('key'), null)
    assert.equal(a.seen.current.status, 'error')
    assert.equal(a.seen.current.error.code, 'DOWN')
    await React.act(async () => { b.seen.current.reload() })
    assert.equal(a.seen.current.status, 'loading')
    assert.equal(a.seen.current.error, null)
    await complete(retry, 'recovered')
    for (const view of [a, b]) {
      assert.equal(view.seen.current.status, 'ready')
      assert.equal(view.seen.current.value, 'recovered')
      assert.equal(view.seen.current.error, null)
      assert.equal(view.seen.current.refreshing, false)
    }
  } finally { await a.close(); await b.close() }
})

test('cache freshness and timestamps follow the snapshot, including unchanged successful refresh and expiry', async () => {
  let now = 100
  const cache = createLocalCache({ storage: null, now: () => now, ttlMs: 10, expireMs: 100 })
  cache.write('key', 'kept')
  now = 111
  const request = deferred()
  const view = await mount(() => request.promise, { cache }, { cache: 'key' })
  try {
    assert.equal(view.seen.current.status, 'ready')
    assert.equal(view.seen.current.refreshing, true)
    assert.equal(view.seen.current.stale, true)
    assert.equal(view.seen.current.updatedAt, 100)
    now = 120
    await complete(request, 'kept')
    assert.equal(view.seen.current.refreshing, false)
    assert.equal(view.seen.current.stale, false)
    assert.equal(view.seen.current.updatedAt, 120)
    now = 221
    await view.update({ cache: 'key' })
    assert.equal(view.seen.current.value, undefined)
    assert.equal(view.seen.current.updatedAt, null)
    assert.equal(view.seen.current.stale, false)
    assert.notEqual(view.seen.current.status, 'ready')
  } finally { await view.close() }
})

test('cached refresh failure exposes error while preserving snapshot and successful retry clears it', async () => {
  let now = 10
  const cache = createLocalCache({ storage: null, now: () => now })
  cache.write('key', 'kept')
  let fail = true
  const view = await mount(() => fail ? { ok: false, error: { code: 'DOWN' } } : { ok: true, value: 'kept' }, { cache }, { cache: 'key' })
  try {
    assert.equal(view.seen.current.status, 'ready')
    assert.equal(view.seen.current.value, 'kept')
    assert.equal(view.seen.current.error.code, 'DOWN')
    assert.equal(view.seen.current.updatedAt, 10)
    assert.equal(view.seen.current.refreshing, false)
    fail = false
    now = 20
    await React.act(async () => { await view.seen.current.reload({ silent: true }) })
    assert.equal(view.seen.current.error, null)
    assert.equal(view.seen.current.updatedAt, 20)
  } finally { await view.close() }
})

test('newer shared-key failure still prevents an older success from committing', async () => {
  const cache = createLocalCache({ storage: null })
  cache.write('key', 'kept')
  const old = deferred(), fresh = deferred()
  const a = await mount(() => old.promise, { cache }, { cache: 'key' })
  const b = await mount(() => fresh.promise, { cache }, { cache: 'key' })
  try {
    await React.act(async () => { fresh.resolve({ ok: false, error: { code: 'DOWN' } }) })
    await complete(old, 'old')
    assert.equal(cache.read('key').value, 'kept')
    assert.equal(b.seen.current.error.code, 'DOWN')
  } finally { await a.close(); await b.close() }
})

test('unchanged cache refresh updates freshness in other mounted hooks', async () => {
  let now = 10
  const cache = createLocalCache({ storage: null, now: () => now, ttlMs: 1 })
  cache.write('key', 'kept')
  const old = deferred(), fresh = deferred()
  const a = await mount(() => old.promise, { cache }, { cache: 'key' })
  now = 12
  const b = await mount(() => fresh.promise, { cache }, { cache: 'key' })
  try {
    await complete(fresh, 'kept')
    assert.equal(a.seen.current.updatedAt, 12)
    assert.equal(a.seen.current.stale, false)
    await complete(old, 'discarded')
  } finally { await a.close(); await b.close() }
})

test('timeout clears refreshing and exposes an error without discarding cached data or accepting late success', async () => {
  const cache = createLocalCache({ storage: null })
  cache.write('key', 'kept')
  const request = deferred()
  const view = await mount(() => request.promise, { cache, timeoutMs: 5 }, { cache: 'key' })
  try {
    await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 15)) })
    assert.equal(view.seen.current.error.code, 'TIMEOUT')
    assert.equal(view.seen.current.refreshing, false)
    await complete(request, 'late')
    assert.equal(cache.read('key').value, 'kept')
  } finally { await view.close() }
})
