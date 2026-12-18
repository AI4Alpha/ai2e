/**
 * DSH 会话适配器（参考 config-board 的助手会话 lib/host/assistant-host.js，所用宿主能力相同）：
 * - sessionController.create({workspaceId?|cwd}) → {sessionId}，sessionController.rename({sessionId, title})；
 * - 投递：sessionController.resolveAgent(sessionId) 恢复冷会话 → agent.followup(message) 唤醒 →
 *   sessions.flush(agent.session) 确认落盘；外层 agents.withoutInitiator()（与 dsh-schedule 相同）；
 * - 停止：sessionController.cancel({sessionId}) 取消正在进行的回合，agent.inject(message) 追加停止说明但不唤醒；
 * - 状态：agents.get(sessionId) 只看已加载的 agent（不恢复冷会话，同 config-board 的 sessionState），status === 'running' 为运行中。
 * 消息与 dsh-llm createUserMessage 同形，source 为 {kind:'user', rpcId:'linear-agent-…'}（同 config-board）。
 * 新对话的模型：createSession 必须带插件设置里选的路线 route（提供商、模型、思考等级），没有默认模型。
 * 先用宿主模型目录 checkRoute，不通过就不建对话（不改用别的模型）；建好后立即 applyRoute 到这个会话的 agent（agent.model.select），
 * 在第一条消息送达之前生效；不用 sessionController.selectModel（它会顺带改全局默认模型）。
 */
import { randomUUID, createHash } from 'node:crypto'
import { applyRoute, checkRoute, readModelCatalog } from './model-route.js'
import { routeProblem } from './models.js'

export class HostDeliveryError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'HostDeliveryError'
    this.code = code
  }
}

export function buildUserMessage(text, id = randomUUID()) {
  return Object.freeze({ role: 'user', content: Object.freeze([Object.freeze({ type: 'text', text })]), source: Object.freeze({ kind: 'user', rpcId: `linear-agent-${id}` }), id })
}

/** 这个插件新开的对话，标题以【Linear委托】开头；已带这个前缀的不重复添加。 */
export const SESSION_TAG = '【Linear委托】'
export const tagTitle = (title) => {
  const text = String(title ?? '').trim()
  return text.startsWith(SESSION_TAG) ? text : SESSION_TAG + text
}

