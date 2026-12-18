/**
 * 项目周报（Linear A4A-2133）：每周在选定的周几与时刻，为「项目目录」里配置了本机工作区的 Linear 项目写一份周报，
 * 发布为 Linear Project update（应用 dsh 身份）。
 * - 周期：上一次成功发布的周期结束时间（首次为 7 天前）到本次检查时间；
 * - 变动判定（确定性）：git —— 工作区仓库本周期有新提交（git log --since/--until，参数数组、无 shell、超时、输出上限；
 *   不是 git 仓库或读取失败视为没有 git 变动并记录原因）；issue —— 项目里本周期有新建、状态变化、完成 / 取消或评论的 issue
 *   （一次低频 GraphQL 查询，不计入每轮 1 个请求）。两者都没有就跳过（「本周无变动，未发布」）；
 *   本周远端已有周报时也跳过，但那是另一种跳过（「本周已有周报，未重复发布」），发生在读取 git 与 issue 之前；
 * - 内容：插件先汇总事实（提交列表与数量、涉及的 issue、完成 / 新增 / 进行中数量），再在项目工作区开一个专用对话
 *   （标题「<项目名> 周报 <日期>」），由 AI 按汇总写中文周报，并用 linear_weekly_report_publish 发布（只能发到该项目、只发一次）；
 *   宿主不提供会话服务时退回模板直接发布；
 * - 调度：每 WEEKLY_CHECK_MS 检查一次（定时器由插件 ctx.effect 托管），到所选周几与时刻后执行；DSH 当天没开时下次打开后
 *   补发一次（只补最近一个周期）；同一周期不重复发布；失败在 RETRY_MS 后重试，同一周期最多 MAX_ATTEMPTS 次，页面显示原因。
 * 设置与每个项目的发布记录存在插件状态文件 state.json 的 weekly 下（见 store.js）。
 */
import { execFile as nodeExecFile } from 'node:child_process'
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import { errorSummary, isAuthError, LinearError } from './errors.js'
import { toPortablePath } from './home-path.js'
import { mergeProjects } from './sync.js'
import { conversationModel, routeProblem } from './models.js'
import { calendarWeek, findExistingWeeklyUpdate, markWeeklyBody } from './weekly-dedup.js'

/** 周几：1 = 周一 … 7 = 周日 */
export const WEEKDAYS = Object.freeze([1, 2, 3, 4, 5, 6, 7])
/** 固定发布时刻：UTC 周一 00:00（不可配置） */
export const WEEKLY_TIME = '00:00'
export const DEFAULT_WEEKLY = Object.freeze({ enabled: true, weekday: 1 })
/** 后台检查间隔与 DSH 启动后的首次检查。每小时一次：到了发布时刻一小时内就执行，不到期的检查只读本地记录。 */
export const WEEKLY_CHECK_MS = 60 * 60_000
export const WEEKLY_FIRST_CHECK_MS = 60_000
/** 第一次发布的周期长度 */
/** 周报周期固定 7 天：发布时刻（立即生成时为此刻）之前的一周，不随上次周报的截止时间累积。 */
export const PERIOD_MS = 7 * 24 * 60 * 60_000
export const FIRST_PERIOD_MS = PERIOD_MS
/** 写周报用的正文预算：issue 越多每个摘录越短，材料总长有界。 */
const TEXT_BUDGET = 40_000
const MAX_COMMENT_TEXTS = 5
const PR_BODY = 1200
const clip = (text, max) => {
  const s = String(text ?? '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim()
  return s.length > max ? s.slice(0, max) + '…' : s
}
/** 失败后多久重试；同一周期最多尝试几次 */
export const RETRY_MS = 60 * 60_000
export const MAX_ATTEMPTS = 3
/** 周报对话多久没有发布算失败（下次检查重新开一个对话） */
export const DRAFT_TIMEOUT_MS = 3 * 60 * 60_000
export const HEALTHS = Object.freeze(['onTrack', 'atRisk', 'offTrack'])
export const MAX_BODY = 20_000
/** 汇总里最多列出的提交与 issue 数（数量照实统计） */
export const MAX_LISTED = 50
/** 提交在材料里逐条列出的上限：周报要覆盖整个周期的提交，不能只看最近 50 个。 */
export const MAX_COMMITS_LISTED = 300
const ISSUE_REF_RE = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/g

// ---------------------------------------------------------------- 设置

/**
 * 页面保存的周报设置：{enabled: boolean, weekday: 1–7}；缺省字段取 base。发布时刻固定为 UTC 00:00。
 * @returns {{ok: true, settings: object} | {ok: false, errors: {field: string, message: string}[]}}
 */
export function validateWeeklySettings(input, base = DEFAULT_WEEKLY) {
  const value = input && typeof input === 'object' && !Array.isArray(input) ? input : null
  if (!value) return { ok: false, errors: [{ field: 'settings', message: '周报设置格式无效' }] }
  const errors = []
  const enabled = value.enabled === undefined ? base.enabled : value.enabled
  if (typeof enabled !== 'boolean') errors.push({ field: 'enabled', message: '「更新项目周报」只能是开或关' })
  const weekday = value.weekday === undefined ? base.weekday : value.weekday
  if (!Number.isInteger(weekday) || !WEEKDAYS.includes(weekday)) errors.push({ field: 'weekday', message: '周几只能是周一到周日（1–7）' })
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, settings: { enabled, weekday } }
}

/** 插件配置（cordis）weeklyReport：不合法时抛错。 */
export function weeklyConfig(raw) {
  if (raw === undefined || raw === null) return { ...DEFAULT_WEEKLY }
  const result = validateWeeklySettings(raw)
  if (!result.ok) throw new TypeError(`linear-agent: config.weeklyReport ${result.errors.map((e) => e.message).join('；')}`)
  return result.settings
}

// ---------------------------------------------------------------- 调度（UTC）

const pad = (n) => String(n).padStart(2, '0')

