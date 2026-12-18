import assert from 'node:assert/strict'
import { test } from 'node:test'
import { OwnerIdentity } from '../lib/owner.js'
import { createMemoryVault } from '../lib/vault.js'
import { CONTINUE_IDLE_MS } from '../lib/coordinator.js'
import { createRouteHandler } from '../lib/routes.js'
import { resolveConfig } from '../lib/config.js'
import { Poller, lowQuota, planNext } from '../lib/poller.js'
import { stateClass } from '../lib/sync.js'
import { APP_USER, COLLEAGUE, HUMAN, HUMAN_KEY, MockLinear } from './mock-linear.mjs'
import { authorized, ownerRecord } from './helpers.mjs'

function fakeClock(start = Date.parse('2026-11-18T01:00:00Z')) {
  let now = start
  return { clock: () => now, advance: (ms) => { now += ms } }
}

// ---------------------------------------------------------------- 本机负责人

test('个人 API key：先确认身份再保存；状态不含 key；错误 key 不保存；可删除', async () => {
  const linear = new MockLinear()
  const vault = createMemoryVault()
  const owner = new OwnerIdentity({ vault, api: linear })
  assert.equal((await owner.status()).status, 'unconfigured')
  const bad = await owner.configure('lin_api_wrong')
  assert.equal(bad.ok, false)
  assert.match(bad.error.message, /个人 API key 不被接受/)
  assert.equal(vault.peek(), undefined)
  const ok = await owner.configure(` ${HUMAN_KEY} `)
  assert.equal(ok.ok, true)
  const status = await owner.status()
  assert.equal(status.status, 'configured')
  assert.equal(status.user.id, HUMAN.id)
  assert.equal(status.user.email, 'qqq@example.com')
  assert.doesNotMatch(JSON.stringify(status), /lin_api_/)
  assert.equal(vault.peek().apiKey, HUMAN_KEY)
  await owner.clear()
  assert.equal((await owner.status()).status, 'unconfigured')
})

test('个人 key 确认时 Linear 不可达：不保存并给出原因', async () => {
  const linear = new MockLinear()
  linear.unreachable = true
  const owner = new OwnerIdentity({ vault: createMemoryVault(), api: linear })
  const result = await owner.configure(HUMAN_KEY)
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'unreachable')
})

test('个人 key 到期复查：被撤销后标为失效、暂停处理并显示原因；更换后恢复', async () => {
  const t = fakeClock()
  const m = await authorized({ clock: t.clock, ownerVault: createMemoryVault(ownerRecord(HUMAN, HUMAN_KEY, t.clock())) })
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 1)
  m.linear.revokePersonalKey(HUMAN_KEY)
  t.advance(7 * 60 * 60 * 1000)
  const summary = await m.coordinator.runRound()
  assert.equal(summary.skipped, 'owner-invalid')
  const status = await m.owner.status()
  assert.equal(status.status, 'invalid')
  assert.match(status.reason, /个人 API key 无效/)
  m.linear.personalKeys.set('lin_api_new', { ...HUMAN, email: null })
  assert.equal((await m.owner.configure('lin_api_new')).ok, true)
  assert.equal((await m.coordinator.runRound()).skipped, null)
})

test('没有填个人 key：整轮不处理、不访问 Linear；已有对话的记录保持不变', async () => {
  const m = await authorized({ owner: null })
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  m.linear.calls.length = 0
  const summary = await m.coordinator.runRound()
  assert.equal(summary.skipped, 'owner-unconfigured')
  assert.deepEqual(m.linear.appCalls(), [])
  assert.equal(m.host.sessions.size, 0)
})

test('只处理负责人是本人的 issue：他人负责与无负责人的不开对话、不认领、不写回', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  m.linear.addIssue({ id: 'i2', identifier: 'A4A-2', assignee: COLLEAGUE })
  m.linear.addIssue({ id: 'i3', identifier: 'A4A-3', assignee: null })
  const summary = await m.coordinator.runRound()
  assert.equal(summary.started, 1)
  assert.equal(summary.others, 2)
  assert.equal(m.host.sessions.size, 1)
  assert.equal(m.linear.appComments('i2').length, 0)
  assert.equal(m.linear.appComments('i3').length, 0)
  assert.equal(m.linear.issueView('i2').stateId, 's-todo')
  const snap = await m.coordinator.snapshot()
  const byId = Object.fromEntries(snap.issues.map((i) => [i.identifier, i]))
  assert.equal(byId['A4A-2'].phase, 'not-mine')
  assert.equal(byId['A4A-2'].assignee, COLLEAGUE.displayName)
  assert.equal(byId['A4A-3'].phase, 'not-mine')
  assert.equal(byId['A4A-3'].assignee, null)
  // 他人负责的 issue 不再委托后从列表消失（没有对话可停）
  m.linear.setDelegate('i2', null)
  await m.coordinator.runRound()
  assert.equal((await m.coordinator.snapshot()).issues.some((i) => i.identifier === 'A4A-2'), false)
})

test('负责人改成别人：对话停止；改回本人后回到原对话', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  const session = m.host.sessions.get('sess-1')
  m.linear.setAssignee('i1', COLLEAGUE)
  const summary = await m.coordinator.runRound()
  assert.equal(summary.stopped, 1)
  assert.match(session.stopped, /负责人不再是本机负责人/)
  const record = await m.coordinator.record('i1')
  assert.equal(record.phase, 'stopped')
  assert.equal(record.stopReason, 'reassigned')
  await assert.rejects(m.coordinator.writeWorkpad('sess-1', 'x'), /已停止处理/)
  m.linear.setAssignee('i1', HUMAN)
  m.linear.addComment('i1', { body: '改回来了' })
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 1)
  assert.equal((await m.coordinator.record('i1')).phase, 'active')
  assert.match(session.messages.at(-1), /改回来了/)
})

