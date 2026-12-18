import { newId } from '../ids.js'
import { isLinearIssueSession } from './session-origin.js'
import { resolveWorkspaceScope } from '../workspace-scope.js'

const OUTCOMES = new Set(['allowed-once', 'rejected', 'cancelled', 'unavailable'])
const STATES = { 'allowed-once': 'approved', rejected: 'rejected', cancelled: 'cancelled', unavailable: 'unavailable' }
const get = (ctx, key) => { try { return typeof ctx.get === 'function' ? ctx.get(key) : ctx[key] } catch { return undefined } }

/**
 * Same-process approval/request answerer for DSH 0.2.1-rc.4.
 * Returns one outcome for the ORIGINAL call; never replays a tool or changes policy.
 * Review owns the request before exposing its responder: do not call next() and
 * create a second native interaction that has no public cancellation seam.
 * Fall back only before exposure, when the review channel cannot admit the call.
 */

const clip = (value, max) => typeof value === 'string' && value.length > max ? value.slice(0, max) + '…' : value
function boundedArguments(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return null
  const out = {}
  for (const [key, value] of Object.entries(args).slice(0, 24)) out[key] = typeof value === 'string' ? clip(value, 6000) : (value !== null && typeof value === 'object' ? clip(JSON.stringify(value), 2000) : value)
  return out
}
/**
 * The tool call a permission request belongs to, read from the session log (read-only, bounded, never throws):
 * a direct call is a 'tool/call' event; a call made from run_code is a 'tool/ptc-dispatch-start' event whose subCallId is the callId.
 * Returns { command, arguments } where command is the human-meaningful text (bash.command, terminal_send.text, run_code.code) and arguments the full bounded argument object.
 */
export function toolCallOf(session, callId) {
  try {
    if (typeof callId !== 'string' || !callId || !session) return null
    let events
    try { const end = session.seq; events = session.snapshotEvents(Math.max(0, end - 400), end) } catch { events = session.log }
    if (!Array.isArray(events) && !events?.[Symbol.iterator]) return null
    const list = [...events]
    for (let i = list.length - 1; i >= 0; i--) {
      const event = list[i], data = event?.data
      let name, args
      if (event?.type === 'tool/ptc-dispatch-start' && data?.subCallId === callId) { name = data.name; args = data.arguments }
      else if (event?.type === 'tool/call' && data?.callId === callId) { name = data.name; args = data.arguments }
      else continue
      if (typeof args === 'string') { try { args = JSON.parse(args) } catch { return { command: clip(args, 4000), arguments: null, name } } }
      const text = typeof args?.command === 'string' ? args.command : typeof args?.text === 'string' && name === 'terminal_send' ? args.text : typeof args?.code === 'string' ? args.code : null
      return { name, command: text ? clip(text, 4000) : null, arguments: boundedArguments(args) }
    }
  } catch { /* the call detail is a display aid only */ }
  return null
}