/** UTC 日期 YYYY-MM-DD（周期键与对话标题用）。 */
export function localDate(ms) {
  const d = new Date(ms)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/** 人读的日期时间（YYYY-MM-DD HH:mm），按给定时区；周报材料里的周期用它，不用 UTC 日期。 */
export function zoneStamp(ms, timeZone) {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]))
    return parts.year + '-' + parts.month + '-' + parts.day + ' ' + parts.hour + ':' + parts.minute
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ')
  }
}

/** 不晚于 now 的最近一个发布时刻（UTC 的周几 + HH:mm），毫秒。 */
export function slotAt(settings, now) {
  const d = new Date(now)
  const c = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0))
  // getUTCDay：0 = 周日 … 6 = 周六；设置里 7 = 周日
  c.setUTCDate(c.getUTCDate() - ((d.getUTCDay() - (settings.weekday % 7) + 7) % 7))
  if (c.getTime() > now) c.setUTCDate(c.getUTCDate() - 7)
  return c.getTime()
}

/** now 之后的下一个发布时刻。 */
export function nextSlotAt(settings, now) {
  const c = new Date(slotAt(settings, now))
  c.setUTCDate(c.getUTCDate() + 7)
  return c.getTime()
}

/** 周期键：发布时刻的本地日期。 */
export function slotKey(settings, now) {
  return localDate(slotAt(settings, now))
}

/**
 * 某个项目在当前周期该不该执行。
 * @returns {'run' | 'timeout' | 'done' | 'wait'} timeout：对话超时没发布（记失败后视次数决定是否重试）
 */
export function decide(record, key, now) {
  if (!record || record.slot !== key) return 'run'
  if (record.status === 'published' || record.status === 'skipped') return 'done'
  if (record.status === 'drafting' || record.status === 'publishing') {
    const at = Date.parse(record.attemptAt ?? '')
    return Number.isFinite(at) && now - at < DRAFT_TIMEOUT_MS ? 'wait' : 'timeout'
  }
  if ((record.attempts ?? 0) >= MAX_ATTEMPTS) return 'done'
  const retry = Date.parse(record.nextRetryAt ?? '')
  return Number.isFinite(retry) && now < retry ? 'wait' : 'run'
}

// ---------------------------------------------------------------- git

/** git log 输出（%H %an %aI %s，字段 \x1f、记录 \x1e 分隔）→ 提交列表。 */
export function parseGitLog(stdout) {
  return String(stdout ?? '')
    .split('\x1e')
    .map((line) => line.replace(/^\s+/, ''))
    .filter(Boolean)
    .map((line) => {
      const [sha, author, date, subject] = line.split('\x1f')
      return { sha: String(sha ?? '').trim(), author: String(author ?? ''), date: String(date ?? ''), subject: String(subject ?? '').trim() }
    })
    .filter((c) => /^[0-9a-f]{40}$/.test(c.sha))
}

function run(execFile, file, args, options) {
  return new Promise((resolve) => {
    execFile(file, args, { ...options, shell: false, windowsHide: true }, (error, stdout, stderr) => {
      resolve({ ok: !error, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), error })
    })
  })
}

