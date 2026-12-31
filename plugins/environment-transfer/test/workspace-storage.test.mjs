import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeWorkspaceRaw, workspaceStorageProblem } from '../lib/apply.js'

const base = () => ({
  unit: { name: 'workspace', version: 2 },
  global: { initialized: true, defaultWorkspaceId: 'd', workspaceIds: ['d'], archivedSessionIds: ['a1'], pinnedSessionIds: ['p1'] },
  tables: { workspaces: { d: { path: '/h/d', title: 'd', sessionIds: ['a1', 'p1', 's9'], createdAt: 'x', updatedAt: 'x' } } },
})

test('工作区存储合并：保留原 ID、会话唯一归属、归档与置顶互斥', () => {
  const raw = base()
  const items = [
    { id: 'w1', title: 'site', target: '/h/site', registry: 'new', record: { path: '/old/site', title: 'site', sessionIds: ['zzz'], createdAt: '2026-01-01', updatedAt: '2026-01-02' } },
    { id: 'w2', title: 'other', target: '/h/d', registry: 'existing-path', targetId: 'd', record: null },
  ]
  const sessions = { w1: [{ id: 's9', pinned: true, archived: true }, { id: 's1', pinned: true }], w2: [{ id: 's2' }] }
  mergeWorkspaceRaw(raw, items, (id) => sessions[id] || [], new Date('2026-11-23T00:00:00Z'))
  assert.equal(workspaceStorageProblem(raw), null)
  assert.deepEqual(raw.global.workspaceIds, ['d', 'w1'])
  assert.deepEqual(raw.tables.workspaces.w1.sessionIds, ['s9', 's1'])
  assert.equal(raw.tables.workspaces.w1.path, '/h/site')
  assert.equal(raw.tables.workspaces.w1.createdAt, '2026-01-01')
  assert.deepEqual(raw.tables.workspaces.d.sessionIds, ['s2', 'a1', 'p1'])
  assert.ok(raw.global.archivedSessionIds.includes('s9'))
  assert.ok(!raw.global.pinnedSessionIds.includes('s9'))
  assert.ok(raw.global.pinnedSessionIds.includes('s1'))
})

test('工作区存储格式检查', () => {
  assert.equal(workspaceStorageProblem(base()), null)
  const nullDefault = base(); nullDefault.global.defaultWorkspaceId = null
  assert.equal(workspaceStorageProblem(nullDefault), 'defaultWorkspaceId')
  const dup = base(); dup.tables.workspaces.e = { path: '/e', title: 'e', sessionIds: ['s9'], createdAt: 'x', updatedAt: 'x' }
  assert.match(workspaceStorageProblem(dup), /owned twice/)
  const both = base(); both.global.pinnedSessionIds.push('a1')
  assert.equal(workspaceStorageProblem(both), 'pinned ∩ archived')
  const noInit = base(); delete noInit.global.initialized
  assert.equal(workspaceStorageProblem(noInit), 'global')
})

test('DSH 0.4 的存储（v3）：新工作区带自己的环境，已有工作区与环境不变', () => {
  const raw = {
    unit: { name: 'workspace', version: 3 },
    global: { initialized: true, workspaceIds: ['d'], archivedSessionIds: [], pinnedSessionIds: [] },
    tables: {
      workspaces: { d: { title: 'd', defaultEnvironmentId: 'e1', sessionIds: ['s9'], createdAt: 'x', updatedAt: 'x' } },
      environments: { e1: { resources: [{ kind: 'dir', path: '/h/d' }], createdAt: 'x', updatedAt: 'x' } },
    },
  }
  assert.equal(workspaceStorageProblem(raw), null)
  mergeWorkspaceRaw(raw, [{ id: 'w1', title: 'site', target: '/h/site', registry: 'new', record: { path: '/old/site', defaultEnvironmentId: 'foreign', createdAt: '2026-01-01' } }], () => [{ id: 's1' }])
  assert.equal(workspaceStorageProblem(raw), null)
  const w = raw.tables.workspaces.w1
  assert.equal(w.path, undefined)
  assert.notEqual(w.defaultEnvironmentId, 'foreign')
  assert.deepEqual(raw.tables.environments[w.defaultEnvironmentId].resources, [{ kind: 'dir', path: '/h/site' }])
  assert.deepEqual(raw.tables.environments.e1.resources, [{ kind: 'dir', path: '/h/d' }])
  w.defaultEnvironmentId = 'e1'
  assert.match(workspaceStorageProblem(raw), /owned twice/)
  w.defaultEnvironmentId = 'gone'
  assert.match(workspaceStorageProblem(raw), /environment of w1/)
})
