import assert from 'node:assert/strict'
import { mkdir, mkdtemp, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createLinearAgent } from '../index.js'
import { resolveConfig } from '../lib/config.js'
import { MemoryStateStore } from '../lib/store.js'
import { createMemoryVault } from '../lib/vault.js'
import { APP_USER, HUMAN, HUMAN_KEY, MockHost, MockLinear } from './mock-linear.mjs'
import { memoryModels, quiet } from './helpers.mjs'

const at = (d, h = 0, m = 0) => new Date(2026, 10, d, h, m).getTime()

function fakeRegistry({ open = [], failCreate = false } = {}) {
  const list = [...open]
  return {
    created: [],
    async resolveByPath(path) { return list.find((w) => w.path === path) },
    async create(path, title) {
      if (failCreate) throw new Error('registry down')
      const workspace = { id: 'w' + (list.length + 1), title, path }
      list.push(workspace)
      this.created.push({ path, title })
      return workspace
    },
    list: () => list,
  }
}

async function setup({ registry = fakeRegistry(), owner = true, projects = {}, now = at(16, 9), weeklyReport } = {}) {
  const clock = { now }
  const linear = new MockLinear({ clock: () => clock.now })
  const ctx = { logger: quiet, get: (name) => (name === 'workspaceRegistry' ? registry : undefined) }
  const agent = createLinearAgent(ctx, resolveConfig({ projects, ...(weeklyReport ? { weeklyReport } : {}) }), {
    api: linear, vault: createMemoryVault(), ownerVault: createMemoryVault(), store: new MemoryStateStore(), host: new MockHost(), models: memoryModels(), prReader: null, delivery: null,
    prList: null, gitLog: { async read() { return { ok: true, commits: [], truncated: false } } }, clock: () => clock.now,
  })
  await agent.auth.configure({ clientId: linear.app.clientId, clientSecret: linear.app.clientSecret })
  if (owner) await agent.owner.configure(HUMAN_KEY)
  const dir = await mkdtemp(join(tmpdir(), 'linear-agent-create-'))
  return { clock, linear, agent, registry, dir }
}

const issueInput = (extra = {}) => ({ op: 'createIssue', teamId: 't-a4a', projectId: 'p-workbench', title: '新增周报入口', description: '正文', labelIds: ['l-plugin'], ...extra })

test('创建 issue：assignee 是授权的本人、delegate 是应用 dsh，带正文与标签', async () => {
  const m = await setup()
  const meta = await m.agent.handle({ op: 'createMeta' })
  assert.equal(meta.ok, true)
  assert.deepEqual(meta.teams[0].labels.map((l) => l.name), ['plugin', 'bug'])
  assert.deepEqual(meta.projects.map((p) => p.id), ['p-workbench', 'p-other'])
  const result = await m.agent.handle(issueInput())
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.match(result.issue.url, /A4A-900/)
  const [issue] = m.linear.created.issues
  assert.equal(issue.assigneeId, HUMAN.id)
  assert.equal(issue.delegateId, APP_USER.id)
  assert.equal(issue.description, '正文')
  assert.deepEqual(issue.labelIds, ['l-plugin'])
  assert.equal(issue.projectId, 'p-workbench')
})

test('创建 issue：非法输入与缺少本人账号都在请求 Linear 之前被拒', async () => {
  const m = await setup()
  const bad = [
    [{ title: '  ' }, '请填写标题'],
    [{ title: 'x'.repeat(256) }, '标题不能超过'],
    [{ description: 'x'.repeat(20_001) }, '正文不能超过'],
    [{ teamId: 'nope' }, '请选择团队'],
    [{ projectId: '' }, '请选择 Linear 项目'],
    [{ projectId: 'p-missing' }, '请选择 Linear 项目'],
    [{ labelIds: ['l-foreign'] }, '标签不属于所选团队'],
  ]
  for (const [extra, message] of bad) {
    const r = await m.agent.handle(issueInput(extra))
    assert.equal(r.ok, false)
    assert.equal(r.error.code, 'invalid-input')
    assert.ok(r.error.message.includes(message), r.error.message)
  }
  assert.equal(m.linear.created.issues.length, 0)
  const noOwner = await setup({ owner: false })
  const r = await noOwner.agent.handle(issueInput())
  assert.equal(r.error.code, 'owner-unconfigured')
  assert.equal(noOwner.linear.created.issues.length, 0)
})

