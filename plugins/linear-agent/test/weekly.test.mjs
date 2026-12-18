import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLinearAgent } from '../index.js'
import { resolveConfig } from '../lib/config.js'
import { MemoryStateStore } from '../lib/store.js'
import { createMemoryVault } from '../lib/vault.js'
import { createLinearTools } from '../lib/tools.js'
import { buildSummary, createGitLog, createPrList, MAX_COMMITS_LISTED, WEEKLY_CHECK_MS, decide, detailMarkdown, DRAFT_TIMEOUT_MS, FIRST_PERIOD_MS, hasChanges, nextSlotAt, parseGitLog, parsePrList, PERIOD_MS, reportPrompt, RETRY_MS, slotAt, slotKey, summaryMarkdown, validateWeeklySettings, weeklyConfig, zoneStamp } from '../lib/weekly.js'
import { STOPPED_RECHECK_MS } from '../lib/coordinator.js'
import { HUMAN_KEY, MockHost, MockLinear } from './mock-linear.mjs'
import { memoryModels, quiet } from './helpers.mjs'
import { calendarWeek, markWeeklyBody, weeklyMarker } from '../lib/weekly-dedup.js'

const at = (d, h = 0, m = 0) => Date.UTC(2026, 10, d, h, m) // 2026-11-d UTC；11-20 是周五
const iso = (ms) => new Date(ms).toISOString()
const SHA = (n) => String(n).repeat(40).slice(0, 40)

function fakeGit(result = { ok: true, commits: [], truncated: false }) {
  return {
    calls: [],
    result,
    async read(cwd, range) {
      this.calls.push({ cwd, ...range })
      return typeof this.result === 'function' ? this.result(cwd, range) : this.result
    },
  }
}

/** 真实 Host 组装 + mock Linear + 假 git + 可控时钟；workbench 项目配置了工作区，other 没有。 */
async function setup({ now = at(16, 9), projects = { workbench: '/tmp/workbench' }, git = fakeGit(), prs = null, host = new MockHost(), weeklyReport, models = memoryModels() } = {}) {
  const clock = { now }
  const linear = new MockLinear({ clock: () => clock.now })
  const agent = createLinearAgent({ logger: quiet }, resolveConfig({ projects, ...(weeklyReport ? { weeklyReport } : {}) }), {
    api: linear, vault: createMemoryVault(), ownerVault: createMemoryVault(), store: new MemoryStateStore(), host, models, prReader: null, delivery: null, gitLog: git, prList: prs, clock: () => clock.now,
  })
  await agent.auth.configure({ clientId: linear.app.clientId, clientSecret: linear.app.clientSecret })
  await agent.owner.configure(HUMAN_KEY)
  const activityCalls = []
  const original = linear.projectActivity.bind(linear)
  linear.projectActivity = async (token, args) => {
    activityCalls.push(args)
    return original(token, args)
  }
  return { clock, linear, agent, git, host, weekly: agent.weekly, activityCalls }
}

const commit = (n, ms, subject = 'feat: 改动 A4A-' + n) => ({ sha: SHA(n), author: 'qqq', date: iso(ms), subject })

async function enableFriday(m) {
  const state = await m.agent.handle({ op: 'setWeekly', settings: { enabled: true, weekday: 5 } })
  assert.equal(state.ok, true, JSON.stringify(state))
  return state
}

const sessionOf = (m, sessionId) => m.host.sessions.get(sessionId)
const toolFor = (m) => createLinearTools(() => m.agent.coordinator, () => m.weekly).find((t) => t.name === 'linear_weekly_report_publish')

test('周报设置：Host 校验周几、时刻与开关；插件配置非法时报错；页面保存后返回状态', async () => {
  assert.deepEqual(validateWeeklySettings({ enabled: true, weekday: 1 }), { ok: true, settings: { enabled: true, weekday: 1 } })
  assert.deepEqual(validateWeeklySettings({}).settings, { enabled: true, weekday: 1 }, '缺省字段取默认：开、周一；发布时刻固定 UTC 00:00；页面不再提供设置')
  for (const bad of [{ weekday: 0 }, { weekday: 8 }, { weekday: 2.5 }, { weekday: '1' }, { enabled: 'yes' }]) {
    assert.equal(validateWeeklySettings(bad).ok, false, JSON.stringify(bad))
  }
  assert.equal(validateWeeklySettings(null).ok, false)
  assert.equal(validateWeeklySettings([]).ok, false)
  assert.throws(() => weeklyConfig({ weekday: 9 }), /weeklyReport/)
  assert.deepEqual(resolveConfig({}).weeklyReport, { enabled: true, weekday: 1 })
  
  const m = await setup()
  const initial = await m.agent.handle({ op: 'state' })
  assert.deepEqual(initial.weekly.settings, { enabled: true, weekday: 1 })
  assert.equal(initial.weekly.nextAt, iso(at(23, 0)))
  assert.deepEqual(initial.weekly.projects.map((p) => [p.key, p.status]), [['workbench', 'pending']])
  const rejected = await m.agent.handle({ op: 'setWeekly', settings: { enabled: true, weekday: 8, time: '18:00' } })
  assert.equal(rejected.ok, false)
  assert.equal(rejected.error.fields[0].field, 'weekday')
  assert.equal((await m.agent.handle({ op: 'setWeekly', settings: { enabled: 1 } })).error.fields[0].field, 'enabled')
  const saved = await enableFriday(m)
  assert.deepEqual(saved.weekly.settings, { enabled: true, weekday: 5 })
  assert.equal(saved.weekly.nextAt, iso(at(20, 0)))
  assert.equal(saved.weekly.projects[0].status, 'pending')
  assert.equal((await m.agent.store.load()).weekly.enabledAt, iso(at(16, 9)), '第一次保存记录起点时间')
})

test('调度：固定 UTC 周五 00:00 的最近一个发布时刻与下一个', () => {
  const fri = { weekday: 5 }
  assert.equal(slotAt(fri, at(18, 3)), at(13, 0))
  assert.equal(nextSlotAt(fri, at(18, 3)), at(20, 0))
  assert.equal(slotAt(fri, at(20, 0)), at(20, 0), '正好到点')
  assert.equal(slotAt(fri, at(20, 23, 59)), at(20, 0), '当天到点后即为本周')
  assert.equal(slotAt(fri, at(19, 23, 59)), at(13, 0), '周四仍是上周')
  assert.equal(slotKey(fri, at(22, 12)), '2026-11-20')
  assert.equal(slotAt({ weekday: 1 }, at(16, 8, 15)), at(16, 0), '周一 00:00')
  assert.equal(slotAt({ weekday: 7 }, at(18, 3)), at(15, 0), '周日 = 7')
  assert.equal(decide(null, '2026-11-20', at(20, 0)), 'run')
  assert.equal(decide({ slot: '2026-11-20', status: 'published' }, '2026-11-20', at(20, 0)), 'done')
  assert.equal(decide({ slot: '2026-11-13', status: 'published' }, '2026-11-20', at(20, 0)), 'run')
  assert.equal(decide({ slot: '2026-11-20', status: 'failed', attempts: 3 }, '2026-11-20', at(20, 0)), 'done')
  assert.equal(decide({ slot: '2026-11-20', status: 'drafting', attemptAt: iso(at(20, 0)) }, '2026-11-20', at(20, 0) + DRAFT_TIMEOUT_MS), 'timeout')
})

