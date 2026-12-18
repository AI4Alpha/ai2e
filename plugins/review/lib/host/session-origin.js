/** Query only the public, process-local Linear provenance service; never infer from titles. */
export async function isLinearIssueSession(ctx, sessionId) {
  if (typeof sessionId !== 'string' || !sessionId.trim()) return false
  try {
    const origin = ctx.get?.('linearSessionOrigin') ?? ctx.linearSessionOrigin
    return typeof origin?.ownsSession === 'function' && await origin.ownsSession(sessionId) === true
  } catch {
    // Missing, unavailable or corrupt provenance preserves ordinary review behavior.
    return false
  }
}

/** Presentation-only startup snapshot; no async calls, disk reads or authorization. */
export function isLinearIssuePromptSession(ctx, sessionId) {
  if (typeof sessionId !== 'string' || !sessionId.trim()) return false
  try {
    const origin = ctx.get?.('linearSessionOrigin') ?? ctx.linearSessionOrigin
    return origin?.promptReady === true && typeof origin.ownsSessionForPrompt === 'function' && origin.ownsSessionForPrompt(sessionId) === true
  } catch { return false }
}

/** Public Agent.session is authoritative; do not confuse a legacy agent id with its session. */
export function toolSessionId(context) {
  const sessionId = context?.agent?.session?.id
  return typeof sessionId === 'string' && sessionId.trim() ? sessionId : undefined
}
