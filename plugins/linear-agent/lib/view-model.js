/**
 * 页面的纯视图模型（无 import，由 build.mjs 内联进 client.js，也在测试里直接导入）。
 * 输入：POST /api/linear-agent {op:'state'} 的返回值；输出：页面要显示的分组、标签键、语气与时间文本。
 */
/** User-facing count summary; singular also applies to zero. */
export function itemCount(count, kind) {
  const n = Number.isInteger(count) && count >= 0 ? count : 0
  const noun = kind === 'project' ? 'project' : 'issue'
  return n + ' ' + noun + (n > 1 ? 's' : '')
}

export const STOP_KEYS = { undelegated: 'stop.undelegated', reassigned: 'stop.reassigned', completed: 'stop.completed', canceled: 'stop.canceled', gone: 'stop.gone' }

export const AUTH_KEYS = { unconfigured: 'auth.unconfigured', authorized: 'auth.authorized', unauthorized: 'auth.unauthorized', unknown: 'auth.unknown' }

export const OWNER_KEYS = { unconfigured: 'owner.unconfigured', configured: 'owner.configured', invalid: 'owner.invalid' }

/** 令牌在到期前这么久自动重新换取（与 Host lib/auth.js RENEW_BEFORE_MS 一致） */
export const RENEW_BEFORE_MS = 3 * 24 * 60 * 60 * 1000

/** 应用凭据行。 */
export function authView(auth) {
  const status = auth && AUTH_KEYS[auth.status] ? auth.status : 'unknown'
  const expiresAt = auth && auth.expiresAt ? auth.expiresAt : null
  const expires = expiresAt === null ? NaN : typeof expiresAt === 'number' ? expiresAt : Date.parse(expiresAt)
  return {
    status,
    labelKey: AUTH_KEYS[status],
    tone: status === 'authorized' ? 'ok' : status === 'unauthorized' ? 'error' : status === 'unconfigured' ? 'muted' : 'warn',
    showForm: status === 'unconfigured' || status === 'unauthorized',
    canResume: status === 'unauthorized',
    clientIdTail: auth && auth.clientIdTail ? auth.clientIdTail : null,
    appName: auth && auth.appUser ? auth.appUser.displayName || auth.appUser.name : null,
    expiresAt,
    renewAt: Number.isFinite(expires) ? new Date(expires - RENEW_BEFORE_MS).toISOString() : null,
    reason: auth && auth.reason ? auth.reason : null,
  }
}

/** 本人账号行。 */
export function ownerView(owner) {
  const status = owner && OWNER_KEYS[owner.status] ? owner.status : 'unconfigured'
  const user = owner && owner.user ? owner.user : null
  return {
    status,
    labelKey: OWNER_KEYS[status],
    tone: status === 'configured' ? 'ok' : status === 'invalid' ? 'error' : 'muted',
    showForm: status !== 'configured',
    name: user ? user.displayName || user.name || null : null,
    email: user ? user.email || null : null,
    reason: owner && owner.reason ? owner.reason : null,
  }
}

/** Auto Review 下 PR 判定的显示键（work.pr.<verdict>） */
export const PR_VERDICTS = ['pending', 'ready', 'approved', 'unknown', 'merged', 'closed', 'checks-failed', 'changes-requested', 'conflict']

/** Auto Review（没有 PR）下提交确认的显示键（work.delivery.<verdict>） */
export const DELIVERY_VERDICTS = ['pending', 'not-pushed', 'unknown', 'delivered', 'checks-failed']

const WORK_RANK = { running: 0, 'needs-human': 1, 'human-review': 1, waiting: 2, 'auto-review': 3, merging: 3, review: 3, blocked: 4, paused: 5, 'no-project': 6, 'needs-dir': 6, 'next-round': 6, symphony: 7, elsewhere: 8, lost: 9, stopped: 10, others: 11, unassigned: 11 }

/**
 * 「处理」列：由插件 phase 与本机对话状态组合。
 * @returns {{kind: string, labelKey: string, tone: 'ok'|'warn'|'error'|'accent'|'muted', detail: null | {key: string, n?: number}}}
 */
