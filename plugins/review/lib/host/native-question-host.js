import { newId } from '../ids.js'
import { isLinearIssueSession } from './session-origin.js'
import { validateQuestions, validateQuestionAnswers } from '../native-question.js'

const get = (ctx, key) => { try { return typeof ctx.get === 'function' ? ctx.get(key) : ctx[key] } catch { return undefined } }
const identity = value => typeof value === 'string' && value.length > 0 && value.trim() === value
// rc4 restores the public error by its wire name/message/code. No private import.
const aborted = reason => Object.assign(new Error(reason), { name: 'UserQuestionError', code: 'ASK_ABORTED' })
const scopeOf = (ctx, session) => {
  const header=session.header?.workspaceId,registry=get(ctx,'workspaceRegistry')
  if(typeof registry?.list==='function'){
    const owners=registry.list().filter(workspace=>Array.isArray(workspace.sessionIds)&&workspace.sessionIds.includes(session.id))
    if(owners.length!==1||!identity(owners[0]?.id))return null
    return header!==undefined&&header!==owners[0].id?null:owners[0].id
  }
  return identity(header)?header:null
}

/** One owner for a supported blocking waterfall. No native modal is created after admission. */
export function attachNativeQuestions(ctx, { questions, isReady = () => false, timeoutMs = 15 * 60 * 1000, clock = Date.now, logger = console } = {}) {
  if (typeof ctx?.on !== 'function' || typeof questions?.open !== 'function' || typeof questions?.settle !== 'function') throw new TypeError('native questions require Cordis events and an open/settle question port')
  if (typeof isReady !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647) throw new TypeError('invalid question readiness or timeout')
  const active = new Set()
  let disposed = false
  const listener = (request, next) => {
    let batch, agent, session, agents, workspaceId, ready = false
    try {
      // wait has its own timed/call-id protocol. Special intent remains native too.
      if (!disposed && request?.wait === undefined && isReady() === true && !questions.disposed) {
        batch = validateQuestions(request?.questions)
        agent = request.agent; session = agent?.session; agents = get(ctx, 'agents')
        if (identity(agent?.id) && identity(session?.id) && agents?.get?.(agent.id) === agent) {
          workspaceId = scopeOf(ctx, session); ready = Boolean(workspaceId)
        }
      }
    } catch {}
    if (!ready) return next()
    if (request.signal?.aborted) return Promise.reject(aborted('question request aborted'))
    const sessionId = session.id, agentId = agent.id
    const admit = linear => {
      // Provenance is asynchronous: never take ownership of a cancelled or stale call.
      if (request.signal?.aborted || disposed || questions.disposed) throw aborted('question request aborted')
      if (agent.id !== agentId || agents.get(agentId) !== agent || agent.session !== session || session.id !== sessionId) throw aborted('question request changed')
      if (linear) return next()
      if (isReady() !== true || scopeOf(ctx, session) !== workspaceId) return next()
      const requestId = newId(), completed = Promise.withResolvers(), lifetime = new AbortController()
      let settled = false, admitted = false, timer, unsubscribe
      const valid = () => {
        try { return !disposed && !questions.disposed && isReady() === true && agent.id === input.agentId && agents.get(agent.id) === agent && agent.session === session && session.id === input.sessionId && scopeOf(ctx, session) === workspaceId } catch { return false }
      }
      const cleanup = () => {
        clearTimeout(timer); request.signal?.removeEventListener('abort', onAbort); unsubscribe?.(); active.delete(cancel)
      }
      const finish = (state, reason, answer) => {
        if (settled) return false
        settled = true; cleanup()
        let accepted = state === 'answered'
        try { if (questions.settle(requestId, { state, reason, ...(answer ?? {}) }) === false && accepted) accepted = false } catch { accepted = false }
        if (accepted) completed.resolve(answer)
        else completed.reject(aborted(reason))
        lifetime.abort(aborted(reason))
        return accepted
      }
      const onAbort = () => finish('cancelled', 'request-aborted')
      const cancel = () => finish('cancelled', 'adapter-disposed')
      const input = { requestId, sessionId: session.id, workspaceId, agentId: agent.id, questions: batch, expiresAt: clock() + timeoutMs }
      const respond = answer => {
        if (settled || !admitted) return { accepted: false, reason: 'not-pending' }
        if (request.signal?.aborted || !valid()) { finish('cancelled', 'request-no-longer-valid'); return { accepted: false, reason: 'request-no-longer-valid' } }
        const validated = validateQuestionAnswers(batch, answer)
        const accepted = finish('answered', 'review-answer', validated)
        return accepted ? { accepted: true, ...validated } : { accepted: false, reason: 'not-pending' }
      }
      // Calling open exposes the responder. Any failure from this point is fail-closed.
      let opened
      try {
        opened = questions.open(input, { respond, signal: lifetime.signal })
        if (!opened || typeof opened.then === 'function' || opened.state !== 'pending') throw new Error('question board not ready')
        admitted = true
      } catch {
        finish('cancelled', 'admission-failed')
        Promise.resolve(opened).then(() => questions.settle(requestId, { state: 'cancelled', reason: 'late-admission' }), () => {}).catch(() => {})
        return completed.promise
      }
      active.add(cancel)
      request.signal?.addEventListener('abort', onAbort, { once: true })
      unsubscribe = questions.subscribe?.(record => {
        if (record.id !== opened.id || record.state === 'pending' || record.state === 'settling' || settled) return
        finish(record.state === 'expired' ? 'expired' : 'cancelled', 'board-' + record.state)
      })
      timer = setTimeout(() => finish('expired', 'question-timeout'), timeoutMs); timer.unref?.()
      if (request.signal?.aborted) onAbort()
      else if (!valid()) finish('cancelled', 'request-no-longer-valid')
      return completed.promise
    }
    // Preserve synchronous admission when no provenance capability is installed.
    if (!get(ctx, 'linearSessionOrigin')) return admit(false)
    const provenance = Promise.withResolvers()
    let closed = false, timer
    const cleanup = () => {
      clearTimeout(timer); active.delete(cancel)
      request.signal?.removeEventListener('abort', cancel)
    }
    const cancel = () => {
      if (closed) return
      closed = true; cleanup(); provenance.reject(aborted('provenance lookup cancelled'))
    }
    active.add(cancel)
    request.signal?.addEventListener('abort', cancel, { once: true })
    timer = setTimeout(cancel, timeoutMs); timer.unref?.()
    if (request.signal?.aborted || disposed) cancel()
    if (!closed) isLinearIssueSession(ctx, sessionId).then(linear => {
      if (closed) return
      closed = true; cleanup(); provenance.resolve(linear)
    }, cancel)
    return provenance.promise.then(admit)
  }
  const remove = ctx.on('user-questions/request', listener, { prepend: true })
  return () => {
    if (disposed) return
    disposed = true
    try { remove?.() } catch { logger.warn?.('review: question listener removal failed') }
    for (const cancel of [...active]) cancel()
  }
}
