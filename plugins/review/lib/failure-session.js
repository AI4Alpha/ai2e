// Mark one explicitly identified current failure handler. Never infer identity from
// titles, enumerate historical sources, archive sessions, or wake an Agent.
export const EXECUTION_FAILED_PREFIX = '【执行失败】'

const sessionIdOf = value => typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value) ? value : null

export function failureSessionOf(review) {
  if (review?.status !== 'execution_failed') return null
  const round = Array.isArray(review.rounds) ? review.rounds.at(-1) : null
  const failure = review.processingFailure ?? round?.processingFailure
  const selected = (value, selectedBy) => {
    const sessionId = sessionIdOf(value)
    return sessionId ? { sessionId, selectedBy } : null
  }
  // A newer reported attempt supersedes a stale watchdog identity, but not its audit history.
  const lastAttempt = Array.isArray(round?.executions) ? round.executions.at(-1) : null
  const newerReport = Number.isFinite(Date.parse(lastAttempt?.at)) && Number.isFinite(Date.parse(failure?.at)) && Date.parse(lastAttempt.at) >= Date.parse(failure.at)
  const explicit = selected(failure?.sessionId, 'processing-failure')
  if (explicit && !newerReport) return explicit
  // Only the latest attempt is current; a successful/unknown last attempt must
  // not make an older failure or an earlier round authoritative again.
  const attempt = Array.isArray(round?.executions) ? round.executions.at(-1) : null
  if (attempt?.ok === false) {
    const actor = selected(attempt.by?.sessionId ?? attempt.actor?.sessionId, 'execution-actor')
    if (actor) return actor
  }
  const decision = Array.isArray(round?.decisions) ? round.decisions.at(-1)?.decision : null
  const kind = failure?.kind ?? (decision === 'approved' ? 'execution' : decision === 'rejected' ? 'rework' : null)
  if (kind === 'execution') return selected(round?.notify?.sessionId, 'notify')
  if (kind === 'rework') return selected(round?.rework?.sessionId, 'rework')
  return null
}

const OUTCOMES = {
  marked: ['title-prefixed'],
  unchanged: ['already-prefixed'],
  skipped: ['invalid-session-id', 'session-missing', 'title-unavailable', 'title-changed'],
  unsupported: ['title-api-unavailable'],
  failed: ['title-read-failed', 'rename-failed']
}

/** Bounded audit only: no title, review text, host payload or exception escapes. */
export async function markFailureSession(review, { host, verify, isPluginCreated } = {}) {
  if (review?.status !== 'execution_failed') return { status: 'skipped', reason: 'not-execution-failed' }
  const target = failureSessionOf(review)
  if (!target) return { status: 'skipped', reason: 'failure-session-unknown' }
  // A failure actor/borrowed source is a business link, never ownership evidence.
  const createdReceipt=review.rounds?.some(round=>[round?.notify,round?.rework,...(round?.notifyHistory??[]),...(round?.reworkHistory??[])].some(receipt=>receipt?.sessionId===target.sessionId&&receipt.created===true))
  let owned=createdReceipt===true
  if(!owned&&typeof isPluginCreated==='function'){try{owned=await isPluginCreated(target.sessionId)===true}catch{owned=false}}
  if(!owned)return {...target,status:'skipped',reason:'failure-session-not-plugin-created'}
  if (typeof host?.markExecutionFailed !== 'function') return { ...target, status: 'unsupported', reason: 'failure-title-api-unavailable' }
  try {
    if (verify && await verify() !== true) return { ...target, status: 'skipped', reason: 'review-changed' }
    const result = await host.markExecutionFailed(target.sessionId)
    if (Object.hasOwn(OUTCOMES, result?.status) && OUTCOMES[result.status].includes(result.reason)) {
      return { ...target, status: result.status, reason: result.reason }
    }
    return { ...target, status: 'failed', reason: 'invalid-host-result' }
  } catch {
    return { ...target, status: 'failed', reason: 'failure-title-mark-failed' }
  }
}
