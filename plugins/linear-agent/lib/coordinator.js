/**
 * 每轮同步的协调器：获取委托给 dsh 的 issue → 开对话 / 投递更新 / 停止 → 写回。
 * 依赖全部是端口：api（真实 provider 或 mock）、auth（TokenManager）、store（状态持久化）、host（DSH 会话适配）。
 * 不区分 mock 与真实实现。
 *
 * issue 记录的 phase：
 * - no-project：issue 没有 Linear 项目，不处理（不开对话、不认领、不改状态、不写回；页面提示在 Linear 设项目）
 * - waiting-project：所属项目没有配置本机工作目录，不处理（页面提示，可就地选择工作区）
 *   已有对话的 issue 项目被移除或项目的工作目录被删除：按 paused 暂停（suspendedFor = project / workspace），不停止、
 *   不删对话；条件恢复后照常回到原对话。
 * - claimed-elsewhere：另一台机器先认领了
 * - active：Linear 状态在处理中列表里，有对应对话，接收更新
 * - human：needsHuman 的目标状态（默认 Human Review）；有对话时暂停，评论暂存，负责人评论 → ownerFeedback（默认 Rework）
 * - auto：completedWithPr 的目标状态（默认 Auto Review）；跟踪 PR：可合并 → prReady（默认 Merging），已合并 → prMerged，
 *   需要修改 → prNeedsChanges；没有 PR 时（用户把 completedNoPr 配成该状态）由 delivery.js 确认提交已推送后 → prMerged
 * - merging：prReady 的目标状态（默认 Merging）；autoMerge 时插件串行用 gh pr merge 合并，成功 → prMerged，失败按原因
 *   → prNeedsChanges / needsHuman；autoMerge=false 时等人合并
 * - paused：暂停列表或其他未分类状态（Backlog、In Review、Release 等）；有对话时暂停，不改状态
 * - excluded：带排除标签（默认 symphony），由 Symphony 处理；有对话时暂停
 * - blocked：处理中状态但被未结束的 issue 阻塞（inverseRelations 的 blocks 关系），还没开始，阻塞解除后开始
 * - stopped：delegate 不再是 dsh、负责人不再是本机负责人、已到结束状态；对话不再接收更新
 * - session-lost：对应对话已不存在（被删除），不自动重开
 * - not-mine：负责人是别人或没有负责人，不处理（不开对话、不认领、不写回）
 * 状态分类与事件目标见 workflow.js（按团队、按状态 id 保存；参照 OpenAI Symphony 的 active / terminal / handoff 状态）。
 * 对话一轮结束（空闲 CONTINUE_IDLE_MS 以上）但 issue 仍在处理中：送一条续跑提示，最多 maxContinuations 次；
 * 用完后走 needsHuman。只在对话空闲时投递，不打断正在跑的回合。
 *
 * 负责人过滤（owner 端口，见 lib/owner.js）：只处理 delegate 是 dsh 且 assignee 是本机负责人的 issue；
 * 没有确认本机负责人时整轮不处理。多机认领留言仍保留：同一个人可能在多台电脑上运行，认领决定由哪一台处理。
 *
 * 每轮请求：稳态 1 个（api.round 一次取得应用用户、委托 issue 与每个 issue 最近的评论）；只有新开对话时最近评论不全、
 * 认领、写回、或已跟踪的 issue 离开委托列表时才有额外请求。
 */
import { errorSummary, isAuthError, LinearError } from './errors.js'
import {
  claimCommentBody,
  claimWinner,
  commentsKey,
  continuationMessage,
  escalationText,
  excludedBy,
  heldComment,
  openBlockers,
  sameState,
  isOwnerFeedback,
  latestComment,
  returnAckBody,
  MAX_HELD_COMMENTS,
  returnMessage,
  diffIssue,
  findWorkpad,
  foreignComments,
  parseClaim,
  resolvableComments,
  hashText,
  hasUpdates,
  humanPromptBody,
  initialMessage,
  isDelegatedTo,
  isOwnedBy,
  mergeProjects,
  NOT_STARTED_TYPES,
  rememberComments,
  resolveProjectCwd,
  resumeMessage,
  autoReturnBody,
  autoReviewBody,
  deliveredBody,
  deliveryHandoffBody,
  completedBody,
  mergedBody,
  handoffBody,
  sessionTitle,
  stopMessage,
  stopReason,
  updateMessage,
  workpadBody,
} from './sync.js'
import { mergePrInfo, metadataDecisive, prVerdict, pullRequestsOf } from './pull-requests.js'
import { deliveryVerdict, hasOpenQuestions, normalizeCommits } from './delivery.js'
import { conversationModel } from './models.js'
import { homedir } from 'node:os'
import { toPortablePath } from './home-path.js'
import { classify, defaultWorkflow, EVENT_LABELS, resolveDefaults, resolveWorkflow, targetOf, validateWorkflow } from './workflow.js'

export const DEFAULTS = Object.freeze({
  /** 同一个 PR 用 gh 查询的最短间隔 */
  prCheckIntervalMs: 2 * 60 * 1000,
  excludeLabels: Object.freeze(['symphony']),
  maxContinuations: 2,
  /** Merging 阶段插件自动合并 PR；false 时等人合并 */
  autoMerge: true,
  mergeMethod: 'squash',
  /** 只自动合并目标分支在这里的 PR，其余走 needsHuman */
  mergeBaseBranches: Object.freeze(['develop']),
  workpadHeading: '## Codex Workpad',
  maxIssuePages: 20,
  maxCommentPages: 10,
  humanPromptIntervalMs: 10 * 60 * 1000,
})

/** 团队状态与项目目录的缓存时间；页面打开或「刷新」时强制更新 */
export const CATALOG_TTL_MS = 30 * 60 * 1000
/** 遇到目录里没有的状态 id 时强制刷新的最短间隔 */
export const CATALOG_MIN_REFRESH_MS = 5 * 60 * 1000

/** 已完成（结束类状态）且这么久没有任何变动的 issue 不在页面列表里显示；插件状态里保留记录 */
export const HIDE_DONE_AFTER_MS = 7 * 24 * 60 * 60 * 1000

/** 对话空闲多久算「一轮结束」 */
export const CONTINUE_IDLE_MS = 2 * 60 * 1000

/** 已停止（取消委托 / 改派）的记录多久重新读一次 Linear 状态；每轮最多读 1 个。 */
export const STOPPED_RECHECK_MS = 60 * 60_000
const TRACKED = new Set(['active', 'review', 'human', 'auto', 'merging', 'paused', 'excluded', 'blocked', 'no-project', 'waiting-project', 'claimed-elsewhere'])
/** 有对话、暂停中的 phase（对话保留，不投递） */
const HELD = new Set(['review', 'human', 'auto', 'merging', 'paused', 'excluded'])
/** 有对话且没有停止的 phase：负责人变化或结束时要停止对话 */
const WITH_SESSION = new Set(['active', ...HELD])
/** 写回工具可用的 phase（由 Symphony 处理的除外） */
const WRITABLE = new Set(['active', 'review', 'human', 'auto', 'merging', 'paused'])
/** 状态类别 → 暂停时的 phase */
const HOLD_PHASE = { human: 'human', auto: 'auto', merging: 'merging', inactive: 'paused', excluded: 'excluded' }
/** 目标状态类别 → 交接后的 phase */
const PHASE_OF_CLASS = { terminal: 'stopped', active: 'active', human: 'human', auto: 'auto', merging: 'merging', inactive: 'paused' }
/** 改状态失败后多久内不再重试同一个目标 */
const TRANSITION_RETRY_MS = 10 * 60 * 1000
/** PR 需要修改的判定（prNeedsChanges） */
const NEEDS_CHANGES = ['closed', 'checks-failed', 'changes-requested', 'conflict']
const MERGE_METHODS = ['squash', 'merge', 'rebase']

/**
 * issue 最近一次变动的时间（页面过滤与排序用）：Linear 的 updatedAt、插件最近送达、状态变化、开始与停止时间取最晚；
 * 都没有时用记录的创建时间。
 */
export function activityAt(record) {
  const times = [record.issueUpdatedAt, record.lastDeliveredAt, record.stateChangedAt, record.startedAt, record.stoppedAt, record.createdAt]
    .map((t) => (t ? Date.parse(t) : NaN))
    .filter(Number.isFinite)
  return times.length ? new Date(Math.max(...times)).toISOString() : null
}