export function createSessionHost(ctx, { logger = console } = {}) {
  const get = (name) => {
    try {
      return typeof ctx.get === 'function' ? ctx.get(name) : ctx[name]
    } catch {
      return undefined
    }
  }
  const controller = () => {
    const sc = get('sessionController')
    if (!sc) throw new HostDeliveryError('unavailable', '宿主未提供会话服务（sessionController），无法创建或唤醒对话')
    return sc
  }
  const withoutInitiator = (fn) => {
    const agents = get('agents')
    return typeof agents?.withoutInitiator === 'function' ? agents.withoutInitiator(fn) : fn()
  }
  async function resolve(sessionId) {
    const found = await controller().resolveAgent(sessionId)
    if (!found || 'error' in found) {
      if (found?.error?.code === 'session/not-found') throw new HostDeliveryError('session-gone', '对话已不存在')
      throw new HostDeliveryError('resolve-failed', `无法恢复对话：${found?.error?.message ?? '未知原因'}`)
    }
    return found.agent
  }

  /** 路线是否可用：不可用时抛 HostDeliveryError（model-unset / model-unavailable），说明里指向插件设置。 */
  async function requireRoute(route, { followGlobal = false } = {}) {
    const check = checkRoute(await readModelCatalog(() => get('llm')), route)
    if (!check.ok) throw new HostDeliveryError(check.code === 'no-route' ? 'model-unset' : 'model-unavailable', routeProblem(check, route, { followGlobal }))
    return check.route
  }

  async function archiveMetadata(sessionId, includeActivity = true) {
    const query = get('sessionQuery'), persistence = get('sessionPersistence')
    const sessions = get('sessions'), agents = get('agents'), registry = get('workspaceRegistry')
    if (typeof query?.listEvents !== 'function' || typeof persistence?.stat !== 'function' ||
        typeof sessions?.get !== 'function' || typeof agents?.get !== 'function' ||
        typeof registry?.archiveSession !== 'function' || typeof ctx.waterfall !== 'function' || typeof ctx.on !== 'function') {
      return { supported: false, reason: 'archive-metadata-api-unavailable' }
    }
    const before = await persistence.stat(sessionId)
    const live = sessions.get(sessionId), header = live?.header ?? before?.header
    if (header?.id !== sessionId || !Number.isSafeInteger(header.createdAt) || header.createdAt < 0 || !before || typeof before.revision !== 'string') {
      return { supported: false, reason: 'archive-metadata-unavailable' }
    }
    const events = await query.listEvents(sessionId)
    if (!Array.isArray(events) || events.some((event, index) => event.sessionId !== sessionId || event.seq !== index ||
      !Number.isSafeInteger(event.time) || event.time < 0 || typeof event.type !== 'string' || typeof event.surface !== 'string')) {
      return { supported: false, reason: 'archive-incomplete-metadata' }
    }
    const after = await persistence.stat(sessionId)
    const current = sessions.get(sessionId)
    if (!after || after.revision !== before.revision || (current && current.seq !== events.length) ||
        (!current && (!Number.isSafeInteger(after.eventCount) || after.eventCount !== events.length))) {
      return { supported: true, idle: false, reason: 'archive-metadata-changed' }
    }
    const agent = agents.get(sessionId)
    // A missing live Agent is not proof that another process or unknown provider is idle.
    let idle = !!agent && agent.status === 'idle' && Array.isArray(agent.inbox?.nextTurn) && Array.isArray(agent.inbox?.nextStep) &&
      agent.inbox.nextTurn.length === 0 && agent.inbox.nextStep.length === 0
    if (includeActivity) {
      const activity = await ctx.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([]))
      if (!Array.isArray(activity)) return { supported: false, reason: 'archive-activity-unknown' }
      idle = idle && activity.length === 0
    }
    const archived = registry.archivedSessionIds
    if (!Array.isArray(archived)) return { supported: false, reason: 'archive-state-unknown' }
    const metadata = events.map(({ seq, type, time, surface }) => [seq, type, time, surface])
    return { supported: true, idle, archived: archived.includes(sessionId),
      lastUpdatedAt: events.reduce((time, event) => Math.max(time, event.time), header.createdAt),
      revision: createHash('sha256').update(JSON.stringify([sessionId, header.createdAt, after.revision, current?.seq ?? null, metadata])).digest('hex') }
  }
  async function archiveIdleSession({ sessionId, expectedRevision, beforeArchive }) {
    const fresh = await archiveMetadata(sessionId)
    if (fresh.supported !== true) return { status: 'unsupported', reason: fresh.reason }
    if (!fresh.idle || fresh.archived || fresh.revision !== expectedRevision || typeof beforeArchive !== 'function' || await beforeArchive(fresh) !== true) return { status: 'skipped' }
    let admitted = false
    // A target-only admission guard, removed even when native archival fails. Never
    // invoke archive recursively. Native providers still refuse runs/jobs/permissions.
    const dispose = ctx.on('workspace/session-activity', async (request, next) => {
      const rest = await next()
      if (request.sessionId !== sessionId) return rest
      const value = await archiveMetadata(sessionId, false)
      if (!Array.isArray(rest) || rest.length || value.supported !== true || !value.idle || value.revision !== expectedRevision || await beforeArchive(value) !== true) {
        throw new HostDeliveryError('archive-stale', '会话活动或审核状态已变化，保留对话')
      }
      const final = await archiveMetadata(sessionId, false)
      if (!final.idle || final.revision !== expectedRevision || await beforeArchive(final) !== true) throw new HostDeliveryError('archive-stale', '会话已有新更新，保留对话')
      admitted = true
      return rest
    })
    if (typeof dispose !== 'function') return { status: 'unsupported', reason: 'archive-admission-unavailable' }
    try {
      // Public archive is reversible and idempotent, not delete. No stop requests.
      // This is best-effort: the Host exposes no atomic expectedRevision/CAS option.
      await get('workspaceRegistry').archiveSession(sessionId, { stopActivity: false })
      return { status: admitted ? 'archived' : 'skipped' }
    } catch (error) {
      if (error?.code === 'archive-stale' || error?.name === 'WorkspaceActiveSessionError') return { status: 'skipped' }
      throw error
    } finally { dispose() }
  }
  return {
    archiveMetadata,
    archiveIdleSession,
    requireRoute,

    /** {live, running}：没加载的对话 live=false、running=false。 */
    sessionState(sessionId) {
      const agent = get('agents')?.get?.(sessionId)
      return { live: agent !== undefined && agent !== null, running: agent?.status === 'running' }
    },

    async createSession({ cwd, title, route, followGlobal = false, onCreated }) {
      // Explicit global choices must be checked even when the conversation service is unavailable.
      let checked = followGlobal ? await requireRoute(route, { followGlobal }) : null
      const sc = controller()
      checked ??= await requireRoute(route)
      let request = { cwd }
      try {
        const workspace = await get('workspaceRegistry')?.resolveByPath?.(cwd)
        if (workspace?.id) request = { workspaceId: workspace.id }
      } catch {
        // 没有登记工作区：按 cwd 建会话
      }
      const { sessionId } = await sc.create(request)
      if(typeof onCreated==='function')await onCreated({sessionId:String(sessionId),created:true,provenance:'host-session-create@1'})
      try {
        applyRoute(await resolve(sessionId), checked)
      } catch (error) {
        const message = followGlobal
          ? routeProblem({ code: 'model-unavailable' }, route, { followGlobal })
          : `无法为新对话选择所设的模型：${String(error?.message ?? error)}。请在插件设置的「模型」里重新选择`
        throw new HostDeliveryError('model-unavailable', message)
      }
      try {
        await sc.rename({ sessionId, title: tagTitle(title) })
      } catch (error) {
        logger.warn?.(`linear-agent: 对话改名失败：${String(error?.message ?? error)}`)
      }
      return { sessionId: String(sessionId) }
    },

    async deliver(sessionId, text) {
      return withoutInitiator(async () => {
        const agent = await resolve(sessionId)
        const message = buildUserMessage(text)
        agent.followup(message)
        const sessions = get('sessions')
        if (sessions?.flush && !(await sessions.flush(agent.session))) throw new HostDeliveryError('not-persisted', '会话存储没有确认这条消息')
        return { messageId: message.id }
      })
    },

    async stop(sessionId, text) {
      return withoutInitiator(async () => {
        const sc = controller()
        const agent = await resolve(sessionId)
        if (agent.status === 'running' && typeof sc.cancel === 'function') {
          try {
            sc.cancel({ sessionId })
          } catch (error) {
            logger.warn?.(`linear-agent: 取消回合失败：${String(error?.message ?? error)}`)
          }
        }
        agent.inject(buildUserMessage(text))
        const sessions = get('sessions')
        if (sessions?.flush) await sessions.flush(agent.session)
        return { stopped: true }
      })
    },
  }
}
