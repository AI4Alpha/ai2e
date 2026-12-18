/**
 * 定时扫描（只有领导者进程执行，选举见 leader.js）：遍历工作区，用只读 git 找出未推送提交、未提交改动与分支同步问题
 * （落后、分叉、未发布、上游已删除；工作区自己与同一仓库的其他工作树都扫，见 sync.js），
 * 把它们变成 source.kind='scan' 的待审审核单（与 AI 提交的审核单同一个列表），对象消失后撤销仍待审的单。
 * 四个来源（git 的 sync 默认开，push / commit 明确开启才扫；GitHub 未合并 PR 默认关；Linear Human Review 默认开）各自失败互不影响，状态里记每个来源最近一次的结果与跳过原因（state.json 的 sources）。
 * 行配置 scan.fetch（默认关）开启时，每轮先对每个仓库 fetch --prune（会联网），见 sync.js。
 * 去重（由审核单本身承担，不另存「候选」）：同一对象（工作区 + 稳定 key）已有未被撤销的审核单——待审、已通过、已驳回、
 * 已执行、执行失败——就不再新建，所以驳回过的对象不会被反复创建；key 变化（新提交、新的改动集合）才新建。
 * 撤销：只撤销本次已确定检查过的类型（git 失败的不算消失）、且对象已不在的待审单；用户已通过的单不动。
 * 扫描状态（上次扫描时间、各工作区跳过原因）存 <dir>/state.json；非领导者只读它。
 * 面板请求快速接受；领导者后台扫描，非领导者写独立请求标记，由领导者至多 1 秒轮询接收（发现仍在进行则合流）。
 */
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { newId } from '../ids.js'
import { unavailable } from '../errors.js'
import { createGit } from './git.js'
import { GH_BACKOFF_MS, GH_TIMEOUT_MS, createGh, inspectPrs } from './github.js'
import { keyScope, reviewToken } from './keys.js'
import { OBJECT_GONE_REASON, planSlots } from './reconcile.js'
import { LEFT_REVIEW_REASON, PUSHED_REASON, isPushRequest, issuesOf, leftHumanReview, mergedIntoUpstream, shasOf } from './resolve.js'
import { LINEAR_TIMEOUT_MS, finishLinearObject, inspectLinear, matchWorkspace } from './linear.js'
import { collectInput } from './diff-input.js'
import { buildPrompt, composeContent, parseDescription } from '../describer.js'
import { readJson, writeJsonAtomic } from './files.js'
import { LeaderLock } from './leader.js'
import { MAX_WORKTREES } from './repo.js'
import { FETCH_BACKOFF_MS, FETCH_TIMEOUT_MS, fetchRepositories, inspectRepository, planRepositories } from './sync.js'

export const STATE_FORMAT = 'workbench-review-scan@1'
export const DEFAULT_SCAN = Object.freeze({ enabled: true, intervalMinutes: 30, gitChanges: false, linear: true, githubPrs: false, fetch: false, linearWorkspace: null })
/** 审核单类型 → 来源（统计与状态用）；sync 单单独记在 sources.git.sync 里。 */
const SOURCE_OF = Object.freeze({ commit: 'git', push: 'git', pr_merge: 'githubPrs', issue_mark: 'linear' })
const COVERED_BY_SCOPE = new Set(['commit', 'push', 'sync'])
export const INITIAL_DELAY_MS = 30_000
export const SCAN_TIMEOUT_MS = 120_000
export const MAX_TICK_MS = 1_000
export const DESCRIBE_LIMIT = 3 // 每轮扫描最多生成 3 张描述，其余下一轮
export const DESCRIBE_RETRY_MS = 30 * 60_000 // 失败的描述 30 分钟后才再试
export const MAX_UNMAPPED = 10 // sources.linear.unmapped 最多记几个项目名
export const WITHDRAW_REASON = OBJECT_GONE_REASON
export const IDLE_MS = 30 * 60_000 // 已通过没回报、执行失败的申请，对象不在了且闲置这么久才取消（给正在执行的 AI 留出回报时间）

/**
 * 行配置 scan: { enabled?: boolean（默认 true）, intervalMinutes?: number, linear?: boolean（默认 true：Human Review issue）,
 * gitChanges?: boolean（默认 false：只有明确 true 才扫描 commit/push）, githubPrs?: boolean（默认 false：未合并 PR，要明确开启才会调用 gh）, fetch?: boolean（默认 false：每轮先对每个仓库 git fetch --prune，会联网）, linearWorkspace?: string（Human Review 单匹配不到项目对应工作区时的默认工作区，缺省第一个）}；
 * 非法值回到默认，间隔限制在 1 分钟到 24 小时。
 */
export function resolveScanConfig(config) {
  const value = config && typeof config === 'object' && !Array.isArray(config) ? config : {}
  const minutes = Number.isFinite(value.intervalMinutes) ? Math.min(1440, Math.max(1, Math.trunc(value.intervalMinutes))) : DEFAULT_SCAN.intervalMinutes
  return {
    enabled: value.enabled !== false,
    intervalMinutes: minutes,
    gitChanges: value.gitChanges === true,
    linear: value.linear !== false,
    githubPrs: value.githubPrs === true,
    fetch: value.fetch === true,
    linearWorkspace: typeof value.linearWorkspace === 'string' && value.linearWorkspace !== '' ? value.linearWorkspace : null,
  }
}