test('到所选周几与时刻才执行：开对话汇总事实，工具发布到指定项目一次；同一周期不重复', async () => {
  const git = fakeGit((cwd, range) => ({ ok: true, truncated: false, commits: [commit(1, at(18, 10)), commit(2, at(19, 11), 'fix: 修复 A4A-7 的分页')] }))
  const m = await setup({ git })
  m.linear.setActivity('p-workbench', {
    issues: [
      { id: 'w1', identifier: 'A4A-7', title: '任务分页', url: 'https://linear.app/x/A4A-7', state: { name: 'Done', type: 'completed' }, createdAt: iso(at(17, 9)), completedAt: iso(at(19, 12)), canceledAt: null, history: [{ createdAt: iso(at(18, 9)), from: { name: 'Todo' }, to: { name: 'In Progress' } }] },
      { id: 'w2', identifier: 'A4A-8', title: '旧任务', url: null, state: { name: 'Todo', type: 'unstarted' }, createdAt: iso(at(1, 9)), completedAt: null, canceledAt: null, history: [] },
    ],
    comments: [{ createdAt: iso(at(18, 15)), isMe: false, issue: { id: 'w3', identifier: 'A4A-9', title: '讨论', url: null, state: { name: 'In Progress', type: 'started' } } }],
    inProgress: [{ id: 'w3', identifier: 'A4A-9', title: '讨论', url: null, state: { name: 'In Progress', type: 'started' } }],
  })
  await enableFriday(m)
  m.clock.now = at(19, 23, 59)
  await m.weekly.runDue()
  assert.equal(m.host.sessions.size, 0, '没到时刻不执行')
  m.clock.now = at(20, 0, 5)
  const result = await m.weekly.runDue()
  assert.deepEqual(result.results, { workbench: 'drafting' })
  assert.equal(m.host.sessions.size, 1)
  const [sessionId, session] = [...m.host.sessions.entries()][0]
  assert.equal(session.title, 'workbench 周报 2026-11-20')
  assert.equal(session.cwd, '/tmp/workbench')
  const prompt = session.messages[0]
  for (const needle of ['本周期有变动 2 个', '新增 1', '完成 1', '有评论 1', '当前进行中 1 个', '提交：2 个', SHA(1).slice(0, 9), 'A4A-7', 'linear_weekly_report_publish', '只用上面材料里的事实', '不要把 issue、PR 或提交逐条罗列成清单', 'PR：未读取', 'onTrack']) assert.ok(prompt.includes(needle), needle)
  assert.ok(!prompt.includes('A4A-8'), '周期外的 issue 不算')
  // 周期是发布时刻（周五 00:00）之前的 7 天，不是检查时刻
  assert.equal(m.activityCalls[0].since, iso(at(20) - FIRST_PERIOD_MS))
  assert.equal(m.activityCalls[0].until, iso(at(20)))
  assert.equal(m.git.calls[0].since, at(20) - FIRST_PERIOD_MS)
  assert.equal(m.git.calls[0].until, at(20))
  // 生成中再次检查：不重复开对话
  m.clock.now = at(20, 0, 15)
  await m.weekly.runDue()
  assert.equal(m.host.sessions.size, 1)
  const drafting = await m.agent.handle({ op: 'state' })
  assert.equal(drafting.weekly.projects[0].status, 'drafting')
  assert.equal(drafting.weekly.projects[0].sessionId, sessionId)

  const tool = toolFor(m)
  await assert.rejects(tool.execute({ body: '周报', projectId: 'p-other' }, { agent: { id: sessionId } }), /只能发布到本次周报的项目/)
  await assert.rejects(tool.execute({ body: '周报' }, { agent: { id: 'sess-unknown' } }), /不是项目周报对话/)
  await assert.rejects(tool.execute({ body: '周报', health: 'great' }, { agent: { id: sessionId } }), /health/)
  await assert.rejects(tool.execute({ body: '  ' }, { agent: { id: sessionId } }), /body/)
  assert.equal(m.linear.projectUpdateStore.length, 0, '被拒的调用没有发出任何 update')
  const published = await tool.execute({ body: '## 本周概况\n完成 A4A-7。' }, { agent: { id: sessionId } })
  assert.equal(published.health, 'onTrack')
  assert.equal(m.linear.projectUpdateStore.length, 1)
  assert.deepEqual([m.linear.projectUpdateStore[0].projectId, m.linear.projectUpdateStore[0].health], ['p-workbench', 'onTrack'])
  await assert.rejects(tool.execute({ body: '再发一次' }, { agent: { id: sessionId } }), /已经发布过/)
  // 同一周期再检查：不重复发布
  m.clock.now = at(21, 9)
  await m.weekly.runDue()
  assert.equal(m.host.sessions.size, 1)
  assert.equal(m.linear.projectUpdateStore.length, 1)
  const view = (await m.agent.handle({ op: 'state' })).weekly.projects[0]
  assert.equal(view.status, 'published')
  assert.equal(view.lastPublishedAt, iso(at(20, 0, 15)))
  assert.ok(view.lastUpdateUrl.includes('p-workbench'))
  // 下一周期从上次发布的周期结束时间开始
  m.clock.now = at(27, 0, 1)
  await m.weekly.runDue()
  // 下一期同样是发布时刻之前的 7 天，不接着上一期的截止时间
  assert.equal(m.activityCalls.at(-1).since, iso(at(27) - FIRST_PERIOD_MS))
  assert.equal(m.host.sessions.size, 2)
  const second = [...m.host.sessions.keys()][1]
  await tool.execute({ body: 'x', health: 'atRisk' }, { agent: { id: second } })
  assert.equal(m.linear.projectUpdateStore[1].health, 'atRisk')
})