function gitFailure(res) {
  if (res.error?.killed || res.error?.signal === 'SIGTERM' || res.error?.code === 'ETIMEDOUT') return '读取超时'
  if (/maxBuffer/i.test(String(res.error?.message ?? '')) || res.error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return '输出超过上限'
  if (res.error?.code === 'ENOENT') return '找不到 git'
  const line = (res.stderr || String(res.error?.message ?? '')).split('\n').map((l) => l.trim()).find(Boolean)
  return (line || '无法读取').slice(0, 200)
}

/**
 * 只读读取工作区仓库本周期的提交（当前分支 HEAD）。
 * @param {{execFile?: Function, git?: string, timeoutMs?: number, maxBuffer?: number, maxCommits?: number}} [options]
 */
/** 单项目开关：关闭时不自动生成；刚重新开启时，开启前的发布时刻不补发。 */
/** 项目的开关记录：按项目 id，或目录尚未解析时的 key:<名称>。 */
export function switchEntry(state, target) {
  const all = state.weekly?.projectSwitch ?? {}
  return (target.projectId ? all[target.projectId] : undefined) ?? all['key:' + target.key]
}

export function projectActive(entry, slot) {
  if (!entry || entry.enabled !== false && !entry.enabledAt) return true
  if (entry.enabled === false) return false
  const at = Date.parse(entry.enabledAt ?? '')
  return !(Number.isFinite(at) && slot < at)
}

export function createGitLog({ execFile = nodeExecFile, git = 'git', timeoutMs = 15_000, maxBuffer = 1024 * 1024, maxCommits = 500 } = {}) {
  const opts = { timeout: timeoutMs, maxBuffer, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C' } }
  return {
    /** @returns {Promise<{ok: true, commits: object[], truncated: boolean} | {ok: false, reason: string, commits: [], truncated: false}>} */
    async read(cwd, { since, until }) {
      const fail = (reason) => ({ ok: false, reason, commits: [], truncated: false })
      if (typeof cwd !== 'string' || !isAbsolute(cwd)) return fail('工作目录不是绝对路径')
      const inside = await run(execFile, git, ['-C', cwd, 'rev-parse', '--is-inside-work-tree'], opts)
      if (!inside.ok || inside.stdout.trim() !== 'true') return fail(inside.ok ? '不是 git 工作区' : `不是 git 仓库或无法读取：${gitFailure(inside)}`)
      const log = await run(execFile, git, ['-C', cwd, 'log', `--since=${new Date(since).toISOString()}`, `--until=${new Date(until).toISOString()}`, `--max-count=${maxCommits + 1}`, '--format=%H%x1f%an%x1f%aI%x1f%s%x1e', 'HEAD', '--'], opts)
      if (!log.ok) {
        // 还没有任何提交的新仓库：没有 git 变动
        if (/does not have any commits|unknown revision|bad default revision/i.test(log.stderr)) return { ok: true, commits: [], truncated: false }
        return fail(`git log 失败：${gitFailure(log)}`)
      }
      const commits = parseGitLog(log.stdout)
      return { ok: true, commits: commits.slice(0, maxCommits), truncated: commits.length > maxCommits }
    },
  }
}

// ---------------------------------------------------------------- 汇总（确定性）

/** gh pr list 的 JSON 输出 → 本周期新建、合并或关闭的 PR。 */
export function parsePrList(stdout, { since, until, limit = 100 }) {
  let list
  try {
    list = JSON.parse(stdout)
  } catch {
    list = null
  }
  if (!Array.isArray(list)) return { ok: false, reason: 'gh 返回的不是 PR 列表', prs: [], truncated: false }
  const inPeriod = (t) => {
    const x = Date.parse(t ?? '')
    return Number.isFinite(x) && x >= since && x <= until
  }
  const prs = list
    .filter((p) => p && Number.isInteger(p.number) && (inPeriod(p.createdAt) || inPeriod(p.mergedAt) || inPeriod(p.closedAt)))
    .map((p) => ({
      number: p.number,
      title: String(p.title ?? '').slice(0, 200),
      body: String(p.body ?? ''),
      state: p.mergedAt ? 'merged' : String(p.state ?? '').toLowerCase() === 'open' ? 'open' : 'closed',
      created: inPeriod(p.createdAt),
      merged: inPeriod(p.mergedAt),
      closed: !p.mergedAt && inPeriod(p.closedAt),
      url: typeof p.url === 'string' ? p.url : null,
      author: String(p.author?.login ?? ''),
      base: String(p.baseRefName ?? ''),
      head: String(p.headRefName ?? ''),
    }))
    .sort((a, b) => a.number - b.number)
  return { ok: true, prs, truncated: list.length >= limit }
}

/**
 * 只读读取工作区仓库本周期的 PR：gh pr list（参数数组、无 shell、超时与输出上限；仓库由 gh 按 cwd 的 git 远端判断）。
 * gh 不可用或未登录时返回原因，周报照常生成。
 */
export function createPrList({ execFile = nodeExecFile, gh = 'gh', timeoutMs = 20_000, maxBuffer = 4 * 1024 * 1024, limit = 100 } = {}) {
  return {
    async read(cwd, { since, until }) {
      const fail = (reason) => ({ ok: false, reason, prs: [], truncated: false })
      if (typeof cwd !== 'string' || !isAbsolute(cwd)) return fail('工作目录不是绝对路径')
      const args = ['pr', 'list', '--state', 'all', '--limit', String(limit), '--search', 'updated:>=' + new Date(since).toISOString().slice(0, 10), '--json', 'number,title,body,state,createdAt,mergedAt,closedAt,url,author,baseRefName,headRefName']
      const res = await run(execFile, gh, args, { cwd, timeout: timeoutMs, maxBuffer, env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } })
      if (!res.ok) return fail(res.error?.code === 'ENOENT' ? '找不到 gh' : 'gh pr list 失败：' + gitFailure(res))
      return parsePrList(res.stdout, { since, until, limit })
    },
  }
}

const brief = (i) => ({ identifier: i.identifier, title: i.title, url: i.url ?? null, state: i.state?.name ?? null })
const byIdentifier = (a, b) => String(a.identifier).localeCompare(String(b.identifier), undefined, { numeric: true })

/**
 * 本周期的事实汇总。git 为 createGitLog().read 的结果，activity 为 api.projectActivity 的结果。
 */
export function buildSummary({ project, period, git, activity, prs }) {
  const start = period.start
  const end = period.end
  const inPeriod = (t) => {
    const x = Date.parse(t ?? '')
    return Number.isFinite(x) && x >= start && x <= end
  }
  const entries = new Map()
  const entry = (i) => {
    if (!entries.has(i.id)) entries.set(i.id, { ...brief(i), created: false, completed: false, canceled: false, stateChanges: [], comments: 0, description: '', commentTexts: [] })
    return entries.get(i.id)
  }
  for (const issue of activity?.issues ?? []) {
    const e = entry(issue)
    e.description = String(issue.description ?? '')
    e.created = inPeriod(issue.createdAt)
    e.completed = inPeriod(issue.completedAt)
    e.canceled = inPeriod(issue.canceledAt)
    e.stateChanges = (issue.history ?? [])
      .filter((h) => inPeriod(h.createdAt) && h.to && h.to.name !== h.from?.name)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .map((h) => ({ from: h.from?.name ?? null, to: h.to.name, at: h.createdAt }))
  }
  for (const comment of activity?.comments ?? []) {
    if (!inPeriod(comment.createdAt)) continue
    const e = entry(comment.issue)
    e.comments += 1
    if (comment.body) e.commentTexts.push(String(comment.body))
  }
  const changed = [...entries.values()].filter((e) => e.created || e.completed || e.canceled || e.stateChanges.length > 0 || e.comments > 0).sort(byIdentifier)
  const perIssue = Math.max(240, Math.min(1500, Math.floor(TEXT_BUDGET / Math.max(1, changed.length))))
  for (const e of changed) {
    e.description = clip(e.description, perIssue)
    e.commentTexts = e.commentTexts.slice(-MAX_COMMENT_TEXTS).map((text) => clip(text, Math.max(120, Math.floor(perIssue / 3))))
  }
  const prList = prs?.ok ? prs.prs ?? [] : []
  const commits = git?.ok ? git.commits ?? [] : []
  const refs = new Set()
  for (const c of commits) for (const m of c.subject.match(ISSUE_REF_RE) ?? []) refs.add(m)
  const inProgress = (activity?.inProgress ?? []).map((i) => ({ ...brief(i), description: clip(i.description, 400) })).sort(byIdentifier)
  return {
    project: { id: project.id, name: project.name },
    period: { start: new Date(start).toISOString(), end: new Date(end).toISOString(), timeZone: period.timeZone ?? 'UTC' },
    prs: {
      ok: Boolean(prs?.ok),
      reason: prs?.ok ? null : prs?.reason ?? '没有读取',
      count: prList.length,
      truncated: Boolean(prs?.truncated),
      list: prList.slice(0, MAX_LISTED).map((p) => ({ ...p, body: clip(p.body, PR_BODY) })),
    },
    git: {
      ok: Boolean(git?.ok),
      reason: git?.ok ? null : git?.reason ?? '没有读取',
      count: commits.length,
      truncated: Boolean(git?.truncated),
      commits: commits.slice(0, MAX_COMMITS_LISTED).map((c) => ({ sha: c.sha.slice(0, 9), author: c.author, date: c.date, subject: c.subject.slice(0, 160) })),
      issueRefs: [...refs].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    },
    issues: {
      changed: changed.slice(0, MAX_LISTED),
      inProgress: inProgress.slice(0, MAX_LISTED),
      counts: {
        changed: changed.length,
        created: changed.filter((e) => e.created).length,
        completed: changed.filter((e) => e.completed).length,
        canceled: changed.filter((e) => e.canceled).length,
        stateChanged: changed.filter((e) => e.stateChanges.length > 0).length,
        commented: changed.filter((e) => e.comments > 0).length,
        inProgress: inProgress.length,
      },
      truncated: Boolean(activity?.truncated),
    },
    changes: { git: commits.length > 0, issues: changed.length > 0, prs: prList.length > 0 },
  }
}

export function hasChanges(summary) {
  return Boolean(summary?.changes?.git || summary?.changes?.issues || summary?.changes?.prs)
}

const ref = (i) => (i.url ? `[${i.identifier}](${i.url})` : i.identifier)

/** 汇总的 Markdown（给对话与模板用；只含事实）。 */
export function summaryMarkdown(summary) {
  const s = summary
  const c = s.issues.counts
  const lines = [
    `- 项目：${s.project.name}`,
    '- 周期：' + zoneStamp(Date.parse(s.period.start), s.period.timeZone ?? 'UTC') + ' 至 ' + zoneStamp(Date.parse(s.period.end), s.period.timeZone ?? 'UTC') + '（' + (s.period.timeZone ?? 'UTC') + '；' + s.period.start + ' – ' + s.period.end + '）',
    `- issue：本周期有变动 ${c.changed} 个（新增 ${c.created}、完成 ${c.completed}、取消 ${c.canceled}、状态变化 ${c.stateChanged}、有评论 ${c.commented}）；当前进行中 ${c.inProgress} 个${s.issues.truncated ? '（数量较多，只取了前 100 条）' : ''}`,
    s.git.ok ? `- 提交：${s.git.count} 个${s.git.truncated ? '以上' : ''}` : `- 提交：未读取（${s.git.reason}），按没有提交处理`,
    s.prs?.ok ? '- PR：本周期新建、合并或关闭 ' + s.prs.count + ' 个' + (s.prs.truncated ? '（列表可能不完整）' : '') : '- PR：未读取（' + (s.prs?.reason ?? '没有读取') + '）',
  ]
  const changed = s.issues.changed.map((e) => {
    const marks = [e.created ? '新增' : null, e.completed ? '完成' : null, e.canceled ? '取消' : null, ...e.stateChanges.map((x) => `${x.from ?? '?'} → ${x.to}`), e.comments > 0 ? `评论 ${e.comments} 条` : null].filter(Boolean)
    return `- ${ref(e)} ${e.title}（当前 ${e.state ?? '?'}；${marks.join('，')}）`
  })
  const progress = s.issues.inProgress.map((e) => `- ${ref(e)} ${e.title}（${e.state ?? '进行中'}）`)
  const commits = s.git.commits.map((x) => `- ${x.sha} ${x.subject}（${x.author}，${x.date.slice(0, 10)}）`)
  return [
    '### 概况',
    ...lines,
    `### 有变动的 issue（${s.issues.counts.changed}）`,
    ...(changed.length ? changed : ['- 无']),
    ...(s.issues.counts.changed > changed.length ? [`- ……另有 ${s.issues.counts.changed - changed.length} 个`] : []),
    `### 进行中的 issue（${s.issues.counts.inProgress}）`,
    ...(progress.length ? progress : ['- 无']),
    `### 提交（${s.git.count}）`,
    ...(commits.length ? commits : ['- 无']),
    ...(s.git.count > commits.length ? [`- ……另有 ${s.git.count - commits.length} 个`] : []),
    ...(s.git.issueRefs.length ? [`提交信息里提到的 issue：${s.git.issueRefs.join('、')}`] : []),
  ].join('\n')
}

/** 写周报用的内容材料：有变动的 issue 的描述与本周期评论、进行中 issue 的描述、本周期的 PR。 */
export function detailMarkdown(summary) {
  const s = summary
  const quote = (text) => String(text).split('\n').map((line) => '> ' + line).join('\n')
  const out = []
  const withText = s.issues.changed.filter((e) => e.description || (e.commentTexts ?? []).length > 0)
  if (withText.length > 0) {
    out.push('### issue 内容（描述与本周期评论的摘录）')
    for (const e of withText) {
      out.push('#### ' + e.identifier + ' ' + e.title)
      if (e.description) out.push('描述：\n' + quote(e.description))
      for (const text of e.commentTexts ?? []) out.push('评论：\n' + quote(text))
    }
  }
  const progressing = s.issues.inProgress.filter((i) => i.description && !withText.some((e) => e.identifier === i.identifier))
  if (progressing.length > 0) {
    out.push('### 进行中 issue 的描述')
    for (const i of progressing) out.push('#### ' + i.identifier + ' ' + i.title + '\n' + quote(i.description))
  }
  const prs = s.prs ?? { list: [], count: 0 }
  if (prs.list.length > 0) {
    out.push('### PR（' + prs.count + '）')
    for (const p of prs.list) {
      const marks = [p.merged ? '本周期合并' : null, p.created ? '本周期新建' : null, p.closed ? '本周期关闭未合并' : null, p.state === 'open' ? '仍开着' : null].filter(Boolean).join('、')
      out.push('#### #' + p.number + ' ' + p.title + '（' + marks + (p.base ? '；' + p.head + ' → ' + p.base : '') + (p.author ? '；' + p.author : '') + '）' + (p.url ? '\n' + p.url : '') + (p.body ? '\n' + quote(p.body) : ''))
    }
    if (prs.count > prs.list.length) out.push('- ……另有 ' + (prs.count - prs.list.length) + ' 个')
  }
  return out.join('\n\n')
}

export function reportTitle(projectName, ms) {
  return `${projectName} 周报 ${localDate(ms)}`.slice(0, 120)
}

/** 周报对话的第一条消息。 */
export function reportPrompt(summary) {
  return [
    `【Linear 委托 · 项目周报】这个对话由 Linear 委托插件为 Linear 项目「${summary.project.name}」开启，只用来写本周期的项目周报。`,
    '下面是插件从本机 git 仓库、GitHub PR 与 Linear 确定性汇总的事实和内容材料：',
    summaryMarkdown(summary),
    ...(detailMarkdown(summary) ? [detailMarkdown(summary)] : []),
    [
      '## 要求',
      '- 写一份给人读的中文周报（Markdown），总结这个周期实际做了什么、推进到哪里。先通读上面全部 issue（描述与评论）、PR 和提交，再按内容归并成几个进展主题来写；不要把 issue、PR 或提交逐条罗列成清单。',
      '- 每个主题写清楚：做了什么、解决了什么问题或带来什么变化、现在到哪一步；在句子里引用 issue 编号、PR 号或提交号作为依据。',
      '- 本周期有变动的每个 issue 和每个 PR 都要落在某个主题里；没有对应 issue 的提交按内容归入相近主题。',
      '- 不要拿「完成 N 个 issue」这类计数当结论，也不要因为没有 issue 变成完成状态就写成没有进展：以提交、PR 和评论的实际内容为准。',
      '- 结构：本周概况（两到四句总述）、主要进展（按主题分小节）、进行中与待跟进（只写材料里已有的）；有需要关注的风险时单列。',
      '- 只用上面材料里的事实；不要编造没有出现的工作、数字、结论或下周计划，不确定的不写。',
      '- 写好后调用 linear_weekly_report_publish 发布一次（以应用 dsh 身份发到这个项目的 Project update）。health 默认 onTrack；汇总里有明确的风险证据（例如大量 issue 被取消或长期停滞）时可选 atRisk / offTrack，并在正文说明依据。',
      '- 不要修改文件、不要提交代码、不要写回 issue；发布后这个对话就结束了。',
    ].join('\n'),
  ].join('\n\n')
}

/** 宿主不提供会话服务时直接发布的模板正文。 */
export function templateReport(summary) {
  return [`## ${summary.project.name} 周报`, summaryMarkdown(summary), ...(detailMarkdown(summary) ? [detailMarkdown(summary)] : []), '_由 Linear 委托插件根据提交、PR 与 issue 变动自动汇总。_'].join('\n\n')
}

// ---------------------------------------------------------------- 发布

export class WeeklyReporter {
  /**
   * @param {{api: object, auth: object, store: object, host: object, git: {read: Function}, coordinator: object,
   *   config?: object, clock?: () => number, logger?: object}} deps
   *   coordinator：复用它的 Linear 项目目录缓存（loadCatalog / catalog.projects）
   */
  constructor(deps) {
    this.api = deps.api
    this.auth = deps.auth
    this.store = deps.store
    this.host = deps.host
    /** 模型设置（lib/models.js）：周报对话用 weekly，没选时用 issue，都没选就不生成周报 */
    this.models = deps.models ?? null
    this.git = deps.git
    this.prs = deps.prs ?? null
    this.timeZone = deps.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    this.coordinator = deps.coordinator
    this.config = deps.config ?? {}
    this.clock = deps.clock ?? (() => Date.now())
    this.logger = deps.logger ?? console
    this.queue = Promise.resolve()
    /** 正在检查的项目 id（页面显示「生成中」） */
    this.active = new Set()
  }

  iso(ms = this.clock()) {
    return new Date(ms).toISOString()
  }

  call(fn) {
    return this.auth.withToken(fn)
  }

  /** Fail closed, including a clock rollover while the remote read is in flight. */
  async existingWeeklyUpdate(projectId) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const now = this.clock()
      const entry = await findExistingWeeklyUpdate({ api: this.api, call: (fn) => this.call(fn), projectId, now })
      if (calendarWeek(now).key === calendarWeek(this.clock()).key) return { entry, now }
    }
    throw new LinearError('invalid-response', '周报检查期间日历周发生变化，已暂停生成或发布')
  }

  async skipExisting(key, fields, entry, sessionId = null) {
    const fieldsToSave = { ...fields, status: 'skipped', via: 'remote', reason: '本周已有远端周报，未重复生成或发布', nextRetryAt: null, existingUpdateId: entry.id, existingUpdateUrl: entry.url ?? null }
    if (sessionId) await this.patchPublishing(key, sessionId, fieldsToSave)
    else await this.patch(key, fieldsToSave)
    return 'skipped'
  }

  /** Never let a slow publication overwrite a replacement draft. */
  async patchPublishing(key, sessionId, fields = {}) {
    return this.store.update((state) => {
      const r = state.weekly?.projects?.[key]
      if (r?.sessionId !== sessionId || r.status !== 'publishing') return false
      state.weekly.projects[key] = { ...r, ...fields, updatedAt: this.iso() }
      return true
    })
  }

  base() {
    return this.config.weeklyReport ?? DEFAULT_WEEKLY
  }

  async settings() {
    const stored = (await this.store.load()).weekly?.settings
    // 页面不再提供全局开关：是否发布由插件配置（默认开）和各项目的开关决定；旧版本存下的 enabled 不再生效，只保留周几
    const result = stored ? validateWeeklySettings({ weekday: stored.weekday }, this.base()) : null
    return result?.ok ? result.settings : { ...this.base() }
  }

  /** 页面保存设置；从关到开时记录开启时间（开启前的发布时刻不补发）。 */
  async saveSettings(input) {
    const current = await this.settings()
    const result = validateWeeklySettings(input, current)
    if (!result.ok) return result
    await this.store.update((state) => {
      const weekly = (state.weekly = state.weekly ?? { projects: {} })
      if (!weekly.enabledAt) weekly.enabledAt = this.iso()
      weekly.settings = result.settings
    })
    return { ok: true, settings: result.settings }
  }

  /**
   * 单个项目的周报开关（独立于全局「更新项目周报」；默认开）。从关到开时记录开启时间：
   * 开启前已经过去的发布时刻不补发，与全局开关一致。
   */
  async setProjectEnabled(projectKey, enabled) {
    if (typeof enabled !== 'boolean') return { ok: false, errors: [{ message: '开关必须是开或关' }] }
    // 先读 Linear 项目目录：项目 id 解析出来后才是稳定的键
    try {
      await this.coordinator?.loadCatalog?.()
    } catch {}
    const target = (await this.targets()).find((t) => t.key === projectKey || (t.projectId && t.projectId === projectKey))
    if (!target) return { ok: false, errors: [{ message: '这个项目没有配置本机工作区' }] }
    const recordKey = this.recordKey(target)
    await this.store.update((state) => {
      const weekly = (state.weekly = state.weekly ?? { projects: {} })
      weekly.projectSwitch = weekly.projectSwitch ?? {}
      const current = switchEntry(state, target)
      delete weekly.projectSwitch['key:' + target.key]
      if ((current?.enabled !== false) === enabled) {
        if (current) weekly.projectSwitch[recordKey] = current
        return
      }
      weekly.projectSwitch[recordKey] = enabled ? { enabled: true, enabledAt: this.iso() } : { enabled: false, changedAt: this.iso() }
    })
    return { ok: true }
  }

  /** 配置了本机工作区的项目：{key, cwd, projectId, name}（按 Linear 项目目录解析 id 与当前名称）。 */
  async targets() {
    const state = await this.store.load()
    const catalog = this.coordinator?.catalog?.projects ?? []
    return Object.entries(mergeProjects(this.config.projects, state.projects))
      .filter(([, cwd]) => typeof cwd === 'string' && isAbsolute(cwd))
      .map(([key, cwd]) => {
        const p = catalog.find((x) => x.id === key) ?? catalog.find((x) => x.name.toLowerCase() === key.toLowerCase()) ?? null
        return { key, cwd, projectId: p?.id ?? null, name: p?.name ?? key }
      })
  }

  recordKey(target) {
    return target.projectId ?? `key:${target.key}`
  }

  async patch(key, fields) {
    return this.store.update((state) => {
      const weekly = (state.weekly = state.weekly ?? { projects: {} })
      weekly.projects = weekly.projects ?? {}
      const current = weekly.projects[key] ?? {}
      const next = { ...current, ...(typeof fields === 'function' ? fields(current) : fields), updatedAt: this.iso() }
      weekly.projects[key] = next
      return next
    })
  }

  serial(fn) {
    const run = this.queue.then(fn)
    this.queue = run.catch(() => {})
    return run
  }

  /** 后台检查：到了发布时刻、本周期还没处理的项目逐个执行。 */
  runDue() {
    return this.serial(async () => {
      const summary = { checkedAt: this.iso(), ran: 0, results: {} }
      const settings = await this.settings()
      if (!settings.enabled || !(await this.auth.canPoll())) return summary
      const now = this.clock()
      const slot = slotAt(settings, now)
      // 没有全局开关后，第一次检查的时刻作为起点：此前已经过去的发布时刻不补发
      let recorded = (await this.store.load()).weekly?.enabledAt
      if (!recorded) {
        recorded = this.iso()
        await this.store.update((state) => {
          const weekly = (state.weekly = state.weekly ?? { projects: {} })
          weekly.enabledAt = weekly.enabledAt ?? recorded
        })
        recorded = (await this.store.load()).weekly.enabledAt
      }
      const enabledAt = Date.parse(recorded)
      if (Number.isFinite(enabledAt) && slot < enabledAt) return summary
      try {
        await this.coordinator?.loadCatalog?.()
      } catch (error) {
        this.logger.warn?.(`linear-agent: 周报读取项目目录失败：${errorSummary(error).message}`)
        return summary
      }
      const key = localDate(slot)
      const state = await this.store.load()
      for (const target of await this.targets()) {
        if (!projectActive(switchEntry(state, target), slot)) continue
        const record = state.weekly?.projects?.[this.recordKey(target)]
        let verdict = decide(record, key, now)
        if (verdict === 'timeout') {
          const failed = await this.patch(this.recordKey(target), { status: 'failed', reason: `周报对话 ${Math.round(DRAFT_TIMEOUT_MS / 3600_000)} 小时内没有发布`, nextRetryAt: this.iso(now) })
          verdict = decide(failed, key, now)
        }
        if (verdict !== 'run') continue
        // 没有可用的模型选择：不生成周报，也不占用这个周期（选好模型后下次检查照常补上）
        if (!conversationModel(this.models, 'weekly').route) {
          summary.skipped = 'models'
          continue
        }
        summary.ran += 1
        summary.results[target.key] = await this.runProject(target, key, now)
      }
      return summary
    })
  }

  /** 页面「立即生成」：同样受变动判定约束；记在当前周期上（之后同一周期不再自动发布）。 */
  runNow(projectKey) {
    return this.serial(async () => {
      const { route, followGlobal } = conversationModel(this.models, 'weekly')
      if (!route) return { ok: false, error: { code: followGlobal ? 'global-model-unavailable' : 'models-missing', message: routeProblem({ code: 'no-route' }, route, { followGlobal }) } }
      try {
        await this.coordinator?.loadCatalog?.()
      } catch (error) {
        if (isAuthError(error)) return { ok: false, error: { code: 'unauthorized', message: '应用未授权，无法生成周报' } }
      }
      const target = (await this.targets()).find((t) => t.key === projectKey || (t.projectId && t.projectId === projectKey))
      if (!target) return { ok: false, error: { code: 'invalid-input', message: '这个项目没有配置本机工作区' } }
      const now = this.clock()
      const status = await this.runProject(target, slotKey(await this.settings(), now), now, { manual: true })
      return { ok: true, status }
    })
  }

  /**
   * 检查一个项目并（有变动时）开周报对话。返回本次结果：skipped / drafting / published / failed。
   */
  async runProject(target, key, now, { manual = false } = {}) {
    const recordKey = this.recordKey(target)
    const record = (await this.store.load()).weekly?.projects?.[recordKey] ?? null
    const attempts = (record?.slot === key && !manual ? record.attempts ?? 0 : 0) + 1
    // 周期固定是发布时刻（立即生成时为此刻）之前的 7 天；漏发的周不累积进来。
    const end = manual ? now : Math.min(now, slotAt(await this.settings(), now))
    const period = { start: end - PERIOD_MS, end, timeZone: this.timeZone }
    const base = { slot: key, name: target.name, projectId: target.projectId, cwd: target.cwd, attempts, checkedAt: this.iso(now), periodStart: this.iso(period.start), periodEnd: this.iso(period.end), manual }
    const fail = async (reason) => {
      await this.patch(recordKey, { ...base, status: 'failed', reason: String(reason).slice(0, 300), nextRetryAt: this.iso(now + RETRY_MS), sessionId: null })
      return 'failed'
    }
    if (!target.projectId) {
      const catalogError = this.coordinator?.catalog?.error
      return fail(catalogError && !this.coordinator.catalog.fetchedAt ? `读取 Linear 项目列表失败：${catalogError.message}` : '在 Linear 项目列表里找不到这个项目')
    }
    this.active.add(recordKey)
    try {
      try {
        const { entry } = await this.existingWeeklyUpdate(target.projectId)
        // 这次还没读 git 与 issue：清掉上个周期留下的提交数与 issue 数，记录不冒充本周期核对过
        if (entry) return this.skipExisting(recordKey, { ...base, sessionId: null, gitReason: null, counts: null }, entry)
      } catch (error) {
        return fail('读取远端周报失败：' + errorSummary(error).message)
      }
      let git
      try {
        git = await this.git.read(target.cwd, { since: period.start, until: period.end })
      } catch (error) {
        git = { ok: false, reason: String(error?.message ?? error).slice(0, 200), commits: [], truncated: false }
      }
      if (!git.ok) this.logger.warn?.(`linear-agent: 周报读取 git 失败（${target.name}）：${git.reason}`)
      let activity
      try {
        activity = await this.call((token) => this.api.projectActivity(token, { projectId: target.projectId, since: this.iso(period.start), until: this.iso(period.end) }))
      } catch (error) {
        return fail(`读取 Linear 项目动态失败：${errorSummary(error).message}`)
      }
      // PR 只在启用了 GitHub CLI（插件配置 githubCli）时读取；没启用时在材料里写明。
      let prs = { ok: false, reason: '没有启用 GitHub CLI（插件配置 githubCli）', prs: [], truncated: false }
      if (this.prs) {
        try {
          prs = await this.prs.read(target.cwd, { since: period.start, until: period.end })
        } catch (error) {
          prs = { ok: false, reason: String(error?.message ?? error).slice(0, 200), prs: [], truncated: false }
        }
        if (!prs.ok) this.logger.warn?.('linear-agent: 周报读取 PR 失败（' + target.name + '）：' + prs.reason)
      }
      const summary = buildSummary({ project: { id: target.projectId, name: target.name }, period, git, activity, prs })
      const facts = { ...base, gitReason: git.ok ? null : git.reason, counts: { commits: summary.git.count, prs: summary.prs.count, ...summary.issues.counts } }
      if (!hasChanges(summary)) {
        await this.patch(recordKey, { ...facts, status: 'skipped', via: null, reason: null, sessionId: null, nextRetryAt: null })
        return 'skipped'
      }
      const title = reportTitle(target.name, now)
      const { route, followGlobal } = conversationModel(this.models, 'weekly')
      if (!route) return fail(routeProblem({ code: 'no-route' }, route, { followGlobal }))
      let sessionId = null
      try {
        const { entry } = await this.existingWeeklyUpdate(target.projectId)
        if (entry) return this.skipExisting(recordKey, { ...facts, sessionId: null }, entry)
      } catch (error) {
        return fail('读取远端周报失败：' + errorSummary(error).message)
      }
      try {
        sessionId = (await this.host.createSession({ cwd: target.cwd, title, route, followGlobal, onCreated:entry=>this.sessionArchive?.recordCreated({...entry,kind:'weekly',objectId:recordKey}) })).sessionId
        await this.patch(recordKey, { ...facts, status: 'drafting', reason: null, sessionId, title, attemptAt: this.iso(now), nextRetryAt: null, via: 'session' })
        await this.host.deliver(sessionId, reportPrompt(summary))
        return 'drafting'
      } catch (error) {
        // 宿主没有会话服务：退回模板，直接发布汇总
        if (!sessionId && error?.code === 'unavailable') return this.publishTemplate(recordKey, facts, summary)
        return fail(`无法${sessionId ? '把汇总送进' : '创建'}周报对话：${String(error?.message ?? error).slice(0, 200)}`)
      }
    } finally {
      this.active.delete(recordKey)
    }
  }

  async publishTemplate(recordKey, facts, summary) {
    try {
      const { entry, now } = await this.existingWeeklyUpdate(facts.projectId)
      if (entry) return this.skipExisting(recordKey, { ...facts, sessionId: null }, entry)
      const body = markWeeklyBody(templateReport(summary), facts.projectId, now)
      const update = await this.call((token) => this.api.createProjectUpdate(token, { projectId: facts.projectId, body, health: 'onTrack' }))
      await this.patch(recordKey, { ...facts, status: 'published', via: 'template', reason: null, sessionId: null, nextRetryAt: null, health: 'onTrack', lastPublishedAt: this.iso(), lastPeriodEnd: facts.periodEnd, lastUpdateId: update.id, lastUpdateUrl: update.url })
      return 'published'
    } catch (error) {
      await this.patch(recordKey, { ...facts, status: 'failed', reason: `发布 Project update 失败：${errorSummary(error).message}`, nextRetryAt: this.iso(this.clock() + RETRY_MS) })
      return 'failed'
    }
  }

  /** 周报对话对应的记录（没有时为 null）。 */
  async recordForSession(sessionId) {
    const projects = (await this.store.load()).weekly?.projects ?? {}
    const entry = Object.entries(projects).find(([, r]) => r.sessionId === sessionId)
    return entry ? { key: entry[0], record: entry[1] } : null
  }

  /**
   * 工具 linear_weekly_report_publish：把对话写好的周报发布为 Project update。只能发到这个对话对应的项目、本周期只发一次。
   * @param {string} sessionId
   * @param {{body: string, health?: string, projectId?: string}} input
   */
  publish(sessionId, input) {
    // Generation and publication share one queue: a create request that has not
    // reached the remote yet must not be bypassed by a replacement local draft.
    return this.serial(() => this.publishDraft(sessionId, input))
  }

  async publishDraft(sessionId, input) {
    const found = await this.recordForSession(sessionId)
    if (!found) throw new LinearError('not-found', '这个对话不是项目周报对话，不能发布 Project update')
    const { key, record } = found
    if (input?.projectId !== undefined && input.projectId !== record.projectId) throw new LinearError('invalid-input', `只能发布到本次周报的项目「${record.name}」`)
    const body = typeof input?.body === 'string' ? input.body.trim() : ''
    if (body === '') throw new LinearError('invalid-input', 'body 不能为空')
    if (body.length > MAX_BODY) throw new LinearError('invalid-input', `body 过长（最多 ${MAX_BODY} 字）`)
    const health = input?.health === undefined || input.health === null || input.health === '' ? 'onTrack' : input.health
    if (!HEALTHS.includes(health)) throw new LinearError('invalid-input', `health 只能是 ${HEALTHS.join(' / ')}`)
    // 先占位（同一把锁里检查状态），并发或重复调用只有一次能发出去
    const claimed = await this.store.update((state) => {
      const r = state.weekly?.projects?.[key]
      if (!r || r.sessionId !== sessionId) return { error: '这次周报已被新的生成取代，不能再发布' }
      if (r.status === 'published') return { error: `本次周报已经发布过${r.lastUpdateUrl ? `（${r.lastUpdateUrl}）` : ''}，不能再发` }
      if (r.status === 'publishing') return { error: '本次周报正在发布，不能重复发布' }
      if (r.status !== 'drafting') return { error: `这次周报已失效（${r.reason ?? r.status}），不能发布` }
      state.weekly.projects[key] = { ...r, status: 'publishing', updatedAt: this.iso() }
      return { ok: true }
    })
    if (claimed.error) throw new LinearError('invalid-input', claimed.error)
    let update
    try {
      const { entry, now } = await this.existingWeeklyUpdate(record.projectId)
      if (entry) {
        if (!(await this.patchPublishing(key, sessionId))) throw new LinearError('invalid-input', '这次周报已被新的生成取代，不能再发布')
        await this.skipExisting(key, {}, entry, sessionId)
        return { project: record.name, status: 'skipped', skipped: true, reason: 'already-weekly', existingProjectUpdateId: entry.id, url: entry.url ?? null, message: '本周已有远端周报，本次未发布；不要再次发布' }
      }
      if (!(await this.patchPublishing(key, sessionId))) throw new LinearError('invalid-input', '这次周报已被新的生成取代，不能再发布')
      const markedBody = markWeeklyBody(body, record.projectId, now)
      update = await this.call((token) => this.api.createProjectUpdate(token, { projectId: record.projectId, body: markedBody, health }))
    } catch (error) {
      await this.patchPublishing(key, sessionId, { status: 'drafting', reason: null })
      throw error
    }
    await this.patchPublishing(key, sessionId, { status: 'published', reason: null, health, lastPublishedAt: this.iso(), lastPeriodEnd: record.periodEnd, lastUpdateId: update.id, lastUpdateUrl: update.url })
    return { project: record.name, projectUpdateId: update.id, url: update.url, health, done: '已发布，这个对话结束；不要再次发布' }
  }

  /** 页面：设置、下次发布时间与每个已配置工作区的项目的状态。 */
  async view() {
    const settings = await this.settings()
    const now = this.clock()
    const key = slotKey(settings, now)
    const state = await this.store.load()
    const records = state.weekly?.projects ?? {}
    const projects = (await this.targets()).map((target) => {
      const recordKey = this.recordKey(target)
      const r = records[recordKey] ?? null
      const enabled = switchEntry(state, target)?.enabled !== false
      let status = settings.enabled && enabled ? 'pending' : 'off'
      if (this.active.has(recordKey)) status = 'running'
      else if (r && r.slot === key && r.status) status = r.status === 'publishing' ? 'drafting' : r.status
      // 跳过有两种：本周期没有变动（reason 为空），或本周远端已有周报（skipExisting 写入 via 与 reason）
      const existing = status === 'skipped' && r?.via === 'remote' && Boolean(r.reason)
      return {
        key: target.key,
        projectId: target.projectId,
        name: target.name,
        cwd: target.cwd,
        cwdLabel: toPortablePath(target.cwd, homedir()) ?? target.cwd,
        enabled,
        status,
        reason: ['failed', 'skipped'].includes(status) ? r?.reason ?? null : null,
        skip: status === 'skipped' ? (existing ? 'existing' : 'unchanged') : null,
        existingUpdateUrl: existing && /^https:\/\//.test(r.existingUpdateUrl ?? '') ? r.existingUpdateUrl : null,
        gitReason: r && r.slot === key ? r.gitReason ?? null : null,
        sessionId: status === 'drafting' ? r?.sessionId ?? null : null,
        lastPublishedAt: r?.lastPublishedAt ?? null,
        lastUpdateUrl: r?.lastUpdateUrl ?? null,
        periodStart: r && r.slot === key ? r.periodStart ?? null : null,
        periodEnd: r && r.slot === key ? r.periodEnd ?? null : null,
        attempts: r && r.slot === key ? r.attempts ?? 0 : 0,
        nextRetryAt: status === 'failed' && (r?.attempts ?? 0) < MAX_ATTEMPTS ? r?.nextRetryAt ?? null : null,
      }
    })
    return {
      settings,
      custom: Boolean(state.weekly?.settings),
      nextAt: settings.enabled ? this.iso(nextSlotAt(settings, now)) : null,
      slot: key,
      projects,
    }
  }
}
