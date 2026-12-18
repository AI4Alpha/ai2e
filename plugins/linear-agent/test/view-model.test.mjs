import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { addBranches, authView, changeView, freshness, missingAlert, baseName, shortPath, delayedFlag, filterOptions, formatDateTime, formatTime, isOthers, mergeProblem, missingProjects, missingWorkspaces, moveActive, needsSetup, normalizeTab, placePopover, projectReady, remainingParts, remainingSeconds, resolveTab, ownerView, pollView, projectOptions, projectRows, stateGroups, typeahead, validBranch, visibleTabs, workflowDraft, workspaceOptions, taskBlocker, taskAlert, modelRows, relativeTime, sortIssues, workView } from '../lib/view-model.js'
import { buildClient } from '../build.mjs'

test('应用凭据行：各状态的表单、语气、重试与自动续期时间（到期前 3 天）', () => {
  assert.deepEqual([authView({ status: 'unconfigured' }).showForm, authView({ status: 'unconfigured' }).tone], [true, 'muted'])
  const lost = authView({ status: 'unauthorized', reason: 'x', clientIdTail: '1234' })
  assert.equal(lost.showForm, true)
  assert.equal(lost.canResume, true)
  assert.equal(lost.tone, 'error')
  const ok = authView({ status: 'authorized', appUser: { displayName: 'dsh' }, expiresAt: Date.parse('2026-12-18T00:45:00Z') })
  assert.equal(ok.showForm, false)
  assert.equal(ok.appName, 'dsh')
  assert.equal(ok.renewAt, '2026-12-15T00:45:00.000Z')
  assert.equal(authView(null).status, 'unknown')
  assert.equal(authView({ status: 'authorized' }).renewAt, null)
})

test('本人账号行', () => {
  assert.equal(ownerView(null).showForm, true)
  const ok = ownerView({ status: 'configured', user: { displayName: 'qqq-ppp', email: 'q@x' } })
  assert.deepEqual([ok.showForm, ok.name, ok.email, ok.tone], [false, 'qqq-ppp', 'q@x', 'ok'])
  const bad = ownerView({ status: 'invalid', user: { displayName: 'q' }, reason: '已撤销' })
  assert.deepEqual([bad.showForm, bad.tone, bad.reason], [true, 'error', '已撤销'])
})