export class ScanService {
  /**
   * @param {{dir: string, workspaces: () => {id: string, title: string, path: string}[], sink: object, config?: object,
   *   git?: Function, clock?: () => number, instanceId?: string, pid?: number, host?: string, isPidAlive?: Function,
   *   settleMs?: number, sleep?: Function, tickMs?: number, initialDelayMs?: number, scanTimeoutMs?: number, gitTimeoutMs?: number, logger?: object,
   *   gh?: Function, ghTimeoutMs?: number, ghBackoffMs?: number, linear?: () => object|undefined, linearTimeoutMs?: number}} options
   * sink = { listScanReviews(workspaceId) → [{id, type, status, key}], create(workspaceId, draft, {workspace, scannedAt}), withdraw(workspaceId, reviewId, reason) }
   * gh 是可注入的只读 gh 调用端口（仅在 scan.githubPrs 开启时才用）；linear() 返回进程内的 linearReview 服务，缺失时 Human Review 来源被跳过。
   */
  constructor({ dir, workspaces, sink, config, git, clock = Date.now, instanceId = newId(), pid, host, isPidAlive, settleMs, sleep, tickMs, initialDelayMs = INITIAL_DELAY_MS, scanTimeoutMs = SCAN_TIMEOUT_MS, gitTimeoutMs, logger = console, gh, ghTimeoutMs = GH_TIMEOUT_MS, ghBackoffMs = GH_BACKOFF_MS, linear, linearTimeoutMs = LINEAR_TIMEOUT_MS, ready, scanBlocker, describer, describeLimit = DESCRIBE_LIMIT, describeRetryMs = DESCRIBE_RETRY_MS, maxWorktrees = MAX_WORKTREES, fetchTimeoutMs = FETCH_TIMEOUT_MS, fetchBackoffMs = FETCH_BACKOFF_MS }) {
    this.dir = dir
    this.workspaces = workspaces
    this.sink = sink
    this.config = resolveScanConfig(config)
    this.intervalMs = this.config.intervalMinutes * 60_000
    this.clock = clock
    this.instanceId = instanceId
    this.git = git ?? createGit({ ...(gitTimeoutMs ? { timeoutMs: gitTimeoutMs } : {}) })
    this.gitTimeoutMs = gitTimeoutMs ?? 15_000
    this.gh = gh ?? createGh({ timeoutMs: ghTimeoutMs })
    this.ghTimeoutMs = ghTimeoutMs
    this.ghBackoffMs = ghBackoffMs
    this.ghBackoff = new Map() // workspaceId → 不再询问 gh 的截止时间（失败的工作区至少 30 分钟不再问）
    this.maxWorktrees = maxWorktrees
    this.fetchTimeoutMs = fetchTimeoutMs
    this.fetchBackoffMs = fetchBackoffMs
    this.fetchBackoff = new Map() // 仓库（公共 git 目录）→ 不再 fetch 的截止时间（失败后 30 分钟）
    this.linear = linear
    this.ready = typeof ready === 'function' ? ready : () => true // 模型设置齐了才扫描（没齐：不扫描、不改状态）
    this.scanBlocker = scanBlocker // 开扫前才作异步校验；返回阻止原因或 null
    this.readinessRetryAt = 0
    this.linearTimeoutMs = linearTimeoutMs
    this.describer = describer ?? null // { enabled, run({system, user}) → {text, route} }：便宜模型端口；缺失时扫描单保持模板描述
    this.describeLimit = describeLimit
    this.describeRetryMs = describeRetryMs
    this.describeSkipUntil = 0
    this.describing = null
    this.tickMs = tickMs ?? Math.min(MAX_TICK_MS, Math.floor(this.intervalMs / 3))
    this.initialDelayMs = initialDelayMs
    this.scanTimeoutMs = scanTimeoutMs
    this.logger = logger
    this.statePath = join(dir, 'state.json')
    this.requestPath = join(dir, 'request.json') // legacy synchronous callers
    this.requestsDir = join(dir, 'requests')
    this.progressPath = join(dir, 'progress.json')
    this.requesting = null
    this.pendingRequest = null
    this.progress = null
    this.stateWriting = Promise.resolve()
    this.lock = new LeaderLock({ dir, instanceId, intervalMs: this.intervalMs, now: clock, ...(pid !== undefined ? { pid } : {}), ...(host !== undefined ? { host } : {}), ...(isPidAlive ? { isPidAlive } : {}), ...(settleMs !== undefined ? { settleMs } : {}), ...(sleep ? { sleep } : {}) })
    this.nextScanAt = 0
    this.nextMaintenanceAt = 0
    this.maintaining = null
    this.maintenance = null
    this.stopped = false
    this.scanning = null
    this.ticking = false
  }

  get isLeader() {
    return this.lock.leader
  }

