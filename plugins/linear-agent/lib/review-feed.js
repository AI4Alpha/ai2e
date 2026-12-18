/**
 * 只读服务 linearReview：给审核插件定时扫描「待负责人处理的 Human Review issue」。
 * 在 Host 里用 ctx.provide('linearReview', service) 注册，只在进程内使用（不经 Remote / 网关暴露）：
 *
 *   await ctx.get('linearReview').listHumanReview({ signal?, fresh? })
 *     → { ok: true, issues: [{ identifier, title, description, url, state, updatedAt, projectName|null, projectPath|null, assigneeName|null }], fetchedAt }
 *     | { ok: false, code: 'not-configured' | 'unauthorized' | 'unavailable', message }
 *
 * 身份与授权只用 OwnerIdentity（本机负责人）里已保存的个人 API key：读自己名下的 issue 是它的本职；不新增令牌存储，
 * 不使用应用授权，被拒绝时也不改变负责人或应用授权的状态（只读扫描不能暂停 Linear 委托）。
 * 令牌不出现在返回值、日志或错误消息里。调用不抛异常。成功结果缓存 CACHE_MS（同一负责人），并发调用共用一次获取。
 *
 * projectPath：该 issue 的 Linear 项目对应的本机目录（绝对路径字符串），由 resolveProjectCwd(issue, 合并后的「项目 → 目录」映射) 解析，
 * 没有项目或项目没配置目录为 null。映射来自 projectDirs 端口（插件配置 projects 与页面保存的 state.projects 合并，页面优先，
 * 键规则同委托流程：项目 id 或不区分大小写的项目名）。它只供进程内的调用方（审核插件）做「归属哪个工作区」的匹配，不应写进审核单或任何对外字段。
 * 缓存只存 Linear 返回的 issue（含项目 id / 名称），projectPath 在每次调用时用当时的映射重新解析（不缓存路径），所以映射改了立即生效、
 * 不需要失效缓存，也不多发请求；projectDirs 读取失败时 projectPath 一律为 null，不影响清单本身。
 *
 * api 端口：humanReviewIssues(apiKey, {assigneeId, stateName, after, first, personal: true}) → {issues, pageInfo}（见 lib/linear-api.js）。
 */
import { errorSummary, isAuthError, LinearError } from './errors.js'
import { resolveProjectCwd } from './sync.js'

export const SERVICE_NAME = 'linearReview'
export const HUMAN_REVIEW_STATE = 'Human Review'
export const CACHE_MS = 60_000
export const PAGE_SIZE = 50
/** 返回给调用方的 issue 描述上限（字符）；验收项清单通常在描述里，超出的部分截断 */
export const DESCRIPTION_LIMIT = 12_000
/** 最多翻的页数（50 × 10 = 500 条），防止异常数据导致无限翻页 */
export const MAX_PAGES = 10
const ENDED_TYPES = ['completed', 'canceled']

const PROJECT_REF = Symbol('linearReview.project')
const failure = (code, message) => ({ ok: false, code, message })

/** 去掉消息里可能出现的令牌形态（lin_api_ / lin_oauth_ / Bearer）以及这次请求用到的令牌原文。 */
export function scrub(message, secrets = []) {
  let text = String(message ?? '')
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 4) text = text.split(secret).join('***')
  }
  return text.replace(/lin_(?:api|oauth)_[A-Za-z0-9_-]+/g, '***').replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***').slice(0, 300)
}

class Aborted extends Error {}

/** 等待 promise，但调用方 signal 中止时立即放弃等待（底层请求仍按自己的超时结束）。 */
function abortable(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(new Aborted())
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new Aborted())
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

const isHumanReview = (issue, ownerId) => {
  const name = String(issue?.state?.name ?? '').trim().toLowerCase()
  const type = String(issue?.state?.type ?? '').toLowerCase()
  return name === HUMAN_REVIEW_STATE.toLowerCase() && !ENDED_TYPES.includes(type) && issue?.assignee?.id === ownerId && Boolean(issue?.identifier)
}

const iso = (value, fallback) => {
  const time = value ? new Date(value) : null
  return time && Number.isFinite(time.getTime()) ? time.toISOString() : fallback
}

/**
 * @param {{api: {humanReviewIssues: Function},
 *   owner: {status: Function, readKey: Function}, projectDirs?: () => Promise<Record<string,string>>|Record<string,string>, clock?: () => number, cacheMs?: number, pageSize?: number, maxPages?: number,
 *   logger?: {warn?: Function}}} deps
 */