export class Coordinator {
  /**
   * @param {{api: object, auth: object, store: object, host: object, config?: object,
   *   clock?: () => number, logger?: {warn: Function, info?: Function}}} deps
   */
  constructor(deps) {
    this.api = deps.api
    this.auth = deps.auth
    this.owner = deps.owner
    /** 可选：PR 状态只读查询（gh CLI，见 pull-requests.js）；没有时只用 attachment metadata */
    this.prReader = deps.prReader ?? null
    /** 可选：没有 PR 的交接确认提交已推送、检查没有失败（本地 git + gh，见 delivery.js）；没有时有提交的交接转 Human Review */
    this.delivery = deps.delivery ?? null
    this.store = deps.store
    this.host = deps.host
    this.permissionSync = deps.permissionSync ?? null
    /** 模型设置（lib/models.js）：issue 没选时不开始新的 issue 对话；没有时同样视为没选 */
    this.models = deps.models ?? null
    this.config = { ...DEFAULTS, projects: {}, machineLabel: '', ...(deps.config ?? {}) }
    this.clock = deps.clock ?? (() => Date.now())
    this.logger = deps.logger ?? console
    this.running = null
    this.runningSince = null
    /** 有待回答问题或待批准操作的对话（由 Host 入口按宿主事件维护） */
    this.humanPending = new Map()
    /** 同一对话的人审写回串行化；持久去重依据保存在 issue 记录中。 */
    this.humanRequestChains = new Map()
    /** 按名称写的默认状态流转（cordis），第一次拿到团队目录时解析成 id 保存 */
    this.defaults = defaultWorkflow(this.config)
    /** 团队状态与项目目录缓存（低频，不计入每轮 1 个请求） */
    this.catalog = { teams: new Map(), projects: [], fetchedAt: 0, error: null }
    this.catalogLoading = null
    this.lastForcedCatalog = 0
    /** 合并串行：同一时间只合并一个 PR */
    this.mergeChain = Promise.resolve()
  }

  // ---------------------------------------------------------------- 状态目录与流转配置

  /** 读取团队状态与项目目录（缓存 CATALOG_TTL_MS；force 时立即刷新）。失败时保留旧目录并记录错误。 */
  async loadCatalog({ force = false } = {}) {
    if (!force && this.catalog.fetchedAt && this.clock() - this.catalog.fetchedAt < CATALOG_TTL_MS) return this.catalog
    if (this.catalogLoading) return this.catalogLoading
    this.catalogLoading = (async () => {
      try {
        const data = await this.call((token) => this.api.catalog(token))
        this.catalog = { teams: new Map(data.teams.map((t) => [t.id, t])), projects: data.projects ?? [], fetchedAt: this.clock(), error: null }
        // 第一次见到的团队：按名称解析默认配置并保存（之后状态改名不影响）
        await this.store.update((state) => {
          state.workflows = state.workflows ?? {}
          for (const team of data.teams) if (!state.workflows[team.id]) state.workflows[team.id] = resolveDefaults(this.defaults, team.states)
        })
      } catch (error) {
        if (isAuthError(error)) throw error
        this.catalog = { ...this.catalog, error: { ...errorSummary(error), at: this.iso() } }
        this.logger.warn?.(`linear-agent: 读取 Linear 状态目录失败：${errorSummary(error).message}`)
      }
      return this.catalog
    })().finally(() => {
      this.catalogLoading = null
    })
    return this.catalogLoading
  }

  /**
   * 团队的流转视图（resolveWorkflow）；目录里没有该团队或 stateId 时（新状态）最多每 CATALOG_MIN_REFRESH_MS 强制刷新一次。
   * 拿不到目录时返回 null（调用方保持现状，下一轮再试）。
   */
  async workflowFor(teamId, stateId = null) {
    if (!teamId) return null
    let team = this.catalog.teams.get(teamId)
    const unknownState = team && stateId && !team.states.some((s) => s.id === stateId)
    if ((!team || unknownState) && this.clock() - this.lastForcedCatalog >= CATALOG_MIN_REFRESH_MS) {
      this.lastForcedCatalog = this.clock()
      await this.loadCatalog({ force: true })
      team = this.catalog.teams.get(teamId)
    }
    if (!team) return null
    const state = await this.store.load()
    const stored = state.workflows?.[teamId] ?? resolveDefaults(this.defaults, team.states)
    return { ...resolveWorkflow(stored, team.states), team }
  }

  /**
   * 按事件把 issue 转到配置的目标状态。目标失效（状态被删除或解析不到）时不改状态，返回 {state: null, invalid}。
   * @returns {Promise<{state: object|null, invalid?: {event: string, name: string|null, status: string}}>}
   */
  async transition(issueId, wf, event) {
    const ref = wf?.transitions?.[event]
    const target = targetOf(wf, event)
    if (!target) return { state: null, invalid: { event, name: ref?.name ?? null, status: ref?.status ?? 'unresolved' } }
    await this.call((token) => this.api.updateIssueState(token, issueId, target.id))
    await this.patch(issueId, { stateId: target.id, stateName: target.name, stateType: target.type })
    return { state: target }
  }

  /** 事件目标失效时的说明。 */
  invalidReason(invalid) {
    const what = invalid.status === 'missing' ? `目标状态「${invalid.name ?? '?'}」在 Linear 里已被删除` : `目标状态「${invalid.name ?? '?'}」在团队里找不到`
    return `状态流转「${EVENT_LABELS[invalid.event]}」的${what}，请在插件页面「状态流转」重新选择`
  }

  /**
   * 需要人处理：转 needsHuman 的目标（失效时只留言）、在 issue 上 @负责人说明原因、对话暂停；deliver 时把原因也送进原对话。
   * @returns {Promise<'escalated'>}
   */
  async needHuman(record, wf, reason, { deliver = false } = {}) {
    let moved = null
    try {
      moved = (await this.transition(record.issueId, wf, 'needsHuman')).state
    } catch (error) {
      if (isAuthError(error)) throw error
      await this.patch(record.issueId, { writebackError: { ...errorSummary(error), at: this.iso() } })
    }
    let comment = null
    try {
      comment = await this.call((token) => this.api.createComment(token, record.issueId, humanPromptBody(record.assignee, reason)))
    } catch (error) {
      if (isAuthError(error)) throw error
    }
    if (deliver && record.sessionId) {
      try {
        await this.host.deliver(record.sessionId, `【Linear 需要人处理】${record.identifier}：${reason}${moved ? `。issue 已转到「${moved.name}」，等负责人处理后会再送到这里，期间不要继续改动。` : ''}`)
      } catch (error) {
        this.logger.warn?.(`linear-agent: 通知对话失败：${String(error?.message ?? error)}`)
      }
    }
    await this.patch(record.issueId, (r) => ({
      escalatedAt: this.iso(),
      idleSince: null,
      lastHumanPromptAt: comment ? this.iso() : r.lastHumanPromptAt,
      ...(comment ? { seenCommentIds: rememberComments(r, [comment]) } : {}),
      ...(moved ? { phase: 'human', heldSince: this.iso(), held: r.held ?? [] } : {}),
    }))
    return 'escalated'
  }

  /** 对话里出现等待回答的问题或待批准的操作；settled 结束（回答或批准后）时清除。 */
  markHumanPending(sessionId, settled) {
    const key = String(sessionId)
    const token = Symbol('pending')
    this.humanPending.set(key, token)
    Promise.resolve(settled).catch(() => {}).finally(() => {
      if (this.humanPending.get(key) === token) this.humanPending.delete(key)
    })
  }

  iso() {
    return new Date(this.clock()).toISOString()
  }

  call(fn) {
    return this.auth.withToken(fn)
  }

  async patch(issueId, fields) {
    return this.store.update((state) => {
      const current = state.issues[issueId] ?? { issueId, seenCommentIds: [], pending: [], createdAt: this.iso() }
      const next = { ...current, ...(typeof fields === 'function' ? fields(current) : fields), updatedAt: this.iso() }
      // 状态变化时间（页面「最近变动」）：Linear 状态 id 第一次出现或改变时记录
      if (next.stateId && next.stateId !== current.stateId) next.stateChangedAt = this.iso()
      state.issues[issueId] = next
      return next
    })
  }

  async record(issueId) {
    return (await this.store.load()).issues[issueId] ?? null
  }

  /** 一轮获取；同一时刻只跑一轮（重叠调用共用同一轮）。 */
  runRound() {
    if (this.running) return this.running
    this.runningSince = this.clock()
    this.running = this.round().finally(() => {
      this.running = null
      this.runningSince = null
    })
    return this.running
  }

  async round() {
    const startedMs = this.clock()
    const startedAt = new Date(startedMs).toISOString()
    await this.store.update((state) => {
      state.poll.lastStartedAt = startedAt
    })
    const summary = { startedAt, issues: 0, started: 0, updated: 0, held: 0, resumed: 0, continued: 0, escalated: 0, stopped: 0, waiting: 0, others: 0, errors: 0, truncated: false, skipped: null, error: null, rateLimit: null }
    if (!(await this.auth.canPoll())) {
      const status = await this.auth.status()
      summary.skipped = status.status === 'unconfigured' ? 'unconfigured' : 'unauthorized'
      await this.finish(summary, null, startedMs)
      return summary
    }
    let owner = null
    try {
      owner = this.owner ? await this.owner.current() : null
    } catch (error) {
      this.logger.warn?.(`linear-agent: 确认本机负责人失败：${errorSummary(error).message}`)
    }
    if (!owner) {
      const status = this.owner ? await this.owner.status() : { status: 'unconfigured' }
      summary.skipped = status.status === 'invalid' ? 'owner-invalid' : 'owner-unconfigured'
      await this.finish(summary, null, startedMs)
      return summary
    }
    try {
      const listed = await this.listRound()
      // 团队状态目录（低频缓存，不计入每轮 1 个请求）
      await this.loadCatalog()
      const appUser = listed.appUser
      this.appUser = appUser
      summary.truncated = listed.truncated
      const live = listed.issues.filter((issue) => isDelegatedTo(issue, appUser.id))
      summary.issues = live.length
      for (const issue of live) {
        try {
          const outcome = await this.handleIssue(issue, owner)
          if (outcome) summary[outcome] += 1
        } catch (error) {
          if (isAuthError(error)) throw error
          summary.errors += 1
          await this.patch(issue.id, { identifier: issue.identifier, title: issue.title, url: issue.url, lastError: errorSummary(error) })
          this.logger.warn?.(`linear-agent: ${issue.identifier} 处理失败：${errorSummary(error).message}`)
        }
      }
      // 列表不完整（超过页数上限）时不能据此判断 issue 已离开
      if (!listed.truncated) {
        const liveIds = new Set(live.map((issue) => issue.id))
        const state = await this.store.load()
        let refreshedStopped = false
        for (const record of Object.values(state.issues)) {
          if (liveIds.has(record.issueId)) continue
          if (record.phase === 'stopped') {
            if (!refreshedStopped && this.stoppedNeedsRefresh(record, startedMs)) {
              refreshedStopped = true
              try {
                await this.refreshStopped(record)
              } catch (error) {
                if (isAuthError(error)) throw error
                summary.errors += 1
              }
            }
            continue
          }
          if (record.phase === 'not-mine') {
            await this.store.update((s) => {
              delete s.issues[record.issueId]
            })
            continue
          }
          if (!TRACKED.has(record.phase)) continue
          try {
            if (await this.checkStop(record, appUser)) summary.stopped += 1
          } catch (error) {
            if (isAuthError(error)) throw error
            summary.errors += 1
            await this.patch(record.issueId, { lastError: errorSummary(error) })
          }
        }
      }
      await this.finish(summary, null, startedMs)
    } catch (error) {
      await this.finish(summary, error, startedMs)
    }
    return summary
  }