// ---------------------------------------------------------------- 每轮请求数与额度

test('稳态每轮只发 1 个请求：多个处理中的 issue 的评论随委托列表一起取回', async () => {
  const m = await authorized()
  for (let i = 1; i <= 3; i++) m.linear.addIssue({ id: `i${i}`, identifier: `A4A-${i}` })
  await m.coordinator.runRound()
  m.linear.calls.length = 0
  await m.coordinator.runRound()
  assert.deepEqual(m.linear.appCalls(), ['round'])
  m.linear.addComment('i2', { body: '新评论' })
  m.linear.calls.length = 0
  await m.coordinator.runRound()
  assert.deepEqual(m.linear.appCalls(), ['round'], '有新评论也只要 1 个请求')
  assert.match(m.host.sessions.get('sess-2').messages.at(-1), /新评论/)
})

test('额度不到 10% 时等到重置；被限流时按恢复时间等待、不反复重试；重置后恢复正常间隔', async () => {
  const t = fakeClock()
  const m = await authorized({ clock: t.clock, linear: new MockLinear({ clock: t.clock }) })
  m.linear.quota = { limit: 100, remaining: 50, resetAt: t.clock() + 30 * 60_000 }
  const intervalMs = 30_000
  let summary = await m.coordinator.runRound()
  // 首轮另有 1 个低频的状态目录请求（catalog），也消耗应用额度
  assert.equal(summary.rateLimit.requests.remaining, 48)
  assert.deepEqual(planNext(summary, { intervalMs, now: t.clock() }), { delayMs: intervalMs, backoff: null })
  m.linear.quota.remaining = 8
  summary = await m.coordinator.runRound()
  let plan = planNext(summary, { intervalMs, now: t.clock() })
  assert.equal(plan.backoff.reason, 'rate-low')
  // 指数退避：首次 间隔×2，不晚于额度重置
  assert.equal(plan.delayMs, 2 * intervalMs)
  assert.equal(Date.parse(plan.backoff.resetAt), m.linear.quota.resetAt)
  m.linear.quota.remaining = 0
  summary = await m.coordinator.runRound()
  assert.equal(summary.error.code, 'rate-limited')
  plan = planNext(summary, { intervalMs, now: t.clock() })
  assert.equal(plan.backoff.reason, 'rate-limited')
  assert.equal(Date.parse(plan.backoff.until), m.linear.quota.resetAt)
  t.advance(31 * 60_000)
  summary = await m.coordinator.runRound()
  assert.equal(summary.error, null)
  assert.equal(planNext(summary, { intervalMs, now: t.clock() }).backoff, null)
})

test('额度计划：信息缺失按正常间隔；限流没给恢复时间按 15 分钟；退避最长 2 小时', () => {
  const now = 1_000_000
  assert.deepEqual(planNext(undefined, { intervalMs: 30_000, now }), { delayMs: 30_000, backoff: null })
  assert.equal(planNext({ error: { code: 'rate-limited', retryAt: null } }, { intervalMs: 30_000, now }).delayMs, 15 * 60_000)
  assert.equal(planNext({ error: { code: 'rate-limited', retryAt: now + 10 * 3600_000 } }, { intervalMs: 30_000, now }).delayMs, 2 * 3600_000)
  assert.equal(lowQuota({ requests: { limit: 5000, remaining: 499, resetAt: now + 1 }, complexity: { limit: 2_000_000, remaining: 1_900_000, resetAt: now } }).kind, 'requests')
  assert.equal(lowQuota({ requests: { limit: null, remaining: 1, resetAt: now } }), null)
  // rate-low 指数退避：间隔×2^(连续轮数+1)，封顶到额度重置；限流没给恢复时间时从 15 分钟起翻倍
  const low = { rateLimit: { requests: { limit: 100, remaining: 1, resetAt: now + 20 * 60_000 } } }
  const delays = [0, 1, 2, 3, 4, 5, 6, 7, 8, 12].map((streak) => planNext(low, { intervalMs: 30_000, now, streak }).delayMs)
  assert.deepEqual(delays.slice(0, 5), [60_000, 120_000, 240_000, 480_000, 960_000])
  assert.ok(delays.slice(5).every((d) => d === 20 * 60_000), 'capped at the quota reset: ' + delays.join(','))
  assert.equal(planNext({ error: { code: 'rate-limited', retryAt: null } }, { intervalMs: 30_000, now, streak: 1 }).delayMs, 30 * 60_000)
  assert.equal(planNext({ error: { code: 'rate-limited', retryAt: null } }, { intervalMs: 30_000, now, streak: 9 }).delayMs, 2 * 3600_000)
  // 重置时间早于下一轮：不退避
  assert.equal(planNext({ rateLimit: { requests: { limit: 100, remaining: 1, resetAt: now + 10_000 } } }, { intervalMs: 30_000, now }).backoff, null)
})

