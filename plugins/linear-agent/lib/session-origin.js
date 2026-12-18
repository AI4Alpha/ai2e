// Async ledger reads are authoritative; the synchronous snapshot is presentation-only.
import { PROMPT_ORIGIN_MAX_RECORDS } from './session-archive.js'
export const SERVICE_NAME = 'linearSessionOrigin'

export function createSessionOrigin(ledger) {
  let active = true, ready = false, generation = 0, overflow = false
  const created = new Set()
  let snapshot = new Set()
  const invalidate = () => { overflow = true; ready = false; snapshot.clear(); created.clear() }
  const unsubscribe = ledger.subscribeCreated?.(id => {
    if (!active || overflow) return
    const target = ready ? snapshot : created
    target.add(id)
    if (target.size > PROMPT_ORIGIN_MAX_RECORDS) invalidate()
  })
  const epoch = generation
  const initialized = Promise.resolve().then(() => ledger.promptOrigins()).then(ids => {
    if (!active || overflow || generation !== epoch) return
    snapshot = new Set([...ids, ...created])
    created.clear()
    if (snapshot.size > PROMPT_ORIGIN_MAX_RECORDS) { invalidate(); return }
    ready = true
  }).catch(() => {})
  const service = Object.freeze({
    async ownsSession(sessionId) {
      if (!active) return false
      try { return await ledger.ownsSession(sessionId) === true && active }
      catch { return false }
    },
    // Never use these presentation hints to authorize tools or permissions.
    get promptReady() { return active && ready },
    ownsSessionForPrompt(sessionId) { return active && ready && snapshot.has(sessionId) },
  })
  return { service, initialized, dispose() { active = false; ready = false; generation++; snapshot.clear(); created.clear(); unsubscribe?.() } }
}