export function workView(issue) {
  const i = issue || {}
  const make = (kind, tone, detail) => ({ kind, labelKey: 'work.' + kind, tone, detail: detail || null })
  switch (i.phase) {
    case 'not-mine':
      return i.assignee ? make('others', 'muted', { key: 'work.assignee', name: i.assignee }) : make('unassigned', 'muted')
    case 'waiting-project':
      // 项目已在页面选好工作区、等下一轮获取时开始处理
      return i.projectReady ? make('next-round', 'muted') : make('needs-dir', 'warn')
    case 'claimed-elsewhere':
      return make('elsewhere', 'muted')
    case 'session-lost':
      return make('lost', 'warn')
    case 'stopped':
      return make('stopped', 'muted', i.stopReason && STOP_KEYS[i.stopReason] ? { key: STOP_KEYS[i.stopReason] } : null)
    case 'review':
      // 旧版本的「待评审」记录：In Review 现在按非处理中状态暂停
      return make('paused', 'muted', i.held > 0 ? { key: 'work.held', n: i.held } : null)
    case 'human':
      return make('human-review', 'warn', i.escalated ? { key: 'work.escalated' } : i.held > 0 ? { key: 'work.held', n: i.held } : { key: 'work.humanReview' })
    case 'merging': {
      const pr = i.pullRequest
      return make('merging', 'accent', pr ? { key: 'work.pr.' + (PR_VERDICTS.includes(pr.verdict) ? pr.verdict : 'unknown'), n: pr.number } : null)
    }
    case 'auto': {
      const pr = i.pullRequest
      const d = i.delivery
      if (pr) return make('auto-review', 'accent', { key: 'work.pr.' + (PR_VERDICTS.includes(pr.verdict) ? pr.verdict : 'unknown'), n: pr.number })
      if (d) return make('auto-review', 'accent', d.commits > 0 ? { key: 'work.delivery.' + (DELIVERY_VERDICTS.includes(d.verdict) ? d.verdict : 'pending'), n: d.commits, name: d.branch || '' } : { key: 'work.delivery.none' })
      return make('auto-review', 'accent', i.held > 0 ? { key: 'work.held', n: i.held } : null)
    }
    case 'paused':
      // 已有对话、项目或工作目录被移除：暂停，恢复后回到原对话
      if (i.suspendedFor === 'project' || i.suspendedFor === 'workspace') return make('paused', 'warn', { key: 'work.suspended.' + i.suspendedFor })
      return make('paused', 'muted', i.held > 0 ? { key: 'work.held', n: i.held } : null)
    case 'no-project':
      return make('no-project', 'warn')
    case 'blocked':
      return make('blocked', 'warn', i.blockedBy && i.blockedBy.length ? { key: 'work.blockedBy', name: i.blockedBy.join(', ') } : null)
    case 'excluded':
      return make('symphony', 'muted')
    case 'active':
      if (i.session === 'needs-human') return make('needs-human', 'error', { key: 'work.question' })
      if (i.escalated) return make('needs-human', 'error', { key: 'work.escalated' })
      if (i.pending > 0) return make('waiting', 'warn', { key: 'work.pending', n: i.pending })
      if (i.session === 'running') return make('running', 'ok')
      return make('waiting', 'muted', i.continuations > 0 ? { key: 'work.continued', n: i.continuations } : null)
    default:
      return make('stopped', 'muted')
  }
}

/** 「任务」列表每页最多显示的 issue 数 */
export const PAGE_SIZE = 20

/** 已完成且多久没有变动后不在列表里显示（Host 在状态里给出 hideDoneAfterMs 时以 Host 为准） */
export const HIDE_DONE_AFTER_MS = 7 * 24 * 60 * 60 * 1000

/** 需要人关注、排在列表前面的「处理」类别 */
export const ATTENTION_KINDS = ['needs-human', 'human-review', 'needs-dir', 'no-project', 'blocked', 'lost']

/** Linear 状态是结束类（完成 / 取消 / 重复）：状态类型 completed、canceled，或插件因完成 / 取消停止。 */
export function isFinished(issue) {
  if (!issue) return false
  if (issue.stateType === 'completed' || issue.stateType === 'canceled') return true
  return issue.phase === 'stopped' && (issue.stopReason === 'completed' || issue.stopReason === 'canceled')
}

/** 最近变动时间（毫秒）：Host 给的 activityAt（Linear 更新时间、送达、状态变化等取最晚）；没有时为 NaN。 */
export function activityTime(issue) {
  const t = issue && issue.activityAt ? Date.parse(issue.activityAt) : NaN
  return Number.isFinite(t) ? t : NaN
}

/**
 * 列表里显示的 issue：去掉已完成且最近 hideMs 内没有任何变动的（插件状态里保留记录，有新变动时重新出现）。
 * 没有变动时间的已完成 issue 也去掉（无法证明最近有变动）。正好 hideMs 前的变动仍显示。
 */
export function visibleIssues(issues, now, hideMs = HIDE_DONE_AFTER_MS) {
  const limit = Number.isFinite(hideMs) && hideMs > 0 ? hideMs : HIDE_DONE_AFTER_MS
  return (issues || []).filter((issue) => {
    if (issue && issue.stopReason === 'gone') return false // 已被删除的 issue 不显示
    if (!isFinished(issue)) return true
    const t = activityTime(issue)
    return Number.isFinite(t) && now - t <= limit
  })
}

/** 非终态且需要人关注的 issue（需要人处理、缺少工作区、缺少项目、被阻塞、对话丢失、因配置缺失而暂停）。 */
export function isAttention(issue) {
  if (isFinished(issue)) return false
  const view = workView(issue)
  if (ATTENTION_KINDS.includes(view.kind)) return true
  return view.kind === 'paused' && view.tone === 'warn'
}

/**
 * issue 排序：需要关注的在前，他人负责（置灰）的在最后，其余居中；组内按最近变动倒序，
 * 没有变动时间或相同时按「处理」类别、再按编号。
 */