test('「处理」列：插件 phase 与对话状态组合', () => {
  const k = (issue) => workView(issue).kind
  assert.equal(k({ phase: 'active', session: 'running' }), 'running')
  assert.equal(k({ phase: 'active', session: 'idle' }), 'waiting')
  assert.equal(k({ phase: 'active', session: 'needs-human' }), 'needs-human')
  assert.equal(k({ phase: 'active', session: 'idle', escalated: true }), 'needs-human')
  assert.equal(workView({ phase: 'active', session: 'running', pending: 2 }).detail.n, 2)
  assert.equal(workView({ phase: 'active', session: 'idle', continuations: 1 }).detail.key, 'work.continued')
  assert.equal(k({ phase: 'review' }), 'paused', '旧的 In Review 记录按暂停显示')
  assert.equal(workView({ phase: 'review', held: 3 }).detail.n, 3)
  assert.equal(k({ phase: 'human' }), 'human-review')
  assert.equal(workView({ phase: 'human', escalated: true }).detail.key, 'work.escalated')
  assert.equal(k({ phase: 'auto' }), 'auto-review')
  assert.deepEqual(workView({ phase: 'auto', pullRequest: { number: 42, verdict: 'checks-failed' } }).detail, { key: 'work.pr.checks-failed', n: 42 })
  assert.equal(workView({ phase: 'auto', pullRequest: { number: 7, verdict: 'weird' } }).detail.key, 'work.pr.unknown')
  assert.deepEqual(workView({ phase: 'auto', delivery: { commits: 2, branch: 'develop', verdict: 'not-pushed' } }).detail, { key: 'work.delivery.not-pushed', n: 2, name: 'develop' })
  assert.equal(workView({ phase: 'auto', delivery: { commits: 1, branch: 'develop', verdict: 'weird' } }).detail.key, 'work.delivery.pending')
  assert.deepEqual(workView({ phase: 'auto', delivery: { commits: 0, branch: null, verdict: 'pending' } }).detail, { key: 'work.delivery.none' })
  assert.equal(k({ phase: 'paused' }), 'paused')
  assert.equal(k({ phase: 'blocked', blockedBy: ['A4A-9'] }), 'blocked')
  assert.equal(workView({ phase: 'blocked', blockedBy: ['A4A-9', 'A4A-8'] }).detail.name, 'A4A-9, A4A-8')
  assert.equal(k({ phase: 'excluded' }), 'symphony')
  assert.equal(k({ phase: 'waiting-project' }), 'needs-dir')
  assert.equal(workView({ phase: 'waiting-project' }).tone, 'warn')
  assert.equal(k({ phase: 'waiting-project', projectReady: true }), 'next-round', '已选好工作区、等下一轮')
  assert.deepEqual([k({ phase: 'no-project' }), workView({ phase: 'no-project' }).tone], ['no-project', 'warn'])
  assert.deepEqual(workView({ phase: 'paused', suspendedFor: 'workspace', held: 2 }).detail, { key: 'work.suspended.workspace' })
  assert.equal(workView({ phase: 'paused', suspendedFor: 'project' }).tone, 'warn')
  assert.equal(k({ phase: 'claimed-elsewhere' }), 'elsewhere')
  assert.equal(k({ phase: 'session-lost' }), 'lost')
  assert.equal(workView({ phase: 'stopped', stopReason: 'reassigned' }).detail.key, 'stop.reassigned')
  assert.equal(k({ phase: 'not-mine', assignee: 'colleague' }), 'others')
  assert.equal(k({ phase: 'not-mine', assignee: null }), 'unassigned')
  assert.equal(isOthers({ phase: 'not-mine' }), true)
  assert.equal(isOthers({ phase: 'excluded', sessionId: 's' }), false)
})

test('issue 排序：需要关注的在前，他人负责的在最后；没有变动时间时按处理类别', () => {
  const issues = [
    { identifier: 'A4A-10', phase: 'stopped' },
    { identifier: 'A4A-9', phase: 'active', session: 'idle' },
    { identifier: 'A4A-2', phase: 'not-mine', assignee: 'x' },
    { identifier: 'A4A-3', phase: 'auto' },
    { identifier: 'A4A-11', phase: 'active', session: 'running' },
    { identifier: 'A4A-4', phase: 'human' },
  ]
  assert.deepEqual(sortIssues(issues).map((i) => i.identifier), ['A4A-4', 'A4A-11', 'A4A-9', 'A4A-3', 'A4A-10', 'A4A-2'])
  assert.deepEqual(sortIssues(undefined), [])
})

test('项目目录表：按 Linear 项目 id 保存、显示名称；等待项按 id 或名称归并；已配置路径不在工作区里标为未打开', () => {
  const projects = [{ key: 'p-1', name: 'Workbench', projectId: 'p-1', cwd: '/w', fromConfig: false }, { key: 'legacy', name: 'legacy', cwd: '/gone', fromConfig: true }]
  const issues = [
    { identifier: 'A4A-1', phase: 'waiting-project', projectId: 'p-2', projectKey: 'Other', projectName: 'Other' },
    { identifier: 'A4A-2', phase: 'waiting-project', projectId: 'p-2', projectKey: 'Other', projectName: 'Other' },
    { identifier: 'A4A-3', phase: 'active', projectId: 'p-1', projectName: 'Workbench' },
  ]
  const workspaces = [{ path: '/w', title: 'workbench' }]
  const rows = projectRows(projects, issues, workspaces)
  assert.deepEqual(rows.map((r) => [r.key, r.name, r.open, r.workspace, r.waiting]), [
    ['p-1', 'Workbench', true, 'workbench', []],
    ['legacy', 'legacy', false, null, []],
    ['p-2', 'Other', null, null, ['A4A-1', 'A4A-2']],
  ])
  assert.equal(projectRows(projects, [], null)[0].open, null, '拿不到工作区列表时不判断')
  assert.deepEqual(projectRows(undefined, undefined), [])
  const catalog = [{ id: 'p-2', name: 'Other' }, { id: 'p-1', name: 'Workbench' }, { id: 'p-3', name: 'Alpha' }]
  assert.deepEqual(projectOptions(catalog, projects).map((p) => p.id), ['p-3', 'p-2'])
  assert.deepEqual(projectOptions(catalog, projects, 'p-1').map((p) => p.id), ['p-3', 'p-2', 'p-1'])
  assert.deepEqual(workspaceOptions(workspaces, '/gone'), [{ path: '/w', title: 'workbench', missing: false }, { path: '/gone', title: null, missing: true }])
})