test('DSH 当天没开：下次打开后补发一次（多周没开也只补最近一个周期）；开启前的发布时刻不补', async () => {
  const git = fakeGit({ ok: true, truncated: false, commits: [commit(3, at(10, 10))] })
  const m = await setup({ git, now: at(2, 9) })
  await enableFriday(m)
  // 11-06、11-13、11-20 三个周五都没开；11-23（周一）打开
  m.clock.now = at(23, 10)
  const first = await m.weekly.runDue()
  assert.equal(first.ran, 1)
  assert.equal(m.host.sessions.size, 1)
  assert.equal([...m.host.sessions.values()][0].title, 'workbench 周报 2026-11-23')
  assert.equal((await m.agent.store.load()).weekly.projects['p-workbench'].slot, '2026-11-20')
  const again = await m.weekly.runDue()
  assert.equal(again.ran, 0)
  assert.equal(m.host.sessions.size, 1)

  // 周三开启：上周五（开启前）不补，下周五才执行
  const late = await setup({ git, now: at(18, 9) })
  await enableFriday(late)
  late.clock.now = at(18, 10)
  assert.equal((await late.weekly.runDue()).ran, 0)
  late.clock.now = at(20, 18)
  assert.equal((await late.weekly.runDue()).ran, 1)
})

test('无变动跳过：没有提交也没有 issue 变动时不开对话、不发布，页面显示跳过；只处理配置了工作区的项目', async () => {
  const m = await setup()
  m.linear.setActivity('p-other', { issues: [{ id: 'o1', identifier: 'OPS-1', title: 'x', url: null, state: { name: 'Todo', type: 'unstarted' }, createdAt: iso(at(19, 9)), completedAt: null, canceledAt: null, history: [] }] })
  await enableFriday(m)
  m.clock.now = at(20, 18, 1)
  const result = await m.weekly.runDue()
  assert.deepEqual(result.results, { workbench: 'skipped' })
  assert.equal(m.host.sessions.size, 0)
  assert.equal(m.linear.projectUpdateStore.length, 0)
  assert.deepEqual(m.activityCalls.map((c) => c.projectId), ['p-workbench'], '没配工作区的项目 other 不查也不发')
  assert.deepEqual(m.git.calls.map((c) => c.cwd), ['/tmp/workbench'])
  const view = (await m.agent.handle({ op: 'state' })).weekly
  assert.deepEqual(view.projects.map((p) => [p.name, p.status]), [['workbench', 'skipped']])
  assert.deepEqual(view.projects.map((p) => [p.skip, p.existingUpdateUrl]), [['unchanged', null]])
  // 同一周期不再检查
  m.clock.now = at(20, 20)
  assert.equal((await m.weekly.runDue()).ran, 0)
})

test('git 读取失败视为没有 git 变动并记录原因；有 issue 变动时照常生成', async () => {
  const git = fakeGit({ ok: false, reason: '不是 git 仓库或无法读取：fatal: not a git repository', commits: [], truncated: false })
  const m = await setup({ git })
  await enableFriday(m)
  m.clock.now = at(20, 18, 1)
  assert.deepEqual((await m.weekly.runDue()).results, { workbench: 'skipped' })
  let view = (await m.agent.handle({ op: 'state' })).weekly.projects[0]
  assert.equal(view.status, 'skipped')
  assert.match(view.gitReason, /not a git repository/)

  const m2 = await setup({ git })
  m2.linear.setActivity('p-workbench', { comments: [{ createdAt: iso(at(19, 9)), isMe: false, issue: { id: 'w1', identifier: 'A4A-1', title: 't', url: null, state: { name: 'Todo', type: 'unstarted' } } }] })
  await enableFriday(m2)
  m2.clock.now = at(20, 18, 1)
  assert.deepEqual((await m2.weekly.runDue()).results, { workbench: 'drafting' })
  assert.ok([...m2.host.sessions.values()][0].messages[0].includes('提交：未读取（不是 git 仓库'))
  view = (await m2.agent.handle({ op: 'state' })).weekly.projects[0]
  assert.match(view.gitReason, /not a git repository/)
})

test('git 读取：参数数组、无 shell、超时与输出上限；不是仓库时给出原因；解析提交', async () => {
  const calls = []
  const records = (n) => Array.from({ length: n }, (_, i) => [SHA(i % 10), 'qqq', '2026-11-19T10:00:00+08:00', 'feat: x' + i].join('\x1f') + '\x1e\n').join('')
  const execFile = (file, args, options, cb) => {
    calls.push({ file, args, options })
    if (args.includes('rev-parse')) return cb(null, args[1] === '/not-repo' ? '' : 'true\n', '')
    cb(null, records(3), '')
  }
  const reader = createGitLog({ execFile, maxCommits: 2 })
  const ok = await reader.read('/repo', { since: at(13, 18), until: at(20, 18) })
  assert.deepEqual([ok.ok, ok.commits.length, ok.truncated], [true, 2, true])
  const log = calls.find((c) => c.args.includes('log'))
  assert.equal(log.file, 'git')
  assert.deepEqual(log.args.slice(0, 3), ['-C', '/repo', 'log'])
  assert.ok(log.args.includes('--since=' + iso(at(13, 18))))
  assert.ok(log.args.includes('--until=' + iso(at(20, 18))))
  assert.equal(log.options.shell, false)
  assert.ok(log.options.timeout > 0 && log.options.maxBuffer > 0)
  assert.equal((await reader.read('/not-repo', { since: 0, until: 1 })).ok, false)
  assert.equal((await reader.read('relative', { since: 0, until: 1 })).reason, '工作目录不是绝对路径')
  const failing = createGitLog({ execFile: (f, a, o, cb) => cb(Object.assign(new Error('Command failed'), { code: 128 }), '', 'fatal: not a git repository (or any of the parent directories): .git\n') })
  const failed = await failing.read('/x', { since: 0, until: 1 })
  assert.equal(failed.ok, false)
  assert.match(failed.reason, /not a git repository/)
  const timeout = createGitLog({ execFile: (f, a, o, cb) => cb(Object.assign(new Error('timeout'), { killed: true, signal: 'SIGTERM' }), '', '') })
  assert.match((await timeout.read('/x', { since: 0, until: 1 })).reason, /读取超时/)
  assert.equal(parseGitLog('garbage\x1e').length, 0)
})

test('汇总：周期内的新建、完成、取消、状态变化与评论；提交里提到的 issue；判定有无变动', () => {
  const period = { start: at(13, 18), end: at(20, 18) }
  const summary = buildSummary({
    project: { id: 'p', name: 'P' },
    period,
    git: { ok: true, truncated: false, commits: [commit(4, at(14, 9), 'chore: 关联 A4A-3 与 A4A-12')] },
    activity: {
      issues: [
        { id: 'a', identifier: 'A4A-3', title: 'a', url: null, state: { name: 'Canceled' }, createdAt: iso(at(1)), completedAt: null, canceledAt: iso(at(15)), history: [] },
        { id: 'b', identifier: 'A4A-12', title: 'b', url: null, state: { name: 'Done' }, createdAt: iso(at(1)), completedAt: iso(at(21)), canceledAt: null, history: [{ createdAt: iso(at(10)), from: { name: 'Todo' }, to: { name: 'Doing' } }] },
      ],
      comments: [],
      inProgress: [],
    },
  })
  assert.deepEqual(summary.issues.counts, { changed: 1, created: 0, completed: 0, canceled: 1, stateChanged: 0, commented: 0, inProgress: 0 })
  assert.deepEqual(summary.git.issueRefs, ['A4A-3', 'A4A-12'])
  assert.equal(hasChanges(summary), true)
  const none = buildSummary({ project: { id: 'p', name: 'P' }, period, git: { ok: false, reason: 'x' }, activity: { issues: [], comments: [], inProgress: [{ id: 'z', identifier: 'Z-1', title: 'z' }] } })
  assert.equal(hasChanges(none), false, '只有进行中、没有变动不算')
})