  async finish(summary, error, startedMs) {
    const rateLimit = this.api.rateLimit?.() ?? null
    summary.rateLimit = rateLimit && rateLimit.observedAt >= startedMs ? rateLimit : null
    summary.error = error ? { ...errorSummary(error), retryAt: error?.details?.retryAt ?? null } : null
    await this.store.update((state) => {
      state.poll.lastFinishedAt = this.iso()
      state.poll.lastSummary = summary
      if (summary.rateLimit) state.poll.rateLimit = summary.rateLimit
      if (error) {
        state.poll.lastError = { ...errorSummary(error), at: this.iso() }
      } else if (!summary.skipped) {
        state.poll.lastSuccessAt = state.poll.lastFinishedAt
        state.poll.lastError = null
      }
    })
  }

  /** 一次请求一页：应用用户、委托 issue 与每个 issue 最近的评论。 */
  async listRound() {
    const issues = []
    let after = null
    let appUser = null
    for (let page = 0; page < this.config.maxIssuePages; page++) {
      const result = await this.call((token) => this.api.round(token, { after }))
      appUser = appUser ?? result.appUser
      issues.push(...result.issues)
      if (!result.pageInfo.hasNextPage || !result.pageInfo.endCursor) return { appUser, issues, truncated: false }
      after = result.pageInfo.endCursor
    }
    return { appUser, issues, truncated: true }
  }

  /** issue 的评论：round 带回的最近评论够用时直接用（complete=true，或调用方只需要新评论）；否则读全部。 */
  async commentsFor(issue, { complete = false } = {}) {
    const nested = issue.comments
    const comments = nested && Array.isArray(nested.items) && (nested.complete || !complete) ? nested.items : await this.listComments(issue.id)
    const record = this.permissionSync ? await this.record(issue.id) : null
    if (record?.sessionId && ['active', 'human', 'auto', 'merging'].includes(record.phase)) return this.permissionSync.syncIssue(record, issue, comments)
    return comments
  }

  async listComments(issueId) {
    const comments = []
    let after = null
    for (let page = 0; page < this.config.maxCommentPages; page++) {
      const result = await this.call((token) => this.api.comments(token, issueId, { after }))
      comments.push(...result.comments)
      if (!result.pageInfo.hasNextPage || !result.pageInfo.endCursor) break
      after = result.pageInfo.endCursor
    }
    return comments
  }

  /** 每轮都刷新的元数据。 */
  meta(issue) {
    return {
      identifier: issue.identifier,
      title: issue.title,
      url: issue.url,
      teamId: issue.team?.id ?? null,
      projectId: issue.project?.id ?? null,
      projectName: issue.project?.name ?? null,
      stateId: issue.state?.id ?? null,
      stateName: issue.state?.name ?? null,
      stateType: issue.state?.type ?? null,
      issueUpdatedAt: issue.updatedAt ?? null,
      assignee: issue.assignee ? { id: issue.assignee.id, displayName: issue.assignee.displayName, name: issue.assignee.name, url: issue.assignee.url } : null,
      pullRequests: Array.isArray(issue.attachments) ? pullRequestsOf(issue.attachments).map((p) => ({ url: p.url, number: p.number, state: p.state })) : [],
      lastSeenAt: this.iso(),
      lastError: null,
    }
  }

  /** 已送达内容的标记（标题、描述、评论）。 */
  markers(issue, comments, record) {
    return { titleSeen: issue.title, descriptionHash: hashText(issue.description), seenCommentIds: rememberComments(record ?? {}, comments) }
  }

  async handleIssue(issue, owner) {
    const record = await this.record(issue.id)
    const wf = await this.workflowFor(issue.team?.id, issue.state?.id)
    // 拿不到团队状态目录：保持现状，下一轮再试（不新建记录）
    if (!wf) {
      if (record) await this.patch(issue.id, this.meta(issue))
      return null
    }
    const cls = classify(issue.state, wf)
    const withSession = Boolean(record?.sessionId) && WITH_SESSION.has(record.phase)
    if (cls === 'terminal') {
      if (record) await this.patch(issue.id, this.meta(issue))
      if (!withSession) return null
      await this.stop(record, issue.state?.type === 'canceled' ? 'canceled' : 'completed')
      return 'stopped'
    }
    if (!isOwnedBy(issue, owner.id)) return this.notMine(record, issue)
    if (record?.phase === 'session-lost') {
      await this.patch(issue.id, this.meta(issue))
      return null
    }
    const hasSession = withSession || (record?.phase === 'stopped' && Boolean(record.sessionId))
    // 带排除标签（默认 symphony）：由 Symphony 处理，本插件不处理；已有对话的暂停
    if (excludedBy(issue, this.config.excludeLabels)) {
      if (hasSession) return this.hold(record, issue, 'excluded', wf)
      await this.patch(issue.id, { ...this.meta(issue), phase: 'excluded' })
      return null
    }
    // 只处理有 Linear 项目、且项目配置了本机工作目录的 issue
    const gate = await this.projectGate(issue)
    if (gate.missing) {
      if (record?.phase === 'claimed-elsewhere') {
        await this.patch(issue.id, this.meta(issue))
        return null
      }
      if (withSession) {
        // 已有对话：暂停（不停止、不删对话），条件恢复后回到原对话
        const outcome = await this.hold(record, issue, 'inactive', wf)
        await this.patch(issue.id, { suspendedFor: gate.missing })
        return outcome
      }
      if (hasSession) {
        await this.patch(issue.id, { ...this.meta(issue), suspendedFor: gate.missing })
        return null
      }
      await this.patch(issue.id, { ...this.meta(issue), phase: gate.missing === 'project' ? 'no-project' : 'waiting-project', projectKey: gate.projectKey })
      return 'waiting'
    }
    if (record?.suspendedFor) await this.patch(issue.id, { suspendedFor: null })
    if (cls !== 'active') {
      if (hasSession) return this.hold(record, issue, cls, wf)
      // 还没有对话：等 issue 进入处理中状态再开始（不认领、不改状态）
      if (record?.phase === 'claimed-elsewhere') {
        await this.patch(issue.id, this.meta(issue))
        return null
      }
      await this.patch(issue.id, { ...this.meta(issue), phase: HOLD_PHASE[cls] })
      return null
    }
    if (record?.phase === 'active') return this.syncActive(record, issue, wf)
    if (withSession) return this.resumeHeld(record, issue, wf)
    if (record?.phase === 'claimed-elsewhere' && record.commentsKey && record.commentsKey === commentsKey(issue)) {
      await this.patch(issue.id, this.meta(issue))
      return null
    }
    if (record?.phase === 'stopped' && record.sessionId) return this.reactivate(record, issue)
    // 新开始的 issue 被未结束的 issue 阻塞（blocked_by）：不开始、不改状态，阻塞解除后下一轮开始
    const blockers = openBlockers(issue)
    if (blockers.length > 0) {
      await this.patch(issue.id, { ...this.meta(issue), phase: 'blocked', blockedBy: blockers.map((b) => b.identifier) })
      return null
    }
    return this.start(record, issue, wf)
  }

  /** 项目条件：没有 Linear 项目 → project；项目没有配置本机工作目录 → workspace；满足时 missing 为 null。 */
  async projectGate(issue) {
    if (!issue.project) return { missing: 'project', cwd: null, projectKey: null }
    const state = await this.store.load()
    const { cwd, projectKey } = resolveProjectCwd(issue, mergeProjects(this.config.projects, state.projects))
    return { missing: cwd ? null : 'workspace', cwd, projectKey }
  }

