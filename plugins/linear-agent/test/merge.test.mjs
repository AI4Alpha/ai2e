import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGhPrReader, classifyMergeError } from '../lib/pull-requests.js'
import { authorized } from './helpers.mjs'

const PR = 'https://github.com/ai4e/workbench/pull/42'
const HEAD = 'c'.repeat(40)
const READY = { state: 'open', checks: 'success', reviewDecision: null, mergeable: 'mergeable', mergeState: 'clean', baseRef: 'develop', headOid: HEAD, mergeCommit: null }

/** 假 gh：read 返回当前 PR 信息，merge 按 outcome 返回；记录调用与并发数。 */
function fakeGh(info = READY, outcome = { ok: true }, { delayMs = 0 } = {}) {
  const gh = { info: { ...info }, outcome, reads: 0, merges: [], active: 0, maxActive: 0 }
  gh.read = async () => {
    gh.reads += 1
    return { ...gh.info }
  }
  gh.merge = async (url, opts) => {
    gh.active += 1
    gh.maxActive = Math.max(gh.maxActive, gh.active)
    await new Promise((r) => setTimeout(r, delayMs))
    gh.active -= 1
    gh.merges.push({ url, ...opts })
    if (gh.outcome.ok) gh.info = { ...gh.info, state: 'merged', mergeCommit: 'd'.repeat(40) }
    return gh.outcome
  }
  return gh
}

async function withPr(gh, config = {}) {
  const m = await authorized({ config: { prCheckIntervalMs: 0, ...config } })
  m.coordinator.prReader = gh
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  m.linear.setAttachments('i1', [{ url: PR, metadata: { status: 'open' } }])
  await m.coordinator.runRound()
  return m
}

