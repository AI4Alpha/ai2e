import { createHash } from 'node:crypto'
import { buildUserMessage } from './session-host.js'
import { isLinearIssueSession } from './session-origin.js'

// Process-only: a reload of this adapter must not repeatedly steer the same samples.
const reminded = new Set()
const MAX_FINGERPRINTS = 4096
const TOOLS = ['review_learning_pending', 'review_learning_complete']
const REMINDER = [
  'Review task-end learning reminder (not proof of task completion).',
  'Inspect the original task and any manual failure handling in THIS session. A stopping turn, an idle agent, or an execution receipt does not establish that the task is truly complete.',
  'Only if that work is actually complete, call review_learning_pending and then review_learning_complete using their registered schemas and actual evidence for the pending samples. Never fabricate task_completed or validation results. If work remains, continue it; do not declare completion merely to satisfy this reminder.',
  'This reminder grants no authority to execute or replay an action, create another session, archive a session, or automatically create/change skill rules. Stay in this same original session.'
].join('\n')

const get = (ctx, key) => typeof ctx?.get === 'function' ? ctx.get(key) : ctx?.[key]

/**
 * The public awaited agent/turn-stopping hook runs AFTER the assistant stream,
 * before the turn boundary; it is not a before-final-token or task-end hook.
 * tools.get(name, agent) is the public scoped registry lookup (DSH CLI rc.3).
 * Unknown capability/lifecycle states fail closed; no restoration or tool execution.
 * Returns an idempotent disposer with a read-only count of successful reminders.
 */
export function attachTaskEndLearning(ctx, { getService, hasLearningTools, logger = console, timeoutMs = 2000 } = {}) {
  if (typeof ctx?.on !== 'function' || typeof getService !== 'function') throw new TypeError('task-end learning requires events and getService')
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw new TypeError('invalid learning hook timeout')
  let disposed = false, count = 0
  const active = new Set(), logged = new Set(), busy = new Set()
  const log = code => {
    if (logged.has(code)) return
    logged.add(code)
    try { logger.warn?.('review: task-end-learning/' + code) } catch {}
  }
  const toolsAvailable = hasLearningTools ?? (agent => {
    const tools = get(ctx, 'tools')
    return typeof tools?.get === 'function' && TOOLS.every(name => !!tools.get(name, agent))
  })
  const listener = async payload => {
    if (disposed) return
    const agent = payload?.agent, session = agent?.session, signal = payload?.signal
    if (!agent || typeof agent.id !== 'string' || !agent.id || typeof session?.id !== 'string' || !session.id || typeof agent.steer !== 'function') { log('agent-unavailable'); return }
    const sessionId = session.id, agentId = agent.id
    if (signal?.aborted) { log('aborted'); return }
    if (busy.has(sessionId)) { log('in-flight'); return }
    let closed = false, timer, cancel
    const onAbort = () => { log('aborted'); cancel() }
    const valid = () => {
      if (closed || disposed) return false
      if (signal?.aborted) { log('aborted'); return false }
      try {
        const agents = get(ctx, 'agents')
        if (typeof agents?.get !== 'function') { log('lookup-unavailable'); return false }
        const current = agents.get(agentId)
        if (!current) { log('agent-closed'); return false }
        if (current !== agent || agent.id !== agentId || agent.session !== session || agent.session.id !== sessionId) { log('agent-changed'); return false }
        return true
      } catch { log('lookup-failed'); return false }
    }
    if (!valid()) return
    busy.add(sessionId)
    const stopped = new Promise(resolve => {
      cancel = () => { closed = true; resolve() }
      active.add(cancel)
      signal?.addEventListener('abort', onAbort, { once: true })
      timer = setTimeout(() => { log('timeout'); cancel() }, timeoutMs)
    })
    const work = async () => {
      if (!valid()) return
      const linear = await isLinearIssueSession(ctx, sessionId)
      if (!valid() || linear) return
      let available
      try { available = await toolsAvailable(agent) } catch { log('tools-unavailable'); return }
      if (!valid()) return
      if (available !== true) { log('tools-unavailable'); return }
      let pending
      try {
        const service = await getService()
        if (!valid()) return
        if (typeof service?.pendingLearningForSession !== 'function') { log('service-unavailable'); return }
        pending = await service.pendingLearningForSession(sessionId)
      } catch { log('read-failed'); return }
      if (!valid()) return
      if (!pending || !Array.isArray(pending.samples)) { log('invalid-pending'); return }
      if (!pending.samples.length) return
      if (typeof pending.workspaceId !== 'string' || !pending.workspaceId || pending.samples.some(row => !row || ['sampleKey', 'reviewId', 'category'].some(key => typeof row[key] !== 'string' || !row[key]))) { log('invalid-pending'); return }
      const samples = [...new Set(pending.samples.map(row => JSON.stringify([row.sampleKey, row.reviewId, row.category])))].sort()
      const key = createHash('sha256').update(JSON.stringify([pending.workspaceId, sessionId, samples])).digest('hex')
      if (reminded.has(key)) return
      if (reminded.size >= MAX_FINGERPRINTS) { log('memo-full'); return }
      // Check scoped availability again after the asynchronous read.
      try { available = await toolsAvailable(agent) } catch { log('tools-unavailable'); return }
      if (!valid()) return
      if (available !== true) { log('tools-unavailable'); return }
      if (reminded.has(key)) return
      // Reserve BEFORE steer, including a rejected/uncertain delivery: never retry
      // an insertion that may already have reached the inbox and cause a loop.
      reminded.add(key)
      try {
        await agent.steer(buildUserMessage(REMINDER))
        count++
      } catch { log('steer-failed') }
    }
    try { await Promise.race([work(), stopped]) }
    catch { log('hook-failed') }
    finally {
      closed = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      active.delete(cancel)
      busy.delete(sessionId)
    }
  }
  const off = ctx.on('agent/turn-stopping', listener)
  const dispose = () => {
    if (disposed) return
    disposed = true
    for (const cancel of active) cancel()
    active.clear()
    if (typeof off === 'function') off()
  }
  Object.defineProperty(dispose, 'count', { get: () => count })
  return dispose
}