  /** 交接、合并或其他非处理中状态：对话暂停，不投递、不唤醒；期间的新评论暂存。各阶段按 PR / 提交情况推进。 */
  async hold(record, issue, cls, wf) {
    const comments = await this.commentsFor(issue)
    const seen = new Set(record.seenCommentIds ?? [])
    if ((cls === 'human' || cls === 'auto' || cls === 'merging') && isOwnerFeedback(latestComment(comments), issue, seen)) {
      const returned = await this.returnFromReview(record, issue, comments, wf)
      if (returned) return returned
    }
    if ((cls === 'auto' || cls === 'merging') && record.sessionId && WITH_SESSION.has(record.phase)) {
      const hasPr = pullRequestsOf(issue.attachments).length > 0
      const handled = cls === 'merging'
        ? hasPr ? await this.followMerging(record, issue, comments, wf) : null
        : hasPr ? await this.followPullRequest(record, issue, comments, wf) : await this.followDelivery(record, issue, comments, wf)
      if (handled) return handled
    }
    const fresh = foreignComments(comments, issue).filter((c) => !seen.has(c.id)).map(heldComment)
    const phase = HOLD_PHASE[cls] ?? 'paused'
    const changed = record.phase !== phase
    await this.patch(issue.id, (r) => ({
      ...this.meta(issue),
      phase,
      stopReason: null,
      stoppedAt: null,
      heldSince: changed ? this.iso() : r.heldSince ?? this.iso(),
      held: [...(r.held ?? []), ...fresh].slice(-MAX_HELD_COMMENTS),
      seenCommentIds: rememberComments(r, comments),
    }))
    return changed ? 'held' : null
  }

  /**
   * 退回处理（负责人留言 → ownerFeedback；PR 需要修改 → prNeedsChanges，带 reason）：转到事件目标、留一句确认，
   * 再把暂存与新的评论送进原对话。目标失效时走 needsHuman；改状态失败返回 null（按暂停处理，下一轮再试）。
   */
  async returnFromReview(record, issue, comments, wf, { reason = null, event = reason ? 'prNeedsChanges' : 'ownerFeedback' } = {}) {
    let moved
    try {
      moved = await this.transition(issue.id, wf, event)
    } catch (error) {
      if (isAuthError(error)) throw error
      await this.patch(issue.id, { writebackError: { ...errorSummary(error), at: this.iso() } })
      return null
    }
    if (!moved.state) return this.needHuman({ ...record, ...this.meta(issue), issueId: issue.id }, wf, `${reason ? `${reason}；` : ''}${this.invalidReason(moved.invalid)}`)
    const target = moved.state
    let ack = null
    try {
      ack = await this.call((token) => this.api.createComment(token, issue.id, reason ? autoReturnBody(reason, target.name) : returnAckBody(issue.assignee, target.name)))
    } catch (error) {
      if (isAuthError(error)) throw error
    }
    const next = { ...issue, state: { id: target.id, name: target.name, type: target.type } }
    return this.resumeHeld(record, next, wf, { comments: ack ? [...comments, ack] : comments, reason, rework: true })
  }

  /** 读 PR 信息：attachment metadata，给不出结论时用 gh 只读查询（同一 PR 至少间隔 prCheckIntervalMs；fresh 时不用缓存）。 */
  async readPullRequest(record, issueId, pr, { fresh = false } = {}) {
    if (!fresh && (metadataDecisive(pr) || !this.prReader)) return pr
    if (!this.prReader) return pr
    const cache = record.prCheck?.url === pr.url ? record.prCheck : null
    if (!fresh && cache && this.clock() - cache.at < this.config.prCheckIntervalMs) return mergePrInfo(pr, cache.info)
    const info = await Promise.resolve(this.prReader.read(pr.url)).catch(() => null)
    if (info) await this.patch(issueId, { prCheck: { url: pr.url, at: this.clock(), info } })
    return info ? mergePrInfo(pr, info) : fresh ? null : pr
  }

  /**
   * Auto Review（有 PR）：可合并（检查通过、没有要求修改、mergeable）→ prReady；已合并 → prMerged；
   * 关闭 / 检查失败 / 要求修改 / 冲突 → prNeedsChanges 并送达原因；其余保持（返回 null）。
   */
  async followPullRequest(record, issue, comments, wf) {
    const pr = pullRequestsOf(issue.attachments)[0]
    if (!pr) return null
    const info = await this.readPullRequest(record, issue.id, pr)
    const verdict = prVerdict(info)
    await this.patch(issue.id, { prStatus: { url: pr.url, number: pr.number, verdict: verdict.kind } })
    if (verdict.kind === 'merged') return this.completeMerged(record, issue, wf)
    if (NEEDS_CHANGES.includes(verdict.kind)) return this.returnFromReview(record, issue, comments, wf, { reason: `${verdict.reason}（${pr.url}）` })
    if (verdict.kind === 'ready') {
      const moved = await this.transition(issue.id, wf, 'prReady')
      if (!moved.state) return this.needHuman({ ...record, ...this.meta(issue), issueId: issue.id }, wf, this.invalidReason(moved.invalid))
      await this.patch(issue.id, { phase: 'merging', mergeAttemptAt: null })
      return 'held'
    }
    return null
  }

  /**
   * Merging：autoMerge 时串行合并（同一时间只合并一个）；否则只观察，等人合并。
   */
  async followMerging(record, issue, comments, wf) {
    const pr = pullRequestsOf(issue.attachments)[0]
    if (!pr) return null
    const merge = await this.mergeSettings()
    if (!merge.autoMerge) {
      const info = await this.readPullRequest(record, issue.id, pr)
      const verdict = prVerdict(info)
      await this.patch(issue.id, { prStatus: { url: pr.url, number: pr.number, verdict: verdict.kind } })
      if (verdict.kind === 'merged') return this.completeMerged(record, issue, wf)
      if (NEEDS_CHANGES.includes(verdict.kind)) return this.returnFromReview(record, issue, comments, wf, { reason: `${verdict.reason}（${pr.url}）` })
      return null
    }
    if (record.mergeAttemptAt && this.clock() - record.mergeAttemptAt < this.config.prCheckIntervalMs) return null
    if (!this.prReader?.merge) return this.needHuman({ ...record, ...this.meta(issue), issueId: issue.id }, wf, `本机没有可用的 gh，无法自动合并 ${pr.url}，请人工合并`, { deliver: true })
    const run = this.mergeChain.then(() => this.mergePullRequest(record, issue, comments, wf, pr, merge))
    this.mergeChain = run.catch(() => {})
    return run
  }

  /** 合并一个 PR：合并前再查一次状态，校验目标分支，gh pr merge（--match-head-commit），成功后留言并 prMerged。 */
  async mergePullRequest(record, issue, comments, wf, pr, merge) {
    await this.patch(issue.id, { mergeAttemptAt: this.clock() })
    const ctx = { ...record, ...this.meta(issue), issueId: issue.id }
    const info = await this.readPullRequest(record, issue.id, pr, { fresh: true })
    if (!info) return null
    const verdict = prVerdict(info)
    await this.patch(issue.id, { prStatus: { url: pr.url, number: pr.number, verdict: verdict.kind } })
    if (verdict.kind === 'merged') return this.completeMerged(record, issue, wf)
    if (NEEDS_CHANGES.includes(verdict.kind)) return this.returnFromReview(record, issue, comments, wf, { reason: `${verdict.reason}（${pr.url}）` })
    const allowed = merge.baseBranches
    if (!info.baseRef || !allowed.includes(info.baseRef)) {
      return this.needHuman(ctx, wf, `${pr.url} 的目标分支「${info.baseRef ?? '未知'}」不在允许自动合并的分支（${allowed.join('、') || '无'}）里，请人工合并`, { deliver: true })
    }
    if (verdict.kind !== 'ready') return null
    const result = await Promise.resolve(this.prReader.merge(pr.url, { method: merge.method, headOid: info.headOid ?? null })).catch((error) => ({ ok: false, kind: 'other', message: String(error?.message ?? error) }))
    if (!result?.ok) {
      const reason = `自动合并 ${pr.url} 失败：${result?.message ?? '未知原因'}`
      if (result?.kind === 'conflict' || result?.kind === 'checks') return this.returnFromReview(record, issue, comments, wf, { reason })
      return this.needHuman(ctx, wf, reason, { deliver: true })
    }
    const after = await Promise.resolve(this.prReader.read(pr.url)).catch(() => null)
    try {
      await this.call((token) => this.api.createComment(token, issue.id, mergedBody(pr.url, after?.mergeCommit ?? null, merge.method)))
    } catch (error) {
      if (isAuthError(error)) throw error
    }
    await this.patch(issue.id, { mergedPullRequest: { url: pr.url, mergeCommit: after?.mergeCommit ?? null, at: this.iso() } })
    return this.completeMerged(record, issue, wf)
  }

