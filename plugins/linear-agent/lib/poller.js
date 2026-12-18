/**
 * 后台按间隔获取。Host 进程里的普通 Node 定时器（setTimeout + unref，与 DSH 自带的自动化任务
 * dsh-schedule 相同做法），由插件的 ctx.effect 持有，插件卸载或 DSH 退出时清除。
 * - 一轮结束后才安排下一轮（不重叠）；runNow() 立即跑一轮并重新计时；
 * - Linear 不可达时什么都不做，下一轮自然再试；未授权时每轮只检查一次授权状态（不访问 Linear）；
 * - 额度：一轮结束后按 planNext 决定下一轮时间——应用额度（请求数或复杂度）剩余不到 10% 时按指数退避
 *   （间隔 × 2^连续轮数，最晚到额度重置），额度恢复后清零；被限流时等到 Retry-After / 重置时间，
 *   没给恢复时间时从 15 分钟起指数退避，不反复重试（https://linear.app/developers/rate-limiting）。
 */
export const MIN_INTERVAL_SECONDS = 30
export const DEFAULT_INTERVAL_SECONDS = 30
export const FIRST_DELAY_MS = 5_000
export const LOW_QUOTA_RATIO = 0.1
/** 限流但响应没给出恢复时间时的等待 */
export const RATE_LIMIT_FALLBACK_MS = 15 * 60_000
/** 退避最长等待（额度窗口是 1 小时） */
export const MAX_BACKOFF_MS = 2 * 60 * 60_000

export function normalizeInterval(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return DEFAULT_INTERVAL_SECONDS
  return Math.max(MIN_INTERVAL_SECONDS, Math.round(n))
}

/** 额度剩余不到 LOW_QUOTA_RATIO 的那一项（请求数或复杂度）；都充足或信息不全时为 null。 */
export function lowQuota(rateLimit, ratio = LOW_QUOTA_RATIO) {
  const low = []
  for (const kind of ['requests', 'complexity']) {
    const q = rateLimit?.[kind]
    if (!q || !(q.limit > 0) || typeof q.remaining !== 'number' || typeof q.resetAt !== 'number') continue
    if (q.remaining / q.limit < ratio) low.push({ kind, remaining: q.remaining, limit: q.limit, resetAt: q.resetAt })
  }
  if (low.length === 0) return null
  return low.sort((a, b) => b.resetAt - a.resetAt)[0]
}

/**
 * 根据一轮的结果决定下一轮：{delayMs, backoff}。backoff 为 null 表示按正常间隔；
 * 否则 {reason: 'rate-limited' | 'rate-low', until: ISO, kind?, remaining?, limit?}。
 * streak：此前连续处于退避的轮数（不含本轮），用于指数退避；额度恢复、退避结束后由调用方清零。
 * @param {{error?: {code: string, retryAt?: number|null} | null, rateLimit?: object|null} | undefined} summary
 */
export function planNext(summary, { intervalMs, now, streak = 0 }) {
  const cap = (t) => Math.min(t, now + MAX_BACKOFF_MS)
  const grow = (base) => base * 2 ** Math.min(Math.max(0, streak), 16)
  const error = summary?.error
  if (error?.code === 'rate-limited') {
    const low = lowQuota(summary?.rateLimit, 1)
    // 响应给出恢复时间就等到那个时间；没有时从 15 分钟起指数退避
    const target = typeof error.retryAt === 'number' && error.retryAt > now ? error.retryAt : low && low.resetAt > now ? low.resetAt : now + grow(RATE_LIMIT_FALLBACK_MS)
    const until = cap(Math.max(target, now + intervalMs))
    return { delayMs: until - now, backoff: { reason: 'rate-limited', until: new Date(until).toISOString() } }
  }
  const low = lowQuota(summary?.rateLimit)
  if (low && low.resetAt > now + intervalMs) {
    // 下一次获取：间隔 × 2^(连续轮数+1)，不晚于额度重置；until 是下一次获取的时间，resetAt 是额度重置时间
    const until = cap(Math.min(low.resetAt, now + grow(intervalMs * 2)))
    return { delayMs: until - now, backoff: { reason: 'rate-low', until: new Date(until).toISOString(), resetAt: new Date(low.resetAt).toISOString(), kind: low.kind, remaining: low.remaining, limit: low.limit } }
  }
  return { delayMs: intervalMs, backoff: null }
}

export class Poller {
  /**
   * @param {{run: () => Promise<unknown>, intervalMs: number, firstDelayMs?: number,
   *   setTimer?: (fn: () => void, ms: number) => () => void, clock?: () => number, logger?: {warn: Function}}} deps
   */
  constructor(deps) {
    this.run = deps.run
    this.intervalMs = deps.intervalMs
    this.firstDelayMs = deps.firstDelayMs ?? FIRST_DELAY_MS
    this.setTimer = deps.setTimer ?? ((fn, ms) => {
      const handle = setTimeout(fn, ms)
      handle.unref?.()
      return () => clearTimeout(handle)
    })
    this.clock = deps.clock ?? (() => Date.now())
    this.logger = deps.logger ?? console
    /** 日志里的任务名（默认「获取」） */
    this.label = deps.label ?? '获取'
    this.cancel = null
    this.nextAt = null
    this.stopped = true
    this.current = null
    /** 当前的额度退避（见 planNext），没有时为 null */
    this.backoff = null
    /** 连续处于退避的轮数，退避结束清零（指数退避用） */
    this.streak = 0
  }

  get running() {
    return this.current !== null
  }

  start() {
    this.stopped = false
    this.schedule(this.firstDelayMs)
    return () => this.stop()
  }

  stop() {
    this.stopped = true
    this.cancel?.()
    this.cancel = null
    this.nextAt = null
  }

  schedule(ms) {
    this.cancel?.()
    if (this.stopped) return
    this.nextAt = this.clock() + ms
    this.cancel = this.setTimer(() => {
      this.cancel = null
      this.tick()
    }, ms)
  }

  async tick() {
    if (this.stopped) return undefined
    if (this.current) return this.current
    this.cancel?.()
    this.cancel = null
    this.nextAt = null
    this.current = (async () => {
      let result
      try {
        result = await this.run()
        return result
      } catch (error) {
        this.logger.warn?.(`linear-agent: ${this.label}失败：${String(error?.message ?? error)}`)
        return undefined
      } finally {
        const plan = planNext(result, { intervalMs: this.intervalMs, now: this.clock(), streak: this.streak })
        this.streak = plan.backoff ? this.streak + 1 : 0
        this.backoff = plan.backoff
        this.current = null
        this.schedule(plan.delayMs)
      }
    })()
    return this.current
  }

  /** 立即获取一轮（页面「立即获取」）。被限流时不提前重试。 */
  runNow() {
    if (this.backoff?.reason === 'rate-limited' && Date.parse(this.backoff.until) > this.clock()) return Promise.resolve(undefined)
    return this.tick()
  }
}