test('任务页阻塞提示：未配置与失效都导向原生设置', () => {
  assert.equal(taskBlocker(null), null)
  assert.deepEqual(taskBlocker({ auth: { status: 'unauthorized' }, owner: { status: 'configured' } }), { key: 'block.auth', tab: 'settings' })
  assert.equal(taskBlocker({ auth: { status: 'authorized' }, owner: { status: 'invalid' } }).key, 'block.ownerInvalid')
  assert.equal(taskBlocker({ auth: { status: 'authorized' }, owner: { status: 'configured' }, projects: [] }), null, '没有项目目录不再整块阻塞，由缺少工作区提示负责')
})

test('任务页阻塞提示：处理 Issue 的模型没选时提示去设置；授权与账号问题优先；weekly 没选不阻塞', () => {
  const ok = { auth: { status: 'authorized' }, owner: { status: 'configured' } }
  assert.deepEqual(taskBlocker({ ...ok, models: { issue: null, weekly: null, missing: ['issue'], catalog: { ok: true } } }), { key: 'block.models', tab: 'settings' })
  assert.equal(taskBlocker({ ...ok, models: { issue: { provider: 'p', model: 'm' }, weekly: null, missing: [], catalog: { ok: true } } }), null)
  assert.equal(taskBlocker({ ...ok, models: null }), null, '旧版 Host 没有模型摘要：不阻塞')
  assert.equal(taskBlocker({ auth: { status: 'unauthorized' }, owner: { status: 'configured' }, models: { missing: ['issue'] } }).key, 'block.auth')
  assert.equal(taskBlocker({ auth: { status: 'authorized' }, owner: { status: 'invalid' }, models: { missing: ['issue'] } }).key, 'block.ownerInvalid')
  assert.equal(taskAlert({ ...ok, projects: [{ id: 'p1', cwd: '/w' }], issues: [], models: { missing: ['issue'] } }), 'blocker')
})

test('设置页「模型」两行：issue 必选；weekly 可选，没选时沿用 issue', () => {
  const route = { provider: 'p', model: 'm', reasoningEffort: 'high' }
  assert.deepEqual(modelRows(null), [{ slot: 'issue', route: null, required: true, inherits: false }, { slot: 'weekly', route: null, required: false, inherits: false }])
  assert.deepEqual(modelRows({ issue: route, weekly: null }).map((r) => [r.slot, r.inherits]), [['issue', false], ['weekly', true]])
  assert.deepEqual(modelRows({ issue: route, weekly: { provider: 'q', model: 'n' } })[1], { slot: 'weekly', route: { provider: 'q', model: 'n' }, required: false, inherits: false })
})

test('任务页投影保持单一；历史 tab 键仍可规范化', () => {
  assert.deepEqual(visibleTabs(null), [])
  assert.deepEqual(visibleTabs({ auth: { status: 'unconfigured' }, owner: { status: 'configured' } }), ['tasks'])
  assert.deepEqual(visibleTabs({ auth: { status: 'authorized' }, owner: { status: 'unconfigured' } }), ['tasks'])
  assert.deepEqual(visibleTabs({ auth: { status: 'authorized' } }), ['tasks'], '没有 owner 字段也保留任务页')
  assert.deepEqual(visibleTabs({ auth: { status: 'unauthorized' }, owner: { status: 'invalid' } }), ['tasks'])
  assert.deepEqual(visibleTabs({ auth: { status: 'authorized' }, owner: { status: 'configured' } }), ['tasks'])
  assert.equal(needsSetup(null), false)
  assert.equal(resolveTab('tasks', ['tasks']), 'tasks')
  // 旧版本存的标签键 connections 按 settings 处理
  assert.equal(resolveTab('connections', ['tasks']), 'tasks')
  assert.equal(resolveTab('connections', []), 'settings')
  assert.equal(normalizeTab('connections'), 'settings')
  assert.equal(normalizeTab('workflow'), 'workflow')
  assert.equal(resolveTab('workflow', ['tasks']), 'tasks')
  assert.equal(resolveTab('tasks', []), 'tasks')
})

