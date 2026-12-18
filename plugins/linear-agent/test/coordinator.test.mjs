import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join } from 'node:path'
import { Coordinator } from '../lib/coordinator.js'
import { FileStateStore } from '../lib/store.js'
import { TokenManager } from '../lib/auth.js'
import { APP_USER, HUMAN, MockHost, MockLinear, OTHER_APP } from './mock-linear.mjs'
import { authorized, machine, memoryModels, quiet, tempDir } from './helpers.mjs'

test('新委托的 issue 开一个对话：标题含编号，带描述与评论，改为 In Progress 并以 dsh 留言，assignee 不变', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1', title: '修复登录', description: '登录页报错' })
  m.linear.addComment('i1', { body: '先看日志' })
  const summary = await m.coordinator.runRound()
  assert.equal(summary.started, 1)
  assert.equal(m.host.sessions.size, 1)
  const [session] = m.host.sessions.values()
  assert.match(session.title, /^A4A-1 · 修复登录/)
  assert.equal(session.cwd, '/tmp/workbench')
  assert.equal(session.messages.length, 1)
  assert.match(session.messages[0], /A4A-1：修复登录/)
  assert.match(session.messages[0], /https:\/\/linear\.app\/ai4e\/issue\/A4A-1/)
  assert.match(session.messages[0], /登录页报错/)
  assert.match(session.messages[0], /先看日志/)
  const issue = m.linear.issueView('i1')
  assert.equal(issue.stateId, 's-progress')
  assert.equal(issue.assigneeId, HUMAN.id)
  assert.equal(issue.delegateId, APP_USER.id)
  const own = m.linear.appComments('i1')
  assert.equal(own.length, 1)
  assert.match(own[0].body, /dsh 开始处理/)
})

test('连续多轮只有一个对话；新评论与描述修改送进原对话；dsh 自己的评论不回送', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1', description: 'v1' })
  await m.coordinator.runRound()
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 1)
  const session = m.host.sessions.get('sess-1')
  assert.equal(session.messages.length, 1)
  m.linear.addComment('i1', { body: '补充：需要支持暗色' })
  m.linear.setDescription('i1', 'v2 新描述')
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 1)
  assert.equal(session.messages.length, 2)
  assert.match(session.messages[1], /补充：需要支持暗色/)
  assert.match(session.messages[1], /v2 新描述/)
  await m.coordinator.runRound()
  assert.equal(session.messages.length, 2, '没有变化不重复投递')
})

test('DSH 重启后映射仍在：用同一状态文件的新协调器不重复开对话', async () => {
  const dir = await tempDir()
  const linear = new MockLinear()
  const host = new MockHost()
  const first = await authorized({ linear, host, store: new FileStateStore(join(dir, 'linear-agent')) })
  linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await first.coordinator.runRound()
  assert.equal(host.sessions.size, 1)
  // 「重启」：新的存储对象与协调器，凭据（vault）保留，不需要重新授权
  const auth = new TokenManager({ vault: first.vault, api: linear })
  const restarted = new Coordinator({ api: linear, auth, owner: first.owner, store: new FileStateStore(join(dir, 'linear-agent')), host, models: memoryModels(), logger: quiet, config: { projects: { workbench: '/tmp/workbench' } } })
  linear.addComment('i1', { body: '重启后的评论' })
  await restarted.runRound()
  assert.equal(host.sessions.size, 1)
  assert.match(host.sessions.get('sess-1').messages.at(-1), /重启后的评论/)
  assert.equal((await auth.status()).status, 'authorized')
})

test('assignee 是人但 delegate 不是 dsh 的 issue 不处理', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1', delegate: null })
  m.linear.addIssue({ id: 'i2', identifier: 'A4A-2', delegate: OTHER_APP })
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 0)
  assert.equal(m.linear.appComments('i1').length, 0)
  assert.equal(m.linear.issueView('i1').stateId, 's-todo')
})