  /**
   * Auto Review（没有关联 PR：用户把 completedNoPr 配成 Auto Review 这类状态时）：交接时记录的提交（record.delivery）都已在
   * 远端分支、检查没有失败 → 留言并 prMerged；没有提交 → 直接 prMerged；检查失败 → prNeedsChanges 并送达原因；
   * 还没推送、检查进行中或查不到 → 保持（返回 null）。同一 issue 至少间隔 prCheckIntervalMs 查询一次。
   */
  async followDelivery(record, issue, comments, wf) {
    const d = record.delivery
    if (!d || !Array.isArray(d.commits)) return null
    let results = []
    if (d.commits.length > 0) {
      if (!this.delivery || !d.repo || !d.branch) return null
      const cache = record.deliveryCheck
      if (cache && this.clock() - cache.at < this.config.prCheckIntervalMs) results = cache.results
      else {
        results = await Promise.all(d.commits.map((sha) =>
          Promise.resolve(this.delivery.read({ owner: d.repo.owner, repo: d.repo.repo, branch: d.branch, sha })).catch(() => ({ sha, contained: null, checks: null }))))
        await this.patch(issue.id, { deliveryCheck: { at: this.clock(), results } })
      }
    }
    const verdict = deliveryVerdict(results)
    await this.patch(issue.id, { deliveryStatus: { verdict: verdict.kind } })
    if (verdict.kind === 'delivered') {
      try {
        await this.call((token) => this.api.createComment(token, issue.id, deliveredBody(d)))
      } catch (error) {
        if (isAuthError(error)) throw error
      }
      return this.completeMerged(record, issue, wf)
    }
    if (verdict.kind === 'checks-failed') return this.returnFromReview(record, issue, comments, wf, { reason: verdict.reason })
    return null
  }

  /** 已合并（或没有 PR 的提交已交付）：转 prMerged 的目标；目标是结束状态时停止对话，否则按目标类别暂停。 */
  async completeMerged(record, issue, wf) {
    let moved
    try {
      moved = await this.transition(issue.id, wf, 'prMerged')
    } catch (error) {
      if (isAuthError(error)) throw error
      await this.patch(issue.id, { writebackError: { ...errorSummary(error), at: this.iso() } })
      return null
    }
    if (!moved.state) return this.needHuman({ ...record, ...this.meta(issue), issueId: issue.id }, wf, this.invalidReason(moved.invalid))
    const cls = classify(moved.state, wf)
    if (cls === 'terminal') {
      await this.stop(await this.record(issue.id), 'completed')
      return 'stopped'
    }
    await this.patch(issue.id, { phase: PHASE_OF_CLASS[cls] ?? 'paused', heldSince: this.iso() })
    return 'held'
  }

  /** 从交接、合并或暂停回到处理中状态：把暂存的评论与「退回」说明送进原对话继续；续跑计数清零。 */
  async resumeHeld(record, issue, wf, { comments: known, reason = null, rework = false } = {}) {
    const comments = known ?? (await this.commentsFor(issue))
    const seen = new Set(record.seenCommentIds ?? [])
    const fresh = foreignComments(comments, issue).filter((c) => !seen.has(c.id)).map(heldComment)
    const reworkState = rework || [targetOf(wf, 'ownerFeedback')?.id, targetOf(wf, 'prNeedsChanges')?.id].includes(issue.state?.id)
    await this.patch(issue.id, (r) => ({
      ...this.meta(issue),
      phase: 'active',
      held: [],
      heldSince: null,
      continuations: 0,
      escalatedAt: null,
      idleSince: null,
      prCheck: null,
      mergeAttemptAt: null,
      delivery: null,
      deliveryCheck: null,
      deliveryStatus: null,
      pending: [...(r.pending ?? []), returnMessage(issue, [...(r.held ?? []), ...fresh], record.phase, { rework: reworkState, reason })],
      ...this.markers(issue, comments, r),
    }))
    await this.flushPending(issue.id)
    await this.markInProgress(issue, wf)
    return 'resumed'
  }

  /** 负责人是别人或没有负责人：有对话的停止（改回本人后 reactivate 回到原对话），其余只记录以便页面显示。 */
  async notMine(record, issue) {
    if (record?.sessionId && WITH_SESSION.has(record.phase)) {
      await this.patch(issue.id, this.meta(issue))
      await this.stop({ ...record }, 'reassigned')
      return 'stopped'
    }
    if (record?.phase === 'stopped') {
      await this.patch(issue.id, { ...this.meta(issue), stopReason: 'reassigned' })
      return null
    }
    if (record?.phase === 'session-lost') {
      await this.patch(issue.id, this.meta(issue))
      return null
    }
    await this.patch(issue.id, { ...this.meta(issue), phase: 'not-mine', projectKey: resolveProjectCwd(issue, {}).projectKey })
    return 'others'
  }

  async start(record, issue, wf) {
    const state = await this.store.load()
    const { cwd, projectKey } = resolveProjectCwd(issue, mergeProjects(this.config.projects, state.projects))
    if (!cwd) {
      await this.patch(issue.id, { ...this.meta(issue), phase: 'waiting-project', projectKey })
      return 'waiting'
    }
    // 没有默认模型：issue 的模型没选就不开始（不认领、不留言；已有对话照常运行）；选了但已不可用时同样不开始，错误记在这个 issue 上
    const { route, followGlobal } = conversationModel(this.models, 'issue')
    if (!route) {
      if (record) await this.patch(issue.id, this.meta(issue))
      return null
    }
    await this.host.requireRoute?.(route, { followGlobal })
    let comments = await this.commentsFor(issue, { complete: true })
    let winner = claimWinner(comments)
    if (winner && winner.machineId !== state.machineId) {
      await this.patch(issue.id, { ...this.meta(issue), phase: 'claimed-elsewhere', claimedBy: winner.machineId, commentsKey: commentsKey(issue) })
      return null
    }
    if (!winner) {
      const posted = await this.call((token) => this.api.createComment(token, issue.id, claimCommentBody(state.machineId, { machineLabel: this.config.machineLabel })))
      await this.patch(issue.id, { ...this.meta(issue), claimCommentId: posted.id })
      comments = await this.listComments(issue.id)
      winner = claimWinner(comments)
      if (!winner || winner.machineId !== state.machineId) {
        try {
          await this.call((token) => this.api.deleteComment(token, posted.id))
        } catch (error) {
          if (isAuthError(error)) throw error
        }
        await this.patch(issue.id, { phase: 'claimed-elsewhere', claimedBy: winner?.machineId ?? null, claimCommentId: null, commentsKey: null })
        return null
      }
    }
    // 认领成功：建对话（崩溃恢复时已有 sessionId 就不再建）
    let current = await this.record(issue.id)
    let sessionId = current?.sessionId ?? null
    if (!sessionId) {
      const created = await this.host.createSession({ cwd, title: sessionTitle(issue), route, followGlobal, onCreated:entry=>this.sessionArchive?.recordCreated({...entry,kind:'issue',objectId:issue.id}) })
      sessionId = created.sessionId
    }
    current = await this.patch(issue.id, (r) => ({
      ...this.meta(issue),
      phase: 'active',
      sessionId,
      cwd,
      claimCommentId: winner.commentId,
      startedAt: r.startedAt ?? this.iso(),
      pending: [...(r.pending ?? []), initialMessage(issue, comments, this.config)],
      ...this.markers(issue, comments, r),
    }))
    await this.markInProgress(issue, wf)
    await this.flushPending(issue.id)
    return 'started'
  }

  /**
   * 开始或继续处理（start 事件）：处理中状态（Todo、Rework 等）或未开始类型的 issue 转到 start 的目标（默认 In Progress，
   * 同 Symphony）。已在目标状态不动；目标失效时走 needsHuman；改失败记 writebackError，同一状态 10 分钟内不重试。
   */
  async markInProgress(issue, wf) {
    const target = targetOf(wf, 'start')
    if (!issue.team?.id || (target && target.id === issue.state?.id)) return
    const entry = NOT_STARTED_TYPES.includes(issue.state?.type) || classify(issue.state, wf) === 'active'
    if (!entry) return
    const record = await this.record(issue.id)
    const failed = record?.transitionFailure
    if (failed && failed.from === issue.state?.name && this.clock() - failed.at < TRANSITION_RETRY_MS) return
    try {
      const moved = await this.transition(issue.id, wf, 'start')
      if (!moved.state) {
        await this.patch(issue.id, { transitionFailure: { from: issue.state?.name ?? null, at: this.clock() } })
        await this.needHuman({ ...record, ...this.meta(issue), issueId: issue.id }, wf, this.invalidReason(moved.invalid))
        return
      }
      await this.patch(issue.id, { transitionFailure: null })
    } catch (error) {
      if (isAuthError(error)) throw error
      await this.patch(issue.id, { writebackError: { ...errorSummary(error), at: this.iso() }, transitionFailure: { from: issue.state?.name ?? null, at: this.clock() } })
    }
  }

  async syncActive(record, issue, wf) {
    const comments = await this.commentsFor(issue)
    const diff = diffIssue({ ...record, title: record.titleSeen, stateName: record.stateName }, issue, comments)
    // 处理中被直接改成返工状态（ownerFeedback / prNeedsChanges 的目标，默认 Rework）：说明是退回返工，连同新评论一起送达
    const reworkIds = [targetOf(wf, 'ownerFeedback')?.id, targetOf(wf, 'prNeedsChanges')?.id].filter(Boolean)
    const previous = record.stateId ?? null
    const rework = reworkIds.includes(issue.state?.id) && (previous ? previous !== issue.state.id : !sameState(record.stateName, issue.state?.name))
    const changed = hasUpdates(diff) || rework
    const ownerFeedback = rework || diff.newComments.some((c) => c.author?.id && c.author.id === issue.assignee?.id)
    const message = rework ? returnMessage(issue, diff.newComments, 'active', { rework: true }) : updateMessage(issue, diff)
    await this.patch(issue.id, (r) => ({
      ...this.meta(issue),
      ...(changed ? { pending: [...(r.pending ?? []), message], idleSince: null } : {}),
      ...(ownerFeedback ? { continuations: 0, escalatedAt: null } : {}),
      ...this.markers(issue, comments, r),
    }))
    await this.flushPending(issue.id)
    await this.markInProgress(issue, wf)
    if (changed) return 'updated'
    return this.maybeContinue(issue, wf)
  }