test('缺少项目与缺少工作区：按项目归并、计数降序；已选好工作区的标为 ready；暂停中的也计入', () => {
  const projects = [{ key: 'p-1', name: 'Workbench', projectId: 'p-1', cwd: '/w' }, { key: 'p-3', name: 'Ready', projectId: 'p-3', cwd: '/r' }]
  const issues = [
    { identifier: 'A4A-1', phase: 'waiting-project', projectId: 'p-2', projectName: 'Other' },
    { identifier: 'A4A-2', phase: 'paused', suspendedFor: 'workspace', projectId: 'p-2', projectName: 'Other' },
    { identifier: 'A4A-3', phase: 'waiting-project', projectId: 'p-4', projectName: 'Solo' },
    { identifier: 'A4A-4', phase: 'waiting-project', projectId: 'p-3', projectName: 'Ready' },
    { identifier: 'A4A-5', phase: 'no-project' },
    { identifier: 'A4A-6', phase: 'paused', suspendedFor: 'project' },
    { identifier: 'A4A-7', phase: 'active', projectId: 'p-1' },
  ]
  const rows = missingWorkspaces(projects, issues, [{ path: '/r', title: 'ready-ws' }])
  assert.deepEqual(rows.map((r) => [r.name, r.count, r.ids, r.ready]), [['Other', 2, ['A4A-1', 'A4A-2'], false], ['Solo', 1, ['A4A-3'], false], ['Ready', 1, ['A4A-4'], true]])
  assert.equal(rows[2].workspace, 'ready-ws')
  assert.deepEqual(missingProjects(issues), ['A4A-5', 'A4A-6'])
  assert.deepEqual(missingWorkspaces([], []), [])
  assert.equal(projectReady(issues[3], projects), true)
  assert.equal(projectReady(issues[0], projects), false)
  assert.equal(projectReady({ projectName: 'workbench' }, [{ key: 'workbench', cwd: '/w' }]), true, '旧的按名称保存也算')
  assert.equal(projectReady(null, projects), false)
  assert.equal(baseName('/Users/me/Project/workbench/'), 'workbench')
  assert.equal(shortPath('/a/b'), '/a/b')
  assert.equal(shortPath('/Users/shenzuoqiao/Documents/deepseek-harness/default-workspace', 32), '…/deepseek-harness/default-workspace'.length <= 32 ? '…/deepseek-harness/default-workspace' : '…/default-workspace')
})

test('目标分支 tag 输入：拆分、去重、与 Host 一致的校验；开启自动合并至少一个', () => {
  assert.equal(validBranch('develop'), true)
  assert.equal(validBranch('release/1.2'), true)
  for (const bad of ['-x', 'a..b', 'a b', '', 'feat:x', '/x']) assert.equal(validBranch(bad), false, bad)
  assert.deepEqual(addBranches(['develop'], 'main, develop  release/1.x，a..b'), { list: ['develop', 'main', 'release/1.x'], added: ['main', 'release/1.x'], duplicates: ['develop'], invalid: ['a..b'] })
  assert.deepEqual(addBranches(undefined, '  '), { list: [], added: [], duplicates: [], invalid: [] })
  assert.equal(mergeProblem({ autoMerge: true, branches: [] }), 'merge.needBranch')
  assert.equal(mergeProblem({ autoMerge: false, branches: [] }), null, '关闭时可以为空')
  assert.equal(mergeProblem({ autoMerge: true, branches: ['a..b'] }), 'merge.badBranch')
  assert.equal(mergeProblem({ autoMerge: true, branches: ['develop'] }), null)
})