  /** 启动定时器（不保活进程）；返回的清理函数停止定时器并释放领导者锁。未启用时什么都不做。 */
  start() {
    if (!this.config.enabled) return () => {}
    this.stopped = false
    this.nextScanAt = this.clock() + this.initialDelayMs
    let stopped = false
    let timer
    const loop = async () => {
      try {
        await this.tick({ background: true })
      } catch (error) {
        this.logger.warn?.('review scan: ' + String(error?.message ?? error))
      }
      if (!stopped && !this.stopped) {
        timer = setTimeout(loop, this.tickMs)
        this.timer = timer
        timer.unref?.()
      }
    }
    timer = setTimeout(loop, 0)
    this.timer = timer
    timer.unref?.()
    return () => {
      stopped = true
      clearTimeout(timer)
      this.stop()
    }
  }

  /** 一个周期：确认或争取领导者身份；领导者在到点或有请求标记时扫描。 */
  async tick({ background = false } = {}) {
    if (this.ticking) return
    this.ticking = true
    try {
      if (!this.config.enabled || this.stopped) return
      if (!(await this.lock.ensure())) return
      const maintenance = this.clock() >= this.nextMaintenanceAt ? this.#maintain().catch(error => this.#warn(error)) : null
      if (!background && !this.ready()) { await maintenance; return }
      if (!this.ready()) return
      const requests = await this.#requests()
      if (requests.length && this.clock() < this.readinessRetryAt) return
      if (requests.length && !this.requesting && !this.scanning) {
        this.#launchRequest(requests)
        if (!background) await maintenance
        return
      }
      if (this.requesting) { if (!background) await maintenance; return }
      const request = await readJson(this.requestPath)
      const requested = request && Number.isFinite(Date.parse(request.requestedAt))
      if (this.scanning) return
      const now = this.clock()
      if ((requested || now >= this.nextScanAt) && now >= this.readinessRetryAt) {
        if (await this.scanBlocker?.()) {
          // 保留已排队的请求；按扫描间隔重试，不在每次轮询查询目录。
          this.readinessRetryAt = this.clock() + this.intervalMs
          return
        }
        this.readinessRetryAt = 0
        await this.#run()
      }
      if (!background) await maintenance
    } finally {
      if (this.stopped) this.lock.release()
      this.ticking = false
    }
  }

  /** 「立即扫描」：领导者直接扫；非领导者留请求标记，由领导者执行。 */
  async scanNow() {
    if (!this.config.enabled || this.stopped) throw unavailable('定时扫描已关闭')
    if (this.requesting) { await this.requesting; return { mode: 'ran' } }
    if (this.scanning) { await this.scanning; return { mode: 'ran' } }
    if (await this.lock.ensure() && this.clock() >= this.nextMaintenanceAt) await this.#maintain()
    const blocker = await this.scanBlocker?.()
    if (blocker || !this.ready()) throw unavailable(blocker || '审核插件还没有选择模型，请先到插件设置里选择', { reason: 'NOT_CONFIGURED' })
    this.readinessRetryAt = 0
    if (this.scanning) {
      await this.scanning
      return { mode: 'ran' }
    }
    if (await this.lock.ensure()) {
      await this.#run()
      return { mode: 'ran' }
    }
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    await writeJsonAtomic(this.requestPath, { requestedAt: new Date(this.clock()).toISOString(), by: this.instanceId })
    return { mode: 'queued' }
  }

  stop() {
    this.stopped = true
    clearTimeout(this.timer)
    this.lock.release()
  }

  async drain() {
    await Promise.allSettled([this.requesting, this.scanning, this.maintaining, this.describing, this.stateWriting].filter(Boolean))
  }