export function sortIssues(issues) {
  const group = (issue) => (isOthers(issue) ? 2 : isAttention(issue) ? 0 : 1)
  const rank = (issue) => {
    const kind = workView(issue).kind
    return kind in WORK_RANK ? WORK_RANK[kind] : 12
  }
  const time = (issue) => {
    const t = activityTime(issue)
    return Number.isFinite(t) ? t : -Infinity
  }
  return (issues || []).slice().sort((a, b) => group(a) - group(b) || time(b) - time(a) || rank(a) - rank(b) || String(a.identifier).localeCompare(String(b.identifier), undefined, { numeric: true }))
}

/**
 * 分页：page 从 1 开始；越界时夹到 [1, 最后一页]（数据变少时回到最后一页）。没有数据时为第 1 页、共 1 页。
 * @returns {{items: object[], page: number, pageCount: number, total: number, from: number, to: number}} from / to 为本页第一、最后一条的序号（从 1 开始；空时为 0）
 */
export function paginate(list, page, size = PAGE_SIZE) {
  const all = list || []
  const per = Number.isFinite(size) && size > 0 ? Math.floor(size) : PAGE_SIZE
  const pageCount = Math.max(1, Math.ceil(all.length / per))
  const wanted = Number.isFinite(Number(page)) ? Math.floor(Number(page)) : 1
  const current = Math.min(Math.max(1, wanted), pageCount)
  const start = (current - 1) * per
  const items = all.slice(start, start + per)
  return { items, page: current, pageCount, total: all.length, from: items.length ? start + 1 : 0, to: start + items.length }
}

/** 分页控件的页码：页数不多于 7 时全部列出；否则保留首尾与当前页前后各一页，其余用 'gap' 表示省略。 */
export function pageButtons(page, pageCount) {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1)
  const keep = new Set([1, pageCount, page - 1, page, page + 1])
  if (page <= 3) [2, 3, 4].forEach((n) => keep.add(n))
  if (page >= pageCount - 2) [pageCount - 3, pageCount - 2, pageCount - 1].forEach((n) => keep.add(n))
  const nums = [...keep].filter((n) => n >= 1 && n <= pageCount).sort((a, b) => a - b)
  const out = []
  nums.forEach((n, i) => {
    if (i > 0 && n - nums[i - 1] > 1) out.push('gap')
    out.push(n)
  })
  return out
}

/** 是否是本机不处理的 issue（他人负责、无负责人、由 Symphony 处理）：页面置灰，不计数。 */
export function isOthers(issue) {
  return Boolean(issue && (issue.phase === 'not-mine' || (issue.phase === 'excluded' && !issue.sessionId)))
}

/**
 * 项目目录表：已配置的映射 + 等待配置的项目（按 Linear 项目 id 或名称去重），带等待中的 issue 编号。
 * workspaces 是 DSH 已打开的工作区：open=false 表示路径不在其中（「未打开」），不自动删除；workspaces 为 null 时不判断。
 * @returns {{key: string, name: string, cwd: string|null, fromConfig: boolean, projectId: string|null, waiting: string[], open: boolean|null, workspace: string|null}[]}
 */
export function projectRows(projects, issues, workspaces = null) {
  const rows = []
  const find = (id, name) => rows.find((r) => (id && (r.projectId === id || r.key === id)) || (name && (r.key.toLowerCase() === name.toLowerCase() || String(r.name).toLowerCase() === name.toLowerCase())))
  for (const p of projects || []) {
    const ws = Array.isArray(workspaces) && p.cwd ? workspaces.find((w) => w.path === p.cwd) : null
    rows.push({ key: p.key, name: p.name || p.key, cwd: p.cwd || null, cwdLabel: p.cwdLabel || p.cwd || null, fromConfig: Boolean(p.fromConfig), projectId: p.projectId || null, waiting: [], open: Array.isArray(workspaces) && p.cwd ? Boolean(ws) : null, workspace: ws ? ws.title : null })
  }
  for (const issue of issues || []) {
    if (issue.phase !== 'waiting-project' && !(issue.phase === 'paused' && issue.suspendedFor === 'workspace')) continue
    const name = issue.projectName || issue.projectKey || ''
    if (!name && !issue.projectId) continue
    let row = find(issue.projectId, name)
    if (!row) {
      row = { key: issue.projectId || name, name: name || issue.projectId, cwd: null, fromConfig: false, projectId: issue.projectId || null, waiting: [], open: null, workspace: null }
      rows.push(row)
    }
    row.waiting.push(issue.identifier)
  }
  return rows
}

/** 添加或编辑时可选的 Linear 项目：目录里的项目（按名称排序），已配置的除外（current 保留）。 */
export function projectOptions(catalogProjects, projects, current = null) {
  const taken = new Set((projects || []).flatMap((p) => [p.key, p.projectId].filter(Boolean)))
  return (catalogProjects || []).filter((p) => p.id === current || !taken.has(p.id)).slice().sort((a, b) => String(a.name).localeCompare(String(b.name)))
}

/** 工作区下拉：DSH 已打开的工作区；当前路径不在其中时追加一项并标出 missing。 */
export function workspaceOptions(workspaces, currentPath = null) {
  const list = (workspaces || []).map((w) => ({ path: w.path, title: w.title, missing: false }))
  if (currentPath && !list.some((w) => w.path === currentPath)) list.push({ path: currentPath, title: null, missing: true })
  return list
}