test('选择器：搜索名称与路径、键盘移动跳过禁用项、首字母跳转', () => {
  const opts = [{ label: 'workbench', sub: '/Users/me/Project/workbench' }, { label: 'polygraph', sub: '/Users/me/Project/polygraph', disabled: true }, { label: 'analysis', sub: '/Users/me/Project/analysis' }, { label: 'Alpha', sub: '/x' }]
  assert.deepEqual(filterOptions(opts, 'PROJECT/ana').map((o) => o.label), ['analysis'])
  assert.equal(filterOptions(opts, '').length, 4)
  assert.equal(moveActive(opts, 0, 'ArrowDown'), 2, '跳过禁用项')
  assert.equal(moveActive(opts, 3, 'ArrowDown'), 3, '到底不循环')
  assert.equal(moveActive(opts, 2, 'ArrowUp'), 0)
  assert.equal(moveActive(opts, -1, 'ArrowDown'), 0)
  assert.equal(moveActive(opts, -1, 'End'), 3)
  assert.equal(moveActive([{ disabled: true }], 0, 'Home'), -1)
  assert.equal(typeahead(opts, 0, 'a'), 2)
  assert.equal(typeahead(opts, 2, 'a'), 3)
  assert.equal(typeahead(opts, 3, 'a'), 2, '循环')
  assert.equal(typeahead(opts, 0, 'p'), 0, '禁用项不跳')
})

test('弹层定位：不超出可视区，下方放不下时翻到上方，宽度夹在触发器与可用宽度之间', () => {
  const bounds = { top: 0, left: 0, right: 640, bottom: 480 }
  const below = placePopover({ top: 100, bottom: 128, left: 20, right: 220 }, bounds, { contentHeight: 200 })
  assert.deepEqual(below, { top: 132, left: 20, width: 240, maxHeight: 320, side: 'bottom' })
  const flipped = placePopover({ top: 420, bottom: 448, left: 500, right: 620 }, bounds, { contentHeight: 300 })
  assert.equal(flipped.side, 'top')
  assert.equal(flipped.left, 620 - 240, '靠右：右缘对齐触发器，不超出右边 8px')
  assert.ok(flipped.top >= 8 && flipped.top + Math.min(300, flipped.maxHeight) <= 416)
  const narrow = placePopover({ top: 10, bottom: 38, left: 0, right: 300 }, { top: 0, left: 0, right: 200, bottom: 600 }, { minWidth: 360 })
  assert.deepEqual([narrow.width, narrow.left], [184, 8], '可用宽度不足时收窄')
  const wide = placePopover({ top: 10, bottom: 38, left: 0, right: 900 }, { top: 0, left: 0, right: 1200, bottom: 600 }, { maxWidth: 480 })
  assert.equal(wide.width, 900, '触发器比 maxWidth 宽时，菜单不比触发器窄')
  const capped = placePopover({ top: 10, bottom: 38, left: 0, right: 100 }, { top: 0, left: 0, right: 1200, bottom: 600 }, { minWidth: 240, maxWidth: 200 })
  assert.equal(capped.width, 200, '窄触发器仍受 maxWidth 限制')
  const rightAligned = placePopover({ top: 10, bottom: 38, left: 1000, right: 1100 }, { top: 0, left: 0, right: 1200, bottom: 600 }, { minWidth: 360 })
  assert.equal(rightAligned.left, 1100 - 360, '靠右的触发器：弹层右缘对齐触发器')
})

test('状态流转草稿与下拉分组', () => {
  const team = { transitions: { start: { id: 's1', status: 'ok' }, needsHuman: { id: 's9', name: 'Human Review', status: 'missing' } }, activeStates: [{ id: 's1', status: 'ok' }, { id: null, name: 'Rework', status: 'unresolved' }], pausedStates: [], terminalStates: [{ id: 'd', status: 'ok' }] }
  assert.deepEqual(workflowDraft(team), { transitions: { start: 's1', needsHuman: null }, activeStates: ['s1'], pausedStates: [], terminalStates: ['d'] })
  const groups = stateGroups([{ id: 'a', type: 'started', position: 2 }, { id: 'b', type: 'backlog', position: 0 }, { id: 'c', type: 'started', position: 1 }, { id: 'd', type: 'canceled', position: 3 }])
  assert.deepEqual(groups.map((g) => [g.group, g.states.map((s) => s.id)]), [['unstarted', ['b']], ['started', ['c', 'a']], ['canceled', ['d']]])
})

