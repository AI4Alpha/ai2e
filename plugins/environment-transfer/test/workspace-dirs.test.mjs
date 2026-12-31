import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withWorkspacePaths } from '../lib/workspace-dirs.js'

test('工作区目录：0.4 之前读 path，0.4 起读环境的主目录；其他成员照旧', () => {
  class Registry {
    #archived = ['a']
    environments = { mainDirectory: (id) => { if (id !== 'e1') throw new Error('unknown'); return '/h/new' } }
    list() { return [{ id: 'old', path: '/h/old' }, { id: 'new', title: 'n', sessionIds: ['s'], defaultEnvironmentId: 'e1' }, { id: 'bad', defaultEnvironmentId: 'x' }] }
    get archivedSessionIds() { return this.#archived }
    archiveSession(id) { this.#archived.push(id) }
  }
  const registry = withWorkspacePaths(new Registry())
  assert.deepEqual(registry.list().map((w) => w.path), ['/h/old', '/h/new', undefined])
  assert.deepEqual(registry.list()[1].sessionIds, ['s'])
  registry.archiveSession('b')
  assert.deepEqual(registry.archivedSessionIds, ['a', 'b'])
  assert.equal(registry.resolveByPath, undefined)
  assert.equal(withWorkspacePaths(null), null)
})