  async #verify() {
    if (this.stopped) return false
    const valid = await this.lock.verify()
    return valid && !this.stopped && this.lock.leader
  }

  #warn(error) { this.logger.warn?.('review scan: ' + String(error?.code ?? 'failed')) }

  // Unique files prevent one follower from overwriting or deleting another request.
  async #requests() {
    const names = await readdir(this.requestsDir).catch(error => { if (error.code === 'ENOENT') return []; throw error })
    return names.filter(name => /^[a-z0-9]{16}[.]json$/.test(name)).map(name => ({ id: name.slice(0, -5), path: join(this.requestsDir, name) }))
  }

  async requestScan() {
    if (!this.config.enabled || this.stopped) throw unavailable('定时扫描已关闭')
    if (this.requesting || this.scanning) return { mode: 'running', requestId: this.progress?.requestId ?? this.pendingRequest?.id ?? null }
    if (this.pendingRequest) return { mode: 'queued', requestId: this.pendingRequest.id }
    const request = { id: newId(), requestedAt: new Date(this.clock()).toISOString(), by: this.instanceId }
    this.pendingRequest = request
    try {
      await mkdir(this.requestsDir, { recursive: true, mode: 0o700 })
      if (this.stopped) throw unavailable('扫描已停止')
      await writeJsonAtomic(join(this.requestsDir, request.id + '.json'), request)
      // Acceptance never waits for model readiness, leadership acquisition or maintenance.
      this.#launchRequest([{ id: request.id, path: join(this.requestsDir, request.id + '.json') }])
      return { mode: this.lock.leader ? 'started' : 'queued', requestId: request.id }
    } catch (error) { this.pendingRequest = null; throw error }
  }

  #launchRequest(requests) {
    if (this.requesting || this.scanning || this.stopped) return
    const requestId = requests[0]?.id ?? newId()
    this.progress = { phase: 'queued', requestId, requestIds: requests.map(request => request.id), startedAt: null, scannedBy: this.instanceId }
    this.requesting = (async () => {
      if (this.stopped || !(await this.lock.ensure()) || this.stopped) return
      if (!(await this.#verify())) return
      await this.#writeProgress()
      const blocker = await this.scanBlocker?.()
      if (this.stopped) return
      if (blocker || !this.ready()) throw unavailable('扫描模型尚未就绪', { reason: 'NOT_CONFIGURED' })
      const maintenance = this.clock() >= this.nextMaintenanceAt ? this.#maintain().catch(error => this.#warn(error)) : null
      // Not awaited: maintenance has its own due cadence and singleflight guard.
      void maintenance
      await this.#run({ deferRiskPolicy: true, requestId })
      if (!(await this.#verify())) return
      for (const request of requests) {
        if (!(await this.#verify())) return
        await rm(request.path, { force: true })
      }
    })().catch(async error => {
      this.#warn(error)
      if (!(await this.#verify())) return
      this.progress = { ...this.progress, phase: 'failed', finishedAt: new Date(this.clock()).toISOString(), lastError: { code: error?.details?.reason ?? 'SCAN_FAILED', message: '扫描未完成，请重试', at: new Date(this.clock()).toISOString() } }
      await this.#writeProgress()
      this.readinessRetryAt = this.clock() + this.intervalMs
      for (const request of requests) { if (!(await this.#verify())) return; await rm(request.path, { force: true }) }
    }).catch(error => this.#warn(error)).finally(() => {
      this.pendingRequest = null
      this.requesting = null
      if (this.stopped) this.lock.release()
    })
  }

  async #writeProgress() {
    if (!(await this.#verify())) return
    const previous = await readJson(this.progressPath)
    const receipts = [...(Array.isArray(previous?.recentRequests) ? previous.recentRequests : [])]
    if (['completed', 'failed'].includes(this.progress.phase)) {
      receipts.push({ requestId: this.progress.requestId, requestIds: this.progress.requestIds ?? [this.progress.requestId], phase: this.progress.phase, finishedAt: this.progress.finishedAt, ...(this.progress.lastError ? { lastError: this.progress.lastError } : {}) })
    }
    this.progress = { ...this.progress, recentRequests: receipts.slice(-16) }
    if (await this.#verify()) await writeJsonAtomic(this.progressPath, this.progress)
  }

  #writeState(update) {
    const run = this.stateWriting.then(async () => {
      if (!(await this.#verify())) return
      const state = await readJson(this.statePath)
      const next = update(state ?? {})
      await mkdir(this.dir, { recursive: true, mode: 0o700 })
      if (await this.#verify()) await writeJsonAtomic(this.statePath, next)
    })
    this.stateWriting = run.catch(() => {})
    return run
  }

  async status() {
    const state = await readJson(this.statePath)
    const request = await readJson(this.requestPath)
    const scannedAt = typeof state?.scannedAt === 'string' ? state.scannedAt : null
    const requests = await this.#requests()
    const queued = requests.length ? await readJson(requests[0].path) : null
    const asked = queued?.requestedAt ?? (typeof request?.requestedAt === 'string' ? request.requestedAt : null)
    const persisted = await readJson(this.progressPath)
    const holder = await this.lock.read()
    const progress = this.scanning || this.requesting ? this.progress : persisted?.scannedBy === holder.lock?.instanceId ? persisted : null
    const scanning = !this.stopped && (!!progress && ['queued', 'scanning'].includes(progress.phase) || !progress && (!!this.scanning || !!this.requesting))
    return {
      enabled: this.config.enabled,
      intervalMinutes: this.config.intervalMinutes,
      role: !this.config.enabled ? 'off' : this.lock.leader ? 'leader' : 'follower',
      scannedAt,
      scanning,
      startedAt: progress?.startedAt ?? state?.startedAt ?? null,
      progress,
      recentRequests: persisted?.recentRequests ?? [],
      lastError: progress?.lastError ?? null,
      requestedAt: asked, // 领导者扫描后会清掉请求标记，所以有标记就是还没执行
      linear: this.config.linear,
      githubPrs: this.config.githubPrs,
      fetch: this.config.fetch,
      timings: state?.timings ?? null,
      sources: state && typeof state.sources === 'object' && state.sources !== null ? state.sources : {}, // 各来源最近一次的结果与跳过原因，便于排查
    }
  }

  async #maintain() {
    if (this.maintaining) return this.maintaining
    const verify=async()=>{if(this.stopped)return false;const valid=await this.lock.verify();return valid&&!this.stopped&&this.lock.leader}
    const started = performance.now()
    this.maintaining=(async()=>{
      if (!(await verify())) return
      const value=typeof this.sink.maintain==='function'?await this.sink.maintain({verify}):{checked:0}
      if (!(await verify())) return
      this.maintenance={...value,at:new Date(this.clock()).toISOString(),durationMs:Math.round(performance.now()-started)}
      this.nextMaintenanceAt=this.clock()+(value?.deferred===true?Math.min(60_000,this.intervalMs):this.intervalMs)
      await this.#writeState(state=>({format:STATE_FORMAT,...state,sources:{...(state.sources??{}),maintenance:this.maintenance}}))
    })().finally(()=>{this.maintaining=null})
    return this.maintaining
  }

  #run(options = {}) {
    if (!this.scanning) {
      this.scanning = this.#scanOnce(options).finally(() => {
        this.scanning = null
        if (this.stopped) this.lock.release()
      })
    }
    return this.scanning
  }

  async #scanOnce({ deferRiskPolicy = false, requestId = null } = {}) {
    const discoveryStarted = performance.now()
    const startedMs = this.clock()
    this.scanContext = { deferRiskPolicy, verify: () => this.#verify() }
    requestId ??= newId()
    this.progress = { phase: 'scanning', requestId, requestIds: deferRiskPolicy ? this.progress?.requestIds ?? [requestId] : [requestId], startedAt: new Date(startedMs).toISOString(), scannedBy: this.instanceId }
    if (!(await this.#verify())) return
    await this.#writeProgress()
    const deadline = startedMs + this.scanTimeoutMs
    const git = (args, options = {}) => this.git(args, { ...options, timeoutMs: Math.max(1, Math.min(this.gitTimeoutMs, deadline - this.clock())) })
    const gh = (args, options = {}) => this.gh(args, { ...options, timeoutMs: Math.max(1, Math.min(this.ghTimeoutMs, deadline - this.clock())) })
    const summary = {}
    const sources = { git: { gitChanges: this.config.gitChanges, status: 'ok', checked: 0, skipped: 0, created: 0, revised: 0, withdrawn: 0, worktrees: 0, sync: { created: 0, revised: 0, withdrawn: 0 }, fetch: { enabled: this.config.fetch } }, githubPrs: { enabled: this.config.githubPrs }, linear: { enabled: this.config.linear } }
    if (this.config.githubPrs) Object.assign(sources.githubPrs, { status: 'ok', checked: 0, skipped: 0, created: 0, revised: 0, withdrawn: 0 })
    const tally = (type, field, n = 1) => {
      const target = type === 'sync' ? sources.git.sync : sources[SOURCE_OF[type]]
      if (target && field in target) target[field] += n
    }
    const workspaces = this.workspaces()
    // 仓库身份（识别同一仓库、工作树就是别的工作区）与可选的 fetch：任何一步失败都不影响扫描继续
    let plan = { identities: new Map(), tops: new Map(), owners: new Map() }
    try {
      plan = await planRepositories(git, workspaces)
    } catch {
      // 退回「每个工作区各扫各的」
    }
    if (this.config.fetch) {
      const fetchGit = (args, options = {}) => this.git(args, { ...options, timeoutMs: Math.max(1, Math.min(this.fetchTimeoutMs, deadline - this.clock())) })
      try {
        sources.git.fetch = await fetchRepositories({ fetch: fetchGit, plan, workspaces, backoff: this.fetchBackoff, now: this.clock, backoffMs: this.fetchBackoffMs, deadline })
      } catch {
        sources.git.fetch = { enabled: true, status: 'failed', ok: 0, failed: 0, backoff: 0, reason: 'error' }
      }
    }
    for (const workspace of workspaces) {
      if (this.clock() >= deadline) {
        summary[workspace.id] = { status: 'skipped', reason: 'timeout' }
        sources.git.skipped += 1
        continue
      }
      try {
        summary[workspace.id] = await this.#scanWorkspace(workspace, { git, gh, scannedAt: startedMs, deadline, tally, sources, plan })
      } catch (error) {
        // 一个工作区失败不影响其它工作区
        summary[workspace.id] = { status: 'skipped', reason: 'error' }
        sources.git.skipped += 1
        this.logger.warn?.('review scan: workspace ' + workspace.id + ' failed: ' + String(error?.code ?? error?.message ?? error))
      }
    }
    if (this.config.linear) {
      try {
        sources.linear = await this.#scanLinear(workspaces, { scannedAt: startedMs, deadline, tally })
        // 这一轮没读成功：沿用上一轮的 Human Review 名单，下一次读成功时才能判断谁移出了
        if (sources.linear.status !== 'ok') {
          const seen = (await readJson(this.statePath))?.sources?.linear?.seen
          if (Array.isArray(seen)) sources.linear.seen = seen
        }
      } catch (error) {
        sources.linear = { enabled: true, status: 'skipped', reason: 'error' }
        this.logger.warn?.('review scan: linear failed: ' + String(error?.code ?? error?.message ?? error))
      }
    }
    // Discovery completion is independent of background maintenance/model completion.
    if (!(await this.#verify())) return
    const scannedAt = new Date(this.clock()).toISOString()
    await this.#writeState(state => ({
      format: STATE_FORMAT,
      startedAt: new Date(startedMs).toISOString(),
      scannedAt,
      scannedBy: this.instanceId,
      workspaces: summary,
      sources: { ...sources, ...(state.sources?.maintenance ? { maintenance: state.sources.maintenance } : {}) },
      timings: { discoveryMs: Math.round(performance.now() - discoveryStarted) },
    }))
    if (!(await this.#verify())) return
    this.progress = { ...this.progress, phase: 'completed', finishedAt: scannedAt }
    await this.#writeProgress()
    if (!deferRiskPolicy) {
      const request = await readJson(this.requestPath)
      if (request && !(Date.parse(request.requestedAt) > startedMs) && await this.#verify()) await rm(this.requestPath, { force: true })
    }
    this.nextScanAt = this.clock() + this.intervalMs
    this.#startDescribing(workspaces)
  }

  /** 描述阶段异步进行（不挡住扫描结果）：并发 1，每轮至多 describeLimit 张。 */
  #startDescribing(workspaces) {
    if (!this.config.gitChanges || this.stopped || !this.describer || !this.describer.enabled || this.describing) return
    this.describing = this.#describeRound(workspaces)
      .catch((error) => this.logger.warn?.('review scan: describe failed: ' + String(error?.code ?? error?.message ?? error)))
      .finally(() => { this.describing = null })
  }

  async #describeRound(workspaces) {
    const skipping = this.clock() < this.describeSkipUntil
    let budget = this.describeLimit
    for (const workspace of workspaces) {
      let items
      try {
        items = await this.sink.listDescribable(workspace.id)
      } catch {
        continue
      }
      for (const item of items) {
        const record = item.describer
        if (record && (record.status === 'done' || this.clock() - Date.parse(record.at) < this.describeRetryMs)) continue
        if (skipping) {
          await this.sink.fallbackInitialReview(workspace.id, item.id).catch(() => {})
          continue
        }
        if (budget <= 0) return
        if (!(await this.#verify())) return // 不再是领导者：不生成
        budget -= 1
        if ((await this.#describeOne(workspace, item)) === 'unavailable') {
          this.describeSkipUntil = this.clock() + this.intervalMs
          await this.sink.fallbackInitialReview(workspace.id, item.id).catch(() => {})
        }
      }
    }
  }

  /** 为一张扫描单生成描述。返回 'done' | 'failed' | 'unavailable'（没有可用模型：静默保持模板，不记失败）。 */
  async #describeOne(workspace, item) {
    const at = () => new Date(this.clock()).toISOString()
    const fail = async (error) => {
      if (!(await this.#verify())) return 'failed'
      await this.sink.describe(workspace.id, item.id, { verify: () => this.#verify(), at: item.at, describer: { status: 'failed', error, at: at() } }).catch(() => {})
      if (error !== 'global-model-unavailable') await this.sink.fallbackInitialReview(workspace.id, item.id).catch(() => {})
      return 'failed'
    }
    const git = (args, options = {}) => this.git(args, { ...options, timeoutMs: this.gitTimeoutMs })
    let input
    try {
      input = await collectInput(git, workspace, item.type)
    } catch {
      return fail('input-error')
    }
    if (!input.ok) return fail('input-' + input.reason)
    const startedAt = at()
    let reply
    try {
      reply = await this.describer.run(buildPrompt({ type: item.type, workspaceTitle: workspace.title || workspace.id, input }))
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'failed'
      if (code === 'unavailable' || code === 'no-route') return 'unavailable'
      return fail(code)
    }
    let parsed
    try {
      parsed = parseDescription(reply.text)
    } catch (error) {
      return fail(typeof error?.code === 'string' ? error.code : 'empty-output')
    }
    const notes = ['AI 描述的输入：' + input.files + ' 个文件的 diff（' + input.bytes + ' 字符' + (input.truncated ? '，已截断' : '') + '）' + (input.binary > 0 ? '；' + input.binary + ' 个二进制、超大或锁文件只给了名字' : '') + (input.dropped > 0 ? '；' + input.dropped + ' 个文件超出预算未传' : '') + (input.sensitive.length > 0 ? '；疑似密钥文件未传内容：' + input.sensitive.join('、') : '')]
    if (!(await this.#verify())) return 'failed'
    await this.sink.describe(workspace.id, item.id, {
      verify: () => this.#verify(),
      at: item.at,
      content: composeContent(parsed, input),
      evidence: notes.join('\n'),
      describer: { status: 'done', model: reply.route, at: at(), verdict: parsed.verdict, ...(reply.instructionRevision?{instructionRevision:reply.instructionRevision,instructionSource:reply.instructionSource}:{}) },
      initialReview: { status: 'done', provider: reply.route, startedAt, finishedAt: at(), verdict: parsed.verdict, comment: parsed.reason || parsed.risks[0] || '（模型没有给出理由）', ...(reply.instructionRevision?{instructionRevision:reply.instructionRevision,instructionSource:reply.instructionSource}:{}) },
    })
    return 'done'
  }

  /** 对象已消失才撤销：本次确定检查过「类型 + 范围」，或工作树已不存在（清单成功且范围不在其中）；检查失败、跳过的不撤销。 */
  #covered(review, found) {
    if (!this.config.gitChanges && ['commit', 'push'].includes(review.type)) return false
    if (found.checked.includes(reviewToken(review.type, review.key))) return true
    const scope = keyScope(review.key)
    return scope !== '' && COVERED_BY_SCOPE.has(review.type) && found.scopes?.complete === true && !found.scopes.known.has(scope)
  }

  async #scanWorkspace(workspace, { git, gh, scannedAt, deadline, tally, sources, plan }) {
    const found = await inspectRepository(git, workspace, { scannedAt, plan, gitChanges: this.config.gitChanges, maxWorktrees: this.maxWorktrees, deadline, now: this.clock })
    if (found.status !== 'ok') {
      sources.git.skipped += 1
      return { status: 'skipped', reason: found.reason }
    }
    // Disabled Git changes are not absent objects: leave existing/manual requests untouched.
    if (!this.config.gitChanges) found.objects = found.objects.filter(object => !['commit', 'push'].includes(object.type))
    sources.git.checked += 1
    sources.git.worktrees += found.worktrees.checked
    if (this.config.githubPrs) {
      const prs = await this.#inspectPrs(workspace, gh, { scannedAt, deadline })
      if (prs.status === 'ok') sources.githubPrs.checked += 1
      else {
        sources.githubPrs.skipped += 1
        sources.githubPrs.reason = prs.reason
      }
      found.objects.push(...prs.objects)
      found.checked.push(...prs.checked)
      Object.assign(found.notes, prs.notes)
    }
    // 每个对象（槽位）只留一张未结束的申请：对象变了就在原申请上改版本；对象已消失才撤销待审与已驳回的（只处理本次确定检查过的类型）
    if (!(await this.#verify())) return { status: 'skipped', reason: 'stopped' }
    const context = { ...this.scanContext, workspace: { id: workspace.id, title: workspace.title }, scannedAt }
    if(typeof this.sink.failChangedScopes==='function')await this.sink.failChangedScopes(workspace.id,found.objects,{verify:async()=>{if(this.stopped)return false;const valid=await this.lock.verify();return valid&&!this.stopped&&this.lock.leader}})
    if(typeof this.sink.upgradeRiskContexts==='function')await this.sink.upgradeRiskContexts(workspace.id,found.objects,context)
    const slots = await this.#plan(workspace.id, found.objects, (review) => this.#covered(review, found))
    let created = 0
    let withdrawn = 0
    let revised = 0
    for (const { review, reason } of slots.withdraw) {
      await this.sink.withdraw(workspace.id, review.id, reason, { ...this.scanContext, includeRejected: true, includeSettled: true, expected: review })
      withdrawn += 1
      tally(review.type, 'withdrawn')
    }
    for (const { review, object } of slots.revise) {
      await this.sink.revise(workspace.id, review.id, object, { ...context, expected: review })
      revised += 1
      tally(object.type, 'revised')
    }
    for (const object of slots.create) {
      await this.sink.create(workspace.id, object, context)
      created += 1
      tally(object.type, 'created')
    }
    // AI 提交的 push 申请：写明的提交都已在上游，说明已经推送过了，取消
    for (const review of await this.#openAi(workspace.id)) {
      if (!this.config.gitChanges || !isPushRequest(review)) continue
      if (!(await mergedIntoUpstream(git, workspace.path, shasOf(review)))) continue
      await this.sink.withdraw(workspace.id, review.id, PUSHED_REASON, { ...this.scanContext, includeRejected: true, expected: review })
      withdrawn += 1
      tally('push', 'withdrawn')
    }
    return {
      status: 'ok',
      ...(Object.keys(found.notes).length > 0 ? { notes: found.notes } : {}),
      created,
      revised,
      withdrawn,
      // 检查了几个工作树与分支、跳过原因（只有计数，不含任何路径）
      worktrees: found.worktrees,
      branches: found.branches,
    }
  }

  async #openAi(workspaceId) {
    try {
      return typeof this.sink.listOpenAi === 'function' ? await this.sink.listOpenAi(workspaceId) : []
    } catch {
      return []
    }
  }

  #idle(review) {
    const at = Date.parse(review.updatedAt)
    return Number.isFinite(at) && this.clock() - at >= IDLE_MS
  }

  /** 对账：读最新的申请列表（动手前再读一次，另一个实例刚处理过同一对象时不重复）并算出要新建、改版本、撤销的。 */
  async #plan(workspaceId, objects, covered) {
    const existing = await this.sink.listScanReviews(workspaceId)
    // 对象不在了（已推送、已提交、PR 合并或关闭、分支已同步）：待审的和已驳回的申请都取消；已通过、还在处理的不动
    return planSlots({ existing, objects, covered, withdrawRejected: () => true, withdrawIdle: (review) => this.#idle(review) })
  }

  /** 未合并 PR：失败的工作区退避（ghBackoffMs，默认 30 分钟）内不再询问 gh；gh 失败不抛、不撤销。 */
  async #inspectPrs(workspace, gh, { scannedAt, deadline }) {
    const fail = (reason) => ({ status: 'skipped', reason, checked: [], notes: { prs: reason }, objects: [] })
    const until = this.ghBackoff.get(workspace.id)
    if (until !== undefined && this.clock() < until) return fail('gh-unavailable')
    if (this.clock() >= deadline) return fail('timeout')
    let out
    try {
      out = await inspectPrs(gh, workspace, { scannedAt })
    } catch {
      out = fail('gh-unavailable')
    }
    if (out.status === 'ok') this.ghBackoff.delete(workspace.id)
    else if (out.reason === 'gh-unavailable') this.ghBackoff.set(workspace.id, this.clock() + this.ghBackoffMs)
    return out
  }

  /**
   * Linear Human Review：审核单登记在「该 issue 所属 Linear 项目对应的本机工作区」——linearReview 服务给每个 issue 一个 projectPath
   * （linear-agent 的「项目 → 本机目录」映射解析结果），与已登记工作区的路径匹配（相同优先，其次包含，取最长；见 linear.js matchWorkspace）。
   * 匹配不到（没有项目、项目没配置目录、目录没登记为工作区）退回行配置 scan.linearWorkspace，再退回第一个工作区，
   * 并在 sources.linear 记 mapped / fallback 计数与 unmapped 项目名（只有名字，不含路径）。projectPath 只用于归属，不写进审核单或状态。
   * 去重与撤销按所有工作区里 issue 类扫描单的 key 判断：已登记在别的工作区的待审单不重复创建、也不搬动（即使归属后来变了）；
   * 调用失败（含服务缺失）只记录原因，一律不撤销。
   */
  async #scanLinear(workspaces, { scannedAt, deadline, tally }) {
    const state = { enabled: true }
    if (workspaces.length === 0) return { ...state, status: 'skipped', reason: 'no-workspace' }
    if (this.clock() >= deadline) return { ...state, status: 'skipped', reason: 'timeout' }
    const fallback = workspaces.find((workspace) => workspace.id === this.config.linearWorkspace) ?? workspaces[0]
    const out = await inspectLinear(this.linear, { timeoutMs: Math.max(1, Math.min(this.linearTimeoutMs, deadline - this.clock())) })
    if (out.status !== 'ok') return { ...state, status: 'skipped', reason: out.reason, ...(out.message ? { message: out.message } : {}) }
    const listAll = async () => {
      const all = []
      for (const workspace of workspaces) {
        for (const review of await this.sink.listScanReviews(workspace.id)) if (review.type === 'issue_mark' && review.key.startsWith('issue:')) all.push({ ...review, workspaceId: workspace.id })
      }
      return all
    }
    const existing = await listAll()
    // AI 提交的 issue 申请：上一轮还在 Human Review、这一轮不在了（移出了 Human Review）→ 取消
    const nowIds = out.objects.map((object) => /^issue:([^@]+)@/.exec(object.key)?.[1]?.toUpperCase()).filter(Boolean)
    const previous = (await readJson(this.statePath))?.sources?.linear?.seen
    const authoritative = out.fresh !== false && out.complete !== false
    const left = authoritative ? leftHumanReview(previous, nowIds) : []
    let aiWithdrawn = 0
    if (left.length > 0) {
      for (const workspace of workspaces) {
        for (const review of await this.#openAi(workspace.id)) {
          if (review.type !== 'issue_mark' || !issuesOf(review).some((id) => left.includes(id))) continue
          await this.sink.withdraw(workspace.id, review.id, LEFT_REVIEW_REASON, { ...this.scanContext, includeRejected: true, expected: review })
          aiWithdrawn += 1
          tally('issue_mark', 'withdrawn')
        }
      }
    }
    // issue 移出 Human Review（本次读取成功且不在列表里）：撤销待审与已驳回的申请；issue 有更新（key 变）则在原申请上改版本
    const plan = planSlots({ existing, objects: out.objects, covered: () => authoritative, withdrawRejected: () => true, withdrawIdle: (review) => this.#idle(review) })
    let created = 0
    let withdrawn = 0
    let revised = 0
    for (const { review, reason } of plan.withdraw) {
      await this.sink.withdraw(review.workspaceId, review.id, reason, { ...this.scanContext, includeRejected: true, includeSettled: true, expected: review })
      withdrawn += 1
      tally('issue_mark', 'withdrawn')
    }
    // 归属：每个 issue 各自匹配（同一项目的结果缓存在本轮内）
    const matches = new Map()
    const routes = new Map()
    let mapped = 0
    let fallbackCount = 0
    const unmapped = []
    for (const object of out.objects) {
      const cacheKey = object.projectPath ?? ''
      if (!matches.has(cacheKey)) matches.set(cacheKey, object.projectPath ? await matchWorkspace(object.projectPath, workspaces) : null)
      const matched = matches.get(cacheKey)
      if (matched) mapped += 1
      else {
        fallbackCount += 1
        if (object.projectName && !unmapped.includes(object.projectName) && unmapped.length < MAX_UNMAPPED) unmapped.push(object.projectName)
      }
      routes.set(object.key, { home: matched ?? fallback, via: matched ? 'project' : 'default' })
    }
    for (const { review, object } of plan.revise) {
      const { home, via } = routes.get(object.key)
      // 改版本留在原来登记的工作区（归属后来变了也不搬动）；reason 里写的是当前归属，所以按原工作区重写
      const filed = workspaces.find((workspace) => workspace.id === review.workspaceId) ?? home
      await this.sink.revise(review.workspaceId, review.id, finishLinearObject(object, { workspace: filed, scannedAt, via: filed === home ? via : 'default' }), { ...this.scanContext, workspace: { id: filed.id, title: filed.title }, scannedAt, expected: review })
      revised += 1
      tally('issue_mark', 'revised')
    }
    for (const object of plan.create) {
      const { home, via } = routes.get(object.key)
      await this.sink.create(home.id, finishLinearObject(object, { workspace: home, scannedAt, via }), { ...this.scanContext, workspace: { id: home.id, title: home.title }, scannedAt })
      created += 1
    }
    withdrawn += aiWithdrawn
    return { ...state, status: 'ok', issues: out.objects.length, seen: authoritative ? nowIds.slice(0, 50) : previous ?? [], created, revised, withdrawn, mapped, fallback: fallbackCount, unmapped, ...(out.fetchedAt ? { fetchedAt: out.fetchedAt } : {}) }
  }
}
