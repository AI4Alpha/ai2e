/** In-memory question capabilities. Human answers resolve the original call, never a review verdict. */
import { createHash, randomUUID } from 'node:crypto'
import { newId } from './ids.js'
import { conflict, forbidden, invalid, notFound } from './errors.js'

const clone = value => JSON.parse(JSON.stringify(value))
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = value => typeof value === 'string' && value.length <= 4000
const identity = value => text(value) && value.length > 0 && value.trim() === value && value.length <= 4000
const exact = (value, keys) => object(value) && Object.keys(value).every(key => keys.includes(key))
const TERMINAL = new Set(['answered', 'cancelled', 'expired', 'response_unknown'])
const iso = value => new Date(value).toISOString()

/** Admit only the generic blocking question shape understood by this adapter. */
export function validateQuestions(value) {
  if (!Array.isArray(value) || !value.length || value.length > 20 || JSON.stringify(value).length > 65536) throw invalid('问题批次大小无效')
  const ids = new Set()
  return value.map(question => {
    if (!exact(question, ['id', 'question', 'detail', 'header', 'options', 'multiSelect']) || !identity(question.id) || !text(question.question) || !question.question.trim() || ids.has(question.id)) throw invalid('问题格式或标识无效')
    ids.add(question.id)
    for (const key of ['detail', 'header']) if (question[key] !== undefined && !text(question[key])) throw invalid('问题文本无效')
    if (question.multiSelect !== undefined && typeof question.multiSelect !== 'boolean') throw invalid('多选配置无效')
    if (question.options !== undefined) {
      if (!Array.isArray(question.options) || question.options.length > 20) throw invalid('选项格式或数量无效')
      const labels = new Set()
      for (const option of question.options) {
        if (!exact(option, ['label', 'description']) || !identity(option.label) || option.label.length > 200 || labels.has(option.label) || (option.description !== undefined && !text(option.description))) throw invalid('选项格式或标签无效')
        labels.add(option.label)
      }
    }
    return clone(question)
  })
}

/** One item for every original question; option labels remain verbatim wire values. */
export function validateQuestionAnswers(questions, answer) {
  if (!exact(answer, ['answers']) || !Array.isArray(answer.answers) || answer.answers.length !== questions.length || JSON.stringify(answer).length > 65536) throw invalid('请提交完整问题答案')
  const byId = new Map(questions.map(question => [question.id, question]))
  const seen = new Set()
  const answers = answer.answers.map(item => {
    if (!exact(item, ['id', 'selected', 'custom']) || !identity(item.id) || seen.has(item.id) || !byId.has(item.id) || !Array.isArray(item.selected) || !item.selected.every(text) || (item.custom !== undefined && !text(item.custom))) throw invalid('答案格式或问题标识无效')
    seen.add(item.id)
    const question = byId.get(item.id), labels = new Set((question.options ?? []).map(option => option.label))
    if (new Set(item.selected).size !== item.selected.length || item.selected.some(label => !labels.has(label))) throw invalid('答案包含未提供或重复选项')
    if (!question.multiSelect && item.selected.length > 1) throw invalid('单选问题不能选择多个选项')
    return { id: item.id, selected: [...item.selected], ...(item.custom === undefined ? {} : { custom: item.custom }) }
  })
  return { answers }
}