/** issue 所属项目现在是否已配置工作目录（按项目 id 或名称匹配；用于「已选好、等下一轮」）。 */
export function projectReady(issue, projects) {
  if (!issue) return false
  const name = String(issue.projectName || issue.projectKey || '').toLowerCase()
  return (projects || []).some((p) => p.cwd && ((issue.projectId && (p.projectId === issue.projectId || p.key === issue.projectId)) || (name && (String(p.key).toLowerCase() === name || String(p.name || '').toLowerCase() === name))))
}

/**
 * 「任务」页顶部的缺少工作区提示：每个等待目录的项目一行，按受影响 issue 数降序。
 * ready=true 表示页面已选好工作区、下一轮开始处理（行内显示所选工作区）。
 * @returns {{key: string, name: string, projectId: string|null, count: number, ids: string[], ready: boolean, cwd: string|null, workspace: string|null}[]}
 */
export function missingWorkspaces(projects, issues, workspaces = null) {
  return projectRows(projects, issues, workspaces)
    .filter((r) => r.waiting.length > 0)
    .map((r) => ({ key: r.key, name: r.name, projectId: r.projectId, count: r.waiting.length, ids: r.waiting.slice(), ready: Boolean(r.cwd), cwd: r.cwd, workspace: r.workspace }))
    .sort((a, b) => Number(a.ready) - Number(b.ready) || b.count - a.count || String(a.name).localeCompare(String(b.name)))
}

/** 没有 Linear 项目而不处理的 issue 编号（含已有对话、被移出项目而暂停的）。 */
export function missingProjects(issues) {
  return (issues || []).filter((i) => i.phase === 'no-project' || (i.phase === 'paused' && i.suspendedFor === 'project')).map((i) => i.identifier)
}

/** 路径最后一段（工作区不在已打开列表里时当名称用）。 */
export function baseName(path) {
  const parts = String(path || '').split('/').filter(Boolean)
  return parts.length ? parts[parts.length - 1] : String(path || '')
}

/** 长路径截掉开头、保留结尾（「…/Project/workbench」）；完整路径放 title。 */
export function shortPath(path, max = 48) {
  const p = String(path || '')
  if (p.length <= max) return p
  const parts = p.split('/')
  let tail = ''
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const next = parts[i] + (tail ? '/' + tail : '')
    if (next.length + 2 > max) break
    tail = next
  }
  return '…/' + (tail || p.slice(-(max - 2)))
}

/** 页面标签页（「连接」改名「配置」后键为 settings） */
export const TABS = ['tasks', 'settings', 'workflow']

/** 旧版本的标签键（曾存在 localStorage「dshLocal.linearAgent.tab」）→ 现在的键。 */
export const LEGACY_TABS = { connections: 'settings' }

/** 规范化标签键：旧键换成新键，其余原样。 */
export function normalizeTab(tab) {
  return Object.prototype.hasOwnProperty.call(LEGACY_TABS, tab) ? LEGACY_TABS[tab] : tab
}

/** 应用凭据或本人 key 还没填（unconfigured）：只显示「配置」并引导完成。失效（unauthorized / invalid）不算。 */
export function needsSetup(data) {
  if (!data) return false
  const auth = data.auth ? data.auth.status : 'unconfigured'
  const owner = data.owner ? data.owner.status : 'unconfigured'
  return auth === 'unconfigured' || owner === 'unconfigured'
}

/** 功能页只投影任务；历史 tab 键保留以兼容旧状态，不再渲染设置标签。 */
export function visibleTabs(data) {
  return data ? ['tasks'] : []
}

/** 当前标签不可见时退回第一个可见的；没有可见标签时保持原值。旧键（connections）按新键（settings）处理。 */
export function resolveTab(tab, visible) {
  const key = normalizeTab(tab)
  if (!visible || visible.length === 0) return key
  return visible.includes(key) ? key : visible[0]
}

/**
 * 「任务」标签页的阻塞提示：凭据填了但失效（应用授权失效 / 本人 key 被撤销），或处理 issue 的模型还没选。未填写凭据时整页只有「配置」，不在这里提示。
 * @returns {null | {key: string, tab: string}}
 */
export function taskBlocker(data) {
  if (!data) return null
  const auth = data.auth ? data.auth.status : 'unknown'
  if (auth === 'unconfigured' || auth === 'unauthorized') return { key: 'block.auth', tab: 'settings' }
  const owner = data.owner ? data.owner.status : 'unconfigured'
  if (owner === 'invalid') return { key: 'block.ownerInvalid', tab: 'settings' }
  if (owner !== 'configured') return { key: 'block.owner', tab: 'settings' }
  // 没有默认模型：处理 issue 的模型没选时不开始新的 issue 对话（已有的继续运行）
  if (data.models?.issue?.followGlobal === true && (!data.models.globalRoute || data.models.catalog?.ok === false)) return { key: 'block.globalModel', tab: 'settings' }
  if (data.models && Array.isArray(data.models.missing) && data.models.missing.includes('issue')) return { key: 'block.models', tab: 'settings' }
  return null
}