test('时间文本：10 秒内刚刚/即将，1 分钟内按秒', () => {
  const now = Date.parse('2026-11-17T12:00:00Z')
  assert.deepEqual(relativeTime('2026-11-17T11:55:00Z', now), { key: 'time.minutesAgo', n: 5 })
  assert.deepEqual(relativeTime('2026-11-17T12:00:05Z', now), { key: 'time.soon', n: 0 })
  assert.deepEqual(relativeTime('2026-11-17T12:00:24Z', now), { key: 'time.inSeconds', n: 24 })
  assert.deepEqual(relativeTime('2026-11-17T11:59:40Z', now), { key: 'time.secondsAgo', n: 20 })
  assert.deepEqual(relativeTime('2026-11-17T15:00:00Z', now), { key: 'time.inHours', n: 3 })
  assert.equal(relativeTime('bad', now), null)
  assert.equal(formatTime('bad'), null)
  assert.match(formatTime('2026-11-17T12:00:00Z'), /^\d\d-\d\d \d\d:\d\d$/)
})

test('获取状态：结束后回到空闲；陈旧的 running 不当作获取中；模式与按钮可用性', () => {
  const now = Date.parse('2026-11-17T16:47:00Z')
  const base = { enabled: true, auth: { status: 'authorized' }, owner: { status: 'configured' }, nextAt: '2026-11-17T16:47:20Z' }
  // 缺陷：Host 已结束这一轮（lastFinishedAt 晚于 runningSince）但快照仍带 running
  const stale = pollView({ ...base, poll: { running: true, runningSince: '2026-11-17T16:45:16Z', lastFinishedAt: '2026-11-17T16:45:17Z', lastSuccessAt: '2026-11-17T16:45:17Z' } }, now)
  assert.equal(stale.running, false)
  assert.deepEqual(stale.next, { key: 'time.inSeconds', n: 20 })
  assert.deepEqual(stale.lastSuccess, { key: 'time.minutesAgo', n: 2 })
  const live = pollView({ ...base, nextAt: null, poll: { running: true, runningSince: '2026-11-17T16:46:59Z', lastFinishedAt: '2026-11-17T16:46:30Z' } }, now)
  assert.equal(live.running, true)
  assert.deepEqual(live.next, { key: 'time.soon', n: 0 }, '获取中时「下次」显示即将，不留空')
  assert.equal(stale.canRefresh, true)
  assert.equal(pollView({ ...base, owner: { status: 'unconfigured' }, poll: {} }, now).mode, 'no-owner')
  assert.equal(pollView({ ...base, owner: { status: 'unconfigured' }, poll: {} }, now).canRefresh, false)
  assert.equal(pollView({ ...base, auth: { status: 'unauthorized' }, poll: {} }, now).mode, 'unauthorized')
  assert.equal(pollView({ ...base, enabled: false, poll: {} }, now).mode, 'disabled')
  const limited = pollView({ ...base, poll: { backoff: { reason: 'rate-limited', until: '2026-11-17T17:00:00Z' }, lastError: { code: 'rate-limited', message: 'x' } } }, now)
  assert.equal(limited.mode, 'backoff')
  assert.equal(limited.canRefresh, false)
  assert.equal(limited.error, null, '限流在状态里说明，不再重复报错')
  assert.match(limited.backoff.until, /^\d\d:\d\d$/)
  const expired = pollView({ ...base, poll: { backoff: { reason: 'rate-low', until: '2026-11-17T16:00:00Z' } } }, now)
  assert.equal(expired.mode, 'normal')
  const p = pollView({ ...base, poll: { lastError: { code: 'unreachable', message: 'x' }, lastSummary: { truncated: true } } }, now)
  assert.equal(p.error.code, 'unreachable')
  assert.equal(p.truncated, true)
})