test('失败下次再试并显示原因；同一周期最多 3 次；对话超时没发布算失败并重开', async () => {
  const git = fakeGit({ ok: true, truncated: false, commits: [commit(5, at(19, 9))] })
  const m = await setup({ git })
  await enableFriday(m)
  await m.agent.coordinator.loadCatalog()
  m.linear.unreachable = true
  m.clock.now = at(20, 18, 1)
  assert.deepEqual((await m.weekly.runDue()).results, { workbench: 'failed' })
  let view = (await m.agent.handle({ op: 'state' })).weekly.projects[0]
  assert.equal(view.status, 'failed')
  assert.match(view.reason, /读取远端周报失败/)
  assert.equal(view.nextRetryAt, iso(at(20, 18, 1) + RETRY_MS))
  m.linear.unreachable = false
  m.clock.now = at(20, 18, 30)
  assert.equal((await m.weekly.runDue()).ran, 0, '重试间隔内不再试')
  m.clock.now = at(20, 19, 2)
  assert.deepEqual((await m.weekly.runDue()).results, { workbench: 'drafting' })
  // 对话 3 小时内没发布：记失败并开新对话（第 3 次）
  m.clock.now = at(20, 19, 2) + DRAFT_TIMEOUT_MS
  assert.deepEqual((await m.weekly.runDue()).results, { workbench: 'drafting' })
  assert.equal(m.host.sessions.size, 2)
  const [oldSession, newSession] = [...m.host.sessions.keys()]
  const tool = toolFor(m)
  await assert.rejects(tool.execute({ body: 'x' }, { agent: { id: oldSession } }), /不是项目周报对话|取代/)
  // 第 3 次也超时：同一周期不再尝试，页面显示原因
  m.clock.now += DRAFT_TIMEOUT_MS
  assert.equal((await m.weekly.runDue()).ran, 0)
  view = (await m.agent.handle({ op: 'state' })).weekly.projects[0]
  assert.equal(view.status, 'failed')
  assert.match(view.reason, /没有发布/)
  assert.equal(view.nextRetryAt, null)
  await assert.rejects(tool.execute({ body: 'x' }, { agent: { id: newSession } }), /已失效/)

  // 项目列表读不到（Linear 不可达）时说明原因
  const m2 = await setup({ git })
  await enableFriday(m2)
  m2.linear.unreachable = true
  m2.clock.now = at(20, 18, 1)
  assert.equal((await m2.weekly.runNow('workbench')).status, 'failed')
  assert.match((await m2.weekly.view()).projects[0].reason, /读取 Linear 项目列表失败/)
})

test('立即生成：用户操作同样受变动判定约束；关闭自动发布时也可用；只认配置了工作区的项目', async () => {
  const git = fakeGit({ ok: true, truncated: false, commits: [] })
  const m = await setup({ git })
  const skipped = await m.agent.handle({ op: 'weeklyRun', project: 'workbench' })
  assert.equal(skipped.ok, true)
  assert.equal(skipped.weekly.projects[0].status, 'skipped')
  assert.equal(m.host.sessions.size, 0)
  assert.equal((await m.agent.handle({ op: 'weeklyRun', project: 'other' })).ok, false)
  assert.equal((await m.agent.handle({ op: 'weeklyRun' })).ok, false)
  git.result = { ok: true, truncated: false, commits: [commit(6, at(16, 8))] }
  const drafting = await m.agent.handle({ op: 'weeklyRun', project: 'p-workbench' })
  assert.equal(drafting.weekly.projects[0].status, 'drafting')
  assert.equal(m.host.sessions.size, 1)
  // 手动生成记在当前周期：开启自动发布后同一周期不再自动执行
  await enableFriday(m)
  assert.equal((await m.weekly.runDue()).ran, 0)
})

test('宿主没有会话服务时退回模板直接发布汇总', async () => {
  const host = new MockHost()
  host.createSession = async () => {
    throw Object.assign(new Error('宿主未提供会话服务'), { code: 'unavailable' })
  }
  const m = await setup({ host, git: fakeGit({ ok: true, truncated: false, commits: [commit(7, at(19, 9), 'feat: 周报')] }) })
  await enableFriday(m)
  m.clock.now = at(20, 18, 1)
  assert.deepEqual((await m.weekly.runDue()).results, { workbench: 'published' })
  assert.equal(m.linear.projectUpdateStore.length, 1)
  assert.ok(m.linear.projectUpdateStore[0].body.includes('feat: 周报'))
  assert.equal((await m.agent.store.load()).weekly.projects['p-workbench'].via, 'template')
  assert.ok(m.linear.projectUpdateStore[0].body.endsWith(weeklyMarker('p-workbench', calendarWeek(m.clock.now))))
})

const changedGit = () => fakeGit({ ok: true, truncated: false, commits: [commit(8, at(19, 9))] })
const remoteWeekly = (now, projectId = 'p-workbench', body = '## 人工项目周报\n本周工作') => ({
  id: 'remote-weekly', projectId, body, createdAt: iso(now), url: 'https://linear.app/ai4e/project/' + projectId + '/updates#remote-weekly', author: { id: 'human-not-dsh' },
})

async function draft(m) {
  assert.equal((await m.weekly.runNow('workbench')).status, 'drafting')
  return [...m.host.sessions.keys()].at(-1)
}

for (const mode of ['manual', 'auto']) {
  test('远端本周周报阻止' + mode + '读取事实与新建对话（不按作者过滤，清空本地状态后仍有效）', async () => {
    const m = await setup({ git: changedGit() })
    await enableFriday(m)
    m.clock.now = at(20, 18, 1)
    m.linear.projectUpdateStore.push(remoteWeekly(m.clock.now))
    for (let restart = 0; restart < 2; restart += 1) {
      if (restart) await m.agent.store.update((state) => { state.weekly.projects = {} })
      const result = mode === 'manual' ? await m.weekly.runNow('workbench') : await m.weekly.runDue()
      assert.equal(mode === 'manual' ? result.status : result.results.workbench, 'skipped')
      assert.equal(m.git.calls.length, 0)
      assert.equal(m.activityCalls.length, 0)
      assert.equal(m.host.sessions.size, 0)
      assert.equal(m.linear.calls.filter((call) => call === 'createProjectUpdate').length, 0)
      const record = (await m.agent.store.load()).weekly.projects['p-workbench']
      assert.equal(record.status, 'skipped')
      assert.match(record.reason, /已有远端周报/)
      assert.equal(record.lastPublishedAt, undefined, '不能伪装为本次新发布')
    }
  })
}

