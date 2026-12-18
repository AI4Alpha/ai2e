import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classify, defaultWorkflow, EVENTS, groupStates, resolveDefaults, resolveWorkflow, targetOf, validateWorkflow } from '../lib/workflow.js'
import { COLLEAGUE, HUMAN } from './mock-linear.mjs'
import { authorized } from './helpers.mjs'

const STATES = [
  { id: 'todo', name: 'Todo', type: 'unstarted', position: 1 },
  { id: 'backlog', name: 'Backlog', type: 'backlog', position: 0 },
  { id: 'prog', name: 'In Progress', type: 'started', position: 2 },
  { id: 'rework', name: 'Rework', type: 'started', position: 3 },
  { id: 'human', name: 'Human Review', type: 'started', position: 4 },
  { id: 'auto', name: 'Auto Review', type: 'started', position: 5 },
  { id: 'merging', name: 'Merging', type: 'started', position: 6 },
  { id: 'done', name: 'Done', type: 'completed', position: 7 },
  { id: 'canceled', name: 'Canceled', type: 'canceled', position: 8 },
]

test('默认值按名称解析成 id；解析不到的保留名称并在问题里标出', () => {
  const stored = resolveDefaults(defaultWorkflow({}), STATES)
  assert.deepEqual(stored.transitions.prReady, { id: 'merging', name: 'Merging' })
  assert.deepEqual(stored.pausedStates.map((r) => r.id), ['backlog', null, null], 'In Review、Release 不在这个团队')
  const view = resolveWorkflow(stored, STATES)
  assert.deepEqual(view.problems.map((p) => [p.field, p.status, p.name]), [['pausedStates', 'unresolved', 'In Review'], ['pausedStates', 'unresolved', 'Release'], ['terminalStates', 'unresolved', 'Duplicate']])
  assert.equal(classify({ id: 'auto', type: 'started' }, view), 'auto')
  assert.equal(classify({ id: 'merging', type: 'started' }, view), 'merging')
  assert.equal(classify({ id: 'human', type: 'started' }, view), 'human')
  assert.equal(classify({ id: 'rework', type: 'started' }, view), 'active')
  assert.equal(classify({ id: 'backlog', type: 'backlog' }, view), 'inactive')
  assert.equal(classify({ id: 'x', type: 'completed' }, view), 'terminal')
})

test('状态改名后按 id 仍然生效；状态被删除时标为 missing、事件没有目标', () => {
  const stored = resolveDefaults(defaultWorkflow({}), STATES)
  const renamed = STATES.map((s) => (s.id === 'merging' ? { ...s, name: 'Ready to merge' } : s))
  const view = resolveWorkflow(stored, renamed)
  assert.equal(targetOf(view, 'prReady').name, 'Ready to merge')
  assert.equal(view.transitions.prReady.status, 'ok')
  const deleted = resolveWorkflow(stored, STATES.filter((s) => s.id !== 'human'))
  assert.equal(deleted.transitions.needsHuman.status, 'missing')
  assert.equal(deleted.transitions.needsHuman.name, 'Human Review')
  assert.equal(targetOf(deleted, 'needsHuman'), null)
  // 只存名称的项：之后出现同名状态自动生效
  assert.equal(resolveWorkflow({ transitions: { start: { id: null, name: 'in progress' } } }, STATES).transitions.start.id, 'prog')
})

test('校验：id 必须存在；返工类目标必须处理中；交接类目标不能是处理中或结束；分类不重叠', () => {
  const base = {
    transitions: { start: 'prog', completedNoPr: 'done', completedWithPr: 'auto', prReady: 'merging', prMerged: 'done', prNeedsChanges: 'rework', needsHuman: 'human', ownerFeedback: 'rework' },
    activeStates: ['todo', 'prog', 'rework'], pausedStates: ['backlog'], terminalStates: ['done', 'canceled'],
  }
  const ok = validateWorkflow(base, STATES)
  assert.equal(ok.ok, true)
  assert.equal(ok.stored.custom, true)
  assert.deepEqual(Object.keys(ok.stored.transitions), EVENTS)
  const bad = validateWorkflow({ ...base, transitions: { ...base.transitions, needsHuman: 'prog', ownerFeedback: 'human', start: 'gone' }, pausedStates: ['backlog', 'todo'] }, STATES)
  assert.equal(bad.ok, false)
  const messages = bad.errors.map((e) => e.message).join('\n')
  assert.match(messages, /「开始处理」的目标状态不在这个团队里/)
  assert.match(messages, /「需要人处理」的目标「In Progress」不能是处理中或结束状态/)
  assert.match(messages, /「负责人留言」的目标「Human Review」必须是处理中状态/)
  assert.match(messages, /「Todo」同时在两个分类里/)
  assert.equal(validateWorkflow({ ...base, activeStates: [] }, STATES).ok, false)
})

