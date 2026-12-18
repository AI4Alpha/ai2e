import { isLinearIssueSession } from './session-origin.js'
import { toolCallOf } from './native-permission-host.js'
const STATES = { 'allowed-once': 'approved', rejected: 'rejected', cancelled: 'cancelled', unavailable: 'unavailable' }
/** Trusted Host adapter. Board mints opaque authorizations only after existing owner checks. */
export function createExternalPermissionAnswerer(ctx, { permissions, timeoutMs = 900000, clock = Date.now } = {}) {
  const live = new WeakMap()
  const scopeOf = session => { try { const registry = ctx.get?.('workspaceRegistry') ?? ctx.workspaceRegistry; const owners = registry?.list?.().filter(w => Array.isArray(w.sessionIds) && w.sessionIds.map(String).includes(session.id)); return owners ? owners.length === 1 && typeof owners[0].id === 'string' && owners[0].id.length > 0 && (session.header?.workspaceId === undefined || owners[0].id === session.header.workspaceId) ? owners[0].id : null : session.header?.workspaceId ?? null } catch { return null } }
  const valid = req => { try { return ctx.agents.get(req.agent.id) === req.agent && req.agent.session && !req.signal?.aborted && ctx.approval.effectivePolicy(req.agent.session) === 'ask' } catch { return false } }
  return {
    async matches(req) {
      if (!valid(req) || typeof permissions?.consumeResponseReceipt !== 'function') return false
      const session = req.agent.session
      const owned = await isLinearIssueSession(ctx, session.id)
      return owned && valid(req) && req.agent.session === session && scopeOf(session) !== null
    },
    async open(req, cap) {
      const session = req.agent.session, lifetime = new AbortController()
      const workspaceId = scopeOf(session)
      if (!workspaceId || !valid(req)) { cap.invalidate(); return }
      const record = { cap, session, workspaceId, revision: null, active: true }
      live.set(req, record)
      const finish = terminal => {
        record.active = false
        try { permissions.settle(cap.askedID, { state: terminal.reason === 'expired' ? 'expired' : STATES[terminal.outcome] ?? 'unavailable', reason: terminal.reason ?? 'native' }) } catch { /* projection is not the audit commit */ } finally { lifetime.abort() }
      }
      const terminal = cap.closed.then(value => { finish(value); return value }, () => { const value = {outcome:'unavailable'}; finish(value); return value })
      await Promise.resolve()
      if (!record.active || !valid(req) || scopeOf(session) !== workspaceId) return
      const call = toolCallOf(session, req.callId)
      const opening = Promise.resolve(permissions.open({requestId:cap.askedID,sessionId:session.id,workspaceId,agentId:req.agent.id,toolName:req.toolName,title:req.toolName,description:req.reason ?? '',callId:req.callId,scope:'once',expiresAt:clock()+timeoutMs,delegatedBy:'linear-agent',...(call?.command?{command:call.command}:{}),...(call?.arguments?{arguments:call.arguments}:{})}, {
        signal: lifetime.signal,
        respond: ({decision,authorization,revision}) => {
          record.revision = revision
          if (!record.active || !valid(req) || req.agent.session !== session || scopeOf(session) !== workspaceId) return {accepted:false,reason:'invalidated'}
          const outcome = decision === 'approved' ? 'allowed-once' : 'rejected'
          const receipt = cap.settle({outcome,evidence:{authorization,revision,decision}})
          return receipt.accepted && receipt.outcome === outcome ? {accepted:true,decision} : {accepted:false,reason:receipt.reason}
        },
      }))
      opening.then(() => { if (!record.active) terminal.then(finish) }, () => { cap.invalidate() })
      return await Promise.race([opening, terminal.then(() => undefined)])
    },
    verify(input, req) {
      const r = live.get(req), e = input.evidence
      return !!r?.active && valid(req) && req.agent.session === r.session && scopeOf(r.session) === r.workspaceId && e?.decision === (input.outcome === 'allowed-once' ? 'approved' : 'rejected') && permissions.consumeResponseReceipt(e.authorization,{requestId:r.cap.askedID,sessionId:r.session.id,decision:e.decision,revision:e.revision}) === true
    },
  }
}
/** No event listener is attached: the native Host remains an independent answerer. */
export function attachExternalPermissions(ctx, options) {
  const approval = ctx.approval
  if (approval?.dualChannelPresentationReady !== true || typeof approval.registerExternalAnswerer !== 'function') return null
  return approval.registerExternalAnswerer(createExternalPermissionAnswerer(ctx, options))
}