test('轮询器：额度不足时连续退避逐步放慢，额度恢复后清零', async () => {
  const timers = []
  const clock = () => 1_000_000
  let result = { rateLimit: { requests: { limit: 100, remaining: 1, resetAt: clock() + 3600_000 } } }
  const poller = new Poller({ run: async () => result, intervalMs: 30_000, setTimer: (fn, ms) => { timers.push(ms); return () => {} }, clock, logger: { warn() {} } })
  poller.start()
  for (let i = 0; i < 4; i++) await poller.tick()
  assert.deepEqual(timers.slice(-4), [60_000, 120_000, 240_000, 480_000])
  assert.equal(poller.backoff.reason, 'rate-low')
  assert.equal(poller.streak, 4)
  // rate-low 期间「立即获取」仍可手动触发
  await poller.runNow()
  assert.equal(poller.streak, 5)
  result = { rateLimit: { requests: { limit: 100, remaining: 90, resetAt: clock() + 3600_000 } } }
  await poller.tick()
  assert.equal(poller.backoff, null)
  assert.equal(poller.streak, 0)
  assert.equal(timers.at(-1), 30_000)
})

test('轮询器按计划安排下一轮；限流期间「立即获取」不提前重试', async () => {
  const timers = []
  const setTimer = (fn, ms) => { timers.push(ms); return () => {} }
  let result = { error: { code: 'rate-limited', retryAt: Date.now() + 600_000 } }
  let runs = 0
  const poller = new Poller({ run: async () => { runs += 1; return result }, intervalMs: 30_000, setTimer, logger: { warn() {} } })
  poller.start()
  await poller.runNow()
  assert.equal(poller.backoff.reason, 'rate-limited')
  assert.ok(timers.at(-1) > 500_000)
  await poller.runNow()
  assert.equal(runs, 1, '限流期间不重试')
  poller.backoff = null
  result = { error: null }
  await poller.runNow()
  assert.equal(timers.at(-1), 30_000)
  assert.equal(poller.running, false)
  poller.stop()
})

// ---------------------------------------------------------------- Linear 状态对账

test('状态分类：处理中 / 评审 / 结束 / 其他，按名称不区分大小写', () => {
  const c = (name, type = 'started') => stateClass({ state: { name, type } }, resolveConfig({}))
  assert.equal(c('todo', 'unstarted'), 'active')
  assert.equal(c('In Progress'), 'active')
  assert.equal(c('Rework'), 'active')
  assert.equal(c('In Review'), 'inactive', 'In Review 不再是交接状态')
  assert.equal(c('Human Review'), 'human')
  assert.equal(c('Auto Review'), 'auto')
  assert.equal(c('Release'), 'inactive')
  assert.equal(c('Backlog', 'backlog'), 'inactive')
  assert.equal(c('Duplicate', 'canceled'), 'terminal')
  assert.equal(c('Shipped', 'completed'), 'terminal')
  assert.equal(c('Done'), 'terminal')
})

test('转评审后对话暂停：评审期间其他人的评论只暂存不投递；负责人评论→转回处理中、确认并送达', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  const session = m.host.sessions.get('sess-1')
  await m.coordinator.submitReview('sess-1', { result: '做完了', needsHuman: true })
  assert.equal((await m.coordinator.record('i1')).phase, 'human', '交接后立即暂停')
  const delivered = session.messages.length
  m.linear.addComment('i1', { body: '同事路过看看', author: COLLEAGUE })
  await m.coordinator.runRound()
  assert.equal(session.messages.length, delivered, '评审期间不投递')
  let record = await m.coordinator.record('i1')
  assert.equal(record.phase, 'human')
  assert.equal(record.held.length, 0, '团队其他成员的评论不暂存')
  assert.equal(m.linear.issueView('i1').stateId, 's-human-review', '他人评论不触发退回')
  m.linear.addComment('i1', { body: '按钮颜色再调一下' })
  const summary = await m.coordinator.runRound()
  assert.equal(summary.resumed, 1)
  assert.equal(m.linear.issueView('i1').stateId, 's-progress', '转回 Rework 后按 start 转 In Progress')
  assert.match(m.linear.appComments('i1').at(-1).body, /收到 qqq-ppp 的评论，已转回「Rework」/)
  record = await m.coordinator.record('i1')
  assert.equal(record.phase, 'active')
  assert.equal(record.held.length, 0)
  const last = session.messages.at(-1)
  assert.match(last, /退回返工/)
  assert.doesNotMatch(last, /同事路过看看/, '团队其他成员的评论不处理')
  assert.match(last, /按钮颜色再调一下/)
  m.linear.calls.length = 0
  await m.coordinator.runRound()
  assert.deepEqual(m.linear.appCalls(), ['round'], '退回后回到稳态')
  assert.equal(session.messages.at(-1), last, '不重复投递')
})

test('工作区有 Rework 状态时负责人评论先转到 Rework，送达后按入口状态转 In Progress（同 Symphony）', async () => {
  const m = await authorized()
  const rework = m.linear.addState('Rework')
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  await m.coordinator.submitReview('sess-1', { result: '好了', needsHuman: true })
  const transitions = []
  const update = m.linear.updateIssueState.bind(m.linear)
  m.linear.updateIssueState = async (token, id, stateId) => { transitions.push(stateId); return update(token, id, stateId) }
  m.linear.addComment('i1', { body: '再改改' })
  await m.coordinator.runRound()
  assert.deepEqual(transitions, [rework, 's-progress'])
  assert.match(m.linear.appComments('i1').at(-1).body, /已转回「Rework」/)
  assert.match(m.host.sessions.get('sess-1').messages.at(-1), /退回返工/)
})