test('无 PR、不需要人处理：completedNoPr 直接转 Done 并停止（A4A-2150 升级后的路径），评论三段式、不 @负责人', async () => {
  const m = await authorized()
  m.linear.addState('Rework')
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-2150', stateId: 's-rework' })
  await m.coordinator.runRound()
  const res = await m.coordinator.submitReview('sess-1', { plan: '内置页面', result: '提交 abc123，已推送 develop', questions: '无' })
  assert.equal(res.event, 'completedNoPr')
  assert.equal(res.state, 'Done')
  assert.ok(res.done)
  assert.equal(m.linear.issueView('i1').stateId, 's-done')
  const body = m.linear.appComments('i1').at(-1).body
  assert.match(body, /^dsh 已完成，转到 Done。/)
  assert.match(body, /## 方案\n内置页面/)
  assert.match(body, /## 问题 \/ 待确认\n无/)
  assert.doesNotMatch(body, /profiles\/qqq-ppp/)
  const record = await m.coordinator.record('i1')
  assert.equal(record.phase, 'stopped')
  assert.equal(m.host.sessions.get('sess-1').stopped, null, '不取消当前回合（工具就在回合里）')
  await m.coordinator.runRound()
  assert.equal((await m.coordinator.record('i1')).phase, 'stopped')
})

test('needsHuman=true 时转 Human Review 并 @负责人', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  const res = await m.coordinator.submitReview('sess-1', { plan: 'p', result: 'r', questions: '无', needsHuman: true })
  assert.equal(res.event, 'needsHuman')
  assert.equal(res.state, 'Human Review')
  assert.match(m.linear.appComments('i1').at(-1).body, /^https:\/\/linear\.app\/ai4e\/profiles\/qqq-ppp dsh 需要你处理，已转到 Human Review/)
})

test('有 PR：Auto Review → 检查通过可合并 → Merging → gh 合并（squash、match-head-commit）→ 留言记录 → Done', async () => {
  const gh = fakeGh({ ...READY, checks: 'pending' })
  const m = await withPr(gh)
  const res = await m.coordinator.submitReview('sess-1', { plan: 'p', result: 'PR 已开', questions: '无' })
  assert.equal(res.state, 'Auto Review')
  await m.coordinator.runRound()
  assert.equal((await m.coordinator.record('i1')).phase, 'auto', '检查进行中：保持')
  gh.info.checks = 'success'
  await m.coordinator.runRound()
  assert.equal(m.linear.issueView('i1').stateId, 's-merging')
  assert.equal((await m.coordinator.record('i1')).phase, 'merging')
  assert.equal((await m.coordinator.snapshot()).issues[0].pullRequest.verdict, 'ready')
  const summary = await m.coordinator.runRound()
  assert.equal(summary.stopped, 1)
  assert.deepEqual(gh.merges, [{ url: PR, method: 'squash', headOid: HEAD }])
  assert.equal(m.linear.issueView('i1').stateId, 's-done')
  assert.match(m.linear.appComments('i1').at(-1).body, /dsh 已合并 PR https:\/\/github\.com\/ai4e\/workbench\/pull\/42（squash，合并提交 dddddddddddd）/)
  assert.ok(m.host.sessions.get('sess-1').stopped)
})

async function inMerging(gh, config) {
  const m = await withPr(gh, config)
  await m.coordinator.submitReview('sess-1', { plan: 'p', result: 'r', questions: '无' })
  await m.coordinator.runRound()
  assert.equal((await m.coordinator.record('i1')).phase, 'merging')
  return m
}

test('合并失败：冲突 / 检查失败 → Rework 并把原因送进原对话；权限 → Human Review 并说明', async () => {
  let m = await inMerging(fakeGh(READY, { ok: false, kind: 'conflict', message: 'Pull request is not mergeable: the merge commit cannot be cleanly created' }))
  await m.coordinator.runRound()
  assert.equal((await m.coordinator.record('i1')).phase, 'active')
  assert.match(m.host.sessions.get('sess-1').messages.at(-1), /退回原因：自动合并 https:\/\/github\.com\/ai4e\/workbench\/pull\/42 失败：Pull request is not mergeable/)
  assert.equal(m.linear.issueView('i1').stateId, 's-progress')

  m = await inMerging(fakeGh(READY, { ok: false, kind: 'permission', message: 'GraphQL: Resource not accessible by integration' }))
  await m.coordinator.runRound()
  assert.equal(m.linear.issueView('i1').stateId, 's-human-review')
  assert.equal((await m.coordinator.record('i1')).phase, 'human')
  assert.match(m.linear.appComments('i1').at(-1).body, /Resource not accessible/)
  assert.match(m.host.sessions.get('sess-1').messages.at(-1), /【Linear 需要人处理】/)
})

test('合并前再查一次：已被人合并 → Done；检查变红 → Rework；目标分支不在允许列表 → Human Review', async () => {
  let gh = fakeGh(READY)
  let m = await inMerging(gh)
  gh.info = { ...READY, state: 'merged' }
  await m.coordinator.runRound()
  assert.equal(gh.merges.length, 0)
  assert.equal(m.linear.issueView('i1').stateId, 's-done')

  gh = fakeGh(READY)
  m = await inMerging(gh)
  gh.info = { ...READY, checks: 'failure' }
  await m.coordinator.runRound()
  assert.match(m.host.sessions.get('sess-1').messages.at(-1), /PR 检查失败/)

  gh = fakeGh({ ...READY, baseRef: 'main' })
  m = await inMerging(gh)
  await m.coordinator.runRound()
  assert.equal(gh.merges.length, 0)
  assert.equal(m.linear.issueView('i1').stateId, 's-human-review')
  assert.match(m.linear.appComments('i1').at(-1).body, /目标分支「main」不在允许自动合并的分支（develop）里/)
})

test('autoMerge=false：在 Merging 等人合并，不调用 gh 合并；合并后转 Done', async () => {
  const gh = fakeGh(READY)
  const m = await inMerging(gh, { autoMerge: false })
  await m.coordinator.runRound()
  assert.equal(gh.merges.length, 0)
  assert.equal((await m.coordinator.record('i1')).phase, 'merging')
  m.linear.setAttachments('i1', [{ url: PR, metadata: { status: 'merged' } }])
  await m.coordinator.runRound()
  assert.equal(m.linear.issueView('i1').stateId, 's-done')
})

test('串行合并：同一时间只合并一个 PR', async () => {
  const gh = fakeGh(READY, { ok: true }, { delayMs: 20 })
  // 每个 PR 各自的状态
  const merged = new Set()
  gh.read = async (url) => ({ ...READY, ...(merged.has(url) ? { state: 'merged' } : {}) })
  const merge = gh.merge
  gh.merge = async (url, opts) => {
    const res = await merge(url, opts)
    merged.add(url)
    return res
  }
  const m = await authorized({ config: { prCheckIntervalMs: 0 } })
  m.coordinator.prReader = gh
  for (const id of ['i1', 'i2']) {
    m.linear.addIssue({ id, identifier: `A4A-${id}` })
    m.linear.setAttachments(id, [{ url: `${PR.slice(0, -2)}${id === 'i1' ? 42 : 43}`, metadata: { status: 'open' } }])
  }
  await m.coordinator.runRound()
  await m.coordinator.submitReview('sess-1', { plan: 'p', result: 'r', questions: '无' })
  await m.coordinator.submitReview('sess-2', { plan: 'p', result: 'r', questions: '无' })
  await m.coordinator.runRound()
  assert.equal((await m.coordinator.record('i1')).phase, 'merging')
  assert.equal((await m.coordinator.record('i2')).phase, 'merging')
  // 两个合并同时触发（例如轮询与页面「立即获取」重叠）：仍然一个一个合并
  const { issues } = await m.coordinator.call((token) => m.linear.round(token, {}))
  const wf = await m.coordinator.workflowFor('t-a4a')
  await Promise.all(issues.map(async (issue) => m.coordinator.followMerging(await m.coordinator.record(issue.id), issue, [], wf)))
  assert.equal(gh.merges.length, 2)
  assert.equal(gh.maxActive, 1)
})

test('gh pr merge：参数数组、无 shell、带 match-head-commit；失败输出分类', async () => {
  const calls = []
  const reader = createGhPrReader({ logger: { warn() {} }, execFile: (file, args, options, cb) => { calls.push({ file, args, options }); cb(Object.assign(new Error('exit 1')), '', 'X Pull request is not mergeable: merge conflict') } })
  const res = await reader.merge(PR, { method: 'squash', headOid: HEAD })
  assert.deepEqual(calls[0].args, ['pr', 'merge', PR, '--squash', '--match-head-commit', HEAD])
  assert.equal(calls[0].options.shell, false)
  assert.equal(calls[0].options.timeout, 60000)
  assert.deepEqual(res, { ok: false, kind: 'conflict', message: 'X Pull request is not mergeable: merge conflict' })
  assert.equal((await reader.merge(PR, { method: 'octopus' })).ok, false)
  assert.equal(classifyMergeError('Required status check "ci" is failing'), 'checks')
  assert.equal(classifyMergeError('HTTP 403: Resource not accessible by integration'), 'permission')
})

test('页面保存的自动合并设置优先于插件配置；非法值被拒；可恢复插件配置', async () => {
  const gh = fakeGh({ ...READY, baseRef: 'main' })
  const m = await inMerging(gh)
  assert.equal((await m.coordinator.saveMergeSettings({ autoMerge: true, method: 'octopus', baseBranches: [] })).ok, false)
  const bad = await m.coordinator.saveMergeSettings({ autoMerge: true, method: 'merge', baseBranches: ['ok', 'bad..name'] })
  assert.match(bad.errors[0].message, /bad\.\.name/)
  assert.equal((await m.coordinator.saveMergeSettings({ autoMerge: true, method: 'merge', baseBranches: ['main'] })).ok, true)
  assert.deepEqual(await m.coordinator.mergeSettings(), { autoMerge: true, method: 'merge', baseBranches: ['main'], custom: true })
  await m.coordinator.runRound()
  assert.deepEqual(gh.merges.map((x) => x.method), ['merge'], '允许 main 后按页面设置的方式合并')
  await m.coordinator.saveMergeSettings(null)
  assert.deepEqual(await m.coordinator.mergeSettings(), { autoMerge: true, method: 'squash', baseBranches: ['develop'], custom: false })
})
