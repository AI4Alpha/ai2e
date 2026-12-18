import assert from 'node:assert/strict'
import { test } from 'node:test'
import { issueFormProblem, labelsForTeam, NEW_VALUE, suggestWorkspacePath, workspacePlan } from '../lib/view-model.js'

const projects = [{ id: 'p1', name: 'workbench', bound: true }, { id: 'p2', name: 'OCR', bound: false }]

test('默认路径：~/workbench/<项目名>，去掉路径不安全字符，空名为空', () => {
  assert.equal(suggestWorkspacePath('Fresh'), '~/workbench/Fresh')
  assert.equal(suggestWorkspacePath('  my repo  '), '~/workbench/my-repo')
  assert.equal(suggestWorkspacePath('a/b:c*d'), '~/workbench/a-b-c-d')
  assert.equal(suggestWorkspacePath('..hidden'), '~/workbench/hidden')
  assert.equal(suggestWorkspacePath('   '), '')
  assert.equal(suggestWorkspacePath(undefined), '')
})

test('添加 Issue 表单：按顺序报告第一个问题', () => {
  const ok = { teamId: 't', projectId: 'p', title: ' 标题 ', description: '' }
  assert.equal(issueFormProblem(ok), null)
  assert.equal(issueFormProblem({ ...ok, teamId: '' }), 'team')
  assert.equal(issueFormProblem({ ...ok, projectId: '' }), 'project')
  assert.equal(issueFormProblem({ ...ok, title: '   ' }), 'title')
  assert.equal(issueFormProblem({ ...ok, title: 'x'.repeat(256) }), 'titleLong')
  assert.equal(issueFormProblem({ ...ok, title: 'x'.repeat(255) }), null)
  assert.equal(issueFormProblem({ ...ok, description: 'x'.repeat(20001) }), 'descriptionLong')
  assert.equal(issueFormProblem(undefined), 'team')
})

test('标签随团队变化：丢掉不属于新团队的已选标签', () => {
  const teams = [{ id: 'a', labels: [{ id: 'l1' }, { id: 'l2' }] }, { id: 'b', labels: [{ id: 'l3' }] }]
  assert.deepEqual(labelsForTeam(teams, 'a', ['l1', 'l3']).selected, ['l1'])
  assert.deepEqual(labelsForTeam(teams, 'b', ['l1', 'l3']).selected, ['l3'])
  assert.deepEqual(labelsForTeam(teams, 'x', ['l1']), { labels: [], selected: [] })
})

test('添加工作区：未选项目 / 已绑定项目 / 缺名字或团队 / 缺路径都不可提交', () => {
  const base = { projects, openPaths: ['/w/a'], workspace: { mode: 'open', path: '/w/a' } }
  assert.equal(workspacePlan({ ...base, project: {} }).problem, 'project')
  assert.equal(workspacePlan({ ...base, project: { id: 'zzz' } }).problem, 'project')
  assert.equal(workspacePlan({ ...base, project: { id: 'p1' } }).problem, 'bound')
  assert.equal(workspacePlan({ ...base, project: { id: NEW_VALUE, newName: '  ' } }).problem, 'projectName')
  assert.equal(workspacePlan({ ...base, project: { id: NEW_VALUE, newName: 'Fresh' } }).problem, 'team')
  assert.equal(workspacePlan({ ...base, project: { id: 'p2' }, workspace: { mode: 'open', path: '' } }).problem, 'path')
  assert.equal(workspacePlan(undefined).problem, 'project')
})

test('添加工作区：已有项目 + 已打开工作区只绑定', () => {
  const plan = workspacePlan({ projects, openPaths: ['/w/a'], project: { id: 'p2' }, workspace: { mode: 'open', path: '/w/a' } })
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.steps, [{ key: 'bind', name: 'OCR', path: '/w/a' }])
  assert.deepEqual(plan.project, { id: 'p2', name: 'OCR', create: false })
})

test('添加工作区：新项目 + 新目录列出创建动作；重名项目改用已有项目', () => {
  const plan = workspacePlan({ projects, openPaths: [], project: { id: NEW_VALUE, newName: 'Fresh', teamId: 't' }, workspace: { mode: 'new', path: '~/workbench/Fresh' } })
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.steps.map((s) => s.key), ['project.create', 'workspace.new', 'bind'])
  assert.equal(plan.project.create, true)
  const same = workspacePlan({ projects, openPaths: [], project: { id: NEW_VALUE, newName: 'ocr', teamId: '' }, workspace: { mode: 'new', path: '~/Project/ocr' } })
  assert.equal(same.ok, true, '重名项目不需要团队')
  assert.deepEqual(same.project, { id: 'p2', name: 'OCR', create: false })
  assert.deepEqual(same.steps.map((s) => s.key), ['workspace.new', 'bind'])
  const bound = workspacePlan({ projects, openPaths: [], project: { id: NEW_VALUE, newName: 'workbench' }, workspace: { mode: 'new', path: '/x' } })
  assert.equal(bound.ok, true, '新建名称命中已绑定项目由 Host 拒绝（already-bound），表单不预判')
})

test('添加工作区：手填路径恰好是已打开的工作区时不再列出创建动作', () => {
  const plan = workspacePlan({ projects, openPaths: ['/w/a'], project: { id: 'p2' }, workspace: { mode: 'new', path: '/w/a' } })
  assert.deepEqual(plan.steps.map((s) => s.key), ['bind'])
})