test('手动退回处理中状态：暂存的评论与退回说明一起送进原对话', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  await m.coordinator.submitReview('sess-1', { result: '好了', needsHuman: true })
  m.linear.addComment('i1', { body: '他人意见', author: COLLEAGUE })
  await m.coordinator.runRound()
  m.linear.setState('i1', 's-todo')
  await m.coordinator.runRound()
  const session = m.host.sessions.get('sess-1')
  assert.match(session.messages.at(-1), /从人工评审回到「Todo」/)
  assert.doesNotMatch(session.messages.at(-1), /他人意见/, '团队其他成员的评论不送进对话')
  assert.equal(m.host.sessions.size, 1)
})

test('Backlog 等非处理中状态暂停；新委托在 Backlog 的不开始处理；进入 Todo 后开始', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  m.linear.addIssue({ id: 'i2', identifier: 'A4A-2', stateId: 's-backlog' })
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 1)
  assert.equal((await m.coordinator.record('i2')).phase, 'paused')
  assert.equal(m.linear.appComments('i2').length, 0)
  m.linear.setState('i1', 's-backlog')
  m.linear.addComment('i1', { body: '先放一放' })
  await m.coordinator.runRound()
  const session = m.host.sessions.get('sess-1')
  assert.equal((await m.coordinator.record('i1')).phase, 'paused')
  assert.doesNotMatch(session.messages.at(-1), /先放一放/)
  m.linear.setState('i2', 's-todo')
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 2)
  assert.equal(m.linear.issueView('i2').stateId, 's-progress')
})

test('结束状态停止对话；状态查询失败时保持现状', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  m.linear.unreachable = true
  m.linear.setState('i1', 's-done')
  await m.coordinator.runRound()
  assert.equal((await m.coordinator.record('i1')).phase, 'active', '查询失败不改变')
  assert.equal(m.host.sessions.get('sess-1').stopped, null)
  m.linear.unreachable = false
  await m.coordinator.runRound()
  const record = await m.coordinator.record('i1')
  assert.equal(record.phase, 'stopped')
  assert.equal(record.stopReason, 'completed')
})

test('升级兼容：已开对话、Linear 上已是 Human Review 的 issue 显示待人工评审，不停止、不投递', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i2150', identifier: 'A4A-2150', stateId: 's-human-review' })
  // 旧版本留下的记录：phase active、有对话
  await m.store.update((state) => {
    state.issues.i2150 = { issueId: 'i2150', identifier: 'A4A-2150', phase: 'active', sessionId: 'sess-old', seenCommentIds: [], pending: [], stateName: 'In Review', assignee: { id: HUMAN.id, displayName: HUMAN.displayName } }
  })
  m.host.sessions.set('sess-old', { cwd: '/tmp/workbench', title: 'A4A-2150', messages: [], stopped: null })
  await m.coordinator.runRound()
  const record = await m.coordinator.record('i2150')
  assert.equal(record.phase, 'human')
  assert.equal(m.host.sessions.get('sess-old').stopped, null)
  assert.equal(m.host.sessions.get('sess-old').messages.length, 0)
})

// ---------------------------------------------------------------- 续跑

test('对话空闲但 issue 仍在处理中：续跑 2 次，用完后转 Human Review 并提示负责人；负责人评论后计数清零', async () => {
  const t = fakeClock()
  const linear = new MockLinear({ clock: t.clock })
  const human = linear.addState('Human Review')
  const m = await authorized({ clock: t.clock, linear })
  linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  const session = m.host.sessions.get('sess-1')
  const step = async () => {
    await m.coordinator.runRound()
    t.advance(CONTINUE_IDLE_MS + 1000)
    return m.coordinator.runRound()
  }
  // 运行中不续跑
  m.host.runningSessions.add('sess-1')
  t.advance(CONTINUE_IDLE_MS * 3)
  await m.coordinator.runRound()
  assert.equal(session.messages.length, 1)
  m.host.runningSessions.delete('sess-1')
  assert.equal((await step()).continued, 1)
  assert.match(session.messages.at(-1), /续跑 1\/2/)
  assert.equal((await step()).continued, 1)
  assert.match(session.messages.at(-1), /续跑 2\/2/)
  assert.equal((await step()).escalated, 1)
  assert.equal(linear.issueView('i1').stateId, human)
  assert.match(linear.appComments('i1').at(-1).body, /续跑 2 次后仍停在等待状态/)
  const snap = (await m.coordinator.snapshot()).issues[0]
  assert.equal(snap.escalated, true)
  assert.equal(snap.phase, 'human')
  // 负责人在 Linear 评论：转回处理中、计数清零
  linear.addComment('i1', { body: '我看了，继续' })
  await m.coordinator.runRound()
  const record = await m.coordinator.record('i1')
  assert.equal(record.phase, 'active')
  assert.equal(record.continuations, 0)
  assert.equal(record.escalatedAt, null)
})

test('宿主不提供对话状态时不续跑', async () => {
  const t = fakeClock()
  const m = await authorized({ clock: t.clock, linear: new MockLinear({ clock: t.clock }) })
  m.host.sessionState = undefined
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  t.advance(CONTINUE_IDLE_MS * 2)
  await m.coordinator.runRound()
  t.advance(CONTINUE_IDLE_MS * 2)
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.get('sess-1').messages.length, 1)
})

test('有待回答问题或待批准操作时页面显示需要人处理，结束后恢复', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  let release
  m.coordinator.markHumanPending('sess-1', new Promise((r) => { release = r }))
  assert.equal((await m.coordinator.snapshot()).issues[0].session, 'needs-human')
  release()
  await new Promise((r) => setImmediate(r))
  assert.equal((await m.coordinator.snapshot()).issues[0].session, 'idle')
})