/** 设置页「模型」的两行：issue 必选；weekly 可选，没选时用 issue 那一项（inherits）。 */
export function modelRows(models) {
  const m = models || {}
  return ['issue', 'weekly'].map((slot) => ({
    slot,
    route: m[slot] || null,
    required: slot === 'issue',
    inherits: slot === 'weekly' && !m.weekly && Boolean(m.issue),
  }))
}

/**
 * 任务页的告警：同一时刻最多一条。授权 / 本人账号问题优先（此时不获取、不处理任何 issue），
 * 其次是 issue 缺少项目或项目缺少工作区（逐项可处理），最后才是没有任何项目目录。
 * @returns {null | 'blocker' | 'missing' | 'projects'}
 */
export function taskAlert(data) {
  if (!data) return null
  if (taskBlocker(data)) return 'blocker'
  if (missingWorkspaces(data.projects, data.issues).length > 0 || missingProjects(data.issues).length > 0) return 'missing'
  return (data.projects || []).some((p) => p.cwd) ? null : 'projects'
}

/**
 * 任务页顶部唯一的缺项告警（缺 Linear 项目、项目没有工作区目录）：只描述第一个仍需处理的项目并给一个精确的修复动作，
 * 其余项目在修好后依次出现；列表里每个 issue 仍各自带「缺少项目 / 缺少工作区」标记。
 * ready=true：工作区都已选好，只等下一轮获取开始处理（提示性，没有动作）。没有缺项时返回 null。
 * @returns {null | {ready: boolean, blocked: number, workspace: null | {key: string, name: string, count: number, ids: string[], total: number, moreProjects: number}, noProject: null | {ids: string[], total: number}}}
 */
export function missingAlert(projects, issues, workspaces = null) {
  const rows = missingWorkspaces(projects, issues, workspaces)
  const noProject = missingProjects(issues)
  if (rows.length === 0 && noProject.length === 0) return null
  const open = rows.filter((r) => !r.ready)
  const first = open[0] || null
  const blocked = open.reduce((n, r) => n + r.count, 0) + noProject.length
  return {
    ready: blocked === 0,
    blocked,
    workspace: first ? { key: first.key, name: first.name, count: first.count, ids: first.ids.slice(0, 3), total: first.ids.length, moreProjects: open.length - 1 } : null,
    noProject: noProject.length > 0 ? { ids: noProject.slice(0, 3), total: noProject.length } : null,
  }
}

/** 「最近变化」列：Host 的 activityAt（Linear 更新、送达、状态变化取最晚），没有时退回最近送达；deliveredAt 单独给出（放进提示）。 */
export function changeView(issue) {
  const i = issue || {}
  return { at: i.activityAt || i.lastDeliveredAt || null, deliveredAt: i.lastDeliveredAt || null }
}

/**
 * 页头状态槽里「数据时效」：time 是上次成功获取的时间；有错误、退避、未授权或已关闭定时获取时，
 * 页面上的列表是旧数据（stale），文案要明确写出时间，不能只靠颜色。
 */
export function freshness(poll, hasError) {
  const time = poll && poll.lastUpdated ? poll.lastUpdated : null
  return { time, stale: Boolean(time) && (Boolean(hasError) || (poll && poll.mode !== 'normal')) }
}

/** 分支名校验，与 Host（coordinator.saveMergeSettings、delivery BRANCH_RE）一致。 */
export function validBranch(name) {
  return typeof name === 'string' && /^[\w.][\w./-]*$/.test(name) && !name.includes('..')
}

/**
 * 分支 tag 输入：把输入文字（逗号 / 空白分隔，可含多个）加入已有列表。
 * @returns {{list: string[], added: string[], duplicates: string[], invalid: string[]}} invalid 不加入，留给输入框
 */
export function addBranches(list, text) {
  const next = (list || []).slice()
  const added = []
  const duplicates = []
  const invalid = []
  for (const raw of String(text || '').split(/[,，\s]+/)) {
    const name = raw.trim()
    if (!name) continue
    if (!validBranch(name)) {
      if (!invalid.includes(name)) invalid.push(name)
    } else if (next.includes(name)) {
      if (!duplicates.includes(name)) duplicates.push(name)
    } else {
      next.push(name)
      added.push(name)
    }
  }
  return { list: next, added, duplicates, invalid }
}

/** 自动合并设置的页面校验（与 Host 一致）：开启时至少一个分支。返回词典键或 null。 */
export function mergeProblem({ autoMerge, branches }) {
  if (autoMerge && (!branches || branches.length === 0)) return 'merge.needBranch'
  if ((branches || []).some((b) => !validBranch(b))) return 'merge.badBranch'
  return null
}

/** 选择器搜索：标签与次要文字（路径）都参与，忽略大小写；空查询返回全部。 */
export function filterOptions(options, query) {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return options || []
  return (options || []).filter((o) => String(o.label || '').toLowerCase().includes(q) || String(o.sub || '').toLowerCase().includes(q))
}

