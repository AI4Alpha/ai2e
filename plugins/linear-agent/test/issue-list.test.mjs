import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activityAt, HIDE_DONE_AFTER_MS } from '../lib/coordinator.js'
import { weeklyProblem, weeklyRowView, WEEKDAY_VALUES, HIDE_DONE_AFTER_MS as VM_HIDE, isAttention, isFinished, PAGE_SIZE, pageButtons, paginate, sortIssues, visibleIssues } from '../lib/view-model.js'
import { authorized } from './helpers.mjs'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-11-18T12:00:00Z')
const ago = (ms) => new Date(NOW - ms).toISOString()
const list = (n) => Array.from({ length: n }, (_, i) => ({ issueId: 'i' + i, identifier: 'A4A-' + (i + 1), phase: 'active', session: 'idle', activityAt: ago(i * 1000) }))

test('列表过滤：已完成且 7 天内没有变动的去掉；7 天边界仍显示；未完成的不论多久都显示', () => {
  assert.equal(VM_HIDE, HIDE_DONE_AFTER_MS, '页面默认值与 Host 常量一致')
  const issues = [
    { identifier: 'A4A-1', stateType: 'completed', phase: 'stopped', stopReason: 'completed', activityAt: ago(7 * DAY) },
    { identifier: 'A4A-2', stateType: 'completed', phase: 'stopped', stopReason: 'completed', activityAt: ago(7 * DAY + 1) },
    { identifier: 'A4A-3', stateType: 'canceled', phase: 'stopped', stopReason: 'canceled', activityAt: ago(30 * DAY) },
    { identifier: 'A4A-4', stateType: 'started', phase: 'stopped', stopReason: 'completed', activityAt: ago(8 * DAY) },
    { identifier: 'A4A-5', stateType: 'started', phase: 'active', activityAt: ago(90 * DAY) },
    { identifier: 'A4A-6', stateType: 'started', phase: 'stopped', stopReason: 'undelegated', activityAt: ago(90 * DAY) },
    { identifier: 'A4A-7', stateType: 'completed', phase: 'stopped', activityAt: null },
    { identifier: 'A4A-8', stateType: 'completed', phase: 'stopped', stopReason: 'completed', activityAt: ago(DAY) },
    { identifier: 'A4A-9', stateType: 'started', phase: 'stopped', stopReason: 'gone', activityAt: ago(DAY) },
  ]
  assert.deepEqual(visibleIssues(issues, NOW).map((i) => i.identifier), ['A4A-1', 'A4A-5', 'A4A-6', 'A4A-8'])
  // Host 给的 hideDoneAfterMs 优先；非法值退回默认
  assert.deepEqual(visibleIssues(issues, NOW, 2 * DAY).map((i) => i.identifier), ['A4A-5', 'A4A-6', 'A4A-8'])
  assert.equal(visibleIssues(issues, NOW, 0).length, 4)
  assert.deepEqual(visibleIssues(undefined, NOW), [])
  assert.equal(isFinished({ stateType: 'canceled' }), true)
  assert.equal(isFinished({ phase: 'stopped', stopReason: 'reassigned' }), false)
})

test('列表排序：需要关注（需要人处理 / 缺少工作区 / 缺少项目 / 被阻塞）在前，其余按最近变动倒序，他人负责的最后', () => {
  const issues = [
    { identifier: 'A4A-1', phase: 'active', session: 'running', activityAt: ago(5 * DAY) },
    { identifier: 'A4A-2', phase: 'active', session: 'idle', activityAt: ago(1 * DAY) },
    { identifier: 'A4A-3', phase: 'waiting-project', activityAt: ago(9 * DAY) },
    { identifier: 'A4A-4', phase: 'not-mine', assignee: 'x', activityAt: ago(0) },
    { identifier: 'A4A-5', phase: 'no-project', activityAt: ago(2 * DAY) },
    { identifier: 'A4A-6', phase: 'human', activityAt: ago(3 * DAY) },
    { identifier: 'A4A-7', phase: 'stopped', stopReason: 'completed', activityAt: ago(0.5 * DAY) },
    { identifier: 'A4A-8', phase: 'paused', suspendedFor: 'workspace', activityAt: ago(4 * DAY) },
  ]
  assert.deepEqual(sortIssues(issues).map((i) => i.identifier), ['A4A-5', 'A4A-6', 'A4A-8', 'A4A-3', 'A4A-7', 'A4A-2', 'A4A-1', 'A4A-4'])
  assert.equal(isAttention({ phase: 'active', session: 'needs-human' }), true)
  assert.equal(isAttention({ phase: 'active', pending: 2 }), false, '等待送达不算需要关注')
})

test('分页：每页 20 个；0 / 20 / 21 / 41 条边界；越界回到最后一页', () => {
  assert.equal(PAGE_SIZE, 20)
  const empty = paginate([], 1)
  assert.deepEqual([empty.page, empty.pageCount, empty.total, empty.items.length, empty.from, empty.to], [1, 1, 0, 0, 0, 0])
  const twenty = paginate(list(20), 2)
  assert.deepEqual([twenty.page, twenty.pageCount, twenty.items.length, twenty.from, twenty.to], [1, 1, 20, 1, 20], '20 条只有一页，第 2 页回到第 1 页')
  const p21 = paginate(list(21), 2)
  assert.deepEqual([p21.page, p21.pageCount, p21.items.length, p21.items[0].identifier, p21.from, p21.to], [2, 2, 1, 'A4A-21', 21, 21])
  const p41 = paginate(list(41), 3)
  assert.deepEqual([p41.page, p41.pageCount, p41.items.length, p41.items[0].identifier], [3, 3, 1, 'A4A-41'])
  assert.equal(paginate(list(41), 2).items.length, 20)
  // 数据刷新后变少：第 3 页越界回到最后一页（第 2 页）
  const shrunk = paginate(list(25), 3)
  assert.deepEqual([shrunk.page, shrunk.items.length], [2, 5])
  assert.equal(paginate(list(41), 0).page, 1)
  assert.equal(paginate(list(41), 'x').page, 1)
})