// ---------------------------------------------------------------- 页面接口

test('页面接口：本人账号填写/删除不回传 key；项目改名；触发获取的操作返回获取后的状态', async () => {
  const m = await authorized({ owner: null })
  const ownerVault = createMemoryVault()
  const owner = new OwnerIdentity({ vault: ownerVault, api: m.linear })
  m.coordinator.owner = owner
  const poller = new Poller({ run: () => m.coordinator.runRound(), intervalMs: 30_000, setTimer: () => () => {}, logger: { warn() {} } })
  poller.start()
  const handle = createRouteHandler({ auth: m.auth, owner, coordinator: m.coordinator, poller, config: resolveConfig({}), isDirectory: async (p) => p.startsWith('/exists') })
  let state = await handle({ op: 'state' })
  assert.equal(state.owner.status, 'unconfigured')
  assert.equal((await handle({ op: 'setOwner', apiKey: 'nope' })).ok, false)
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  state = await handle({ op: 'setOwner', apiKey: HUMAN_KEY })
  assert.equal(state.owner.user.displayName, HUMAN.displayName)
  assert.doesNotMatch(JSON.stringify(state), /lin_api_/)
  assert.equal(state.poll.running, false, '返回时这一轮已结束')
  assert.ok(state.poll.lastSuccessAt)
  assert.equal(state.issues[0].identifier, 'A4A-1')
  assert.ok(state.nextAt)
  state = await handle({ op: 'setProject', key: 'alpha', cwd: '/exists/a' })
  state = await handle({ op: 'setProject', key: 'beta', cwd: '/exists/b', previousKey: 'alpha' })
  assert.deepEqual(state.projects.filter((p) => !p.fromConfig).map((p) => p.key), ['beta'])
  assert.equal((await handle({ op: 'setProject', key: '', cwd: '/exists' })).ok, false)
  state = await handle({ op: 'clearOwner' })
  assert.equal(state.owner.status, 'unconfigured')
  poller.stop()
})

// ---------------------------------------------------------------- 状态表（AI4Alpha 团队实际状态）

test('Rework：处理中被直接改成 Rework 时说明是返工并送达，随后改回 In Progress', async () => {
  const m = await authorized()
  const rework = m.linear.addState('Rework')
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  m.linear.setState('i1', rework)
  m.linear.addComment('i1', { body: '接口命名要改' })
  await m.coordinator.runRound()
  const last = m.host.sessions.get('sess-1').messages.at(-1)
  assert.match(last, /退回返工/)
  assert.match(last, /接口命名要改/)
  assert.equal(m.linear.issueView('i1').stateId, 's-progress')
})

test('新委托在 Rework 的 issue：开始处理并改为 In Progress', async () => {
  const m = await authorized()
  const rework = m.linear.addState('Rework')
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1', stateId: rework })
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 1)
  assert.equal(m.linear.issueView('i1').stateId, 's-progress')
})

test('linear_issue_request_human：转到 Human Review 并 @负责人；负责人评论后转回并送达；团队没有该状态时只留言', async () => {
  const m = await authorized()
  const human = m.linear.addState('Human Review')
  m.linear.addState('Rework')
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  const result = await m.coordinator.requestHuman('sess-1', '需要你确认数据源')
  assert.equal(result.state, 'Human Review')
  assert.equal(m.linear.issueView('i1').stateId, human)
  assert.match(m.linear.appComments('i1').at(-1).body, /需要你确认数据源/)
  assert.equal((await m.coordinator.record('i1')).phase, 'human')
  const snap = (await m.coordinator.snapshot()).issues[0]
  assert.equal(snap.phase, 'human')
  m.linear.addComment('i1', { body: '用 tushare 的那个' })
  await m.coordinator.runRound()
  assert.equal((await m.coordinator.record('i1')).phase, 'active')
  assert.match(m.host.sessions.get('sess-1').messages.at(-1), /用 tushare 的那个/)
  assert.equal(m.linear.issueView('i1').stateId, 's-progress')

  const n = await authorized()
  n.linear.removeState('Human Review')
  n.linear.addIssue({ id: 'j1', identifier: 'A4A-2' })
  await n.coordinator.runRound()
  const plain = await n.coordinator.requestHuman('sess-1', '看一下')
  assert.equal(plain.state, null)
  assert.equal(n.linear.issueView('j1').stateId, 's-progress')
  assert.equal((await n.coordinator.record('j1')).phase, 'active')
})

test('宿主提问/审批触发的自动提示只留言、不改状态', async () => {
  const m = await authorized()
  m.linear.addState('Human Review')
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  await m.coordinator.requestHuman('sess-1', '对话里有问题', { automatic: true })
  assert.equal(m.linear.issueView('i1').stateId, 's-progress')
})

test('Release 等暂停状态：暂停、不改状态', async () => {
  const m = await authorized()
  const merging = m.linear.addState('Release')
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  m.linear.setState('i1', merging)
  m.linear.calls.length = 0
  await m.coordinator.runRound()
  assert.deepEqual(m.linear.appCalls(), ['round'])
  assert.equal((await m.coordinator.record('i1')).phase, 'paused')
  assert.equal(m.linear.issueView('i1').stateId, merging)
})