test('没有配置工作目录的项目不处理并在页面提示；配置后下一轮开始处理', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1', projectId: 'p-other' })
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 0)
  const snap = await m.coordinator.snapshot()
  assert.equal(snap.issues[0].phase, 'waiting-project')
  assert.equal(snap.issues[0].projectKey, 'other')
  assert.equal(m.linear.appComments('i1').length, 0)
  // 多轮仍不处理：不认领（不留言、不读评论）、不改 Linear 状态、不开对话
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 0)
  assert.equal(m.linear.issueView('i1').stateId, 's-todo')
  for (const call of ['createComment', 'updateIssueState', 'comments']) assert.ok(!m.linear.appCalls().includes(call), call + ' 不应被调用')
  assert.equal((await m.coordinator.snapshot()).issues[0].phase, 'waiting-project')
  await m.coordinator.setProject('other', '/tmp/other')
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 1)
  assert.equal(m.host.sessions.get('sess-1').cwd, '/tmp/other')
})

test('没有 Linear 项目的 issue 不处理：不开对话、不认领、不改状态；设了项目（且有工作区）后下一轮开始', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1', projectId: null })
  await m.coordinator.runRound()
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 0)
  assert.equal(m.linear.issueView('i1').stateId, 's-todo')
  for (const call of ['createComment', 'updateIssueState', 'comments']) assert.ok(!m.linear.appCalls().includes(call), call + ' 不应被调用')
  const snap = await m.coordinator.snapshot()
  assert.equal(snap.issues[0].phase, 'no-project')
  m.linear.issues.get('i1').projectId = 'p-workbench'
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 1)
  assert.equal((await m.coordinator.snapshot()).issues[0].phase, 'active')
})

test('已有对话的 issue 项目工作目录被删除：暂停（不停止、不删对话），评论暂存；恢复后回到原对话', async () => {
  const m = await authorized({ config: { projects: {} } })
  await m.coordinator.setProject('p-workbench', '/tmp/workbench')
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 1)
  await m.coordinator.setProject('p-workbench', null)
  m.linear.addComment('i1', { body: '暂停期间的评论' })
  await m.coordinator.runRound()
  let issue = (await m.coordinator.snapshot()).issues[0]
  assert.deepEqual([issue.phase, issue.suspendedFor, issue.sessionId], ['paused', 'workspace', 'sess-1'])
  const session = m.host.sessions.get('sess-1')
  assert.equal(session.stopped, null, '不停止对话')
  assert.equal(session.messages.length, 1, '暂停期间不投递')
  await m.coordinator.runRound()
  assert.equal((await m.coordinator.snapshot()).issues[0].phase, 'paused')
  await m.coordinator.setProject('p-workbench', '/tmp/workbench')
  await m.coordinator.runRound()
  issue = (await m.coordinator.snapshot()).issues[0]
  assert.deepEqual([issue.phase, issue.suspendedFor], ['active', null])
  assert.equal(m.host.sessions.size, 1, '回到原对话，不重开')
  assert.match(session.messages.at(-1), /暂停期间的评论/)
})

test('已有对话的 issue 被移出项目：暂停；重新设回项目后回到原对话', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  m.linear.issues.get('i1').projectId = null
  await m.coordinator.runRound()
  let issue = (await m.coordinator.snapshot()).issues[0]
  assert.deepEqual([issue.phase, issue.suspendedFor], ['paused', 'project'])
  assert.equal(m.host.sessions.get('sess-1').stopped, null)
  m.linear.issues.get('i1').projectId = 'p-workbench'
  m.linear.addComment('i1', { body: '项目设回来了' })
  await m.coordinator.runRound()
  issue = (await m.coordinator.snapshot()).issues[0]
  assert.deepEqual([issue.phase, issue.suspendedFor], ['active', null])
  assert.equal(m.host.sessions.size, 1)
  assert.match(m.host.sessions.get('sess-1').messages.at(-1), /项目设回来了/)
})

test('Linear 不可达：记录错误，下一轮再试成功', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  m.linear.unreachable = true
  await m.coordinator.runRound()
  let state = await m.store.load()
  assert.equal(state.poll.lastError.code, 'unreachable')
  assert.equal(m.host.sessions.size, 0)
  assert.equal((await m.auth.status()).status, 'authorized', '不可达不算未授权')
  m.linear.unreachable = false
  await m.coordinator.runRound()
  state = await m.store.load()
  assert.equal(state.poll.lastError, null)
  assert.ok(state.poll.lastSuccessAt)
  assert.equal(m.host.sessions.size, 1)
})

