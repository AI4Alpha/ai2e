/** Live native permission requests. Capabilities never enter JSON/storage or AI tools. */
import { createHash, randomUUID } from 'node:crypto'
import { newId } from './ids.js'
import { conflict, forbidden, invalid, notFound } from './errors.js'

const clone = (value) => JSON.parse(JSON.stringify(value))
const nonempty = (v) => typeof v === 'string' && v.trim() && v.length <= 4000
const iso = (n) => new Date(n).toISOString()
const hash = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const TERMINAL = new Set(['approved', 'rejected', 'cancelled', 'expired', 'response_unknown', 'unavailable'])
export class NativePermissionBoard {
  #responseReceipts = new WeakMap()
  consumeResponseReceipt(receipt, { requestId, sessionId, decision, revision } = {}) {
    const binding = receipt && this.#responseReceipts.get(receipt)
    if (!binding) return false
    this.#responseReceipts.delete(receipt)
    const r = this.records.get(binding.id)
    return !this.disposed && r?.state === 'settling' && r.binding.requestId === requestId && r.binding.sessionId === sessionId && binding.decision === decision && binding.revision === revision && r.digest === revision
  }
  constructor({ clock = Date.now, generateId = newId, hostInstanceId = randomUUID() } = {}) {
    this.clock = clock; this.generateId = generateId; this.hostInstanceId = hostInstanceId
    this.records = new Map(); this.keys = new Map(); this.listeners = new Set(); this.disposed = false
  }
  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  emit(record) { for (const fn of this.listeners) { try { fn(this.project(record)) } catch {} } }
  open(input, { respond, signal } = {}) {
    if (this.disposed) throw conflict('权限桥已停止')
    for (const field of ['requestId', 'sessionId', 'workspaceId']) if (!nonempty(input?.[field])) throw invalid('缺少权限申请 ' + field)
    if (typeof respond !== 'function') throw invalid('缺少原生响应能力')
    const key = JSON.stringify([this.hostInstanceId, input.sessionId, input.requestId])
    const binding = clone({ hostInstanceId: this.hostInstanceId, requestId: input.requestId, sessionId: input.sessionId, workspaceId: input.workspaceId, agentId: input.agentId ?? null, toolName: input.toolName ?? null, callId: input.callId ?? null, requestedMode: input.requestedMode ?? null, scope: input.scope ?? null, expiresAt: input.expiresAt ?? null })
    const displayed = { title: nonempty(input.title) ? input.title.slice(0, 120) : '原生权限申请', description: nonempty(input.description) ? input.description : '仅授权当前挂起操作，不重放命令或修改永久权限。', ...(nonempty(input.command) ? { command: input.command.slice(0, 4000) } : {}), ...(input.arguments && typeof input.arguments === 'object' ? { arguments: clone(input.arguments) } : {}) }
    const digest = hash({ ...binding, ...displayed })
    if (this.keys.has(key)) {
      const old = this.records.get(this.keys.get(key))
      if (old.digest !== digest) throw conflict('同一原生申请的权限范围已变化')
      return this.project(old)
    }
    const expiresAt = input.expiresAt == null ? null : typeof input.expiresAt === 'number' ? input.expiresAt : Date.parse(input.expiresAt)
    if (expiresAt !== null && !Number.isFinite(expiresAt)) throw invalid('权限申请有效期无效')
    let id; do { id = this.generateId() } while (this.records.has(id))
    const now = this.clock()
    const record = { id, key, binding, digest, state: 'pending', respond, signal, delegatedBy: nonempty(input.delegatedBy) ? String(input.delegatedBy).slice(0, 40) : null, ...displayed, createdAt: iso(now), updatedAt: iso(now), expiresAt, reason: '', decisions: [], cleanup: null }
    this.records.set(id, record); this.keys.set(key, id)
    if (signal) {
      const abort = () => this.settle(id, { state: 'cancelled', reason: 'native-aborted' })
      signal.addEventListener('abort', abort, { once: true }); record.cleanup = () => signal.removeEventListener('abort', abort)
      if (signal.aborted) abort()
    }
    this.expire(record); this.emit(record); return this.project(record)
  }
  expire(record) { if (!TERMINAL.has(record.state) && record.expiresAt !== null && this.clock() >= record.expiresAt) this.settle(record.id, { state: 'expired', reason: 'native-expired' }) }
  has(id) { return this.records.has(id) }
  get({ id, reviewId, workspaceId, sessionId } = {}) {
    const r = this.records.get(id ?? reviewId)
    if (!r) throw notFound('权限申请不存在或宿主已重启')
    if ((workspaceId !== undefined && workspaceId !== r.binding.workspaceId) || (sessionId !== undefined && sessionId !== r.binding.sessionId)) throw forbidden('权限申请不属于该会话或工作区')
    this.expire(r); return this.project(r)
  }
  list({ sessionId, workspaceId } = {}) { return [...this.records.values()].filter(r => (!sessionId || r.binding.sessionId === sessionId) && (!workspaceId || r.binding.workspaceId === workspaceId)).map(r => { this.expire(r); return this.project(r) }) }
  settle(id, { state, reason = '' } = {}) {
    const r = this.records.get(id) ?? [...this.records.values()].find(item => item.binding.requestId === id && !TERMINAL.has(item.state))
    if (!r || TERMINAL.has(r.state)) return false
    if (!TERMINAL.has(state)) throw invalid('原生权限结算状态无效')
    if (state === 'approved' || state === 'rejected') r.decisions.push({ decision: state, by: { kind: 'user' }, comment: reason === 'native' ? '' : r.lastAttempt?.comment ?? '', at: iso(this.clock()), audit: reason === 'native' ? { authority: 'native' } : r.lastAttempt?.audit ?? { authority: 'native' } })
    r.state = state; r.reason = String(reason).slice(0, 500); r.updatedAt = iso(this.clock()); r.respond = null; r.cleanup?.(); r.cleanup = null
    this.emit(r); return true
  }
  async decide(actor, input) {
    if (!(actor?.kind === 'user' && actor.via === 'remote' && actor.principal === 'owner')) throw forbidden('只有已认证 owner 可以决定权限申请')
    return this.resolve(input, { authority: 'remote-owner' })
  }
  async respond(input) {
    const e = input?.evidence
    if (!e || e.authority !== 'linear-owner' || !['issueId', 'commentId', 'authorId', 'assigneeId', 'verifiedAt', 'sessionId'].every(k => nonempty(e[k])) || e.authorId !== e.assigneeId || e.sessionId !== input.sessionId) throw forbidden('缺少最新 Linear 负责人验证证据')
    const at = Date.parse(e.verifiedAt), age = this.clock() - at
    if (!Number.isFinite(at) || age < -5000 || age > 60000) throw forbidden('Linear 身份验证证据已过期')
    if (!nonempty(input.sessionId) || e.requestId !== input.id || e.expectedRevision !== input.expectedRevision || e.decision !== input.decision) throw forbidden('Linear 证据未绑定当前权限申请及决定')
    return this.resolve(input, { authority: e.authority, issueId: e.issueId, commentId: e.commentId, authorId: e.authorId })
  }
  async resolve(input, audit) {
    const id = input.id ?? input.reviewId
    this.get({ id, workspaceId: input.workspaceId, sessionId: input.sessionId })
    const r = this.records.get(id)
    if (!nonempty(input.expectedRevision) || input.expectedRevision !== r.digest) throw conflict('权限申请版本已变化', { reason: 'STALE_REVISION' })
    if (!['approved', 'rejected'].includes(input.decision)) throw invalid('权限决定必须是 approved 或 rejected')
    if (r.state !== 'pending' || !r.respond) throw conflict('权限申请已处理、取消或过期', { reason: r.state })
    const responder = r.respond; r.state = 'settling'; r.updatedAt = iso(this.clock()); this.emit(r)
    r.lastAttempt = { decision: input.decision, comment: typeof input.comment === 'string' ? input.comment.slice(0,4000) : '', at: iso(this.clock()), audit }
    try {
      const authorization = Object.freeze({})
      this.#responseReceipts.set(authorization, { id, decision: input.decision, revision: r.digest })
      let receipt
      try { receipt = await responder({ decision: input.decision, authorization, revision: r.digest }) }
      finally { this.#responseReceipts.delete(authorization) }
      if (r.state === 'settling') {
        if (receipt?.accepted === true && receipt.decision === input.decision) this.settle(id, { state: receipt.decision, reason: 'native-receipt' })
        else if (TERMINAL.has(receipt?.state)) this.settle(id, { state: receipt.state, reason: receipt.reason ?? 'native-settled' })
        else this.settle(id, { state: 'response_unknown', reason: 'native-receipt-unknown' })
      }
    } catch { if (r.state === 'settling') this.settle(id, { state: 'response_unknown', reason: 'native-response-failed' }) }
    return this.project(r)
  }
  dispose() { this.disposed = true; for (const r of this.records.values()) this.settle(r.id, { state: 'cancelled', reason: 'bridge-disposed' }); this.listeners.clear() }
  project(r) {
    const status = r.state === 'pending' ? 'pending' : r.state === 'approved' ? 'approved' : r.state === 'rejected' ? 'rejected' : 'withdrawn'
    const nativePermission = { ...r.binding, ...(r.command ? { command: r.command } : {}), ...(r.arguments ? { arguments: r.arguments } : {}), hostInstanceId: this.hostInstanceId, state: r.state, scopeDigest: r.digest, expiresAt: r.expiresAt === null ? null : iso(r.expiresAt), reason: r.reason }
    const evidence = '请求范围摘要：' + r.digest + '\n有效期：' + (nativePermission.expiresAt ?? '由宿主取消信号控制')
    const content = r.description + '\n\n原生状态：' + r.state + (r.reason ? '（' + r.reason + '）' : '')
    const risk = { level: 'high', tags: ['permission'], reasons: ['native-permission-request'] }
    const round = { n: 1, content, summary: r.description, evidence, action: { description: '仅响应当前挂起权限请求；不重放操作、不新开对话。', params: { requestedMode: r.binding.requestedMode, scopeDigest: r.digest } }, risk, submittedAt: r.createdAt, submittedBy: { kind: 'native' }, initialReview: null, decisions: clone(r.decisions), executions: [], notify: null, rework: null, origin: { kind: 'native', reason: r.description, related: [], conversation: { sessionId: r.binding.sessionId, title: null }, workspace: { id: r.binding.workspaceId, title: r.binding.workspaceId } } }
    return clone({ id: r.id, reviewId: r.id, sessionId: r.binding.sessionId, workspaceId: r.binding.workspaceId, type: 'permission', title: r.title, description: r.description, requestedMode: r.binding.requestedMode, reason: r.reason, status, state: r.state, nativePermission, contentRevision: r.digest, round: 1, risk, source: { kind: 'native', sessionId: r.binding.sessionId }, ...(r.delegatedBy ? { delegatedBy: r.delegatedBy } : {}), createdAt: r.createdAt, updatedAt: r.updatedAt, submittedAt: r.createdAt, decidedAt: r.decisions.at(-1)?.at ?? null, initialReview: null, summary: r.description, content, rounds: [round] })
  }
}