test('页头固定格式：本地 YYYY-MM-DD HH:mm:ss、剩余秒数递减、获取中或已过为 0、超过 60 秒按分秒', () => {
  const d = new Date(2026, 10, 18, 1, 5, 9)
  assert.equal(formatDateTime(d.toISOString()), '2026-11-18 01:05:09')
  assert.equal(formatDateTime(null), null)
  assert.equal(formatDateTime('bad'), null)
  const now = Date.parse('2026-11-17T16:47:00Z')
  assert.equal(remainingSeconds('2026-11-17T16:47:23.400Z', now, false), 24)
  assert.equal(remainingSeconds('2026-11-17T16:47:23.400Z', now + 1000, false), 23, '每秒递减')
  assert.equal(remainingSeconds('2026-11-17T16:46:00Z', now, false), 0, '已过为 0，直到新结果返回')
  assert.equal(remainingSeconds('2026-11-17T16:47:23Z', now, true), 0, '获取中为 0')
  assert.equal(remainingSeconds(null, now, false), 0)
  assert.deepEqual(remainingParts(24), { key: 'time.remainS', m: 0, s: 24 })
  assert.deepEqual(remainingParts(59), { key: 'time.remainS', m: 0, s: 59 })
  assert.deepEqual(remainingParts(60), { key: 'time.remainMS', m: 1, s: 0 })
  assert.deepEqual(remainingParts(125), { key: 'time.remainMS', m: 2, s: 5 })
  const p = pollView({ enabled: true, auth: { status: 'authorized' }, owner: { status: 'configured' }, nextAt: '2026-11-17T16:47:20Z', poll: { lastSuccessAt: d.toISOString() } }, now)
  assert.equal(p.lastUpdated, '2026-11-18 01:05:09')
  assert.deepEqual(p.remaining, { key: 'time.remainS', m: 0, s: 20 })
  assert.equal(pollView({ enabled: true, poll: {} }, now).lastUpdated, null)
})

test('加载反馈：300ms 内结束不显示，显示后至少保留 600ms', () => {
  assert.deepEqual(delayedFlag({ active: true, since: 0, shownAt: null }, 100), { visible: false, nextCheckMs: 200 })
  assert.deepEqual(delayedFlag({ active: true, since: 0, shownAt: null }, 300), { visible: true, nextCheckMs: null })
  assert.deepEqual(delayedFlag({ active: false, since: null, shownAt: 300 }, 500), { visible: true, nextCheckMs: 400 })
  assert.deepEqual(delayedFlag({ active: false, since: null, shownAt: 300 }, 900), { visible: false, nextCheckMs: null })
  assert.deepEqual(delayedFlag({ active: false, since: null, shownAt: null }, 0), { visible: false, nextCheckMs: null })
})

test('client.js 与源码同步（改了 src 或 view-model 要重新 npm run build）', () => {
  const built = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.equal(built, buildClient())
  assert.doesNotMatch(built, /^\s*(import|export)\s/m)
})

test('任务页告警：授权问题优先，其次缺项目或缺工作区，最后才是没有项目目录；同一时刻只有一种', () => {
  const ok = { auth: { status: 'authorized' }, owner: { status: 'configured' } }
  const waiting = [{ identifier: 'A4A-1', phase: 'waiting-project', projectId: 'p1' }]
  assert.equal(taskAlert(null), null)
  assert.equal(taskAlert({ ...ok, projects: [{ id: 'p1', cwd: '/w' }], issues: [] }), null)
  assert.equal(taskAlert({ ...ok, projects: [], issues: [] }), 'projects')
  assert.equal(taskAlert({ ...ok, projects: [], issues: waiting }), 'missing')
  assert.equal(taskAlert({ ...ok, projects: [{ id: 'p1', cwd: '/w' }], issues: [{ identifier: 'A4A-2', phase: 'no-project' }] }), 'missing')
  assert.equal(taskAlert({ auth: { status: 'unauthorized' }, owner: { status: 'configured' }, projects: [], issues: waiting }), 'blocker')
  assert.equal(taskAlert({ auth: { status: 'authorized' }, owner: { status: 'invalid' }, projects: [], issues: [] }), 'blocker')
})