export class NativeQuestionBoard {
  constructor({ clock = Date.now, generateId = newId, hostInstanceId = randomUUID() } = {}) {
    this.clock = clock; this.generateId = generateId; this.hostInstanceId = hostInstanceId
    this.records = new Map(); this.keys = new Map(); this.listeners = new Set(); this.disposed = false
  }
  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  emit(record) { for (const listener of this.listeners) { try { listener(this.project(record)) } catch {} } }
  open(input, { respond, signal } = {}) {
    if (this.disposed) throw conflict('问题桥已停止')
    for (const key of ['requestId', 'workspaceId', 'sessionId']) if (!identity(input?.[key])) throw invalid('缺少问题请求 ' + key)
    if (typeof respond !== 'function') throw invalid('缺少原始问题响应能力')
    if (input.agentId !== undefined && !identity(input.agentId)) throw invalid('问题代理标识无效')
    const questions = validateQuestions(input.questions)
    const expiresAt = input.expiresAt == null ? null : typeof input.expiresAt === 'number' ? input.expiresAt : Date.parse(input.expiresAt)
    if (expiresAt !== null && !Number.isFinite(expiresAt)) throw invalid('问题有效期无效')
    const binding = { hostInstanceId: this.hostInstanceId, requestId: input.requestId, sessionId: input.sessionId, workspaceId: input.workspaceId, agentId: input.agentId ?? null, expiresAt }
    const digest = createHash('sha256').update(JSON.stringify({ binding, questions })).digest('hex')
    const key = JSON.stringify([this.hostInstanceId, input.sessionId, input.requestId])
    if (this.keys.has(key)) {
      const previous = this.records.get(this.keys.get(key))
      if (previous.digest !== digest) throw conflict('同一问题请求的内容已变化')
      return this.project(previous)
    }
    let id; do { id = this.generateId() } while (this.records.has(id))
    const now = iso(this.clock())
    const record = { id, key, binding, digest, questions, state: 'pending', respond, signal, createdAt: now, updatedAt: now, reason: '', answers: null, decisions: [], cleanup: null }
    this.records.set(id, record); this.keys.set(key, id)
    if (signal) {
      const abort = () => this.settle(id, { state: 'cancelled', reason: 'request-aborted' })
      signal.addEventListener('abort', abort, { once: true }); record.cleanup = () => signal.removeEventListener('abort', abort)
      if (signal.aborted) abort()
    }
    this.expire(record); this.emit(record); return this.project(record)
  }
  has(id) { return this.records.has(id) }
  expire(record) { if (!TERMINAL.has(record.state) && record.binding.expiresAt !== null && this.clock() >= record.binding.expiresAt) this.settle(record.id, { state: 'expired', reason: 'request-expired' }) }
  get({ id, reviewId, workspaceId, sessionId } = {}) {
    const record = this.records.get(id ?? reviewId)
    if (!record) throw notFound('问题请求不存在或宿主已重启')
    if ((workspaceId !== undefined && workspaceId !== record.binding.workspaceId) || (sessionId !== undefined && sessionId !== record.binding.sessionId)) throw forbidden('问题不属于该会话或工作区')
    this.expire(record); return this.project(record)
  }
  list({ workspaceId, sessionId } = {}) { return [...this.records.values()].filter(record => (workspaceId === undefined || workspaceId === record.binding.workspaceId) && (sessionId === undefined || sessionId === record.binding.sessionId)).map(record => { this.expire(record); return this.project(record) }) }
  settle(id, { state, reason = '', answers } = {}) {
    const record = this.records.get(id) ?? [...this.records.values()].find(item => item.binding.requestId === id && !TERMINAL.has(item.state))
    if (!record || TERMINAL.has(record.state)) return false
    if (!TERMINAL.has(state)) throw invalid('问题结算状态无效')
    if (state === 'answered') {
      record.answers = validateQuestionAnswers(record.questions, { answers }).answers
      record.decisions.push({ decision: 'answered', by: { kind: 'user' }, at: iso(this.clock()), comment: '', audit: { authority: 'remote-owner' } })
    }
    record.state = state; record.reason = String(reason).slice(0, 500); record.updatedAt = iso(this.clock()); record.respond = null
    record.cleanup?.(); record.cleanup = null; this.emit(record); return true
  }
  async answer(actor, input = {}) {
    if (!(actor?.kind === 'user' && actor.via === 'remote' && actor.principal === 'owner')) throw forbidden('只有已认证 owner 可以回答问题')
    if (!identity(input.workspaceId) || !identity(input.sessionId)) throw forbidden('回答必须绑定工作区与会话')
    const id = input.id ?? input.reviewId
    this.get({ id, workspaceId: input.workspaceId, sessionId: input.sessionId })
    const record = this.records.get(id)
    if (!identity(input.expectedRevision) || input.expectedRevision !== record.digest) throw conflict('问题内容版本已变化', { reason: 'STALE_REVISION' })
    if (record.state !== 'pending' || !record.respond) throw conflict('问题已回答、取消或过期', { reason: record.state })
    const answer = validateQuestionAnswers(record.questions, { answers: input.answers })
    const respond = record.respond
    record.state = 'settling'; record.updatedAt = iso(this.clock()); this.emit(record)
    if (record.state !== 'settling') return this.project(record)
    try {
      const receipt = await respond(clone(answer))
      if (record.state === 'settling') {
        if (receipt?.accepted === true && JSON.stringify(validateQuestionAnswers(record.questions, { answers: receipt.answers })) === JSON.stringify(answer)) this.settle(id, { state: 'answered', answers: answer.answers, reason: 'original-request-receipt' })
        else this.settle(id, { state: 'response_unknown', reason: 'response-not-accepted' })
      }
    } catch { if (record.state === 'settling') this.settle(id, { state: 'response_unknown', reason: 'response-failed' }) }
    return this.project(record)
  }
  dispose() { this.disposed = true; for (const record of this.records.values()) this.settle(record.id, { state: 'cancelled', reason: 'bridge-disposed' }); this.listeners.clear() }
  project(record) {
    const nativeQuestion = { ...record.binding, state: record.state, scopeDigest: record.digest, reason: record.reason }
    const title = record.questions[0].header || record.questions[0].question
    const content = record.questions.map(question => question.question + (question.detail ? '\n\n' + question.detail : '')).join('\n\n')
    const risk = { level: 'low', tags: [], reasons: ['human-answer-required'] }
    const round = { n: 1, content, summary: content, evidence: '', action: null, risk, submittedAt: record.createdAt, submittedBy: { kind: 'native' }, initialReview: null, answers: clone(record.answers), decisions: clone(record.decisions), executions: [], notify: null, rework: null, origin: { kind: 'native', related: [], conversation: { sessionId: record.binding.sessionId, title: null }, workspace: { id: record.binding.workspaceId, title: record.binding.workspaceId } } }
    return clone({ id: record.id, reviewId: record.id, ...record.binding, nativeQuestion, type: 'question', category: 'question', forceHuman: true, title, description: content, content, summary: content, questions: record.questions, answers: record.answers, state: record.state, status: ['pending', 'settling'].includes(record.state) ? 'pending' : record.state === 'answered' ? 'answered' : 'withdrawn', contentRevision: record.digest, risk, reason: record.reason, createdAt: record.createdAt, updatedAt: record.updatedAt, submittedAt: record.createdAt, round: 1, rounds: [round], decidedAt: record.decisions.at(-1)?.at ?? null, initialReview: null, source: { kind: 'native', sessionId: record.binding.sessionId } })
  }
}
