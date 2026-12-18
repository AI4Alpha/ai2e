/**
 * DSH 会话适配器（驳回后返工用；所用宿主能力与 Linear 委托相同）：
 * - sessionController.create({workspaceId}) → {sessionId}，sessionController.rename({sessionId, title})；
 * - 投递：sessionController.resolveAgent(sessionId) 恢复冷会话 → agent.steer(message) 在最近 step 边界插话（空闲时唤醒） → sessions.flush(agent.session)
 *   确认落盘；外层 agents.withoutInitiator()。
 * 消息与 dsh-llm createUserMessage 同形，source 为 {kind:'user', rpcId:'review-…'}。
 */
import { createHash, randomUUID } from 'node:crypto'
import { applyRoute, checkRoute, readModelCatalog, routeKey } from '../model-route.js'
import { EXECUTION_FAILED_PREFIX } from '../failure-session.js'

export class HostDeliveryError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'HostDeliveryError'
    this.code = code
  }
}

export function buildUserMessage(text, id = randomUUID()) {
  return Object.freeze({ role: 'user', content: Object.freeze([Object.freeze({ type: 'text', text })]), source: Object.freeze({ kind: 'user', rpcId: 'review-' + id }), id })
}

/** 这个插件新开的对话，标题以【审核】开头；已带这个前缀的不重复添加。 */
export const SESSION_TAG = '【审核】'
export const tagTitle = (title) => {
  const text = String(title ?? '').trim()
  return text.startsWith(SESSION_TAG) ? text : SESSION_TAG + text
}

