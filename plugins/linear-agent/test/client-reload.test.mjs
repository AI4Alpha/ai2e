import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { test } from 'node:test'
import { buildClient } from '../build.mjs'
import { buildClient as buildWorkbench } from '../../workbench/build.mjs'

const id = '@dsh-local/linear-agent'
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const workbench = readFileSync(new URL('../../workbench/client.js', import.meta.url), 'utf8')
const React = { createElement() {} }

test('published Linear and Workbench clients equal their maintained build inputs', () => {
  assert.equal(source, buildClient())
  assert.equal(workbench, buildWorkbench())
})

test('Linear factories reload in the same page even with old Workbench global WbCss bindings', () => {
  const factories = new Map()
  const page = vm.createContext({ window: { __ModuleLoader__: { load(module) {
    assert.equal(factories.has(module.id), false, 'the Host invalidates an old factory before replacement')
    factories.set(module.id, module)
  } } } })
  // Reproduce the lexical environment left by the previously faulty Workbench
  // bundle. Linear must not redeclare or accidentally consume these globals.
  vm.runInContext('const WbCss = Object.freeze({ legacy: true }); const WbSelectKit = null; const ModelPickerKit = null;', page)
  for (let revision = 0; revision < 3; revision++) {
    for (const [moduleId, bytes] of [['@dsh-local/workbench', workbench], [id, source]]) {
      factories.delete(moduleId)
      vm.runInContext(bytes, page, { filename: moduleId + '-revision-' + revision + '.js' })
      const module = factories.get(moduleId)
      assert.ok(module, 'every revision registers')
      const plugin = module.factory(name => { assert.equal(name, 'react'); return React })
      assert.equal(typeof plugin.apply, 'function', 'the factory materializes without a lexical conflict')
    }
  }
  assert.equal(vm.runInContext('WbCss.legacy', page), true, 'the pre-existing binding is untouched')
})

const require = createRequire(import.meta.url)
let JSDOM
try { ({ JSDOM } = require('jsdom')) } catch {}

test('browser classic-script reload registers Linear three times without a WbCss declaration error', {
  skip: !JSDOM && 'optional jsdom browser fixture unavailable',
}, () => {
  const dom = new JSDOM('<!doctype html><head></head>', { runScripts: 'dangerously', url: 'http://fixture.invalid/' })
  const errors = [], factories = new Map(), observed = []
  dom.window.addEventListener('error', event => { errors.push(event.message); event.preventDefault() })
  dom.window.__ModuleLoader__ = { load(module) {
    if (factories.has(module.id)) throw Error('duplicate factory without invalidation')
    factories.set(module.id, module)
    observed.push(module.id)
  } }
  const execute = (bytes) => {
    const script = dom.window.document.createElement('script')
    script.textContent = bytes
    dom.window.document.head.append(script)
    script.remove()
  }
  try {
    execute('const WbCss = { legacy: true }; const WbSelectKit = null; const ModelPickerKit = null;')
    for (let revision = 0; revision < 3; revision++) {
      factories.delete(id)
      execute(source)
      assert.ok(factories.has(id))
      assert.equal(typeof factories.get(id).factory(() => React).apply, 'function')
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(observed, [id, id, id])
  } finally { dom.window.close() }
})