test('限流同样留到下一轮', async () => {
  const m = await authorized()
  m.linear.rateLimited = true
  await m.coordinator.runRound()
  assert.equal((await m.store.load()).poll.lastError.code, 'rate-limited')
})

test('分页：委托 issue 与评论跨多页全部取到', async () => {
  const linear = new MockLinear({ pageSize: 3 })
  const m = await authorized({ linear })
  for (let i = 1; i <= 7; i++) linear.addIssue({ id: `i${i}`, identifier: `A4A-${i}` })
  for (let c = 1; c <= 8; c++) linear.addComment('i1', { body: `评论${c}` })
  const summary = await m.coordinator.runRound()
  assert.equal(summary.issues, 7)
  assert.equal(m.host.sessions.size, 7)
  const first = [...m.host.sessions.values()].find((s) => s.title.startsWith('A4A-1 '))
  for (let c = 1; c <= 8; c++) assert.match(first.messages[0], new RegExp(`评论${c}`))
})

test('delegate 不再是 dsh：对话停止、不再接收更新；重新委托后回到原对话', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  m.linear.setDelegate('i1', OTHER_APP)
  const summary = await m.coordinator.runRound()
  assert.equal(summary.stopped, 1)
  const session = m.host.sessions.get('sess-1')
  assert.match(session.stopped, /delegate 不再是 dsh/)
  m.linear.addComment('i1', { body: '停止后的评论' })
  await m.coordinator.runRound()
  assert.equal(session.messages.length, 1, '停止后不投递')
  await assert.rejects(m.coordinator.writeWorkpad('sess-1', 'x'), /已停止处理/)
  m.linear.setDelegate('i1', APP_USER)
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 1, '不重复开对话')
  assert.match(session.messages.at(-1), /重新委托/)
  assert.match(session.messages.at(-1), /停止后的评论/)
})

test('issue 被完成或取消时停止', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  m.linear.addIssue({ id: 'i2', identifier: 'A4A-2' })
  await m.coordinator.runRound()
  m.linear.setState('i1', 's-done')
  m.linear.setState('i2', 's-canceled')
  await m.coordinator.runRound()
  const snap = await m.coordinator.snapshot()
  const reasons = Object.fromEntries(snap.issues.map((i) => [i.identifier, [i.phase, i.stopReason]]))
  assert.deepEqual(reasons['A4A-1'], ['stopped', 'completed'])
  assert.deepEqual(reasons['A4A-2'], ['stopped', 'canceled'])
})

test('多台机器同时运行：同一个 issue 只由一台处理', async () => {
  const linear = new MockLinear()
  const a = await authorized({ linear })
  const b = await authorized({ linear })
  linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await Promise.all([a.coordinator.runRound(), b.coordinator.runRound()])
  assert.equal(a.host.sessions.size + b.host.sessions.size, 1)
  assert.equal(linear.appComments('i1').filter((c) => /dsh-claim:/.test(c.body)).length, 1, '落败方删除自己的认领留言')
  // 之后轮次也不会转手
  linear.addComment('i1', { body: '新评论' })
  await Promise.all([a.coordinator.runRound(), b.coordinator.runRound()])
  assert.equal(a.host.sessions.size + b.host.sessions.size, 1)
  const owner = a.host.sessions.size === 1 ? a : b
  const other = owner === a ? b : a
  assert.match([...owner.host.sessions.values()][0].messages.at(-1), /新评论/)
  assert.equal((await other.coordinator.snapshot()).issues[0].phase, 'claimed-elsewhere')
})

test('先后运行的第二台机器看到已有认领就不处理', async () => {
  const linear = new MockLinear()
  const a = await authorized({ linear })
  const b = await authorized({ linear })
  linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await a.coordinator.runRound()
  await b.coordinator.runRound()
  assert.equal(a.host.sessions.size, 1)
  assert.equal(b.host.sessions.size, 0)
  assert.equal(linear.appComments('i1').length, 1)
})