/** 选择器键盘移动：在可用选项间移动（不循环），Home / End 到首尾；没有可用选项返回 -1。 */
export function moveActive(options, index, key) {
  const enabled = (options || []).map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0)
  if (enabled.length === 0) return -1
  if (key === 'Home') return enabled[0]
  if (key === 'End') return enabled[enabled.length - 1]
  const pos = enabled.indexOf(index)
  if (key === 'ArrowDown') return pos < 0 ? enabled[0] : enabled[Math.min(pos + 1, enabled.length - 1)]
  if (key === 'ArrowUp') return pos < 0 ? enabled[enabled.length - 1] : enabled[Math.max(pos - 1, 0)]
  return index
}

/** 首字母跳转：从当前项之后找第一个标签以 char 开头的可用选项（循环）；找不到保持原位。 */
export function typeahead(options, index, char) {
  const list = options || []
  const c = String(char || '').toLowerCase()
  if (!c) return index
  for (let k = 1; k <= list.length; k += 1) {
    const i = (Math.max(index, -1) + k) % list.length
    if (!list[i].disabled && String(list[i].label || '').toLowerCase().startsWith(c)) return i
  }
  return index
}

/**
 * 弹层定位（视口坐标）：宽度不小于触发器与 minWidth，不超过 maxWidth（触发器比 maxWidth 宽时取触发器宽度）和可用宽度；左右离边界至少 margin；
 * 下方放不下内容且上方更宽裕时翻到上方；最大高度不超过 maxHeight 与所在一侧的可用高度。
 */
export function placePopover(anchor, bounds, { minWidth = 240, maxWidth = 480, maxHeight = 320, contentHeight = 320, gap = 4, margin = 8 } = {}) {
  const avail = Math.max(0, bounds.right - bounds.left - margin * 2)
  const triggerWidth = anchor.right - anchor.left
  const width = Math.min(Math.max(triggerWidth, minWidth), Math.max(maxWidth, triggerWidth), avail)
  // 左对齐触发器；右侧放不下时改为右对齐触发器（触发器靠右时弹层不跑到触发器外侧）
  const preferred = anchor.left + width > bounds.right - margin ? anchor.right - width : anchor.left
  const left = Math.max(bounds.left + margin, Math.min(preferred, bounds.right - margin - width))
  const below = Math.max(0, bounds.bottom - anchor.bottom - gap - margin)
  const above = Math.max(0, anchor.top - bounds.top - gap - margin)
  const need = Math.min(contentHeight, maxHeight)
  const side = below >= need || below >= above ? 'bottom' : 'top'
  const height = Math.min(maxHeight, side === 'bottom' ? below : above)
  const top = side === 'bottom' ? anchor.bottom + gap : anchor.top - gap - Math.min(need, height)
  return { top, left, width, maxHeight: height, side }
}

/** 状态流转编辑草稿（全部为 id）：从页面接口的团队视图生成，保存时原样提交。 */
export function workflowDraft(team) {
  const ids = (list) => (list || []).filter((r) => r.id).map((r) => r.id)
  const transitions = {}
  for (const [event, r] of Object.entries((team && team.transitions) || {})) transitions[event] = r && r.status === 'ok' ? r.id : null
  return { transitions, activeStates: ids(team && team.activeStates), pausedStates: ids(team && team.pausedStates), terminalStates: ids(team && team.terminalStates) }
}

/** 页面下拉：状态按类型分组（未开始 / 进行中 / 已完成 / 已取消），组内按 Linear 位置。 */
export const STATE_GROUP_ORDER = ['unstarted', 'started', 'completed', 'canceled']
export function stateGroups(states) {
  const groupOf = (type) => (type === 'triage' || type === 'backlog' || type === 'unstarted' ? 'unstarted' : type === 'completed' || type === 'canceled' ? type : 'started')
  return STATE_GROUP_ORDER.map((group) => ({ group, states: (states || []).filter((s) => groupOf(s.type) === group).sort((a, b) => (a.position || 0) - (b.position || 0)) })).filter((g) => g.states.length > 0)
}

function pad(n) {
  return n < 10 ? '0' + n : String(n)
}

/** 本地时间 MM-DD HH:mm；无效返回 null。 */
export function formatTime(iso) {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}

/** 本地时间 YYYY-MM-DD HH:mm:ss（24 小时制）；无效返回 null。 */
export function formatDateTime(iso) {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
}

/** 距离下次更新的剩余秒数：获取中、没有下次时间或已过时为 0（直到新结果返回）。 */
export function remainingSeconds(nextAt, now, running) {
  if (running || !nextAt) return 0
  const t = Date.parse(nextAt)
  if (Number.isNaN(t)) return 0
  return Math.max(0, Math.ceil((t - now) / 1000))
}

/** 剩余时间拆成 {key, m, s}：60 秒以内「N 秒」，否则「M 分 S 秒」。 */
export function remainingParts(seconds) {
  const n = Math.max(0, Math.floor(seconds || 0))
  return n < 60 ? { key: 'time.remainS', m: 0, s: n } : { key: 'time.remainMS', m: Math.floor(n / 60), s: n % 60 }
}

/** 本地时间 HH:mm；无效返回 null。 */
export function formatClock(iso) {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return pad(d.getHours()) + ':' + pad(d.getMinutes())
}