export function attachNativePermissions(ctx, { permissions, timeoutMs = 15 * 60 * 1000, logger = console, clock = Date.now } = {}) {
  if (typeof ctx?.on !== 'function') throw new TypeError('native permissions require Cordis events')
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647) throw new TypeError('invalid permission timeout')
  const active = new Set()
  let disposed = false
  const listener = (request, next) => {
    if (disposed) return next()
    const agent = request?.agent
    const session = agent?.session
    const agentId=agent?.id,sessionId=session?.id
    const registry=get(ctx,'workspaceRegistry')
    const scopeOf=()=>{
      const header=session?.header?.workspaceId
      if(typeof registry?.list==='function'){
        const matches=registry.list().filter(w=>Array.isArray(w.sessionIds)&&w.sessionIds.map(String).includes(sessionId))
        if(matches.length!==1||typeof matches[0].id!=='string'||!matches[0].id)return null
        const owner=matches[0].id
        return header!==undefined&&header!==owner?null:owner
      }
      return typeof header==='string'&&header?header:null
    }
    let admittedWorkspace=null
    const agents = get(ctx, 'agents')
    const approval = get(ctx, 'approval')
    if (!agent || !session || typeof session.id !== 'string' || !session.id || typeof agents?.get !== 'function' || agents.get(agent.id) !== agent) return Promise.resolve('unavailable')
    // The host already rejects never before dispatch. Recheck for policy changes
    // during the pending interaction as well as direct middleware invocations.
    if (typeof approval?.effectivePolicy !== 'function') return Promise.resolve('unavailable')
    if (approval.effectivePolicy(session) !== 'ask') return Promise.resolve('rejected')
    if (request.signal?.aborted) return Promise.resolve('cancelled')
    if (typeof permissions?.open !== 'function' || typeof permissions?.settle !== 'function') return next()
    const requestId = newId()
    const lifetime = new AbortController()
    const completed = Promise.withResolvers()
    let settled = false
    let exposed = false
    let opening
    let timer
    let expired = false
    const stopOpening = Promise.withResolvers()
    // The native card shows the tool call's command (conversation.approval.detail); the log is the only place the host has it.
    const call = toolCallOf(session, request.callId)
    const input = {
      requestId, sessionId: session.id, agentId: agent.id,
      toolName: String(request.toolName ?? ''),
      title: String(request.toolName ?? '操作权限'),
      description: String(request.reason ?? ''),
      scope: 'once', expiresAt: clock() + timeoutMs,
      ...(typeof session.header?.workspaceId === 'string' ? { workspaceId: session.header.workspaceId } : {}),
      ...(typeof request.callId === 'string' ? { callId: request.callId } : {}),
      ...(call?.command ? { command: call.command } : {}),
      ...(call?.arguments ? { arguments: call.arguments } : {}),
    }
    // requestedMode is descriptive only, never an authorization input.
    const mode = /^escalate sandbox to (read-only|workspace-write|danger-full-access):/.exec(input.description)?.[1]
    if (mode) input.requestedMode = mode
    const valid = () => { try { return !disposed && agent.id===agentId && session.id===sessionId && agents.get(agentId) === agent && agent.session === session && approval.effectivePolicy(session) === 'ask' && (!exposed||scopeOf()===admittedWorkspace&&admittedWorkspace!==null) } catch { return false } }
    const finish = (outcome, reason, state = STATES[outcome]) => {
      if (settled) return null
      settled = true
      const done = Promise.resolve().then(async () => {
        try { await Promise.race([opening, stopOpening.promise]) } catch { outcome = 'unavailable' }
        clearTimeout(timer)
        request.signal?.removeEventListener('abort', onAbort)
        active.delete(cancel)
        if (expired) { outcome = 'cancelled'; state = 'expired' }
        if (disposed) { outcome = 'unavailable'; state = 'unavailable' }
        // Decide after asynchronous opening, then synchronously publish and resolve.
        // NativePermissionBoard.settle is synchronous; no await may split this commit.
        if (request.signal?.aborted) { outcome = 'cancelled'; state = 'cancelled' }
        else if (outcome === 'allowed-once' && !valid()) { outcome = 'unavailable'; state = 'unavailable' }
        if (outcome === 'unavailable') state = 'unavailable'
        try {
          if (permissions.settle(requestId, { state, reason }) === false && outcome === 'allowed-once') outcome = 'unavailable'
        } catch (error) {
          logger.warn?.('review: native permission projection failed: ' + String(error?.message ?? error))
          outcome = 'unavailable'
        }
        completed.resolve(outcome)
        lifetime.abort(new Error('native permission interaction settled'))
        return outcome
      })
      return done
    }
    const onAbort = () => { stopOpening.resolve(); void finish('cancelled', 'request-aborted') }
    const cancel = () => { stopOpening.resolve(); void finish('unavailable', 'adapter-disposed') }
    const respond = async ({ decision } = {}) => {
      if (decision !== 'approved' && decision !== 'rejected') return { accepted: false, reason: 'invalid-decision' }
      if (settled) return { accepted: false, reason: 'already-settled' }
      if (request.signal?.aborted || !valid()) {
        void finish(request.signal?.aborted ? 'cancelled' : 'unavailable', 'request-no-longer-valid')
        return { accepted: false, reason: 'request-no-longer-valid' }
      }
      const expected = decision === 'approved' ? 'allowed-once' : 'rejected'
      const result = await finish(expected, 'review')
      return result === expected ? { accepted: true, decision } : { accepted: false, reason: 'request-no-longer-valid' }
    }
    active.add(cancel)
    request.signal?.addEventListener('abort', onAbort, { once: true })
    timer = setTimeout(() => { expired = true; stopOpening.resolve(); void finish('cancelled', 'review-timeout', 'expired') }, timeoutMs)
    timer.unref?.()
    // Queue opening so its Promise is assigned before a synchronous port callback.
    opening = Promise.resolve().then(async () => {
      if (!input.workspaceId) input.workspaceId = (await resolveWorkspaceScope(get(ctx, 'workspaceRegistry'), session.id)).workspaceId
      // Provenance controls only the review projection, before the responder escapes.
      if (await isLinearIssueSession(ctx, sessionId)) input.delegatedBy = 'linear-agent'
      admittedWorkspace=scopeOf()
      if(!admittedWorkspace||admittedWorkspace!==input.workspaceId)throw new Error('permission scope unavailable')
      if (settled) return
      if (request.signal?.aborted || !valid()) {
        stopOpening.resolve()
        void finish(request.signal?.aborted ? 'cancelled' : 'unavailable', 'request-no-longer-valid')
        return
      }
      // Admission is irreversible once the port can retain/call respond, even if
      // asynchronous open later throws or rejects after publishing the projection.
      exposed = true
      return permissions.open(input, { respond, signal: lifetime.signal })
    })
    opening.then(() => {
      // If opening outlives abort/timeout, close its late projection; never re-open authority.
      if (lifetime.signal.aborted) permissions.settle(requestId, { state: expired ? 'expired' : request.signal?.aborted ? 'cancelled' : 'unavailable', reason: 'late-open' })
    }).catch(() => {
      if (exposed || settled || request.signal?.aborted || !valid()) {
        void finish('unavailable', 'review-channel-unavailable')
        return
      }
      // Workspace/readiness failed before the responder escaped. Transfer ownership
      // exactly once; the native answerer now owns the original signal and lifetime.
      settled = true
      clearTimeout(timer)
      request.signal?.removeEventListener('abort', onAbort)
      active.delete(cancel)
      lifetime.abort(new Error('review channel unavailable before admission'))
      Promise.resolve().then(() => {
        if (request.signal?.aborted) return 'cancelled'
        if (!valid()) return 'unavailable'
        return next()
      }).then(outcome => completed.resolve(OUTCOMES.has(outcome) ? outcome : 'unavailable'), () => completed.resolve('unavailable'))
    })
    if (request.signal?.aborted) onAbort()
    return completed.promise
  }
  const remove = ctx.on('approval/request', listener, { prepend: true })
  return () => {
    if (disposed) return
    disposed = true
    try { remove?.() } finally { for (const cancel of [...active]) cancel() }
  }
}