test('页面区分两种跳过：本周远端已有周报（带那条周报的链接）与本周期无变动；没读事实的跳过不留上个周期的提交与 issue 数', async () => {
  const m = await setup({ git: changedGit() })
  await enableFriday(m)
  m.clock.now = at(13, 18, 1)
  assert.equal(await draft(m) !== undefined, true)
  const before = (await m.agent.store.load()).weekly.projects['p-workbench']
  assert.equal(before.counts.commits, 1, '上个周期读到过提交')
  // 下一个周期：远端本周已有别人发的周报，本机有提交也不重复发；这不是「无变动」
  m.clock.now = at(20, 18, 1)
  m.linear.projectUpdateStore.push(remoteWeekly(m.clock.now))
  assert.equal((await m.weekly.runNow('workbench')).status, 'skipped')
  let row = (await m.agent.handle({ op: 'state' })).weekly.projects[0]
  assert.deepEqual([row.status, row.skip, row.existingUpdateUrl], ['skipped', 'existing', 'https://linear.app/ai4e/project/p-workbench/updates#remote-weekly'])
  const record = (await m.agent.store.load()).weekly.projects['p-workbench']
  assert.deepEqual([record.counts, record.gitReason], [null, null], '这次没有读 git 与 issue')
  // 再下一个周期：远端没有本周周报，本机也没有变动 —— 才是「无变动」，不沿用上次的远端标记
  m.git.result = { ok: true, commits: [], truncated: false }
  m.clock.now = at(27, 18, 1)
  assert.equal((await m.weekly.runNow('workbench')).status, 'skipped')
  row = (await m.agent.handle({ op: 'state' })).weekly.projects[0]
  assert.deepEqual([row.status, row.skip, row.existingUpdateUrl], ['skipped', 'unchanged', null])
})

for (const mode of ['manual', 'auto']) {
  test('远端未知或缺失 provider 时' + mode + '失败关闭：不读取事实、不创建、不发布', async () => {
    for (const provider of [undefined, async () => { throw new Error('remote-query-failed') }, async () => ({ updates: [], pageInfo: {} })]) {
      const m = await setup({ git: changedGit() })
      await enableFriday(m)
      m.clock.now = at(20, 18, 1)
      m.linear.projectUpdates = provider
      const result = mode === 'manual' ? await m.weekly.runNow('workbench') : await m.weekly.runDue()
      assert.equal(mode === 'manual' ? result.status : result.results.workbench, 'failed')
      assert.equal(m.git.calls.length, 0)
      assert.equal(m.activityCalls.length, 0)
      assert.equal(m.host.sessions.size, 0)
      assert.equal(m.linear.projectUpdateStore.length, 0)
      assert.match((await m.agent.store.load()).weekly.projects['p-workbench'].reason, /读取远端周报失败/)
    }
  })
}

test('草稿之后远端新增周报：工具明确 skipped，不能宣告新发布或重复调用', async () => {
  const m = await setup({ now: at(20, 18), git: changedGit() })
  const sessionId = await draft(m)
  m.linear.projectUpdateStore.push(remoteWeekly(m.clock.now))
  const result = await toolFor(m).execute({ body: '## 周报\n事实' }, { agent: { id: sessionId } })
  assert.equal(result.status, 'skipped')
  assert.equal(result.skipped, true)
  assert.equal(result.reason, 'already-weekly')
  assert.equal(result.existingProjectUpdateId, 'remote-weekly')
  assert.equal(result.projectUpdateId, undefined)
  assert.equal(result.done, undefined)
  assert.equal(m.linear.calls.filter((call) => call === 'createProjectUpdate').length, 0)
  await assert.rejects(m.weekly.publish(sessionId, { body: '重试' }), /已失效/)
})

test('发布前查远端失败保留草稿供重试；用户自带系统标记被拒绝', async () => {
  const m = await setup({ now: at(20, 18), git: changedGit() })
  const sessionId = await draft(m)
  const provider = m.linear.projectUpdates
  m.linear.projectUpdates = async () => { throw new Error('query-down') }
  await assert.rejects(toolFor(m).execute({ body: '周报' }, { agent: { id: sessionId } }), /读取远端周报失败/)
  assert.equal((await m.agent.store.load()).weekly.projects['p-workbench'].status, 'drafting')
  assert.equal(m.linear.projectUpdateStore.length, 0)
  m.linear.projectUpdates = provider
  await assert.rejects(m.weekly.publish(sessionId, { body: markWeeklyBody('x', 'p-workbench', m.clock.now) }), /不能自带系统/)
  assert.equal(m.linear.projectUpdateStore.length, 0)
  const result = await m.weekly.publish(sessionId, { body: '真实周报' })
  assert.ok(result.projectUpdateId)
  assert.ok(m.linear.projectUpdateStore[0].body.endsWith(weeklyMarker('p-workbench', calendarWeek(m.clock.now))))
})

for (const outcome of ['duplicate', 'unknown']) {
  test('模板发布前二次远端检查：' + outcome + '不产生新发布', async () => {
    const host = new MockHost()
    const m = await setup({ now: at(20, 18), git: changedGit(), host })
    host.createSession = async () => {
      if (outcome === 'duplicate') m.linear.projectUpdateStore.push(remoteWeekly(m.clock.now))
      else m.linear.projectUpdates = async () => { throw new Error('late-query-down') }
      throw Object.assign(new Error('no-session-service'), { code: 'unavailable' })
    }
    assert.equal((await m.weekly.runNow('workbench')).status, outcome === 'duplicate' ? 'skipped' : 'failed')
    assert.equal(m.linear.calls.filter((call) => call === 'createProjectUpdate').length, 0)
    assert.equal((await m.agent.store.load()).weekly.projects['p-workbench'].lastPublishedAt, undefined)
  })
}

test('并发发布仍只占位一次；远端检查在本地原子 claim 之后', async () => {
  const m = await setup({ now: at(20, 18), git: changedGit() })
  const sessionId = await draft(m)
  const provider = m.linear.projectUpdates.bind(m.linear)
  let release
  const held = new Promise((resolve) => { release = resolve })
  let observed
  const entered = new Promise((resolve) => { observed = resolve })
  m.linear.projectUpdates = async (...args) => { observed(); await held; return provider(...args) }
  const first = m.weekly.publish(sessionId, { body: '第一份' })
  await entered
  const duplicate = assert.rejects(m.weekly.publish(sessionId, { body: '重复' }), /已经发布过|正在发布/)
  release()
  await first
  await duplicate
  assert.equal(m.linear.projectUpdateStore.length, 1)
})