/** 相对时间：{key, n}，交给词典格式化。10 秒内为「刚刚 / 即将」，1 分钟内按秒。 */
export function relativeTime(iso, now) {
  if (!iso) return null
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return null
  const diff = Math.round((t - now) / 1000)
  const abs = Math.abs(diff)
  const future = diff > 0
  if (abs < 10) return { key: future ? 'time.soon' : 'time.justNow', n: 0 }
  if (abs < 60) return { key: future ? 'time.inSeconds' : 'time.secondsAgo', n: abs }
  if (abs < 3600) return { key: future ? 'time.inMinutes' : 'time.minutesAgo', n: Math.round(abs / 60) }
  if (abs < 86400) return { key: future ? 'time.inHours' : 'time.hoursAgo', n: Math.round(abs / 3600) }
  return { key: future ? 'time.inDays' : 'time.daysAgo', n: Math.round(abs / 86400) }
}

/**
 * 获取状态（页头右侧）。
 * mode：disabled / unauthorized（应用未授权）/ no-owner（未确认本人账号）/ backoff（额度退避）/ normal。
 * running 只取 Host 报告且这一轮确实还没结束（lastFinishedAt 早于 runningSince）的情况。
 */
export function pollView(state, now) {
  const poll = (state && state.poll) || {}
  const summary = poll.lastSummary || null
  const started = poll.runningSince ? Date.parse(poll.runningSince) : NaN
  const finished = poll.lastFinishedAt ? Date.parse(poll.lastFinishedAt) : NaN
  const running = poll.running === true && !(Number.isFinite(started) && Number.isFinite(finished) && finished >= started)
  const enabled = state ? state.enabled !== false : true
  const auth = state && state.auth ? state.auth.status : 'unknown'
  const owner = state && state.owner ? state.owner.status : 'unconfigured'
  const backoff = poll.backoff && Date.parse(poll.backoff.until) > now ? poll.backoff : null
  let mode = 'normal'
  if (!enabled) mode = 'disabled'
  else if (auth === 'unconfigured' || auth === 'unauthorized') mode = 'unauthorized'
  else if (owner !== 'configured') mode = 'no-owner'
  else if (backoff) mode = 'backoff'
  const nextAt = state && state.nextAt ? state.nextAt : null
  const next = nextAt && Date.parse(nextAt) > now ? relativeTime(nextAt, now) : running || nextAt ? { key: 'time.soon', n: 0 } : null
  return {
    mode,
    running,
    enabled,
    canRefresh: Boolean(state) && enabled && auth !== 'unconfigured' && auth !== 'unauthorized' && owner === 'configured' && !(backoff && backoff.reason === 'rate-limited'),
    lastSuccessAt: poll.lastSuccessAt || null,
    lastFinishedAt: poll.lastFinishedAt || null,
    nextAt,
    lastSuccess: relativeTime(poll.lastSuccessAt, now),
    next,
    lastUpdated: formatDateTime(poll.lastSuccessAt),
    remaining: remainingParts(remainingSeconds(nextAt, now, running)),
    backoff: backoff ? { reason: backoff.reason, until: formatClock(backoff.until) } : null,
    error: poll.lastError && !(backoff && backoff.reason === 'rate-limited' && poll.lastError.code === 'rate-limited') ? poll.lastError : null,
    truncated: Boolean(summary && summary.truncated),
  }
}

/** 延迟显示 + 最短显示时长：返回 {visible, nextCheckMs}，由组件按 nextCheckMs 重新计算。 */
export function delayedFlag({ active, since, shownAt }, now, { delayMs = 300, minMs = 600 } = {}) {
  if (shownAt !== null && shownAt !== undefined) {
    const left = shownAt + minMs - now
    if (active || left > 0) return { visible: true, nextCheckMs: active ? null : left }
    return { visible: false, nextCheckMs: null }
  }
  if (!active || since === null || since === undefined) return { visible: false, nextCheckMs: null }
  const wait = since + delayMs - now
  return wait <= 0 ? { visible: true, nextCheckMs: null } : { visible: false, nextCheckMs: wait }
}

// ---------------------------------------------------------------- 项目周报（「配置」标签页）

/** 周几：1 = 周一 … 7 = 周日（与 Host lib/weekly.js 一致） */
export const WEEKDAY_VALUES = [1, 2, 3, 4, 5, 6, 7]

/** 周报设置的页面校验（与 Host validateWeeklySettings 一致）：返回词典键或 null。 */
export function weeklyProblem(settings) {
  const s = settings || {}
  if (typeof s.enabled !== 'boolean') return 'weekly.bad'
  if (!WEEKDAY_VALUES.includes(s.weekday)) return 'weekly.badDay'
  return null
}

/**
 * 周报项目行的「本周期」：标签键、语气与说明。
 * status：off（未开启自动发布）/ pending（待发布）/ running（检查中）/ drafting（撰写中）/ published / skipped / failed。
 * skipped 按 row.skip 分两种：existing（本周远端已有周报，detail 带那条周报的链接）与无变动。
 * @returns {{labelKey: string, tone: string, detail: null | {key: string, time?: string, reason?: string, url?: string}}}
 */
