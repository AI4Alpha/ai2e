import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { basename, dirname, join } from 'node:path'
import { apply } from '../index.js'
import { DEFAULT_MAX, settingsFile } from '../lib/limits.js'

test('plugin: a POST awaiting its body cannot save or reapply policy after dispose', async (t) => {
  const tempRoot = fs.realpathSync(os.tmpdir())
  const root = fs.realpathSync(fs.mkdtempSync(join(tempRoot, 'iml-lifecycle-')))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = root
  t.after(() => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    assert.equal(dirname(root), tempRoot)
    assert.ok(basename(root).startsWith('iml-lifecycle-'))
    assert.equal(fs.realpathSync(root), root)
    fs.rmSync(root, { recursive: true, force: true })
  })
  const file = settingsFile()
  const originalPolicy = Object.freeze({ maxPixels: 4194304, maxDimension: 8192, maxBytes: 4194304 })
  const originalRequest = async () => 'image'
  const store = { normalizationPolicy: originalPolicy, readImageRequest: originalRequest }
  const disposers = []
  let route
  const ctx = {
    get: () => store,
    logger: () => ({ warn() {} }),
    effect: (fn) => { const off = fn(); if (typeof off === 'function') disposers.push(off) },
    connection: { fetch: { register: (value) => { route = value; return () => {} } } },
  }
  apply(ctx)
  assert.equal(store.normalizationPolicy.maxDimension, DEFAULT_MAX)
  assert.notEqual(store.readImageRequest, originalRequest)
  let release
  const pending = route.fetch({ method: 'POST', text: () => new Promise((resolve) => { release = resolve }) })
  assert.equal(typeof release, 'function', 'the POST has reached its body await')
  for (const dispose of disposers.toReversed()) dispose()
  assert.equal(store.normalizationPolicy, originalPolicy)
  assert.equal(store.readImageRequest, originalRequest)
  assert.equal(fs.existsSync(file), false)
  release('{"maxDimension":1200}')
  const response = await pending
  assert.equal(response.status, 503)
  assert.deepEqual(await response.json(), { ok: false, message: '图片设置已卸载' })
  assert.equal(fs.existsSync(file), false, 'late POST must not create the settings file')
  assert.equal(store.normalizationPolicy, originalPolicy, 'late POST must not override the restored policy')
  assert.equal(store.readImageRequest, originalRequest)
})