test('项目隔离：其他项目的周报不阻止当前项目生成和发布', async () => {
  const m = await setup({ now: at(20, 18), git: changedGit() })
  m.linear.projectUpdateStore.push(remoteWeekly(m.clock.now, 'p-other'))
  const sessionId = await draft(m)
  await m.weekly.publish(sessionId, { body: '当前项目周报' })
  assert.deepEqual(m.linear.projectUpdateStore.map((entry) => entry.projectId), ['p-other', 'p-workbench'])
})

test('发布使用当前日历周而非草稿/调度周期：跨周重复阻止，旧周更新不阻止', async () => {
  for (const currentDuplicate of [false, true]) {
    const m = await setup({ now: at(22, 23, 59), git: changedGit() })
    const sessionId = await draft(m)
    m.linear.projectUpdateStore.push(remoteWeekly(m.clock.now))
    m.clock.now = at(23)
    if (currentDuplicate) m.linear.projectUpdateStore.push({ ...remoteWeekly(m.clock.now), id: 'new-week-weekly' })
    const result = await m.weekly.publish(sessionId, { body: '跨周发布' })
    if (currentDuplicate) {
      assert.equal(result.skipped, true)
      assert.equal(m.linear.projectUpdateStore.length, 2)
    } else {
      assert.ok(result.projectUpdateId)
      assert.ok(m.linear.projectUpdateStore.at(-1).body.endsWith(weeklyMarker('p-workbench', calendarWeek(m.clock.now))))
    }
  }
})

test('远端读取跨过周一边界会重新检查新周，发现新周周报时不发布', async () => {
  const m = await setup({ now: at(22, 23, 59), git: changedGit() })
  const sessionId = await draft(m)
  const provider = m.linear.projectUpdates.bind(m.linear)
  let reads = 0
  m.linear.projectUpdates = async (...args) => {
    reads += 1
    if (reads === 1) {
      m.clock.now = at(23)
      return { updates: [], pageInfo: { hasNextPage: false, endCursor: null } }
    }
    return provider(...args)
  }
  m.linear.projectUpdateStore.push(remoteWeekly(at(23)))
  const result = await m.weekly.publish(sessionId, { body: '周报' })
  assert.equal(reads, 2)
  assert.equal(result.skipped, true)
  assert.equal(m.linear.calls.filter((call) => call === 'createProjectUpdate').length, 0)
})

for (const outcome of ['empty', 'error', 'duplicate']) {
  test('远端检查挂起后草稿被替换：' + outcome + '不发布也不覆盖新草稿', async () => {
    const m = await setup({ now: at(20, 18), git: changedGit() })
    const sessionId = await draft(m)
    let release
    const held = new Promise((resolve) => { release = resolve })
    let observed
    const entered = new Promise((resolve) => { observed = resolve })
    m.linear.projectUpdates = async () => {
      observed()
      await held
      if (outcome === 'error') throw new Error('remote-down')
      return { updates: outcome === 'duplicate' ? [remoteWeekly(m.clock.now)] : [], pageInfo: { hasNextPage: false, endCursor: null } }
    }
    const pending = m.weekly.publish(sessionId, { body: '过期草稿' })
    await entered
    await m.agent.store.update((state) => {
      state.weekly.projects['p-workbench'] = { ...state.weekly.projects['p-workbench'], status: 'drafting', sessionId: 'replacement-session', reason: 'new-draft' }
    })
    release()
    await assert.rejects(pending, /取代|读取远端周报失败/)
    const record = (await m.agent.store.load()).weekly.projects['p-workbench']
    assert.equal(record.sessionId, 'replacement-session')
    assert.equal(record.status, 'drafting')
    assert.equal(record.reason, 'new-draft')
    assert.equal(m.linear.projectUpdateStore.length, 0)
    assert.equal(m.linear.calls.filter((call) => call === 'createProjectUpdate').length, 0)
  })
}

for (const outcome of ['duplicate', 'new-week-duplicate', 'error']) {
  test('事实汇总期间远端变化：创建会话前最终检查 ' + outcome, async () => {
    const m = await setup({ now: at(22, 23, 59), git: changedGit() })
    const activity = m.linear.projectActivity.bind(m.linear)
    m.linear.projectActivity = async (...args) => {
      const facts = await activity(...args)
      if (outcome === 'new-week-duplicate') m.clock.now = at(23)
      if (outcome === 'error') m.linear.projectUpdates = async () => { throw new Error('late-query-down') }
      else m.linear.projectUpdateStore.push(remoteWeekly(m.clock.now))
      return facts
    }
    assert.equal((await m.weekly.runNow('workbench')).status, outcome === 'error' ? 'failed' : 'skipped')
    assert.equal(m.git.calls.length, 1)
    assert.equal(m.host.sessions.size, 0)
    assert.equal(m.linear.calls.filter((call) => call === 'createProjectUpdate').length, 0)
  })
}

test('创建请求尚未远端可见时立即生成必须排队，发布完成后远端周报阻止替换草稿', async () => {
  const m = await setup({ now: at(20, 18), git: changedGit() })
  const sessionId = await draft(m)
  const create = m.linear.createProjectUpdate.bind(m.linear)
  let release
  const held = new Promise((resolve) => { release = resolve })
  let observed
  const entered = new Promise((resolve) => { observed = resolve })
  m.linear.createProjectUpdate = async (...args) => {
    observed()
    await held
    return create(...args)
  }
  const publishing = m.weekly.publish(sessionId, { body: '唯一周报' })
  await entered
  let generated = false
  const generating = m.weekly.runNow('workbench').then((result) => { generated = true; return result })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(generated, false, '立即生成等待正在发布的请求，不读取尚无新update的远端')
  assert.equal(m.host.sessions.size, 1)
  assert.equal(m.linear.projectUpdateStore.length, 0)
  assert.equal((await m.agent.store.load()).weekly.projects['p-workbench'].sessionId, sessionId)
  release()
  const published = await publishing
  assert.ok(published.projectUpdateId)
  assert.equal((await generating).status, 'skipped')
  assert.equal(m.host.sessions.size, 1)
  assert.equal(m.linear.projectUpdateStore.length, 1)
  assert.equal(m.linear.calls.filter((call) => call === 'createProjectUpdate').length, 1)
})