  /**
   * 对话空闲（一轮结束）且 issue 仍在处理中：续跑或用完后转评审提示负责人。
   * 只看已加载的对话状态（冷会话视为空闲）；宿主不提供对话状态时不续跑。
   */
  async maybeContinue(issue, wf) {
    const record = await this.record(issue.id)
    if (record?.phase !== 'active' || !record.sessionId || record.escalatedAt || (record.pending?.length ?? 0) > 0) return null
    const status = this.sessionStatus(record.sessionId)
    if (status !== 'idle') {
      if (record.idleSince) await this.patch(issue.id, { idleSince: null })
      return null
    }
    if (!record.idleSince) {
      await this.patch(issue.id, { idleSince: this.iso() })
      return null
    }
    if (this.clock() - Date.parse(record.idleSince) < CONTINUE_IDLE_MS) return null
    const max = this.config.maxContinuations
    const used = record.continuations ?? 0
    if (used < max) {
      await this.patch(issue.id, (r) => ({ pending: [...(r.pending ?? []), continuationMessage(issue, used + 1, max)], continuations: used + 1, idleSince: null }))
      await this.flushPending(issue.id)
      return 'continued'
    }
    return this.needHuman({ ...record, ...this.meta(issue), issueId: issue.id }, wf, escalationText(issue.identifier, max))
  }

  async reactivate(record, issue) {
    const comments = await this.commentsFor(issue)
    const seen = new Set(record.seenCommentIds ?? [])
    const fresh = foreignComments(comments, issue).filter((c) => !seen.has(c.id))
    await this.patch(issue.id, (r) => ({
      ...this.meta(issue),
      phase: 'active',
      stopReason: null,
      stoppedAt: null,
      pending: [...(r.pending ?? []), resumeMessage(issue, fresh)],
      ...this.markers(issue, comments, r),
    }))
    await this.flushPending(issue.id)
    return 'started'
  }

  /** 把排队的消息按顺序送进对话；失败的留在队列下一轮再送。 */
  async flushPending(issueId) {
    let record = await this.record(issueId)
    while (record?.phase === 'active' && record.sessionId && record.pending?.length > 0) {
      if (this.permissionSync?.pending(record.sessionId)) return false
      try {
        await this.host.deliver(record.sessionId, record.pending[0])
      } catch (error) {
        const lost = error?.code === 'session-gone'
        await this.patch(issueId, { deliveryError: { code: error?.code ?? 'internal', message: String(error?.message ?? error).slice(0, 300), at: this.iso() }, ...(lost ? { phase: 'session-lost' } : {}) })
        return false
      }
      record = await this.patch(issueId, (r) => ({ pending: r.pending.slice(1), lastDeliveredAt: this.iso(), deliveryError: null }))
    }
    return true
  }

  /** 不在委托列表里的已跟踪 issue：查原因，需要时停止。 */
  async checkStop(record, appUser) {
    const fresh = await this.call((token) => this.api.issue(token, record.issueId))
    let reason = stopReason(fresh, appUser.id)
    if (!reason && fresh) {
      const wf = await this.workflowFor(fresh.team?.id, fresh.state?.id)
      if (wf && classify(fresh.state, wf) === 'terminal') reason = 'completed'
    }
    if (!reason) return false
    if (fresh) await this.patch(record.issueId, this.meta(fresh))
    await this.stop(record, reason)
    return true
  }

  /** 取消委托或改派后停止的记录，Linear 状态之后还会变（例如随后才完成）；还没结束的才需要再读。 */
  stoppedNeedsRefresh(record, nowMs) {
    if (!['undelegated', 'reassigned'].includes(record.stopReason)) return false
    if (record.stateType === 'completed' || record.stateType === 'canceled') return false
    const checked = Date.parse(record.stoppedCheckedAt ?? '')
    return !(Number.isFinite(checked) && nowMs - checked < STOPPED_RECHECK_MS)
  }

  /** 重新读一次 Linear：更新状态；已完成 / 取消 / 删除的改记停止原因，页面不再把它当成未结束的 issue。 */
  async refreshStopped(record) {
    const fresh = await this.call((token) => this.api.issue(token, record.issueId))
    const type = fresh?.state?.type
    const reason = !fresh ? 'gone' : type === 'canceled' ? 'canceled' : type === 'completed' ? 'completed' : record.stopReason
    await this.patch(record.issueId, { ...(fresh ? this.meta(fresh) : {}), stopReason: reason, stoppedCheckedAt: this.iso() })
  }

  async stop(record, reason) {
    await this.patch(record.issueId, { phase: 'stopped', stopReason: reason, stoppedAt: this.iso(), pending: [] })
    if (WITH_SESSION.has(record.phase) && record.sessionId) {
      try {
        await this.host.stop(record.sessionId, stopMessage(record.identifier, reason))
      } catch (error) {
        this.logger.warn?.(`linear-agent: 停止对话失败：${String(error?.message ?? error)}`)
      }
    }
  }

  // ---------------------------------------------------------------- 对话内写回（工具 / 事件）

  async recordForSession(sessionId) {
    const state = await this.store.load()
    return Object.values(state.issues).find((r) => r.sessionId === sessionId) ?? null
  }

  async activeRecord(sessionId) {
    const record = await this.recordForSession(sessionId)
    if (!record) throw new LinearError('not-found', '这个对话没有对应的 Linear issue')
    if (record.phase === 'excluded') throw new LinearError('not-found', `${record.identifier} 带有 Symphony 标签，由 Symphony 处理，本对话不再写回`)
    if (!WRITABLE.has(record.phase)) throw new LinearError('not-found', `${record.identifier} 已停止处理（${record.stopReason ?? record.phase}），不能再写回`)
    return record
  }

  async writeWorkpad(sessionId, content) {
    const record = await this.activeRecord(sessionId)
    const heading = this.config.workpadHeading
    const body = workpadBody(heading, content)
    let commentId = record.workpadCommentId ?? null
    if (!commentId) commentId = findWorkpad(await this.listComments(record.issueId), heading)?.id ?? null
    let comment
    if (commentId) {
      try {
        comment = await this.call((token) => this.api.updateComment(token, commentId, body))
      } catch (error) {
        if (!(error instanceof LinearError && error.code === 'not-found')) throw error
        comment = null
      }
    }
    if (!comment) comment = await this.call((token) => this.api.createComment(token, record.issueId, body))
    await this.patch(record.issueId, (r) => ({ workpadCommentId: comment.id, seenCommentIds: rememberComments(r, [comment]) }))
    return { identifier: record.identifier, commentId: comment.id, created: comment.id !== commentId }
  }

  /**
   * 显式问题：同一会话/issue 只保留一个未答复请求，负责人新评论送达后开启下一轮，不比较问题措辞。
   * automatic 只留言；question / permission 独立节流，未传 kind 保留原来的通用十分钟节流。
   */
  async requestHuman(sessionId, message, { automatic = false, kind = null } = {}) {
    const key = String(sessionId)
    const previous = this.humanRequestChains.get(key) ?? Promise.resolve()
    const run = previous.catch(() => {}).then(async () => {
      const record = await this.activeRecord(sessionId)
      const promptKind = kind === 'question' || kind === 'permission' ? kind : 'generic'
      const lastAt = promptKind === 'generic' ? record.lastHumanPromptAt : record.humanPromptAtByKind?.[promptKind]
      const last = lastAt ? Date.parse(lastAt) : NaN
      if (automatic && Number.isFinite(last) && this.clock() - last < this.config.humanPromptIntervalMs) return { identifier: record.identifier, skipped: true }

      const current = record.humanRequest?.sessionId === sessionId ? record.humanRequest : null
      const existingResult = async () => {
        // 上次 save 失败可能已修改内存；返回成功前重新持久化，不能把内存状态当成落盘收据。
        await this.patch(record.issueId, { humanRequest: current })
        return { ...current.result, deduplicated: true }
      }
      let request = null
      let recovered = null
      if (!automatic) {
        if (current?.result && (record.phase !== 'active' || record.pending?.length)) return existingResult()
        let comments
        try {
          comments = await this.listComments(record.issueId)
        } catch (error) {
          if (!current?.result || isAuthError(error)) throw error
          return existingResult()
        }
        // 已消费的权限指令不是业务答复，不能开启新一轮显式提问。
        const ownerComments = comments.filter((c) => c.author?.id && c.author.id === record.assignee?.id
          && !c.author?.isMe && !record.permissionCommands?.[c.id])
        const latestOwner = latestComment(ownerComments)
        const ownerCommentWatermark = latestOwner ? {
          id: latestOwner.id, createdAt: latestOwner.createdAt ?? null,
          idsAtTime: ownerComments.filter((c) => c.createdAt === latestOwner.createdAt).map((c) => c.id),
        } : null
        if (current?.result) {
          const seen = new Set(record.seenCommentIds ?? [])
          const held = new Set((record.held ?? []).map((c) => c.id))
          const watermark = current.ownerCommentWatermark
          const baseline = new Set(watermark?.idsAtTime ?? [watermark?.id])
          const answered = ownerComments.some((c) => seen.has(c.id) && !held.has(c.id)
            && !baseline.has(c.id)
            && (!watermark || String(c.createdAt ?? '') >= String(watermark.createdAt ?? '')))
          if (!answered) return existingResult()
        }
        if (current && !current.result) request = current
        else {
          const round = (current?.round ?? 0) + 1
          const id = hashText(JSON.stringify([record.issueId, sessionId, round]))
          const marker = '<!-- dsh-human-request:' + id + ' -->'
          request = { id, sessionId, round, ownerCommentWatermark, marker,
            body: humanPromptBody(record.assignee, message) + '\n\n' + marker, result: null }
        }
        // 先保存幂等身份，再执行外部写入。响应丢失或写后 save 失败时，重启可按同应用标记恢复。
        await this.patch(record.issueId, { humanRequest: request })
        recovered = comments.find((c) => c.author?.isMe && c.body?.includes(request.marker)) ?? null
      }

      // 显式请求转 Human Review；宿主事件（automatic）只留言，不改变正在等回答的会话状态。
      let target = null
      if (!automatic) {
        const wf = await this.workflowFor(record.teamId)
        try {
          target = wf ? (await this.transition(record.issueId, wf, 'needsHuman')).state : null
        } catch (error) {
          if (isAuthError(error)) throw error
          await this.patch(record.issueId, { writebackError: { ...errorSummary(error), at: this.iso() } })
        }
      }
      const comment = recovered ?? await this.call((token) => this.api.createComment(token, record.issueId, request?.body ?? humanPromptBody(record.assignee, message)))
      const result = { identifier: record.identifier, commentId: comment.id, mentioned: record.assignee?.displayName ?? null, state: target ? target.name : null }
      await this.patch(record.issueId, (r) => ({
        lastHumanPromptAt: this.iso(),
        humanPromptAtByKind: { ...r.humanPromptAtByKind, [automatic ? promptKind : 'question']: this.iso() },
        ...(!automatic ? { humanRequest: { ...request, result } } : {}),
        seenCommentIds: rememberComments(r, [comment]),
        ...(target ? { phase: 'human', stateName: target.name, stateType: target.type, heldSince: this.iso(), held: r.held ?? [], idleSince: null } : {}),
      }))
      return recovered ? { ...result, deduplicated: true } : result
    })
    this.humanRequestChains.set(key, run)
    try {
      return await run
    } finally {
      if (this.humanRequestChains.get(key) === run) this.humanRequestChains.delete(key)
    }
  }

