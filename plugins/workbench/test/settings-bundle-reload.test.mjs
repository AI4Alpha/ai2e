import { FULL_REPO } from './full-repo.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import test from 'node:test'
const require = createRequire(import.meta.url)
const React = require('react')
const ReactDOM = require('react-dom')
const JsxRuntime = require('react/jsx-runtime')
const packages = ['workbench', 'review', 'config-board', 'experiment-board', 'linear-agent', 'architecture-map', 'workflow', 'account', 'image-limits', 'sidebar-organizer', 'workbench-patches']

test('all eleven settings clients reload together with legacy global bindings without leaking module declarations', FULL_REPO, () => {
  const registrations = []
  const context = vm.createContext({ window: { __DSH_BOOT__: { release: { version: '0.2.2-rc.3' } }, __ModuleLoader__: { load(module) { registrations.push(module) } } }, console, AbortController, queueMicrotask, setTimeout, clearTimeout, setInterval, clearInterval })
  vm.runInContext('const WbCss = { legacy: true }; const WbSelectKit = null; const ModelPickerKit = null;', context)
  for (let revision = 0; revision < 3; revision++) {
    const ids = new Set()
    for (const name of packages) {
      const directory = new URL('../../' + name + '/', import.meta.url)
      const pkg = JSON.parse(readFileSync(new URL('package.json', directory), 'utf8'))
      const entry = pkg.exports['./client']
      assert.equal(typeof entry, 'string', name + ' declares a client entry')
      const before = registrations.length
      vm.runInContext(readFileSync(new URL(entry, directory), 'utf8'), context, { filename: name + '-revision-' + revision + '.js' })
      assert.equal(registrations.length, before + 1, name + ' registers on every revision')
      const module = registrations.at(-1)
      assert.equal(ids.has(module.id), false, 'module ids do not collide across components')
      ids.add(module.id)
      const plugin = module.factory(dependency => {
        if (dependency === 'react') return React
        if (dependency === 'react-dom') return ReactDOM
        if (dependency === 'react/jsx-runtime') return JsxRuntime
        throw Error('Unexpected external dependency: ' + dependency)
      })
      assert.equal(typeof plugin.apply, 'function', name + ' independently initializes')
    }
    assert.equal(ids.size, packages.length)
  }
  assert.equal(registrations.length, packages.length * 3)
  assert.equal(vm.runInContext('WbCss.legacy && WbSelectKit === null && ModelPickerKit === null', context), true)
})