test('缺项告警：只描述第一个仍需处理的项目并给一个修复目标；缺 Linear 项目只给文字；全部选好后是提示', () => {
  const issue = (n, extra) => ({ issueId: 'i' + n, identifier: 'A4A-' + n, ...extra })
  assert.equal(missingAlert([], [], null), null)
  assert.equal(missingAlert([{ key: 'p1', name: 'P1', cwd: '/w' }], [issue(1, { phase: 'active' })]), null)
  const issues = [
    issue(1, { phase: 'waiting-project', projectId: 'a', projectName: 'Alpha' }),
    issue(2, { phase: 'waiting-project', projectId: 'a', projectName: 'Alpha' }),
    issue(3, { phase: 'waiting-project', projectId: 'a', projectName: 'Alpha' }),
    issue(4, { phase: 'waiting-project', projectId: 'a', projectName: 'Alpha' }),
    issue(5, { phase: 'waiting-project', projectId: 'b', projectName: 'Beta' }),
    issue(6, { phase: 'no-project' }),
    issue(7, { phase: 'paused', suspendedFor: 'project' }),
  ]
  const alert = missingAlert([], issues)
  assert.equal(alert.ready, false)
  assert.equal(alert.blocked, 7)
  assert.deepEqual(alert.workspace, { key: 'a', name: 'Alpha', count: 4, ids: ['A4A-1', 'A4A-2', 'A4A-3'], total: 4, moreProjects: 1 })
  assert.deepEqual(alert.noProject, { ids: ['A4A-6', 'A4A-7'], total: 2 })
  // 只有缺 Linear 项目：没有工作区修复目标
  const only = missingAlert([], [issue(6, { phase: 'no-project' })])
  assert.equal(only.workspace, null)
  assert.equal(only.blocked, 1)
  // 工作区都已选好、等下一轮：提示性，没有修复目标
  const ready = missingAlert([{ key: 'a', projectId: 'a', name: 'Alpha', cwd: '/w' }], issues.slice(0, 2))
  assert.deepEqual([ready.ready, ready.blocked, ready.workspace, ready.noProject], [true, 0, null, null])
  // 已选好的项目排在后面：第一个目标是仍缺工作区的项目
  const mixed = missingAlert([{ key: 'a', projectId: 'a', name: 'Alpha', cwd: '/w' }], issues.slice(0, 5))
  assert.equal(mixed.workspace.key, 'b')
  assert.equal(mixed.workspace.moreProjects, 0)
})

test('最近变化与数据时效：activityAt 优先、退回最近送达；出错或退避时列表标为旧数据', () => {
  assert.deepEqual(changeView({ activityAt: 'a', lastDeliveredAt: 'b' }), { at: 'a', deliveredAt: 'b' })
  assert.deepEqual(changeView({ lastDeliveredAt: 'b' }), { at: 'b', deliveredAt: 'b' })
  assert.deepEqual(changeView({}), { at: null, deliveredAt: null })
  assert.deepEqual(changeView(null), { at: null, deliveredAt: null })
  const now = Date.parse('2026-11-20T10:00:00Z')
  const ok = pollView({ auth: { status: 'authorized' }, owner: { status: 'configured' }, poll: { lastSuccessAt: '2026-11-20T09:59:00Z' } }, now)
  assert.deepEqual(freshness(ok, false), { time: ok.lastUpdated, stale: false })
  assert.equal(freshness(ok, true).stale, true, '失败时显示旧数据')
  const limited = pollView({ auth: { status: 'authorized' }, owner: { status: 'configured' }, poll: { lastSuccessAt: '2026-11-20T09:59:00Z', backoff: { reason: 'rate-limited', until: '2026-11-20T10:30:00Z' } } }, now)
  assert.equal(freshness(limited, false).stale, true, '限流退避期间也是旧数据')
  assert.equal(limited.canRefresh, false, '刷新不绕过限流退避')
  const never = pollView({ auth: { status: 'authorized' }, owner: { status: 'configured' }, poll: {} }, now)
  assert.deepEqual(freshness(never, true), { time: null, stale: false })
})