test('Duplicate（canceled 类型）停止对话', async () => {
  const m = await authorized()
  const dup = m.linear.addState('Duplicate', 'canceled')
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  m.linear.setState('i1', dup)
  await m.coordinator.runRound()
  const record = await m.coordinator.record('i1')
  assert.equal(record.phase, 'stopped')
  assert.equal(record.stopReason, 'canceled')
})

test('被未结束的 issue 阻塞（blocked_by）：不开始、不改状态；阻塞解除后下一轮开始', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'b1', identifier: 'A4A-9', delegate: null })
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1', blockedBy: ['b1'] })
  m.linear.calls.length = 0
  await m.coordinator.runRound()
  assert.deepEqual(m.linear.appCalls(), ['round'])
  assert.equal(m.host.sessions.size, 0)
  const snap = (await m.coordinator.snapshot()).issues.find((i) => i.identifier === 'A4A-1')
  assert.equal(snap.phase, 'blocked')
  assert.deepEqual(snap.blockedBy, ['A4A-9'])
  assert.equal(m.linear.issueView('i1').stateId, 's-todo')
  m.linear.setState('b1', 's-done')
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 1)
  assert.equal((await m.coordinator.record('i1')).phase, 'active')
})

test('带 symphony 标签的 issue 不处理；已有对话的被加上标签时暂停、去掉后恢复', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1', labels: ['Symphony'] })
  m.linear.addIssue({ id: 'i2', identifier: 'A4A-2' })
  await m.coordinator.runRound()
  assert.equal(m.host.sessions.size, 1)
  assert.equal((await m.coordinator.record('i1')).phase, 'excluded')
  assert.equal(m.linear.appComments('i1').length, 0)
  m.linear.setLabels('i2', ['symphony'])
  m.linear.addComment('i2', { body: '交给 Symphony' })
  await m.coordinator.runRound()
  const session = m.host.sessions.get('sess-1')
  assert.equal((await m.coordinator.record('i2')).phase, 'excluded')
  assert.doesNotMatch(session.messages.at(-1), /交给 Symphony/)
  await assert.rejects(m.coordinator.writeWorkpad('sess-1', 'x'), /由 Symphony 处理/)
  m.linear.setLabels('i2', [])
  await m.coordinator.runRound()
  assert.equal((await m.coordinator.record('i2')).phase, 'active')
  assert.match(session.messages.at(-1), /交给 Symphony/)
})

// ---------------------------------------------------------------- 完成交接与 Auto Review

const PR = 'https://github.com/ai4e/workbench/pull/42'

test('In Review（旧交接状态）现在按非处理中状态暂停', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  m.linear.setState('i1', 's-review')
  m.linear.addComment('i1', { body: '负责人在 In Review 下留言' })
  await m.coordinator.runRound()
  const record = await m.coordinator.record('i1')
  assert.equal(record.phase, 'paused')
  assert.equal(m.linear.issueView('i1').stateId, 's-review', '不触发退回')
})