export function createSessionHost(ctx) {
  const get = (name) => {
    try {
      return typeof ctx.get === 'function' ? ctx.get(name) : ctx[name]
    } catch {
      return undefined
    }
  }
  const controller = () => {
    const sc = get('sessionController')
    if (!sc) throw new HostDeliveryError('unavailable', '宿主未提供会话服务（sessionController）')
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
      throw new HostDeliveryError('resolve-failed', '无法恢复对话：' + (found?.error?.code ? found.error.code + ' ' : '') + (found?.error?.message ?? '未知原因'))
    }
    return found.agent
  }
  /** 对照宿主当前的模型目录确认这个路由可用；不可用抛 model-unavailable（模型没了、没有目录）或 effort-unsupported（模型不提供该等级）。 */
  async function requireRoute(model) {
    const checked = checkRoute(await readModelCatalog(() => get('llm')), model)
    if (checked.ok) return checked.route
    if (checked.code === 'effort-unsupported') throw new HostDeliveryError('effort-unsupported', '所设的思考等级该模型不提供：' + checked.message)
    throw new HostDeliveryError('model-unavailable', '所设的模型当前不可用：' + (routeKey(model) ?? '') + (checked.code === 'no-catalog' ? '（宿主没有模型目录）' : ''))
  }
  /**
   * Public APIs checked against DSH 0.2.1-rc.4 and 0.2.2-rc.3:
   * sessionQuery.listEvents returns complete metadata only (never data/messages);
   * sessionPersistence.stat returns header/revision; agents.get is passive.
   * List-summary updatedAt is last USER prompt, so deliberately not used here.
   */
  /** Cold-session terminal state: the last turn event is turn/end and no message, assistant or tool event follows it. */
  function settledTurn(events) {
    let last = -1
    for (let index = events.length - 1; index >= 0; index--) { if (events[index].type === 'turn/start' || events[index].type === 'turn/end') { last = index; break } }
    if (last < 0 || events[last].type !== 'turn/end') return false
    return events.slice(last + 1).every(event => !/^(user|assistant|tool)\//.test(event.type))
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
    // A live Agent must be idle with empty inboxes. After a DSH restart a persisted session has neither a live
    // session nor an Agent. Age or a missing Agent never proves that it finished, so such a cold session counts as idle only
    // when its persisted events end in a settled turn (turn/end, nothing after it) and the activity providers below report
    // nothing (checked again by the admission guard). A live session without its Agent stays unknown, so it is preserved.
    let idle = agent
      ? agent.status === 'idle' && Array.isArray(agent.inbox?.nextTurn) && Array.isArray(agent.inbox?.nextStep) &&
        agent.inbox.nextTurn.length === 0 && agent.inbox.nextStep.length === 0
      : !current && settledTurn(events)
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
  /** Passive public metadata only: never restore an Agent just to preview delivery. */
  async function sessionDeliveryState(sessionId, { workspaceId } = {}) {
    const persistence = get('sessionPersistence'), registry = get('workspaceRegistry'), query = get('sessionQuery')
    if (typeof persistence?.stat !== 'function') return { kind: 'unknown', reason: 'metadata-api-unavailable' }
    try {
      const stat = await persistence.stat(sessionId)
      if (stat === null) return { kind: 'new', exists: false, reason: 'session-missing' }
      if (stat?.header?.id !== sessionId) return { kind: 'unknown', reason: 'metadata-unavailable' }
      const archived = registry?.archivedSessionIds
      if (!Array.isArray(archived)) return { kind: 'unknown', exists: true, reason: 'archive-state-unknown' }
      if (archived.includes(sessionId)) return { kind: 'new', exists: true, archived: true, reason: 'session-archived' }
      // Registry membership is authoritative on older headers without workspaceId.
      const owner = stat.header.workspaceId ?? registry?.list?.()?.find(workspace => workspace.sessionIds?.includes(sessionId))?.id
      if (workspaceId && owner !== workspaceId) return { kind: 'unknown', exists: true, archived: false, reason: owner ? 'workspace-mismatch' : 'workspace-unknown' }
      let title = null
      if (typeof query?.readTitle === 'function') {
        const abort = new AbortController()
        let timer
        try {
          const snapshot = await Promise.race([query.readTitle(sessionId, abort.signal), new Promise(resolve => {
            timer = setTimeout(() => { abort.abort(); resolve(null) }, 1800)
          })])
          if (snapshot?.exists === false) return { kind: 'new', exists: false, reason: 'session-missing' }
          if (typeof snapshot?.title === 'string' && snapshot.title.trim()) title = snapshot.title.trim()
        } finally { clearTimeout(timer) }
      }
      // Recheck archive state after the asynchronous title read.
      if (!Array.isArray(registry?.archivedSessionIds)) return { kind: 'unknown', reason: 'archive-state-unknown' }
      if (registry.archivedSessionIds.includes(sessionId)) return { kind: 'new', exists: true, archived: true, reason: 'session-archived' }
      return { kind: 'existing', sessionId, exists: true, archived: false, ...(title ? { title } : {}) }
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'session/not-found') return { kind: 'new', exists: false, reason: 'session-missing' }
      return { kind: 'unknown', reason: 'metadata-read-failed' }
    }
  }
  const failureTitleWrites = new Map()
  async function markExecutionFailed(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 256 || sessionId.trim() !== sessionId || /[\u0000-\u001f\u007f]/.test(sessionId)) return { status: 'skipped', reason: 'invalid-session-id' }
    if (failureTitleWrites.has(sessionId)) return failureTitleWrites.get(sessionId)
    const work = (async () => {
      const query = get('sessionQuery'), sc = get('sessionController')
      if (typeof query?.readTitle !== 'function' || typeof sc?.rename !== 'function') return { status: 'unsupported', reason: 'title-api-unavailable' }
      async function readTitle() {
        const abort = new AbortController()
        let timer
        try {
          const snapshot = await Promise.race([
            query.readTitle(sessionId, abort.signal),
            new Promise((_, reject) => { timer = setTimeout(() => { abort.abort(); reject(new Error('title-timeout')) }, 1800) })
          ])
          if (snapshot?.exists === false) return { status: 'skipped', reason: 'session-missing' }
          if (typeof snapshot?.title !== 'string' || !snapshot.title.trim()) return { status: 'skipped', reason: 'title-unavailable' }
          // Preserve the whole title verbatim, including spaces and long labels.
          return { title: snapshot.title }
        } catch (error) {
          return error?.code === 'session/not-found' || error?.code === 'ENOENT'
            ? { status: 'skipped', reason: 'session-missing' }
            : { status: 'failed', reason: 'title-read-failed' }
        } finally { clearTimeout(timer) }
      }
      const first = await readTitle()
      if (!Object.hasOwn(first, 'title')) return first
      if (first.title.startsWith(EXECUTION_FAILED_PREFIX)) return { status: 'unchanged', reason: 'already-prefixed' }
      const fresh = await readTitle()
      if (!Object.hasOwn(fresh, 'title')) return fresh
      if (fresh.title.startsWith(EXECUTION_FAILED_PREFIX)) return { status: 'unchanged', reason: 'already-prefixed' }
      // No public atomic rename/CAS exists. Refuse an observed user rename;
      // a later maintenance pass may prefix its new title, never the old one.
      if (fresh.title !== first.title) return { status: 'skipped', reason: 'title-changed' }
      try {
        const result = await sc.rename({ sessionId, title: EXECUTION_FAILED_PREFIX + fresh.title })
        if (result?.error) return { status: 'failed', reason: 'rename-failed' }
        return { status: 'marked', reason: 'title-prefixed' }
      } catch (error) {
        return error?.code === 'session/not-found' || error?.code === 'ENOENT'
          ? { status: 'skipped', reason: 'session-missing' }
          : { status: 'failed', reason: 'rename-failed' }
      }
    })()
    failureTitleWrites.set(sessionId, work)
    try { return await work } finally { failureTitleWrites.delete(sessionId) }
  }
  return {
    sessionDeliveryState,
    markExecutionFailed,
    archiveMetadata,
    async processingMetadata(sessionId) {
      const persistence=get('sessionPersistence')
      if(typeof persistence?.stat!=='function')return {supported:false}
      try{const stat=await persistence.stat(sessionId);if(stat===null||stat===undefined)return {supported:true,exists:false,idle:true}}catch(error){if(error?.code==='ENOENT'||error?.code==='session/not-found')return {supported:true,exists:false,idle:true};return {supported:false}}
      return archiveMetadata(sessionId)
    },
    archiveIdleSession,
    /** 对话标题（来源展示用）：读不到就是 null，不影响提交。 */
    async sessionTitle(sessionId) {
      try {
        const sessions = get('sessions')
        const session = typeof sessions?.get === 'function' ? sessions.get(sessionId) : null
        const query = get('sessionQuery')
        if (typeof query?.readTitle === 'function') {
          const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 1800)
          timer.unref?.()
          try {
            const snapshot = await query.readTitle(sessionId, abort.signal)
            if (typeof snapshot?.title === 'string' && snapshot.title.trim()) return snapshot.title.trim()
          } catch { /* 标题暂不可读时仍可使用旧宿主提供的标题。 */ }
          finally { clearTimeout(timer) }
        }
        const title = session?.header?.title ?? session?.title
        return typeof title === 'string' && title.trim() ? title.trim() : null
      } catch {
        return null
      }
    },
    /** Passive existence check; an archived session still exists. */
    async sessionExists(sessionId) {
      const state = await sessionDeliveryState(sessionId)
      return typeof state.exists === 'boolean' ? state.exists : null
    },
    /**
     * 新开对话。model（{provider, model, reasoningEffort?}，设置里选的）给出时，先对照宿主的模型目录（checkRoute：模型在、等级被该模型提供；
     * 不满足就不开，不退回默认模型），再只对这个会话选择该路由（applyRoute = agent.model.select；不用 sessionController.selectModel，它会顺带改全局默认模型）。
     */
    async createSession({ workspaceId, title, model, onCreated }) {
      const sc = controller()
      const route = model ? await requireRoute(model) : null
      const { sessionId } = await sc.create({ workspaceId })
      if (typeof onCreated === 'function') await onCreated({ workspaceId, sessionId: String(sessionId), created: true })
      if (route) {
        try {
          applyRoute(await resolve(sessionId), route)
        } catch (error) {
          throw new HostDeliveryError('model-unavailable', '无法为新对话选择所设的模型：' + (error?.message ?? ''))
        }
      }
      try {
        await sc.rename({ sessionId, title: tagTitle(title) })
      } catch {
        // 改名失败不影响返工
      }
      return { sessionId: String(sessionId) }
    },
    async deliver(sessionId, text) {
      return withoutInitiator(async () => {
        if (typeof get('sessionPersistence')?.stat === 'function') {
          const state = await sessionDeliveryState(sessionId)
          if (state.kind === 'new') throw new HostDeliveryError(state.archived ? 'session-archived' : 'session-gone', '对话已不存在或已归档')
          if (state.kind !== 'existing') throw new HostDeliveryError('metadata-unknown', '无法确认对话是否可投递')
        }
        const agent = await resolve(sessionId)
        const message = buildUserMessage(text)
        if (typeof agent.steer !== 'function') throw new HostDeliveryError('interjection-unavailable', '宿主未提供插话投递能力；未退回排队发送')
        agent.steer(message)
        const sessions = get('sessions')
        if (sessions?.flush && !(await sessions.flush(agent.session))) throw new HostDeliveryError('not-persisted', '会话存储没有确认这条消息')
        return { messageId: message.id }
      })
    },
  }
}