test('周期固定 7 天：自动发布取发布时刻之前的一周，漏发多周也不累积；立即生成取此刻之前的一周', async () => {
  const m = await setup({ now: at(16, 9), git: fakeGit({ ok: true, commits: [commit(1, at(19, 3))], truncated: false }) })
  await enableFriday(m)
  const target = (await m.weekly.targets())[0]
  // 上一次周报的截止时间在三周前：旧逻辑会把这三周都算进来
  await m.weekly.store.update((s) => { s.weekly = s.weekly ?? {}; s.weekly.projects = { ...(s.weekly.projects ?? {}), [m.weekly.recordKey(target)]: { slot: '2026-10-30', status: 'published', lastPeriodEnd: iso(at(1)) } } })
  m.clock.now = at(20, 6, 30)
  await m.weekly.runDue()
  assert.deepEqual([m.git.calls[0].since, m.git.calls[0].until], [at(20) - PERIOD_MS, at(20)])
  assert.equal(PERIOD_MS, 7 * 24 * 60 * 60_000)
  const manual = await setup({ now: at(18, 20, 28), git: fakeGit({ ok: true, commits: [commit(2, at(17, 3))], truncated: false }) })
  assert.equal((await manual.weekly.runNow('workbench')).ok, true)
  assert.deepEqual([manual.git.calls[0].since, manual.git.calls[0].until], [at(18, 20, 28) - PERIOD_MS, at(18, 20, 28)])
  assert.deepEqual([manual.activityCalls[0].since, manual.activityCalls[0].until], [iso(at(18, 20, 28) - PERIOD_MS), iso(at(18, 20, 28))])
})

test('PR 读取：gh pr list 参数数组、无 shell、在工作区目录执行；只留周期内新建、合并或关闭的；失败给出原因', async () => {
  const since = at(13), until = at(20)
  const calls = []
  const list = [
    { number: 12, title: '合并的', body: '做了 A', state: 'MERGED', createdAt: iso(at(10)), mergedAt: iso(at(15)), closedAt: iso(at(15)), url: 'https://github.com/o/r/pull/12', author: { login: 'qqq' }, baseRefName: 'main', headRefName: 'develop' },
    { number: 13, title: '新开的', body: '', state: 'OPEN', createdAt: iso(at(19)), mergedAt: null, closedAt: null, url: 'https://github.com/o/r/pull/13', author: { login: 'ppp' }, baseRefName: 'develop', headRefName: 'feat' },
    { number: 14, title: '关掉没合', body: 'x', state: 'CLOSED', createdAt: iso(at(2)), mergedAt: null, closedAt: iso(at(14)), url: null, author: null, baseRefName: 'develop', headRefName: 'old' },
    { number: 9, title: '周期外只被更新', body: 'x', state: 'OPEN', createdAt: iso(at(1)), mergedAt: null, closedAt: null },
    { title: '没有编号' },
  ]
  const execFile = (file, args, options, done) => { calls.push({ file, args, options }); done(null, JSON.stringify(list), '') }
  const result = await createPrList({ execFile }).read('/tmp/repo', { since, until })
  assert.equal(result.ok, true)
  assert.deepEqual(result.prs.map((p) => [p.number, p.state, p.merged, p.created, p.closed]), [[12, 'merged', true, false, false], [13, 'open', false, true, false], [14, 'closed', false, false, true]])
  assert.deepEqual([result.prs[0].author, result.prs[0].base, result.prs[0].head, result.prs[0].body], ['qqq', 'main', 'develop', '做了 A'])
  assert.equal(calls[0].file, 'gh')
  assert.deepEqual(calls[0].args.slice(0, 8), ['pr', 'list', '--state', 'all', '--limit', '100', '--search', 'updated:>=2026-11-13'])
  assert.deepEqual([calls[0].options.cwd, calls[0].options.shell, calls[0].options.timeout > 0, calls[0].options.maxBuffer > 0], ['/tmp/repo', false, true, true])
  assert.equal((await createPrList({ execFile: (f, a, o, done) => done(Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }), '', '') }).read('/tmp/repo', { since, until })).reason, '找不到 gh')
  assert.match((await createPrList({ execFile: (f, a, o, done) => done(new Error('exit 1'), '', 'gh: To get started with GitHub CLI, please run:  gh auth login\n') }).read('/tmp/repo', { since, until })).reason, /^gh pr list 失败：gh: To get started/)
  assert.equal((await createPrList({ execFile }).read('relative', { since, until })).ok, false)
  assert.deepEqual(parsePrList('not json', { since, until }), { ok: false, reason: 'gh 返回的不是 PR 列表', prs: [], truncated: false })
  assert.equal(parsePrList(JSON.stringify(Array.from({ length: 100 }, (_v, i) => ({ number: i + 1, createdAt: iso(at(15)) }))), { since, until }).truncated, true)
})