test('页面下拉：按类型分组（未开始 / 进行中 / 已完成 / 已取消），组内按位置', () => {
  const groups = groupStates(STATES)
  assert.deepEqual(groups.map((g) => g.group), ['unstarted', 'started', 'completed', 'canceled'])
  assert.deepEqual(groups[0].states.map((s) => s.id), ['backlog', 'todo'])
})

test('协调器：首次拿到目录时把默认名称解析成 id 保存；改名后仍按 id 推进；目录只查一次', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  assert.equal(m.linear.calls.filter((c) => c === 'catalog').length, 1)
  const stored = (await m.store.load()).workflows['t-a4a']
  assert.deepEqual(stored.transitions.completedNoPr, { id: 's-done', name: 'Done' })
  m.linear.renameState('s-done', 'Shipped')
  m.linear.renameState('s-progress', 'Doing')
  await m.coordinator.loadCatalog({ force: true })
  await m.coordinator.runRound()
  assert.equal(m.linear.calls.filter((c) => c === 'catalog').length, 2)
  const res = await m.coordinator.submitReview('sess-1', { plan: 'p', result: 'r', questions: '无' })
  assert.equal(res.state, 'Shipped')
  assert.equal(m.linear.issueView('i1').stateId, 's-done')
})

test('协调器：目标状态被删除时该事件改走 needsHuman 并说明，不静默回退', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  m.linear.removeState('Done')
  await m.coordinator.loadCatalog({ force: true })
  const res = await m.coordinator.submitReview('sess-1', { plan: 'p', result: 'r', questions: '无' })
  assert.equal(res.event, 'needsHuman')
  assert.equal(res.state, 'Human Review')
  assert.match(res.humanReview, /状态流转「完成（无关联 PR）」的目标状态「Done」在 Linear 里已被删除/)
  assert.match(m.linear.appComments('i1').at(-1).body, /qqq-ppp/)
  const view = await m.coordinator.workflowView()
  assert.deepEqual(view.teams[0].problems.find((p) => p.event === 'completedNoPr'), { field: 'transitions.completedNoPr', event: 'completedNoPr', status: 'missing', name: 'Done' })
})

test('协调器：多团队各自配置；页面保存（按 id）与恢复默认；非法配置被拒', async () => {
  const m = await authorized()
  const ops = m.linear.addTeam()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  m.linear.addIssue({ id: 'o1', identifier: 'OPS-1', teamId: ops, stateId: 'o-todo' })
  await m.coordinator.runRound()
  let view = await m.coordinator.workflowView()
  assert.deepEqual(view.teams.map((t) => t.key).sort(), ['A4A', 'OPS'])
  const opsView = view.teams.find((t) => t.id === ops)
  assert.equal(opsView.transitions.start.status, 'unresolved', 'OPS 没有 In Progress')
  assert.equal((await m.coordinator.record('o1')).phase, 'paused', 'Queued 不在处理中列表：不开始')
  const bad = await m.coordinator.saveWorkflow(ops, { transitions: { start: 'o-doing' }, activeStates: ['o-todo', 'o-doing'] })
  assert.equal(bad.ok, false)
  assert.match(bad.errors.map((e) => e.message).join(), /「完成（无关联 PR）」的目标状态不在这个团队里/)
  const saved = await m.coordinator.saveWorkflow(ops, {
    transitions: { start: 'o-doing', completedNoPr: 'o-done', completedWithPr: 'o-review', prReady: 'o-review', prMerged: 'o-done', prNeedsChanges: 'o-doing', needsHuman: 'o-review', ownerFeedback: 'o-doing' },
    activeStates: ['o-todo', 'o-doing'], pausedStates: [], terminalStates: ['o-done'],
  })
  assert.equal(saved.ok, true)
  await m.coordinator.runRound()
  assert.equal(m.linear.issueView('o1').stateId, 'o-doing', 'OPS 按自己的配置开始处理')
  assert.equal(m.linear.issueView('i1').stateId, 's-progress', 'A4A 不受影响')
  const res = await m.coordinator.submitReview('sess-2', { plan: 'p', result: 'r', questions: '无' })
  assert.equal(res.state, 'Shipped')
  view = await m.coordinator.workflowView()
  assert.equal(view.teams.find((x) => x.id === ops).custom, true)
  await m.coordinator.resetWorkflow(ops)
  view = await m.coordinator.workflowView()
  assert.equal(view.teams.find((x) => x.id === ops).transitions.start.status, 'unresolved')
})