test('分页页码：7 页以内全部列出，多了保留首尾与当前页附近并用省略', () => {
  assert.deepEqual(pageButtons(1, 1), [1])
  assert.deepEqual(pageButtons(3, 7), [1, 2, 3, 4, 5, 6, 7])
  assert.deepEqual(pageButtons(1, 10), [1, 2, 3, 4, 'gap', 10])
  assert.deepEqual(pageButtons(5, 10), [1, 'gap', 4, 5, 6, 'gap', 10])
  assert.deepEqual(pageButtons(10, 10), [1, 'gap', 7, 8, 9, 10])
})

test('Host：issue 的最近变动时间取 Linear 更新、送达、状态变化等的最晚；状态里给出隐藏阈值', async () => {
  assert.equal(activityAt({ createdAt: '2026-11-01T00:00:00.000Z', issueUpdatedAt: '2026-11-03T00:00:00.000Z', lastDeliveredAt: '2026-11-05T00:00:00.000Z', stateChangedAt: '2026-11-04T00:00:00.000Z' }), '2026-11-05T00:00:00.000Z')
  assert.equal(activityAt({}), null)
  let now = NOW
  const m = await authorized({ clock: () => now })
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  const before = (await m.coordinator.snapshot()).issues[0]
  assert.equal(typeof before.activityAt, 'string')
  const record = await m.coordinator.record('i1')
  assert.ok(record.stateChangedAt, '第一次见到状态时记录')
  assert.ok(record.issueUpdatedAt, '保存 Linear 的 updatedAt')
  // 完成后停止：一周内仍显示，超过一周不显示（记录保留）
  m.linear.setState('i1', 's-done')
  now += DAY
  await m.coordinator.runRound()
  const snap = await m.coordinator.snapshot()
  assert.equal(snap.hideDoneAfterMs, HIDE_DONE_AFTER_MS)
  const done = snap.issues[0]
  assert.equal(done.phase, 'stopped')
  assert.equal(visibleIssues(snap.issues, now).length, 1)
  assert.equal(visibleIssues(snap.issues, now + 8 * DAY).length, 0)
  assert.ok(await m.coordinator.record('i1'), 'Host 保留记录')
  // 状态变化记录时间
  assert.ok(Date.parse((await m.coordinator.record('i1')).stateChangedAt) >= NOW + DAY)
})

test('周报页面：发布时刻选项、设置校验与项目行状态（待发布 / 撰写中 / 已发布 / 无变动 / 失败）', () => {
  assert.deepEqual(WEEKDAY_VALUES, [1, 2, 3, 4, 5, 6, 7])
  assert.equal(weeklyProblem({ enabled: true, weekday: 5 }), null)
  assert.equal(weeklyProblem({ enabled: true, weekday: 0 }), 'weekly.badDay')
  assert.equal(weeklyProblem({ weekday: 5 }), 'weekly.bad')
  const next = '2026-11-20T10:00:00.000Z'
  assert.equal(weeklyRowView({ status: 'pending' }, next).detail.key, 'weekly.detail.next')
  assert.deepEqual([weeklyRowView({ status: 'skipped' }).labelKey, weeklyRowView({ status: 'skipped' }).tone], ['weekly.status.skipped', 'muted'])
  assert.equal(weeklyRowView({ status: 'skipped', gitReason: 'x' }).detail.reason, 'x')
  const existing = weeklyRowView({ status: 'skipped', skip: 'existing', existingUpdateUrl: 'https://linear.app/x/update' })
  assert.deepEqual([existing.labelKey, existing.tone, existing.detail], ['weekly.status.existing', 'muted', { key: 'weekly.detail.view', url: 'https://linear.app/x/update' }], '本周远端已有周报不是「无变动」')
  assert.equal(weeklyRowView({ status: 'skipped', skip: 'existing' }).detail, null)
  assert.equal(weeklyRowView({ status: 'skipped', skip: 'unchanged' }).labelKey, 'weekly.status.skipped')
  assert.equal(weeklyRowView({ status: 'published' }).tone, 'ok')
  assert.equal(weeklyRowView({ status: 'drafting' }).labelKey, 'weekly.status.drafting')
  const failed = weeklyRowView({ status: 'failed', reason: '读取失败', nextRetryAt: next })
  assert.deepEqual([failed.tone, failed.detail.key, failed.detail.reason], ['error', 'weekly.detail.retry', '读取失败'])
  assert.equal(weeklyRowView({ status: 'failed', reason: 'r' }).detail.key, 'weekly.detail.reason')
  assert.equal(weeklyRowView({ status: 'off' }).labelKey, 'weekly.status.off')
  assert.equal(weeklyRowView({}).labelKey, 'weekly.status.pending')
})