test('创建 issue：应用未授权时拒绝', async () => {
  const m = await setup()
  await m.agent.auth.clear()
  const r = await m.agent.handle(issueInput())
  assert.equal(r.ok, false)
  assert.equal(r.error.code, 'unauthorized')
})

test('添加工作区：Linear 项目与本机目录都不存在时自动创建，加入 DSH 工作区并保存绑定', async () => {
  const m = await setup()
  const path = join(m.dir, 'fresh-repo')
  const r = await m.agent.handle({ op: 'addWorkspace', newProject: { name: 'Fresh', teamId: 't-a4a' }, path })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(r.project, { id: 'p-new-1', name: 'Fresh', created: true })
  assert.equal(r.directoryCreated, true)
  assert.equal(r.workspaceRegistered, true)
  assert.equal((await stat(path)).isDirectory(), true)
  assert.deepEqual(m.registry.created, [{ path, title: 'fresh-repo' }])
  assert.deepEqual(m.linear.created.projects[0].teamIds, ['t-a4a'])
  const state = await m.agent.store.load()
  assert.equal(state.projects['p-new-1'], path)
  const weekly = r.state.weekly.projects.find((p) => p.projectId === 'p-new-1')
  assert.equal(weekly.name, 'Fresh')
  assert.equal(weekly.enabled, true)
})

test('添加工作区：已有 Linear 项目与已打开的工作区只绑定，不创建任何东西', async () => {
  const open = [{ id: 'w1', title: 'repo', path: '/tmp' }]
  const m = await setup({ registry: fakeRegistry({ open }) })
  const r = await m.agent.handle({ op: 'addWorkspace', projectId: 'p-other', path: '/tmp' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.project.created, false)
  assert.equal(r.directoryCreated, false)
  assert.equal(r.workspaceRegistered, false)
  assert.equal(m.linear.created.projects.length, 0)
  assert.equal(m.registry.created.length, 0)
  assert.equal((await m.agent.store.load()).projects['p-other'], '/tmp')
})

test('添加工作区：按名称复用已有 Linear 项目（不区分大小写），不重复创建', async () => {
  const m = await setup()
  const r = await m.agent.handle({ op: 'addWorkspace', newProject: { name: 'WORKBENCH', teamId: 't-a4a' }, path: m.dir })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.project.id, 'p-workbench')
  assert.equal(r.project.created, false)
  assert.equal(m.linear.created.projects.length, 0)
})

test('添加工作区：非法路径、缺少团队或项目名时不创建 Linear 项目', async () => {
  const m = await setup()
  const file = join(m.dir, 'a-file')
  await writeFile(file, 'x')
  const cases = [
    [{ newProject: { name: 'N', teamId: 't-a4a' }, path: join(m.dir, 'no-parent', 'x') }, '上级目录不存在'],
    [{ newProject: { name: 'N', teamId: 't-a4a' }, path: file }, '该路径是文件'],
    [{ newProject: { name: 'N', teamId: 't-a4a' }, path: '/' }, '请填写绝对路径'],
    [{ newProject: { name: 'N', teamId: 't-a4a' }, path: '' }, '请填写绝对路径'],
    [{ newProject: { name: '  ', teamId: 't-a4a' }, path: m.dir }, '请选择 Linear 项目'],
    [{ newProject: { name: 'N', teamId: 'nope' }, path: m.dir }, '需要选择团队'],
    [{ projectId: 'p-missing', path: m.dir }, '找不到这个 Linear 项目'],
  ]
  for (const [extra, message] of cases) {
    const r = await m.agent.handle({ op: 'addWorkspace', ...extra })
    assert.equal(r.ok, false, JSON.stringify(extra))
    assert.ok(r.error.message.includes(message), r.error.message)
  }
  assert.equal(m.linear.created.projects.length, 0)
  assert.deepEqual((await m.agent.store.load()).projects, {})
})