test('项目目录：从工作区选择并按 Linear 项目 id 保存；项目改名后仍匹配；已配置路径不在工作区里照常保留', async () => {
  const { createRouteHandler } = await import('../lib/routes.js')
  const { resolveConfig } = await import('../lib/config.js')
  const m = await authorized({ config: { projects: {} } })
  const workspaces = [{ id: 'w1', title: 'workbench', path: '/ws/workbench' }]
  const handle = createRouteHandler({ auth: m.auth, owner: m.owner, coordinator: m.coordinator, poller: null, config: resolveConfig({}), isDirectory: async () => true, listWorkspaces: () => workspaces })
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  let state = await handle({ op: 'state' })
  assert.deepEqual(state.workspaces, [{ id: 'w1', title: 'workbench', path: '/ws/workbench' }])
  assert.equal(state.issues[0].phase, 'waiting-project')
  assert.equal(state.issues[0].projectId, 'p-workbench')
  const wf = await handle({ op: 'workflow' })
  assert.ok(wf.projects.some((p) => p.id === 'p-workbench' && p.name === 'workbench'))
  state = await handle({ op: 'setProject', key: 'p-workbench', cwd: '/ws/workbench' })
  assert.deepEqual(state.projects.map((p) => [p.key, p.name, p.projectId, p.cwd]), [['p-workbench', 'workbench', 'p-workbench', '/ws/workbench']])
  m.linear.renameProject('p-workbench', 'Workbench 2')
  await m.coordinator.loadCatalog({ force: true })
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 1, '项目改名后仍按 id 匹配到目录')
  assert.equal(m.host.sessions.get('sess-1').cwd, '/ws/workbench')
  state = await handle({ op: 'state' })
  assert.equal(state.projects[0].name, 'Workbench 2')
  workspaces.length = 0
  state = await handle({ op: 'state' })
  assert.deepEqual(state.workspaces, [])
  assert.equal(state.projects[0].cwd, '/ws/workbench', '不在工作区列表里也不删除')
  const noRegistry = createRouteHandler({ auth: m.auth, coordinator: m.coordinator, poller: null, config: resolveConfig({}), listWorkspaces: () => { throw new Error('no registry') } })
  assert.equal((await noRegistry({ op: 'state' })).workspaces, null, '拿不到工作区时页面改为手填')
})

test('页面接口：状态流转读取、保存（非法被拒并指出哪一项）、恢复默认', async () => {
  const { createRouteHandler } = await import('../lib/routes.js')
  const { resolveConfig } = await import('../lib/config.js')
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  const handle = createRouteHandler({ auth: m.auth, owner: m.owner, coordinator: m.coordinator, poller: null, config: resolveConfig({}) })
  const view = await handle({ op: 'workflow', refresh: true })
  const team = view.teams[0]
  assert.equal(team.key, 'A4A')
  assert.ok(team.states.every((s, i, a) => i === 0 || a[i - 1].position <= s.position), '按位置排序')
  const draft = { transitions: Object.fromEntries(Object.entries(team.transitions).map(([k, r]) => [k, r.id])), activeStates: team.activeStates.map((r) => r.id), pausedStates: team.pausedStates.filter((r) => r.id).map((r) => r.id), terminalStates: team.terminalStates.filter((r) => r.id).map((r) => r.id) }
  const bad = await handle({ op: 'setWorkflow', teamId: 't-a4a', workflow: { ...draft, transitions: { ...draft.transitions, needsHuman: 's-progress' } } })
  assert.equal(bad.ok, false)
  assert.match(bad.error.message, /「需要人处理」的目标「In Progress」不能是处理中或结束状态/)
  const saved = await handle({ op: 'setWorkflow', teamId: 't-a4a', workflow: { ...draft, transitions: { ...draft.transitions, completedNoPr: 's-auto-review' } } })
  assert.equal(saved.ok, true)
  assert.equal(saved.teams[0].transitions.completedNoPr.name, 'Auto Review')
  assert.equal(saved.teams[0].custom, true)
  const reset = await handle({ op: 'resetWorkflow', teamId: 't-a4a' })
  assert.equal(reset.teams[0].transitions.completedNoPr.name, 'Done')
})