test('投递失败的消息留在队列，下一轮补送', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  m.host.failDeliveries = 1
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.get('sess-1').messages.length, 0)
  let snap = await m.coordinator.snapshot()
  assert.equal(snap.issues[0].pending, 1)
  assert.equal(snap.issues[0].error.code, 'not-persisted')
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.get('sess-1').messages.length, 1)
  snap = await m.coordinator.snapshot()
  assert.equal(snap.issues[0].pending, 0)
})

test('对话被删除：标记 session-lost，不自动重开', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  m.host.goneSessions.add('sess-1')
  m.linear.addComment('i1', { body: 'x' })
  await m.coordinator.runRound()
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 1)
  assert.equal((await m.coordinator.snapshot()).issues[0].phase, 'session-lost')
})

test('写回工具：Workpad 每个 issue 一条并就地更新；提示负责人；转评审不标 Done、不改 assignee', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  const first = await m.coordinator.writeWorkpad('sess-1', '进度：开始')
  const second = await m.coordinator.writeWorkpad('sess-1', '## Codex Workpad\n\n进度：提交 abc123，检查通过')
  assert.equal(first.commentId, second.commentId)
  const pads = m.linear.appComments('i1').filter((c) => c.body.startsWith('## Codex Workpad'))
  assert.equal(pads.length, 1)
  assert.match(pads[0].body, /abc123/)
  const asked = await m.coordinator.requestHuman('sess-1', '需要确认是否删除旧接口')
  assert.equal(asked.mentioned, HUMAN.displayName)
  assert.ok(m.linear.appComments('i1').some((c) => c.body.includes(HUMAN.url) && c.body.includes('需要确认是否删除旧接口')))
  // 不需要人处理、没有 PR：按默认状态流转直接完成（completedNoPr → Done）
  const review = await m.coordinator.submitReview('sess-1', '完成：提交 abc123')
  assert.equal(review.state, 'Done')
  assert.equal(review.event, 'completedNoPr')
  const issue = m.linear.issueView('i1')
  assert.equal(issue.stateId, 's-done')
  assert.equal((await m.coordinator.record('i1')).phase, 'stopped')
  assert.equal(issue.assigneeId, HUMAN.id)
  // 自己写的评论不回送进对话
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.get('sess-1').messages.length, 1)
})

test('Workpad 记录丢失时找回 issue 上已有的那一条，不新建第二条', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  await m.coordinator.writeWorkpad('sess-1', 'v1')
  await m.store.update((s) => {
    s.issues.i1.workpadCommentId = null
  })
  await m.coordinator.writeWorkpad('sess-1', 'v2')
  assert.equal(m.linear.appComments('i1').filter((c) => c.body.startsWith('## Codex Workpad')).length, 1)
})

test('没有交接状态时转评审报错，不会改成 Done', async () => {
  const m = await authorized({ config: { humanReviewStateName: 'Code Review' } })
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  await assert.rejects(m.coordinator.submitReview('sess-1', { result: 'done', needsHuman: true }), /「Code Review」在团队里找不到/)
  assert.equal(m.linear.issueView('i1').stateId, 's-progress')
})

test('写回工具只对本插件开的对话可用', async () => {
  const m = await authorized()
  await assert.rejects(m.coordinator.writeWorkpad('sess-x', 'x'), /没有对应的 Linear issue/)
})

test('自动提示负责人：同一 issue 间隔内只提示一次', async () => {
  let now = Date.parse('2026-11-17T00:00:00Z')
  const m = await authorized({ clock: () => now })
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  await m.coordinator.requestHuman('sess-1', '问题 1', { automatic: true })
  const again = await m.coordinator.requestHuman('sess-1', '问题 2', { automatic: true })
  assert.equal(again.skipped, true)
  now += 11 * 60 * 1000
  const later = await m.coordinator.requestHuman('sess-1', '问题 3', { automatic: true })
  assert.ok(later.commentId)
})

test('已在进行中的 issue 不改状态', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1', stateId: 's-review' })
  await m.coordinator.runRound()
  assert.equal(m.linear.issueView('i1').stateId, 's-review')
})

test('未填写凭据时不访问 Linear', async () => {
  const m = await machine()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  const summary = await m.coordinator.runRound()
  assert.equal(summary.skipped, 'unconfigured')
  assert.deepEqual(m.linear.calls, [])
})