test('添加工作区：项目已绑定其他目录时拒绝；同一目录重复添加视为成功', async () => {
  const m = await setup()
  const a = join(m.dir, 'a')
  const b = join(m.dir, 'b')
  await mkdir(a)
  await mkdir(b)
  assert.equal((await m.agent.handle({ op: 'addWorkspace', projectId: 'p-other', path: a })).ok, true)
  const other = await m.agent.handle({ op: 'addWorkspace', projectId: 'p-other', path: b })
  assert.equal(other.ok, false)
  assert.equal(other.error.code, 'already-bound')
  assert.equal((await m.agent.store.load()).projects['p-other'], a)
  assert.equal((await m.agent.handle({ op: 'addWorkspace', projectId: 'p-other', path: a })).ok, true)
})

test('添加工作区：加入 DSH 工作区失败时不保存绑定；重试复用已创建的 Linear 项目', async () => {
  const registry = fakeRegistry({ failCreate: true })
  const m = await setup({ registry })
  const path = join(m.dir, 'retry')
  const first = await m.agent.handle({ op: 'addWorkspace', newProject: { name: 'Retry', teamId: 't-a4a' }, path })
  assert.equal(first.ok, false)
  assert.equal(first.error.code, 'workspace-failed')
  assert.equal(first.error.project.created, true)
  assert.deepEqual((await m.agent.store.load()).projects, {}, '失败时不保存绑定')
  registry.create = fakeRegistry().create.bind(registry)
  const second = await m.agent.handle({ op: 'addWorkspace', newProject: { name: 'Retry', teamId: 't-a4a' }, path })
  assert.equal(second.ok, true, JSON.stringify(second))
  assert.equal(second.project.created, false, '重试复用，不再创建')
  assert.equal(m.linear.created.projects.length, 1)
  assert.equal(second.directoryCreated, false)
})

test('添加工作区：创建 Linear 项目失败时不动本机目录', async () => {
  const m = await setup()
  m.linear.createProject = async () => { throw new Error('boom') }
  const path = join(m.dir, 'never')
  const r = await m.agent.handle({ op: 'addWorkspace', newProject: { name: 'Boom', teamId: 't-a4a' }, path })
  assert.equal(r.ok, false)
  await assert.rejects(stat(path), { code: 'ENOENT' })
  assert.equal(m.registry.created.length, 0)
})

test('逐项目周报开关：关闭后不自动生成并显示关闭；重新开启后开启前的发布时刻不补发', async () => {
  const m = await setup({ projects: { workbench: '/tmp/workbench' }, now: at(2, 9) })
  const off = await m.agent.handle({ op: 'setWeeklyProject', project: 'workbench', enabled: false })
  assert.equal(off.ok, true, JSON.stringify(off))
  assert.equal(off.weekly.projects[0].enabled, false)
  assert.equal(off.weekly.projects[0].status, 'off')
  await m.agent.handle({ op: 'setWeekly', settings: { enabled: true, weekday: 5, time: '18:00' } })
  m.clock.now = at(20, 18, 5)
  m.linear.setActivity?.('p-workbench', { issues: [{ id: 'x', identifier: 'A4A-1', title: 't', createdAt: new Date(at(18)).toISOString(), updatedAt: new Date(at(18)).toISOString(), stateType: 'started' }], comments: [] })
  assert.equal((await m.agent.weekly.runDue()).ran, 0, '关闭的项目不生成')
  // 在周五发布时刻之后重新开启：本周不补发
  const on = await m.agent.handle({ op: 'setWeeklyProject', project: 'workbench', enabled: true })
  assert.equal(on.weekly.projects[0].enabled, true)
  assert.equal(on.weekly.projects[0].status, 'pending')
  m.clock.now = at(20, 18, 10)
  assert.equal((await m.agent.weekly.runDue()).ran, 0, '开启前的发布时刻不补发')
})