  /**
   * 完成交接（事件见 workflow.js，参照 Symphony）：
   * - needsHuman=true，或「问题 / 待确认」有内容 → needsHuman（默认 Human Review），交接评论 @负责人；
   * - 有关联 PR → completedWithPr（默认 Auto Review），之后每轮跟踪 PR：可合并 → Merging（插件合并）→ Done；
   * - 没有关联 PR → completedNoPr（默认 Done，直接完成并停止）。用户把 completedNoPr 配成 Auto Review 这类状态时，
   *   先确认 commits 已在远端分支、检查没有失败（delivery.js），再 prMerged；提交无法确认时改走 needsHuman。
   * 目标状态失效时改走 needsHuman 并说明；needsHuman 也失效时报错、不改状态。不改负责人。
   * @param {string | {plan?: string, result: string, questions?: string, needsHuman?: boolean, commits?: string[]}} input
   */
  async submitReview(sessionId, input) {
    const record = await this.activeRecord(sessionId)
    const object = input && typeof input === 'object'
    const handoff = object ? { plan: input.plan ?? '', result: input.result ?? '', questions: input.questions ?? '' } : { plan: '', result: String(input ?? ''), questions: '' }
    if (!record.teamId) throw new LinearError('not-found', 'issue 没有团队信息，下一轮获取后再试')
    const wf = await this.workflowFor(record.teamId)
    if (!wf) throw new LinearError('unreachable', '暂时拿不到团队的状态目录，稍后再试')
    let commits
    try {
      commits = normalizeCommits(object ? input.commits : undefined)
    } catch (error) {
      throw new LinearError('invalid-input', error.message)
    }
    const prs = (record.pullRequests ?? []).filter((p) => p.state !== 'closed' && p.state !== 'merged')
    let event = (object && input.needsHuman === true) || hasOpenQuestions(handoff.questions) ? 'needsHuman' : prs.length > 0 ? 'completedWithPr' : 'completedNoPr'
    let delivery = null
    let note = null
    if (event === 'completedNoPr') {
      const planned = targetOf(wf, 'completedNoPr')
      if (planned && classify(planned, wf) === 'auto') {
        if (commits.length === 0) delivery = { commits: [], repo: null, branch: null }
        else if (this.delivery) {
          let prepared
          try {
            prepared = await this.delivery.prepare(record.cwd, commits)
          } catch (error) {
            throw new LinearError('invalid-input', String(error?.message ?? error))
          }
          if (prepared.repo && prepared.branch) delivery = prepared
        }
        if (!delivery) {
          event = 'needsHuman'
          note = '无法自动确认提交（不是 GitHub 仓库、没有 gh 或当前不在分支上）'
        }
      }
    }
    let moved = await this.transition(record.issueId, wf, event)
    if (!moved.state && event !== 'needsHuman') {
      note = this.invalidReason(moved.invalid)
      event = 'needsHuman'
      moved = await this.transition(record.issueId, wf, 'needsHuman')
    }
    if (!moved.state) throw new LinearError('not-found', `${this.invalidReason(moved.invalid)}（交接没有改状态）`)
    const target = moved.state
    const cls = classify(target, wf)
    const body = event === 'needsHuman' ? handoffBody(record.assignee, handoff, { note, stateName: target.name })
      : event === 'completedWithPr' ? autoReviewBody(prs, handoff, target.name)
        : delivery ? deliveryHandoffBody(delivery, handoff)
          : completedBody(handoff, target.name)
    const resolvedBefore = await this.sweepComments(record)
    const comment = await this.call((token) => this.api.createComment(token, record.issueId, body))
    const phase = PHASE_OF_CLASS[cls] ?? 'paused'
    // 交接后对话暂停；目标是结束状态时直接停止（不取消当前回合：本工具就在这个回合里执行）
    await this.patch(record.issueId, (r) => ({
      phase,
      ...(phase === 'stopped' ? { stopReason: 'completed', stoppedAt: this.iso(), pending: [] } : { heldSince: this.iso(), held: r.held ?? [] }),
      idleSince: null,
      prCheck: null,
      mergeAttemptAt: null,
      delivery,
      deliveryCheck: null,
      deliveryStatus: null,
      reviewRequestedAt: this.iso(),
      seenCommentIds: rememberComments(r, [comment]),
    }))
    return {
      identifier: record.identifier,
      event,
      state: target.name,
      commentId: comment.id,
      resolvedComments: resolvedBefore,
      pullRequests: prs.map((p) => p.url),
      commits: delivery ? delivery.commits : commits,
      ...(delivery?.branch ? { branch: delivery.branch } : {}),
      ...(phase === 'stopped' ? { done: '已完成，对话结束；不要再写回这个 issue' } : {}),
      ...(event === 'needsHuman' ? { humanReview: note ?? (hasOpenQuestions(handoff.questions) ? '有待负责人回答的问题' : '对话要求负责人处理') } : {}),
    }
  }

  /** 把已处理或过时的评论标为 resolved（讨论串以根评论为准）；返回实际 resolve 的数量和失败项。Workpad 与认领评论不 resolve。 */
  async resolveComments(sessionId, ids) {
    const record = await this.activeRecord(sessionId)
    const all = await this.listComments(record.issueId)
    const byId = new Map(all.map((c) => [c.id, c]))
    const heading = this.config.workpadHeading
    const resolved = []
    const skipped = []
    for (const raw of [...new Set(ids)]) {
      const c = byId.get(raw)
      const rootId = c?.parentId && byId.has(c.parentId) ? c.parentId : raw
      const root = byId.get(rootId)
      if (!root) { skipped.push({ id: raw, reason: '不在这个 issue 上' }); continue }
      if (root.resolvedAt) continue
      if (root.id === record.workpadCommentId || (root.author?.isMe && (parseClaim(root.body) || String(root.body).trim().startsWith(heading)))) { skipped.push({ id: raw, reason: 'Workpad 或认领评论不能 resolve' }); continue }
      try {
        await this.call((token) => this.api.resolveComment(token, rootId))
        resolved.push(rootId)
      } catch (error) {
        skipped.push({ id: raw, reason: String(error?.message ?? error) })
      }
    }
    return { identifier: record.identifier, resolved, skipped }
  }

  /** 交接前兜底：把已送达的负责人评论和本应用旧评论标为 resolved，失败不影响交接。 */
  async sweepComments(record, keepIds = []) {
    try {
      const issue = (await this.call((token) => this.api.issue(token, record.issueId))) ?? { assignee: record.assignee }
      const all = await this.listComments(record.issueId)
      const ids = resolvableComments(all, issue, { seenIds: record.seenCommentIds, workpadHeading: this.config.workpadHeading, keepIds: [record.workpadCommentId, record.claimCommentId, ...keepIds].filter(Boolean) })
      let n = 0
      for (const id of ids) {
        try {
          await this.call((token) => this.api.resolveComment(token, id))
          n += 1
        } catch { /* 单条失败不影响其余 */ }
      }
      return n
    } catch {
      return 0
    }
  }