test('材料与提示词：带 issue 描述、周期内评论和 PR 正文；周期按本机时区显示；要求按主题总结而不是罗列', () => {
  const period = { start: Date.UTC(2026, 11, 6, 20, 28), end: Date.UTC(2026, 11, 13, 20, 28), timeZone: 'Asia/Shanghai' }
  const mid = iso(Date.UTC(2026, 11, 10))
  const activity = {
    issues: [{ id: 'i1', identifier: 'A4A-2324', title: '数据库存储精简', url: 'https://l/A4A-2324', state: { name: 'In Progress', type: 'started' }, description: '业务表直读写，原始层退役。\n\n\n\n分三步。', createdAt: mid, completedAt: null, canceledAt: null, history: [] }],
    comments: [{ createdAt: mid, body: '预报已改为直接读写 forecast 表', isMe: false, issue: { id: 'i1', identifier: 'A4A-2324', title: '数据库存储精简' } }, { createdAt: iso(Date.UTC(2026, 10, 1)), body: '周期外的评论', isMe: false, issue: { id: 'i1', identifier: 'A4A-2324', title: '数据库存储精简' } }],
    inProgress: [{ id: 'i1', identifier: 'A4A-2324', title: '数据库存储精简', state: { name: 'In Progress', type: 'started' }, description: '业务表直读写' }, { id: 'i2', identifier: 'A4A-2130', title: '双源回测', state: { name: 'In Progress', type: 'started' }, description: '温度与 crypto 方案' }],
    truncated: false,
  }
  const prs = { ok: true, truncated: false, prs: [{ number: 77, title: '发布 0.6.0', body: 'p'.repeat(3000), state: 'merged', created: true, merged: true, closed: false, url: 'https://github.com/o/r/pull/77', author: 'qqq', base: 'main', head: 'develop' }] }
  const summary = buildSummary({ project: { id: 'p', name: 'polygraph' }, period, git: { ok: true, commits: [commit(1, Date.UTC(2026, 11, 9), 'feat: forecast 直写 A4A-2324')], truncated: false }, activity, prs })
  assert.deepEqual([summary.period.timeZone, summary.prs.count, summary.changes.prs], ['Asia/Shanghai', 1, true])
  assert.equal(summary.issues.changed[0].description, '业务表直读写，原始层退役。\n\n分三步。')
  assert.deepEqual(summary.issues.changed[0].commentTexts, ['预报已改为直接读写 forecast 表'])
  assert.equal(summary.prs.list[0].body.length, 1201)
  const facts = summaryMarkdown(summary)
  assert.ok(facts.includes('- 周期：2026-12-07 04:28 至 2026-12-14 04:28（Asia/Shanghai；2026-12-06T20:28:00.000Z – 2026-12-13T20:28:00.000Z）'), facts.split('\n')[1])
  assert.ok(facts.includes('- PR：本周期新建、合并或关闭 1 个'))
  const detail = detailMarkdown(summary)
  for (const needle of ['#### A4A-2324 数据库存储精简', '> 业务表直读写，原始层退役。', '> 预报已改为直接读写 forecast 表', '### 进行中 issue 的描述', '#### A4A-2130 双源回测', '### PR（1）', '#### #77 发布 0.6.0（本周期合并、本周期新建；develop → main；qqq）']) assert.ok(detail.includes(needle), needle)
  assert.ok(!detail.includes('周期外的评论'))
  const prompt = reportPrompt(summary)
  for (const needle of [detail, '按内容归并成几个进展主题', '不要把 issue、PR 或提交逐条罗列成清单', '每个 issue 和每个 PR 都要落在某个主题里', '不要拿「完成 N 个 issue」这类计数当结论', '只用上面材料里的事实']) assert.ok(prompt.includes(needle), needle.slice(0, 30))
  // 只有 PR 变动也算有变动；没读到 PR 时写明原因；issue 很多时每个摘录变短，材料总长有界
  assert.equal(hasChanges(buildSummary({ project: { id: 'p', name: 'x' }, period, git: { ok: true, commits: [], truncated: false }, activity: { issues: [], comments: [], inProgress: [], truncated: false }, prs })), true)
  assert.ok(summaryMarkdown(buildSummary({ project: { id: 'p', name: 'x' }, period, git: { ok: true, commits: [], truncated: false }, activity: { issues: [], comments: [], inProgress: [], truncated: false }, prs: { ok: false, reason: '找不到 gh', prs: [], truncated: false } })).includes('- PR：未读取（找不到 gh）'))
  const many = buildSummary({ project: { id: 'p', name: 'x' }, period, git: { ok: true, commits: [], truncated: false }, prs: null, activity: { comments: [], inProgress: [], truncated: false, issues: Array.from({ length: 100 }, (_v, i) => ({ id: 'm' + i, identifier: 'A4A-' + (3000 + i), title: 't', state: { name: 'Todo', type: 'unstarted' }, description: 'd'.repeat(5000), createdAt: mid, completedAt: null, canceledAt: null, history: [] })) } })
  assert.ok(detailMarkdown(many).length < 60_000)
  assert.equal(zoneStamp(Date.UTC(2026, 11, 13, 20, 28), 'Asia/Shanghai'), '2026-12-14 04:28')
  assert.equal(zoneStamp(Date.UTC(2026, 11, 13, 20, 28), 'No/Such_Zone'), '2026-12-13 20:28')
})

test('取消委托后停止的 issue 随后在 Linear 完成：低频重新读取状态，不再停在停止那一刻的状态', async () => {
  const m = await setup()
  m.linear.addIssue({ id: 'i-9', identifier: 'A4A-9', title: '侧栏补丁' })
  await m.agent.coordinator.runRound()
  m.linear.setDelegate('i-9', null)
  await m.agent.coordinator.runRound()
  let record = await m.agent.coordinator.record('i-9')
  assert.deepEqual([record.phase, record.stopReason], ['stopped', 'undelegated'])
  // 停止后状态变化：下一轮读到；一小时内不重复读
  m.linear.setState('i-9', 's-progress')
  await m.agent.coordinator.runRound()
  record = await m.agent.coordinator.record('i-9')
  assert.deepEqual([record.stateName, record.stopReason, typeof record.stoppedCheckedAt], ['In Progress', 'undelegated', 'string'])
  m.linear.setState('i-9', 's-done')
  await m.agent.coordinator.runRound()
  assert.equal((await m.agent.coordinator.record('i-9')).stateName, 'In Progress')
  m.clock.now += STOPPED_RECHECK_MS + 1000
  await m.agent.coordinator.runRound()
  record = await m.agent.coordinator.record('i-9')
  assert.deepEqual([record.phase, record.stateName, record.stateType, record.stopReason], ['stopped', 'Done', 'completed', 'completed'])
  // 已结束的不再读
  const before = m.linear.appCalls().length
  m.clock.now += STOPPED_RECHECK_MS * 3
  await m.agent.coordinator.runRound()
  assert.equal((await m.agent.coordinator.record('i-9')).stoppedCheckedAt, record.stoppedCheckedAt)
  assert.ok(m.linear.appCalls().length >= before)
})

test('材料列出周期内的全部提交（上限 300），不只最近 50 个', () => {
  const period = { start: at(13), end: at(20), timeZone: 'UTC' }
  const commits = Array.from({ length: 97 }, (_v, i) => ({ sha: String(i).padStart(40, '0'), author: 'qqq', date: iso(at(14) + i * 60_000), subject: 'feat: 第 ' + i + ' 个改动' }))
  const summary = buildSummary({ project: { id: 'p', name: 'x' }, period, git: { ok: true, commits, truncated: false }, activity: { issues: [], comments: [], inProgress: [], truncated: false }, prs: null })
  assert.equal(summary.git.commits.length, 97)
  const facts = summaryMarkdown(summary)
  assert.ok(facts.includes('第 0 个改动') && facts.includes('第 96 个改动'))
  assert.ok(!facts.includes('另有'))
  const many = buildSummary({ project: { id: 'p', name: 'x' }, period, git: { ok: true, commits: Array.from({ length: 320 }, (_v, i) => ({ ...commits[0], sha: String(i).padStart(40, '0'), subject: 's'.repeat(400) })), truncated: false }, activity: { issues: [], comments: [], inProgress: [], truncated: false }, prs: null })
  assert.deepEqual([many.git.count, many.git.commits.length, many.git.commits[0].subject.length], [320, MAX_COMMITS_LISTED, 160])
  assert.ok(summaryMarkdown(many).includes('另有 20 个'))
})

test('检查间隔一小时：发布时刻过后一小时内的检查就会执行，不到期的检查不读事实', async () => {
  assert.equal(WEEKLY_CHECK_MS, 60 * 60_000)
  const m = await setup({ now: at(16, 9), git: fakeGit({ ok: true, commits: [commit(1, at(19, 3))], truncated: false }) })
  await enableFriday(m)
  // 发布时刻前的整点检查：不读 git、不查项目动态
  for (const minute of [0, 60, 120]) { m.clock.now = at(19, 21) + minute * 60_000; await m.weekly.runDue() }
  assert.deepEqual([m.git.calls.length, m.activityCalls.length], [0, 0])
  // 周五 00:00 过后的下一次整点检查
  m.clock.now = at(20, 0, 40)
  const result = await m.weekly.runDue()
  assert.deepEqual(result.results, { workbench: 'drafting' })
  assert.equal(m.git.calls.length, 1)
})