test('没有关联 PR：转 Human Review，交接评论含方案 / 结果 / 问题待确认并 @负责人', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  const res = await m.coordinator.submitReview('sess-1', { plan: '改了获取状态', result: '提交 abc123；npm test 通过；已推送 develop', questions: '是否保留旧配置项' })
  assert.equal(res.state, 'Human Review')
  assert.equal(m.linear.issueView('i1').stateId, 's-human-review')
  const body = m.linear.appComments('i1').at(-1).body
  assert.match(body, /^https:\/\/linear\.app\/ai4e\/profiles\/qqq-ppp /)
  assert.match(body, /## 方案\n改了获取状态/)
  assert.match(body, /## 结果\n提交 abc123；npm test 通过；已推送 develop/)
  assert.match(body, /## 问题 \/ 待确认\n是否保留旧配置项/)
  const snap = (await m.coordinator.snapshot()).issues[0]
  assert.equal(snap.phase, 'human')
})

test('有关联 PR：转 Auto Review 并留简短交接评论', async () => {
  const m = await authorized({ config: { githubCli: false } })
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  m.linear.setAttachments('i1', [{ url: PR, metadata: { status: 'open' } }, { url: 'https://example.com/doc' }])
  await m.coordinator.runRound()
  const res = await m.coordinator.submitReview('sess-1', { plan: 'p', result: 'PR 已开', questions: '无' })
  assert.equal(res.state, 'Auto Review')
  assert.deepEqual(res.pullRequests, [PR])
  assert.equal(m.linear.issueView('i1').stateId, 's-auto-review')
  assert.match(m.linear.appComments('i1').at(-1).body, /转到 Auto Review 等待 PR 检查：https:\/\/github\.com\/ai4e\/workbench\/pull\/42/)
  // 仍在等检查：保持，不额外请求
  m.linear.calls.length = 0
  await m.coordinator.runRound()
  assert.deepEqual(m.linear.appCalls(), ['round'])
  const snap = (await m.coordinator.snapshot()).issues[0]
  assert.equal(snap.phase, 'auto')
  assert.equal(snap.pullRequest.number, 42)
})

const SHA = 'a'.repeat(40)

/** 假的提交确认端口：prepare 解析提交，read 按 state 返回。 */
function fakeDelivery(state = { contained: true, checks: 'success' }) {
  const reads = []
  return {
    reads,
    state,
    async prepare(cwd, commits) {
      if (commits.includes('deadbee')) throw new Error('提交 deadbee 在工作目录里不存在')
      return { commits: commits.map(() => SHA), repo: { owner: 'ai4e', repo: 'workbench' }, branch: 'develop' }
    },
    async read(q) {
      reads.push(q)
      return { sha: q.sha, ...this.state }
    },
  }
}

test('completedNoPr 配成 Auto Review：没有提交时转 Auto Review（不 @负责人），下一轮转 Done 并停止对话', async () => {
  const m = await authorized({ config: { workflow: { transitions: { completedNoPr: 'Auto Review' } } } })
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  const res = await m.coordinator.submitReview('sess-1', { plan: '只做测试', result: '没有代码改动', questions: '无' })
  assert.equal(res.state, 'Auto Review')
  assert.deepEqual(res.commits, [])
  const body = m.linear.appComments('i1').at(-1).body
  assert.match(body, /^dsh 已完成，没有代码提交，转到 Auto Review/)
  assert.doesNotMatch(body, /profiles\/qqq-ppp/)
  assert.equal((await m.coordinator.snapshot()).issues[0].delivery.commits, 0)
  const summary = await m.coordinator.runRound()
  assert.equal(summary.stopped, 1)
  assert.equal(m.linear.issueView('i1').stateId, 's-done')
  assert.match(m.linear.appComments('i1').at(-1).body, /没有代码提交需要确认，转 Done/)
  assert.ok(m.host.sessions.get('sess-1').stopped)
})

test('completedNoPr 配成 Auto Review：有提交时等推送 → 检查中 → 通过后留言并转 Done', async () => {
  const m = await authorized({ config: { prCheckIntervalMs: 0, ...{ workflow: { transitions: { completedNoPr: 'Auto Review' } } } } })
  const d = fakeDelivery({ contained: false, checks: null })
  m.coordinator.delivery = d
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  const res = await m.coordinator.submitReview('sess-1', { plan: 'p', result: 'r', questions: '无。', commits: ['AAAAAAA'] })
  assert.equal(res.state, 'Auto Review')
  assert.deepEqual(res.commits, [SHA])
  assert.equal(res.branch, 'develop')
  assert.match(m.linear.appComments('i1').at(-1).body, /确认提交 aaaaaaaaa 已推送到 develop 且检查没有失败后转 Done/)
  await m.coordinator.runRound()
  assert.deepEqual(d.reads[0], { owner: 'ai4e', repo: 'workbench', branch: 'develop', sha: SHA })
  assert.equal((await m.coordinator.record('i1')).phase, 'auto')
  assert.equal((await m.coordinator.snapshot()).issues[0].delivery.verdict, 'not-pushed')
  d.state = { contained: true, checks: 'pending' }
  await m.coordinator.runRound()
  assert.equal((await m.coordinator.snapshot()).issues[0].delivery.verdict, 'pending')
  assert.equal(m.linear.issueView('i1').stateId, 's-auto-review')
  d.state = { contained: true, checks: 'success' }
  const summary = await m.coordinator.runRound()
  assert.equal(summary.stopped, 1)
  assert.equal(m.linear.issueView('i1').stateId, 's-done')
  assert.match(m.linear.appComments('i1').at(-1).body, /已确认提交 aaaaaaaaa 在 ai4e\/workbench develop 上/)
})

test('completedNoPr 配成 Auto Review：提交检查失败 → 退回 Rework 并把原因送进原对话', async () => {
  const m = await authorized({ config: { prCheckIntervalMs: 0, ...{ workflow: { transitions: { completedNoPr: 'Auto Review' } } } } })
  m.coordinator.delivery = fakeDelivery({ contained: true, checks: 'failure' })
  m.linear.addState('Rework')
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  await m.coordinator.submitReview('sess-1', { plan: 'p', result: 'r', questions: '无', commits: ['aaaaaaa'] })
  await m.coordinator.runRound()
  assert.match(m.host.sessions.get('sess-1').messages.at(-1), /退回原因：提交 aaaaaaaaa 的检查失败/)
  const record = await m.coordinator.record('i1')
  assert.equal(record.phase, 'active')
  assert.equal(record.delivery, null)
})

test('completedNoPr 配成 Auto Review：有待确认问题、提交无法确认时转 Human Review；提交号不存在时报错且不改状态', async () => {
  const m = await authorized({ config: { workflow: { transitions: { completedNoPr: 'Auto Review' } } } })
  m.coordinator.delivery = fakeDelivery()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  await assert.rejects(m.coordinator.submitReview('sess-1', { plan: 'p', result: 'r', questions: '无', commits: ['deadbee'] }), /deadbee 在工作目录里不存在/)
  await assert.rejects(m.coordinator.submitReview('sess-1', { plan: 'p', result: 'r', questions: '无', commits: ['not-a-sha'] }), /不是 7–40 位十六进制/)
  assert.notEqual(m.linear.issueView('i1').stateId, 's-auto-review')
  const res = await m.coordinator.submitReview('sess-1', { plan: 'p', result: 'r', questions: '要不要保留旧接口？', commits: ['aaaaaaa'] })
  assert.equal(res.state, 'Human Review')
  assert.equal(res.humanReview, '有待负责人回答的问题')

  const n = await authorized({ config: { workflow: { transitions: { completedNoPr: 'Auto Review' } } } })
  n.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await n.coordinator.runRound()
  const res2 = await n.coordinator.submitReview('sess-1', { plan: 'p', result: 'r', questions: '无', commits: ['aaaaaaa'] })
  assert.equal(res2.state, 'Human Review')
  assert.match(n.linear.appComments('i1').at(-1).body, /无法自动确认提交/)
})

async function inAutoReview(metadata, prReader = null) {
  const m = await authorized()
  m.coordinator.prReader = prReader
  m.linear.addState('Rework')
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  m.linear.setAttachments('i1', [{ url: PR, metadata: { status: 'open' } }])
  await m.coordinator.runRound()
  await m.coordinator.submitReview('sess-1', { plan: 'p', result: 'r', questions: '无' })
  m.linear.setAttachments('i1', [{ url: PR, metadata }])
  return m
}

test('Auto Review：PR 已合并 → 转 Done 并停止对话', async () => {
  const m = await inAutoReview({ status: 'merged' })
  const summary = await m.coordinator.runRound()
  assert.equal(summary.stopped, 1)
  assert.equal(m.linear.issueView('i1').stateId, 's-done')
  assert.equal((await m.coordinator.record('i1')).phase, 'stopped')
  assert.ok(m.host.sessions.get('sess-1').stopped)
})

test('Auto Review：PR 关闭未合并 → 退回 Rework 并把原因送进原对话', async () => {
  const m = await inAutoReview({ status: 'closed' })
  await m.coordinator.runRound()
  const last = m.host.sessions.get('sess-1').messages.at(-1)
  assert.match(last, /退回原因：PR 已关闭且未合并/)
  assert.match(m.linear.appComments('i1').at(-1).body, /PR 已关闭且未合并.*已转回「Rework」/)
  assert.equal((await m.coordinator.record('i1')).phase, 'active')
})

test('Auto Review：metadata 没有结论时用 gh 只读查询；检查失败 / 要求修改 / 冲突 → Rework；同一 PR 2 分钟内不重复查询', async () => {
  for (const [gh, reason] of [
    [{ state: 'open', checks: 'failure', reviewDecision: null, mergeable: 'mergeable' }, /PR 检查失败/],
    [{ state: 'open', checks: 'success', reviewDecision: 'changes_requested', mergeable: 'mergeable' }, /PR 评审要求修改/],
    [{ state: 'open', checks: 'success', reviewDecision: null, mergeable: 'conflicting' }, /PR 与目标分支有冲突/],
  ]) {
    const reads = []
    const m = await inAutoReview({ status: 'open' }, { read: async (url) => { reads.push(url); return gh } })
    await m.coordinator.runRound()
    assert.deepEqual(reads, [PR])
    assert.match(m.host.sessions.get('sess-1').messages.at(-1), reason)
    assert.equal(m.linear.issueView('i1').stateId, 's-progress', 'Rework 送达后按入口状态转 In Progress')
  }
  const reads = []
  const m = await inAutoReview({ status: 'open' }, { read: async (url) => { reads.push(url); return { state: 'open', checks: 'pending', reviewDecision: null, mergeable: 'mergeable' } } })
  await m.coordinator.runRound()
  await m.coordinator.runRound()
  assert.equal(reads.length, 1, '2 分钟内用缓存')
  assert.equal((await m.coordinator.record('i1')).phase, 'auto')
})

test('Auto Review：负责人留言 → 退回 Rework 并送达', async () => {
  const m = await inAutoReview({ status: 'open' })
  m.linear.addComment('i1', { body: '先别合，接口名再改一下' })
  await m.coordinator.runRound()
  assert.match(m.host.sessions.get('sess-1').messages.at(-1), /接口名再改一下/)
  assert.equal((await m.coordinator.record('i1')).phase, 'active')
})

test('带 symphony 标签的 Auto Review issue 不碰：不查 PR、不改状态', async () => {
  const reads = []
  const m = await authorized()
  m.coordinator.prReader = { read: async (url) => { reads.push(url); return { state: 'merged' } } }
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1', stateId: 's-auto-review', labels: ['symphony'] })
  m.linear.setAttachments('i1', [{ url: PR, metadata: { status: 'merged' } }])
  await m.coordinator.runRound()
  assert.deepEqual(reads, [])
  assert.equal(m.linear.issueView('i1').stateId, 's-auto-review')
  assert.equal((await m.coordinator.record('i1')).phase, 'excluded')
})

test('resolve 评论：工具只 resolve 已处理评论（Workpad 不动）；交接时兜底清理已送达的负责人评论；已 resolved 的不再送达', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  const ask = m.linear.addComment('i1', { body: '先改这里' })
  m.linear.addComment('i1', { body: '同事的话', author: COLLEAGUE })
  await m.coordinator.runRound()
  const session = m.host.sessions.get('sess-1')
  assert.match(session.messages.at(-1), /先改这里/)
  assert.doesNotMatch(session.messages.at(-1), /同事的话/)
  const wp = await m.coordinator.writeWorkpad('sess-1', '进度')
  const out = await m.coordinator.resolveComments('sess-1', [ask.id, wp.commentId])
  assert.deepEqual(out.resolved, [ask.id])
  assert.equal(out.skipped.length, 1, 'Workpad 不能 resolve')
  const later = m.linear.addComment('i1', { body: '另一条' })
  await m.coordinator.runRound()
  assert.doesNotMatch(session.messages.at(-1), /先改这里/, '已 resolved 的不再送达')
  const done = await m.coordinator.submitReview('sess-1', { plan: 'p', result: 'r', questions: '无', needsHuman: true })
  assert.ok(done.resolvedComments >= 1, '交接兜底清理已送达的负责人评论')
  const all = await m.coordinator.listComments('i1')
  assert.ok(all.find((c) => c.id === later.id).resolvedAt)
  assert.equal(all.find((c) => c.id === wp.commentId).resolvedAt, null)
})