test('逐项目周报开关：非法输入与未绑定工作区的项目被拒；项目默认开启，显示待发布', async () => {
  const m = await setup({ projects: { workbench: '/tmp/workbench' } })
  assert.equal((await m.agent.handle({ op: 'setWeeklyProject', project: 'workbench', enabled: 'yes' })).ok, false)
  const unknown = await m.agent.handle({ op: 'setWeeklyProject', project: 'other', enabled: false })
  assert.equal(unknown.ok, false)
  assert.ok(unknown.error.message.includes('没有配置本机工作区'))
  const state = await m.agent.handle({ op: 'state' })
  assert.equal(state.weekly.projects[0].enabled, true)
  assert.equal(state.weekly.projects[0].status, 'pending', '没有全局开关，默认待发布')
})

test('创建 issue：新标签先创建再带上；同名（不区分大小写）复用已有标签，不重复创建', async () => {
  const m = await setup()
  const r = await m.agent.handle(issueInput({ labelIds: ['l-bug'], newLabels: ['fresh', ' Plugin ', 'FRESH'] }))
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.createdLabels, 1, 'plugin 复用、fresh 只建一次')
  assert.deepEqual(m.linear.created.labels.map((l) => [l.name, l.teamId]), [['fresh', 't-a4a']])
  assert.deepEqual(m.linear.created.issues[0].labelIds, ['l-bug', 'l-new-1', 'l-plugin'])
  const meta = await m.agent.handle({ op: 'createMeta' })
  assert.ok(meta.teams[0].labels.some((l) => l.name === 'fresh'), '目录已刷新')
})

test('创建 issue：非法新标签在请求 Linear 之前被拒；创建标签失败时不创建 issue', async () => {
  const m = await setup()
  for (const [newLabels, message] of [[['  '], '标签名不能为空'], [['x'.repeat(51)], '不能超过 50'], [Array.from({ length: 11 }, (_, i) => 'n' + i), '最多新建 10']]) {
    const r = await m.agent.handle(issueInput({ newLabels }))
    assert.equal(r.ok, false)
    assert.ok(r.error.message.includes(message), r.error.message)
  }
  assert.equal(m.linear.created.issues.length, 0)
  assert.equal((m.linear.created.labels ?? []).length, 0)
  m.linear.createLabel = async () => { throw new Error('boom') }
  const failed = await m.agent.handle(issueInput({ newLabels: ['x'] }))
  assert.equal(failed.ok, false)
  assert.equal(m.linear.created.issues.length, 0)
})

test('主目录内的路径连同缺失的上级一起创建；主目录之外缺上级仍拒绝', async () => {
  const { createCreation } = await import('../lib/creation.js')
  const home = await mkdtemp(join(tmpdir(), 'linear-agent-home-'))
  const m = await setup()
  const created = []
  const creation = createCreation({ api: m.linear, auth: m.agent.auth, owner: m.agent.owner, coordinator: m.agent.coordinator, home, makeDir: async (p) => { created.push(p); await mkdir(p, { recursive: true }) } })
  const ok = await creation.addWorkspace({ newProject: { name: 'Deep', teamId: 't-a4a' }, path: '~/workbench/Deep' })
  assert.equal(ok.ok, true, JSON.stringify(ok))
  assert.deepEqual(created, [join(home, 'workbench', 'Deep')])
  assert.equal((await stat(join(home, 'workbench', 'Deep'))).isDirectory(), true)
  assert.equal((await m.agent.store.load()).projects[ok.project.id], '~/workbench/Deep')
  const outside = await creation.addWorkspace({ projectId: 'p-other', path: join(m.dir, 'no-parent', 'x') })
  assert.equal(outside.ok, false)
  assert.ok(outside.error.message.includes('上级目录不存在'))
})