export function weeklyRowView(row, nextAt = null) {
  const r = row || {}
  const status = ['off', 'pending', 'running', 'drafting', 'published', 'skipped', 'failed'].includes(r.status) ? r.status : 'pending'
  const git = r.gitReason ? { key: 'weekly.detail.git', reason: r.gitReason } : null
  switch (status) {
    case 'failed':
      return { labelKey: 'weekly.status.failed', tone: 'error', detail: r.nextRetryAt ? { key: 'weekly.detail.retry', reason: r.reason || '', time: formatTime(r.nextRetryAt) || '' } : { key: 'weekly.detail.reason', reason: r.reason || '' } }
    case 'published':
      return { labelKey: 'weekly.status.published', tone: 'ok', detail: git }
    case 'skipped':
      if (r.skip === 'existing') return { labelKey: 'weekly.status.existing', tone: 'muted', detail: r.existingUpdateUrl ? { key: 'weekly.detail.view', url: r.existingUpdateUrl } : null }
      return { labelKey: 'weekly.status.skipped', tone: 'muted', detail: git }
    case 'drafting':
      return { labelKey: 'weekly.status.drafting', tone: 'accent', detail: git }
    case 'running':
      return { labelKey: 'weekly.status.running', tone: 'accent', detail: null }
    case 'off':
      return { labelKey: 'weekly.status.off', tone: 'muted', detail: null }
    default:
      return { labelKey: 'weekly.status.pending', tone: 'muted', detail: nextAt ? { key: 'weekly.detail.next', time: formatTime(nextAt) || '' } : null }
  }
}

// ---------------------------------------------------------------- 周报页「+」：添加 Issue / 添加工作区

/** 下拉里「新建…」选项的值。 */
export const NEW_VALUE = '__new__'

/** 项目没有本地工作区时的默认路径：~/workbench/<项目名>（去掉路径不安全字符）；名字为空时为空串。 */
export function suggestWorkspacePath(name) {
  const slug = String(name ?? '')
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^[-.]+|-+$/g, '')
  return slug === '' ? '' : '~/workbench/' + slug
}

/** 添加 Issue 表单的第一个问题：null（可提交）或 'team' / 'project' / 'title' / 'titleLong' / 'descriptionLong'。 */
export function issueFormProblem(form, limits = { title: 255, description: 20000 }) {
  const f = form || {}
  if (!f.teamId) return 'team'
  if (!f.projectId) return 'project'
  const title = String(f.title ?? '').trim()
  if (title === '') return 'title'
  if (title.length > limits.title) return 'titleLong'
  if (String(f.description ?? '').length > limits.description) return 'descriptionLong'
  return null
}

/** 团队下可选的标签；团队变化后丢掉不属于新团队的已选标签。 */
export function labelsForTeam(teams, teamId, selected = []) {
  const team = (teams || []).find((t) => t.id === teamId)
  const labels = team ? team.labels || [] : []
  const known = new Set(labels.map((l) => l.id))
  return { labels, selected: (selected || []).filter((id) => known.has(id)) }
}

/**
 * 添加工作区：根据表单给出可提交性与将发生的动作（提交前展示给用户）。
 * input: {project: {id, newName, teamId}, workspace: {mode: 'open' | 'new', path}, projects: [{id, name, bound}], openPaths: string[] | null}
 * project.id 为 NEW_VALUE 表示新建（名字与已有项目重名时改为使用已有项目）；workspace.mode 为 'new' 时路径手填，目录不存在由 Host 创建。
 * 返回 {ok, problem, project: {id|null, name, create}, steps: [{key, ...参数}]}；problem 是第一个缺失项：'project' / 'projectName' / 'team' / 'path' / 'bound'。
 */
export function workspacePlan(input) {
  const i = input || {}
  const projects = i.projects || []
  const openPaths = Array.isArray(i.openPaths) ? i.openPaths : []
  const out = { ok: false, problem: null, project: { id: null, name: '', create: false }, steps: [] }
  const ref = i.project || {}
  if (!ref.id) return { ...out, problem: 'project' }
  if (ref.id === NEW_VALUE) {
    const name = String(ref.newName ?? '').trim()
    if (name === '') return { ...out, problem: 'projectName' }
    const same = projects.find((p) => p.name.toLowerCase() === name.toLowerCase())
    if (same) out.project = { id: same.id, name: same.name, create: false }
    else if (!ref.teamId) return { ...out, problem: 'team', project: { id: null, name, create: true } }
    else {
      out.project = { id: null, name, create: true }
      out.steps.push({ key: 'project.create', name })
    }
  } else {
    const found = projects.find((p) => p.id === ref.id)
    if (!found) return { ...out, problem: 'project' }
    if (found.bound) return { ...out, problem: 'bound', project: { id: found.id, name: found.name, create: false } }
    out.project = { id: found.id, name: found.name, create: false }
  }
  const ws = i.workspace || {}
  const path = String(ws.path ?? '').trim()
  if (path === '') return { ...out, problem: 'path' }
  if (ws.mode === 'new' && !openPaths.includes(path)) out.steps.push({ key: 'workspace.new', path })
  out.steps.push({ key: 'bind', name: out.project.name, path })
  return { ...out, ok: true }
}