export function createReviewFeed(deps) {
  const { api, owner } = deps
  const clock = deps.clock ?? (() => Date.now())
  const cacheMs = deps.cacheMs ?? CACHE_MS
  const pageSize = deps.pageSize ?? PAGE_SIZE
  const maxPages = deps.maxPages ?? MAX_PAGES
  const logger = deps.logger ?? {}
  const projectDirs = deps.projectDirs ?? (() => ({}))
  let cache = null
  const inflights = new Map()
  let generation = 0

  /** 负责人身份：返回 {ownerId} 或失败结果。只读本地凭据记录，不请求 Linear，也不复查 key（复查有改状态的副作用）。 */
  async function identity() {
    const status = await owner.status()
    if (status.status === 'invalid') return failure('unauthorized', scrub(status.reason) || '个人 API key 已失效')
    if (status.status !== 'configured' || !status.user?.id) return failure('not-configured', '还没有确认本机负责人（个人 API key）')
    return { ownerId: status.user.id }
  }

  /** secrets 收集这次用过的 key，仅用来从错误消息里抹掉它们。 */
  async function fetchAll(ownerId, secrets) {
    const issues = []
    const seen = new Set()
    const apiKey = await owner.readKey()
    if (!apiKey) throw new LinearError('auth', '个人 API key 不可用')
    secrets.push(apiKey)
    let after = null
    let complete = false
    for (let page = 0; page < maxPages; page += 1) {
      const result = await api.humanReviewIssues(apiKey, { assigneeId: ownerId, stateName: HUMAN_REVIEW_STATE, after, first: pageSize, personal: true })
      if (!Array.isArray(result?.issues)) break
      if (result.issues.some(issue => !issue || typeof issue.identifier !== 'string' || !issue.identifier || !issue.state || typeof issue.state.name !== 'string' || typeof issue.state.type !== 'string')) break
      for (const issue of result.issues) {
        if (!isHumanReview(issue, ownerId) || seen.has(issue.identifier)) continue
        seen.add(issue.identifier)
        issues.push(issue)
      }
      if (result.pageInfo?.hasNextPage === false) { complete = true; break }
      if (result.pageInfo?.hasNextPage !== true || !result.pageInfo.endCursor || result.pageInfo.endCursor === after) break
      after = result.pageInfo.endCursor
    }
    return { issues, complete }
  }

  async function load({ fresh = false } = {}) {
    let who
    try {
      who = await identity()
    } catch (error) {
      return failure('unavailable', scrub(errorSummary(error).message))
    }
    if (!who.ownerId) return who
    if (!fresh && cache && cache.ownerId === who.ownerId && clock() - cache.at < cacheMs) return { ...cache.value, fresh: false }
    const key = JSON.stringify([who.ownerId, fresh])
    const pending = inflights.get(key)
    if (pending) return pending
    const requestGeneration = ++generation
    const promise = (async () => {
      const secrets = []
      try {
        const found = await fetchAll(who.ownerId, secrets)
        const fetchedAt = new Date(clock()).toISOString()
        const value = {
          ok: true,
          issues: found.issues.map((issue) => ({
            identifier: issue.identifier,
            title: issue.title ?? '',
            // 描述（含验收项清单）：审核单据此写出具体要核对的内容；只读、截断，不含令牌（描述是不可信文本，调用方自行清洗）
            description: typeof issue.description === 'string' ? issue.description.slice(0, DESCRIPTION_LIMIT) : '',
            url: issue.url ?? null,
            state: HUMAN_REVIEW_STATE,
            updatedAt: iso(issue.updatedAt, fetchedAt),
            projectName: issue.project?.name || null,
            assigneeName: issue.assignee?.displayName || issue.assignee?.name || null,
            // 只在缓存里保留项目的 id 与名称，供每次调用解析 projectPath；返回前会去掉
            [PROJECT_REF]: issue.project?.id || issue.project?.name ? { id: String(issue.project.id ?? ''), name: String(issue.project.name ?? '') } : null,
          })),
          fetchedAt,
          fresh: true,
          complete: found.complete,
        }
        if (requestGeneration === generation && found.complete) cache = { ownerId: who.ownerId, at: clock(), value }
        return value
      } catch (error) {
        if (isAuthError(error) || (error instanceof LinearError && error.code === 'forbidden')) return failure('unauthorized', scrub(errorSummary(error).message, secrets))
        const message = scrub(errorSummary(error).message, secrets)
        logger.warn?.(`linear-agent: linearReview 读取失败：${message}`)
        return failure('unavailable', message || '读取 Linear 失败')
      }
    })().finally(() => {
      if (inflights.get(key) === promise) inflights.delete(key)
    })
    inflights.set(key, promise)
    return promise
  }

  /** 当前的「项目 → 目录」映射；读取失败当作没有映射（只影响 projectPath，不影响清单）。 */
  async function readDirs() {
    try {
      const dirs = await projectDirs()
      return dirs && typeof dirs === 'object' ? dirs : {}
    } catch (error) {
      logger.warn?.(`linear-agent: 读取项目目录映射失败：${scrub(errorSummary(error).message)}`)
      return {}
    }
  }

  const service = Object.freeze({
    /**
     * @param {{signal?: AbortSignal, fresh?: boolean}} [options]
     */
    async listHumanReview({ signal, fresh = false } = {}) {
      try {
        const result = await abortable(load({ fresh: fresh === true }), signal)
        if (!result.ok) return structuredClone(result)
        const dirs = await abortable(readDirs(), signal)
        return structuredClone({
          ...result,
          issues: result.issues.map((issue) => {
            const ref = issue[PROJECT_REF]
            const { cwd } = ref ? resolveProjectCwd({ project: ref }, dirs) : { cwd: null }
            return { ...issue, projectPath: cwd }
          }),
        })
      } catch (error) {
        if (error instanceof Aborted) return failure('unavailable', '已取消')
        return failure('unavailable', scrub(errorSummary(error).message))
      }
    },
  })

  return { service, invalidate: () => { cache = null; generation += 1 } }
}