  async issueContext(sessionId) {
    const record = await this.recordForSession(sessionId)
    if (!record) throw new LinearError('not-found', '这个对话没有对应的 Linear issue')
    return {
      identifier: record.identifier,
      title: record.title,
      url: record.url,
      phase: record.phase,
      state: record.stateName,
      project: record.projectName,
      assignee: record.assignee?.displayName ?? null,
      workpadCommentId: record.workpadCommentId ?? null,
      stopReason: record.stopReason ?? null,
    }
  }

  // ---------------------------------------------------------------- 页面

  /**
   * 页面「状态流转」：各团队的状态（按位置）、当前配置（ok / missing / unresolved）与问题。force 时刷新目录。
   * 只列出有已跟踪 issue 的团队；还没有 issue 时列出全部团队。
   */
  async workflowView({ force = false } = {}) {
    await this.loadCatalog({ force })
    const state = await this.store.load()
    const used = new Set(Object.values(state.issues).map((r) => r.teamId).filter(Boolean))
    const teams = [...this.catalog.teams.values()].filter((t) => used.size === 0 || used.has(t.id))
    return {
      merge: await this.mergeSettings(),
      fetchedAt: this.catalog.fetchedAt ? new Date(this.catalog.fetchedAt).toISOString() : null,
      error: this.catalog.error,
      projects: this.catalog.projects,
      teams: teams.map((team) => {
        const view = resolveWorkflow(state.workflows?.[team.id] ?? resolveDefaults(this.defaults, team.states), team.states)
        const plain = (r) => ({ id: r.id, name: r.name, status: r.status })
        return {
          id: team.id,
          key: team.key,
          name: team.name,
          states: [...team.states].sort((a, b) => a.position - b.position),
          custom: view.custom,
          transitions: Object.fromEntries(Object.entries(view.transitions).map(([event, r]) => [event, plain(r)])),
          activeStates: view.lists.activeStates.map(plain),
          pausedStates: view.lists.pausedStates.map(plain),
          terminalStates: view.lists.terminalStates.map(plain),
          problems: view.problems,
        }
      }),
    }
  }

  /** 自动合并设置：页面保存的优先，其次插件配置（autoMerge / mergeMethod / mergeBaseBranches）。 */
  async mergeSettings() {
    const stored = (await this.store.load()).merge
    return {
      autoMerge: typeof stored?.autoMerge === 'boolean' ? stored.autoMerge : this.config.autoMerge !== false,
      method: MERGE_METHODS.includes(stored?.method) ? stored.method : this.config.mergeMethod ?? 'squash',
      baseBranches: Array.isArray(stored?.baseBranches) ? stored.baseBranches : [...(this.config.mergeBaseBranches ?? [])],
      custom: Boolean(stored),
    }
  }

  /** 页面保存自动合并设置；分支名只允许 git 合法字符。null 表示恢复插件配置。 */
  async saveMergeSettings(input) {
    if (input === null) {
      await this.store.update((state) => {
        delete state.merge
      })
      return { ok: true }
    }
    const errors = []
    const method = input?.method
    if (!MERGE_METHODS.includes(method)) errors.push({ field: 'method', message: `合并方式只能是 ${MERGE_METHODS.join(' / ')}` })
    const branches = Array.isArray(input?.baseBranches) ? [...new Set(input.baseBranches.map((b) => String(b).trim()).filter(Boolean))] : []
    const bad = branches.filter((b) => !/^[\w.][\w./-]*$/.test(b) || b.includes('..'))
    if (bad.length > 0) errors.push({ field: 'baseBranches', message: `分支名不合法：${bad.join('、')}` })
    if (input?.autoMerge === true && branches.length === 0) errors.push({ field: 'baseBranches', message: '开启自动合并时至少填一个允许的目标分支' })
    if (errors.length > 0) return { ok: false, errors }
    await this.store.update((state) => {
      state.merge = { autoMerge: input.autoMerge === true, method, baseBranches: branches }
    })
    return { ok: true }
  }

  /** 页面保存某个团队的状态流转（全部为状态 id）；校验失败返回 {ok: false, errors}。 */
  async saveWorkflow(teamId, input) {
    await this.loadCatalog()
    const team = this.catalog.teams.get(teamId)
    if (!team) return { ok: false, errors: [{ field: 'team', message: '找不到这个团队，请先刷新状态' }] }
    const result = validateWorkflow(input, team.states)
    if (!result.ok) return result
    await this.store.update((state) => {
      state.workflows = state.workflows ?? {}
      state.workflows[teamId] = result.stored
    })
    return { ok: true }
  }

  /** 恢复默认：按 cordis 里的名称重新解析。 */
  async resetWorkflow(teamId) {
    await this.loadCatalog()
    const team = this.catalog.teams.get(teamId)
    if (!team) return { ok: false, errors: [{ field: 'team', message: '找不到这个团队，请先刷新状态' }] }
    await this.store.update((state) => {
      state.workflows = state.workflows ?? {}
      state.workflows[teamId] = resolveDefaults(this.defaults, team.states)
    })
    return { ok: true }
  }

  /** 页面设置项目目录；previousKey 不为空时是改名（同一次写入删除旧项）。 */
  async setProject(projectKey, cwd, previousKey = null) {
    const inConfig = (key) => Object.prototype.hasOwnProperty.call(this.config.projects ?? {}, key)
    await this.store.update((state) => {
      // 来自插件配置的项目不能只删页面保存的值：写入空字符串作为「已移除」标记，合并时跳过（mergeProjects 忽略空值）
      if (previousKey) {
        if (inConfig(previousKey)) state.projects[previousKey] = ''
        else delete state.projects[previousKey]
      }
      if (cwd === null || cwd === '') {
        if (inConfig(projectKey)) state.projects[projectKey] = ''
        else delete state.projects[projectKey]
      } else state.projects[projectKey] = cwd
    })
  }

  /** 本机对话状态：running / idle / needs-human（有待回答问题或待批准操作）/ unknown（宿主不提供）。不恢复冷会话。 */
  sessionStatus(sessionId) {
    if (this.humanPending.has(String(sessionId)) || this.permissionSync?.pending(sessionId)) return 'needs-human'
    let state = null
    try {
      state = this.host.sessionState?.(sessionId) ?? null
    } catch {
      state = null
    }
    if (!state) return 'unknown'
    return state.running ? 'running' : 'idle'
  }

  async snapshot() {
    const state = await this.store.load()
    const projects = mergeProjects(this.config.projects, state.projects)
    const issues = Object.values(state.issues)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .map((r) => ({
        issueId: r.issueId,
        identifier: r.identifier,
        title: r.title,
        url: r.url,
        phase: r.phase,
        projectName: r.projectName,
        projectKey: r.projectKey ?? r.projectName ?? null,
        projectId: r.projectId ?? null,
        stateName: r.stateName,
        stateType: r.stateType ?? null,
        assignee: r.assignee?.displayName ?? null,
        sessionId: r.sessionId ?? null,
        session: r.sessionId && WITH_SESSION.has(r.phase) ? this.sessionStatus(r.sessionId) : null,
        held: r.held?.length ?? 0,
        heldSince: r.heldSince ?? null,
        continuations: r.continuations ?? 0,
        escalated: Boolean(r.escalatedAt),
        blockedBy: r.phase === 'blocked' ? r.blockedBy ?? [] : [],
        pullRequest: (r.phase === 'auto' || r.phase === 'merging') && r.prStatus && !r.delivery ? { url: r.prStatus.url, number: r.prStatus.number, verdict: r.prStatus.verdict } : null,
        delivery: r.phase === 'auto' && r.delivery ? { commits: r.delivery.commits?.length ?? 0, branch: r.delivery.branch ?? null, verdict: r.deliveryStatus?.verdict ?? 'pending' } : null,
        cwd: r.cwd ?? null,
        startedAt: r.startedAt ?? null,
        lastDeliveredAt: r.lastDeliveredAt ?? null,
        activityAt: activityAt(r),
        pending: r.pending?.length ?? 0,
        stopReason: r.stopReason ?? null,
        suspendedFor: r.phase === 'paused' || r.phase === 'stopped' ? r.suspendedFor ?? null : null,
        claimedBy: r.claimedBy ?? null,
        error: r.lastError ?? r.deliveryError ?? r.writebackError ?? null,
      }))
    return {
      machineId: state.machineId,
      hideDoneAfterMs: HIDE_DONE_AFTER_MS,
      poll: { ...state.poll, running: this.running !== null, runningSince: this.runningSince ? new Date(this.runningSince).toISOString() : null },
      // 项目按 Linear 项目 id 保存（页面从目录选择），名称取目录里的当前名称；旧的按名称保存的照常显示
      projects: Object.entries(projects).map(([key, cwd]) => {
        const project = this.catalog.projects.find((p) => p.id === key) ?? this.catalog.projects.find((p) => p.name.toLowerCase() === key.toLowerCase()) ?? null
        // cwd 是本机绝对路径（页面按它匹配已打开的工作区）；cwdLabel 是显示和同步用的相对主目录写法
        return { key, cwd, cwdLabel: toPortablePath(cwd, homedir()) ?? cwd, fromConfig: !(typeof state.projects[key] === 'string' && state.projects[key] !== ''), projectId: project?.id ?? null, name: project?.name ?? key }
      }),
      issues,
    }
  }
}
