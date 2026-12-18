import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { DEFAULT_MAX, LimitError, clampRequestTarget, policyHandle, readMax, requestHandle, settingsFile, validateMax, writeMax } from '../lib/limits.js'
import { apply } from '../index.js'

const tmp = (t) => { const d = fs.mkdtempSync(join(os.tmpdir(), 'iml-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d }

test('validateMax: integers 512–8000 only', () => {
  assert.equal(validateMax(2000), 2000)
  assert.equal(validateMax(' 1500 '), 1500)
  for (const bad of [511, 8001, 1999.5, '2k', null, undefined, -1]) assert.throws(() => validateMax(bad), LimitError)
})

test('settings file: default when missing or broken, round trip, 600 permissions', (t) => {
  const d = tmp(t)
  const file = settingsFile({ DSH_HOME: d })
  assert.equal(file, join(d, 'image-limits', 'settings.json'))
  assert.equal(readMax(file), DEFAULT_MAX)
  assert.equal(writeMax(file, 1600), 1600)
  assert.equal(readMax(file), 1600)
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  fs.writeFileSync(file, '{"maxDimension": 99999}')
  assert.equal(readMax(file), DEFAULT_MAX, 'an invalid stored value falls back to the default')
  assert.throws(() => writeMax(file, 100), LimitError)
})

test('policyHandle: overrides only maxDimension, restores only its own change', () => {
  const original = Object.freeze({ maxPixels: 4194304, maxDimension: 8192, maxBytes: 4194304 })
  const store = { normalizationPolicy: original }
  const hd = policyHandle(store)
  assert.equal(hd.original, 8192)
  assert.ok(hd.set(2000))
  assert.deepEqual(store.normalizationPolicy, { maxPixels: 4194304, maxDimension: 2000, maxBytes: 4194304 })
  assert.ok(Object.isFrozen(store.normalizationPolicy))
  hd.restore()
  assert.equal(store.normalizationPolicy, original)
  hd.set(1500)
  const other = Object.freeze({ ...original, maxDimension: 3000 })
  store.normalizationPolicy = other
  hd.restore()
  assert.equal(store.normalizationPolicy, other, 'a policy replaced by someone else is left alone')
  assert.equal(policyHandle({}), null)
  assert.equal(policyHandle(undefined), null)
})

test('plugin: applies the saved limit, route reads and saves, dispose restores', async (t) => {
  const d = tmp(t)
  const prev = process.env.DSH_HOME
  process.env.DSH_HOME = d
  t.after(() => { if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev })
  writeMax(settingsFile(), 1800)
  const original = Object.freeze({ maxPixels: 4194304, maxDimension: 8192, maxBytes: 4194304 })
  const store = { normalizationPolicy: original }
  const disposers = []
  let route
  const ctx = {
    get: (n) => (n === 'attachments' ? store : undefined),
    logger: () => ({ warn() {} }),
    effect: (fn) => { const off = fn(); if (typeof off === 'function') disposers.push(off) },
    connection: { fetch: { register: (r) => { route = r; return () => {} } } },
  }
  apply(ctx)
  assert.equal(store.normalizationPolicy.maxDimension, 1800)
  const get = await (await route.fetch(new Request('http://h/api/image-limits'))).json()
  assert.deepEqual([get.maxDimension, get.effective, get.builtin, get.live, get.default], [1800, 1800, 8192, true, 2000])
  const post = (body) => route.fetch(new Request('http://h/api/image-limits', { method: 'POST', headers: { 'content-type': 'application/json' }, body }))
  const ok = await (await post('{"maxDimension":1200}')).json()
  assert.deepEqual([ok.ok, ok.maxDimension, store.normalizationPolicy.maxDimension, readMax(settingsFile())], [true, 1200, 1200, 1200])
  const bad = await post('{"maxDimension":9000}')
  assert.equal(bad.status, 400)
  assert.equal(store.normalizationPolicy.maxDimension, 1200, 'a rejected value changes nothing')
  assert.equal((await post('nope')).status, 400)
  for (const off of disposers) off()
  assert.equal(store.normalizationPolicy, original, 'disabling the component restores the built-in limit')
})

test('clampRequestTarget: long edge only, aspect kept, short edge never below 1', () => {
  const same = { width: 1000, height: 1000, maxBytes: 5 }
  assert.equal(clampRequestTarget(same, 2000), same, 'within the cap returns the same object')
  assert.deepEqual(clampRequestTarget({ width: 400, height: 2500, maxBytes: 5 }, 2000), { width: 320, height: 2000, maxBytes: 5 })
  assert.deepEqual(clampRequestTarget({ width: 2984, height: 328, maxBytes: 5 }, 2000), { width: 2000, height: 219, maxBytes: 5 })
  assert.deepEqual(clampRequestTarget({ width: 8000, height: 1, maxBytes: 5 }, 2000), { width: 2000, height: 1, maxBytes: 5 })
  assert.equal(clampRequestTarget(undefined, 2000), undefined)
  assert.deepEqual(clampRequestTarget({ width: 3000, height: 100, maxBytes: 5 }, NaN), { width: 3000, height: 100, maxBytes: 5 })
})

test('requestHandle: wraps readImageRequest, keeps this and the signal, restores only its own wrapper', async () => {
  class Store { constructor() { this.calls = [] } async readImageRequest(ref, target, signal) { this.calls.push([ref, target, signal, this]); return 'v' } }
  const store = new Store()
  let cap = 2000
  const hd = requestHandle(store, () => cap)
  assert.equal(hd.active(), false)
  assert.ok(hd.install())
  assert.equal(hd.active(), true)
  const sig = new AbortController().signal
  assert.equal(await store.readImageRequest('r', { width: 300, height: 2600, maxBytes: 9 }, sig), 'v')
  assert.deepEqual(store.calls[0].slice(0, 3), ['r', { width: 230, height: 2000, maxBytes: 9 }, sig])
  assert.equal(store.calls[0][3], store)
  cap = 1000
  await store.readImageRequest('r', { width: 300, height: 1500, maxBytes: 9 })
  assert.deepEqual(store.calls[1][1], { width: 200, height: 1000, maxBytes: 9 }, 'the cap follows the saved setting')
  hd.restore()
  assert.equal(Object.prototype.hasOwnProperty.call(store, 'readImageRequest'), false, 'prototype method is back')
  await store.readImageRequest('r', { width: 300, height: 2600, maxBytes: 9 })
  assert.equal(store.calls[2][1].height, 2600)
  hd.install()
  const other = async () => 'other'
  store.readImageRequest = other
  hd.restore()
  assert.equal(store.readImageRequest, other, 'a method replaced by someone else is left alone')
  assert.equal(requestHandle({}, () => 1), null)
  assert.equal(requestHandle(undefined, () => 1), null)
})

test('plugin: request-stage limit is installed with the component and removed on dispose', async (t) => {
  const d = tmp(t)
  const prev = process.env.DSH_HOME
  process.env.DSH_HOME = d
  t.after(() => { if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev })
  writeMax(settingsFile(), 1500)
  const seen = []
  const store = { normalizationPolicy: Object.freeze({ maxPixels: 4194304, maxDimension: 8192, maxBytes: 4194304 }), readImageRequest: async (ref, target) => { seen.push(target) } }
  const original = store.readImageRequest
  const disposers = []
  let route
  const ctx = { get: () => store, logger: () => ({ warn() {} }), effect: (fn) => { const off = fn(); if (typeof off === 'function') disposers.push(off) }, connection: { fetch: { register: (r) => { route = r; return () => {} } } } }
  apply(ctx)
  assert.equal((await (await route.fetch(new Request('http://h/api/image-limits'))).json()).requestLive, true)
  await store.readImageRequest('r', { width: 500, height: 3600, maxBytes: 1 })
  assert.deepEqual(seen[0], { width: 208, height: 1500, maxBytes: 1 })
  await route.fetch(new Request('http://h/api/image-limits', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"maxDimension":1000}' }))
  await store.readImageRequest('r', { width: 500, height: 3600, maxBytes: 1 })
  assert.equal(seen[1].height, 1000, 'saving a new limit applies to the next request')
  for (const off of disposers) off()
  assert.equal(store.readImageRequest, original)
})
