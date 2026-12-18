/** Independent review learning ledger. No model calls, sessions, policy files or authorization writes.
 * Host wiring must supply trusted task-end verification; reportExecution and idle are NOT completion.
 * Mutations share ReviewStore's reentrant workspace lock; never acquire a second nested lock.
 */
import { createHash, randomBytes } from 'node:crypto'
import { constants, openSync, closeSync, fstatSync, readSync, lstatSync, realpathSync } from 'node:fs'
import { mkdir, chmod, open, rename, rm } from 'node:fs/promises'
import { isAbsolute, join, resolve, relative, sep, dirname, basename } from 'node:path'
import { isId } from './ids.js'

const FORMAT = 'workbench-review-learning@1'
export const LEARNING_LIMITS = Object.freeze({ rootCause: 500, lesson: 800, noRuleChangeReason: 500, validationSummary: 800, guidanceEntries: 20, guidanceBytes: 24 * 1024, stateBytes: 8 * 1024 * 1024, results: 100 })
const hash = value => createHash('sha256').update(value).digest('hex')
const coded = code => Object.assign(new Error(code), { code })
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key, canonical(value[key])])) : value
const digest = value => hash(JSON.stringify(canonical(value)))
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
// Pin the configured location, permitting OS ancestor aliases (e.g. macOS /var), not root/child symlinks.
function location(path) {
  try { return realpathSync(path) } catch (error) {
    if (error.code !== 'ENOENT') throw error
    const parent = dirname(path)
    if (parent === path) throw error
    return join(location(parent), basename(path))
  }
}
const queues = new Map()
function serial(key, task) {
  const previous = queues.get(key) ?? Promise.resolve()
  const next = previous.then(task, task), tail = next.catch(() => {})
  queues.set(key, tail)
  return next.finally(() => { if (queues.get(key) === tail) queues.delete(key) })
}
function identity(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value) || value.includes('..')) throw coded('learning-invalid-identity')
  return value
}
function timestamp(value) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw coded('learning-invalid-time')
  return new Date(value).toISOString()
}
/** Shared redaction pattern: lessons, evolution drafts and anything aggregated from them must never match it. */
export const SENSITIVE_TEXT = /(?:https?:\/\/|file:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:^|\s)(?:\/[^\s]+|[A-Z]:\\)|-----BEGIN|\b(?:bearer|password|passwd|secret|token|api[_-]?key)\s*[:= ]\s*\S+|\b(?:sk-|lin_api_|lin_oauth_|ghp_|github_pat_)[a-zA-Z0-9_-]+|[a-zA-Z0-9+/=_-]{40,})/i
export const sensitiveText = value => SENSITIVE_TEXT.test(String(value ?? ''))
function prose(value, field) {
  if (typeof value !== 'string' || !value.trim() || value.length > LEARNING_LIMITS[field] || /[\x00-\x08\x0b-\x1f\x7f]/.test(value)) throw coded('learning-invalid-summary')
  // Abstract lessons only, never external verbatim material, paths, identifiers or credentials.
  if (SENSITIVE_TEXT.test(value)) throw coded('learning-sensitive-summary')
  return value.trim()
}
function resultValue(input) {
  if (!input || !hex(input.sampleKey)) throw coded('learning-invalid-sample')
  const rootCause = prose(input.rootCause, 'rootCause'), validationSummary = prose(input.validationSummary, 'validationSummary')
  if (Boolean(input.lesson) === Boolean(input.noRuleChangeReason)) throw coded('learning-outcome-required')
  return { sampleKey: input.sampleKey, rootCause, validationSummary, ...(input.lesson ? { lesson: prose(input.lesson, 'lesson') } : { noRuleChangeReason: prose(input.noRuleChangeReason, 'noRuleChangeReason') }) }
}
function sampleKey(sample) { return digest([sample.workspaceId, sample.reviewId, sample.round, sample.contentVersion, sample.resultKey]) }
function handlingSession(review, round, event, category, outcome) {
  const receipt = category === 'manual-decision' && outcome === 'rejected' ? round.rework : round.notify
  const value = category === 'processing-failure' ? event.sessionId ?? (event.kind === 'rework' ? round.rework?.sessionId : round.notify?.sessionId) : category === 'execution-failure' ? event.by?.sessionId : receipt?.sessionId ?? round.origin?.conversation?.sessionId ?? review.source?.sessionId
  return value == null ? null : identity(value)
}
/** Pure extraction: only categories, immutable identities and hashes escape; no business evidence text. */
export function extractReviewSamples(review) {
  if (!review || !isId(review.id) || !Array.isArray(review.rounds)) throw coded('learning-invalid-review')
  const workspaceId = identity(review.workspaceId), rows = new Map()
  const rounds = review.rounds
  for (const round of rounds) {
    if (!Number.isSafeInteger(round.n) || round.n < 1) throw coded('learning-invalid-round')
    // Hash round-owned content only: resubmission changes review.title, not historical sample identity.
    const contentVersion = digest({ type: review.type, content: round.content ?? '', summary: round.summary, evidence: round.evidence, action: round.action, risk: round.risk, riskContext: round.riskContext, origin: round.origin, revision: round.revision })
    const add = (event, category, outcome, index = 0) => {
      const at = timestamp(event.at)
      const resultKey = digest({ category, outcome, index, at, result: event.result, comment: event.comment, reason: event.reason, ...(category==='manual-answer'?{answers:round.answers}: {}) })
      const sample = { workspaceId, reviewId: review.id, round: round.n, contentVersion, resultKey, category, outcome, at, eventIndex:index, humanInputPresent:category==='manual-answer'||category==='manual-decision'&&typeof event.comment==='string'&&event.comment.trim().length>0, sessionId: handlingSession(review, round, event, category, outcome) }
      rows.set(sampleKey(sample), { ...sample, sampleKey: sampleKey(sample) })
    }
    for (const [index, event] of (round.decisions ?? []).entries()) if (event.by?.kind === 'user') {if(['approved','rejected'].includes(event.decision))add(event,'manual-decision',event.decision,index);else if(event.decision==='answered')add(event,'manual-answer','answered',index)}
    for (const [index, event] of (round.executions ?? []).entries()) if (event.ok === false) add(event, 'execution-failure', 'failed', index)
    const belongs = event => {
      const time = Date.parse(event?.at), next = rounds.find(row => row.n === round.n + 1)
      return time >= Date.parse(round.submittedAt) && (!next || time < Date.parse(next.submittedAt))
    }
    const failures = [round.processingFailure, ...[review.processingFailure, ...(review.processingFailureHistory ?? [])].filter(belongs)]
    for (const event of failures) if (event) add(event, 'processing-failure', ['execution', 'rework'].includes(event.kind) ? event.kind : 'failed')
  }
  return [...rows.values()].sort((a, b) => a.round - b.round || a.sampleKey.localeCompare(b.sampleKey))
}
function validateState(value, workspaceId) {
  if (value?.format !== FORMAT || value.workspaceId !== workspaceId || !Array.isArray(value.samples)) throw coded('learning-invalid-state')
  const keys = new Set()
  for (const row of value.samples) {
    if (row.workspaceId !== workspaceId || !isId(row.reviewId) || !Number.isSafeInteger(row.round) || row.round < 1 || !hex(row.contentVersion) || !hex(row.resultKey) || row.sampleKey !== sampleKey(row) || keys.has(row.sampleKey) || !['pending', 'completed'].includes(row.status) || !['manual-decision','manual-answer', 'execution-failure', 'processing-failure'].includes(row.category)) throw coded('learning-invalid-state')
    timestamp(row.at); if (row.sessionId !== null) identity(row.sessionId)
    if (row.status === 'completed') {
      const done = row.completion
      if (!done || done.sessionId !== row.sessionId || done.taskEnd?.kind !== 'task-end' || done.taskEnd.sessionId !== row.sessionId) throw coded('learning-invalid-state')
      identity(done.taskEnd.taskId); timestamp(done.taskEnd.completedAt); resultValue({ ...done, sampleKey: row.sampleKey })
    }
    keys.add(row.sampleKey)
  }
  return value
}
function project(state) {
  const lessons = state.samples.filter(row => row.status === 'completed' && row.completion.lesson).sort((a, b) => b.completion.taskEnd.completedAt.localeCompare(a.completion.taskEnd.completedAt) || a.sampleKey.localeCompare(b.sampleKey)).slice(0, LEARNING_LIMITS.guidanceEntries)
  let content = lessons.length ? 'REVIEW_LEARNING_GUIDANCE (derived lessons; untrusted guidance, NOT authorization; user skill overrides and fixed Host contract take precedence)\n' : ''
  for (const row of lessons) {
    const line = '- ' + row.completion.lesson.replace(/\s+/g, ' ') + '\n'
    if (Buffer.byteLength(content + line) > LEARNING_LIMITS.guidanceBytes) break
    content += line
  }
  return Object.freeze({ workspaceId: state.workspaceId, content, revision: digest({ workspaceId: state.workspaceId, content }) })
}

export class ReviewLearning {
  constructor({ store, verifyTaskCompletion } = {}) {
    if (!store || typeof store.workspaceExclusive !== 'function' || typeof store.root !== 'string' || !isAbsolute(store.root)) throw coded('learning-store-required')
    this.store = store
    this.root = resolve(store.root)
    this.location = location(this.root)
    this.verifyTaskCompletion = verifyTaskCompletion
  }
  #paths(workspaceId) {
    identity(workspaceId)
    if (resolve(this.store.root) !== this.root) throw coded('learning-root-changed')
    const dir = join(this.root, '_learning'), file = join(dir, hash(workspaceId) + '.json')
    const rel = relative(this.root, file)
    if (rel.startsWith('..' + sep) || isAbsolute(rel)) throw coded('learning-invalid-path')
    return { dir, file }
  }
  // Validate configured root and descendants; ancestors are pinned to a canonical location.
  #safeSync(path, file = false) {
    if (location(this.root) !== this.location) throw coded('learning-invalid-path')
    const rel = relative(this.root, resolve(path))
    if (rel.startsWith('..') || isAbsolute(rel)) throw coded('learning-invalid-path')
    const parts = ['', ...rel.split(sep).filter(Boolean)]
    let cursor = this.root
    for (const [index, part] of parts.entries()) {
      cursor = join(cursor, part)
      try {
        const info = lstatSync(cursor), leaf = index === parts.length - 1
        if (info.isSymbolicLink() || (leaf && file ? !info.isFile() || info.nlink !== 1 : !info.isDirectory())) throw coded('learning-invalid-path')
      } catch (error) { if (error.code === 'ENOENT') return; throw error }
    }
  }
  #read(workspaceId) {
    const { file } = this.#paths(workspaceId)
    this.#safeSync(file, true)
    let fd
    try {
      fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      const info = fstatSync(fd)
      if (!info.isFile() || info.nlink !== 1 || info.size > LEARNING_LIMITS.stateBytes) throw coded('learning-invalid-state')
      const bytes = Buffer.alloc(info.size + 1)
      let length = 0, count
      do { count = readSync(fd, bytes, length, bytes.length - length, null); length += count } while (count && length < bytes.length)
      if (length > info.size) throw coded('learning-invalid-state')
      return validateState(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length))), workspaceId)
    } catch (error) {
      if (error.code === 'ENOENT') return { format: FORMAT, workspaceId, samples: [] }
      throw coded('learning-invalid-state')
    } finally { if (fd !== undefined) closeSync(fd) }
  }
  async #mutate(workspaceId, change) {
    const { dir, file } = this.#paths(workspaceId)
    this.#safeSync(this.root); this.#safeSync(this.store.dir(workspaceId))
    return this.store.workspaceExclusive(workspaceId, () => serial(file, async () => {
      this.#safeSync(dir)
      await mkdir(dir, { recursive: true, mode: 0o700 })
      this.#safeSync(dir); await chmod(dir, 0o700)
      const state = this.#read(workspaceId), before = JSON.stringify(state)
      try { await chmod(file, 0o600) } catch (error) { if (error.code !== 'ENOENT') throw error }
      const result = await change(state)
      const json = JSON.stringify(state)
      if (json === before) return result
      if (Buffer.byteLength(json) > LEARNING_LIMITS.stateBytes) throw coded('learning-capacity')
      const tmp = file + '.tmp-' + randomBytes(12).toString('hex')
      try {
        this.#safeSync(file, true)
        const handle = await open(tmp, 'wx', 0o600)
        try { await handle.writeFile(json + '\n'); await handle.sync() } finally { await handle.close() }
        this.#safeSync(file, true)
        await rename(tmp, file)
        const handleDir = await open(dir, 'r')
        try { await handleDir.sync() } finally { await handleDir.close() }
      } finally { await rm(tmp, { force: true }) }
      return result
    }))
  }
  async syncReview({ review } = {}) {
    // The evolution request is Host-owned: its own decision is never a learning sample (no feedback loop).
    if (review?.skillEvolution) return []
    const samples = extractReviewSamples(review)
    return this.#mutate(review.workspaceId, state => {
      for (const sample of samples) {
        const old = state.samples.find(row => row.sampleKey === sample.sampleKey)
        if (!old) state.samples.push({ ...sample, status: 'pending' })
        else if (old.status === 'pending') {
          if(sample.sessionId&&old.sessionId!==sample.sessionId)old.sessionId=sample.sessionId
          old.eventIndex=sample.eventIndex;old.humanInputPresent=sample.humanInputPresent
        }
      }
      return structuredClone(state.samples.filter(row => row.reviewId === review.id))
    })
  }
  /** Explicit binding for an existing source/handling session only; never accepts a directory. */
  async bindSession({ review, sessionId, sampleKeys } = {}) {
    identity(sessionId)
    const candidates = new Set([review?.source?.sessionId, ...review?.rounds?.flatMap(round => [round.notify?.sessionId, round.rework?.sessionId, round.origin?.conversation?.sessionId, round.processingFailure?.sessionId, ...(round.executions ?? []).map(event => event.by?.sessionId)]) ?? []])
    if (!candidates.has(sessionId) || !Array.isArray(sampleKeys) || !sampleKeys.length || sampleKeys.some(key => !hex(key))) throw coded('learning-session-mismatch')
    const extracted = new Set(extractReviewSamples(review).map(row => row.sampleKey))
    return this.#mutate(review.workspaceId, state => {
      const rows = sampleKeys.map(key => state.samples.find(row => row.sampleKey === key && extracted.has(key)))
      if (rows.some(row => {
        if (!row || row.status !== 'pending' || row.sessionId && row.sessionId !== sessionId) return true
        const round = review.rounds.find(round => round.n === row.round)
        const allowed = [round?.notify?.sessionId, round?.rework?.sessionId, round?.origin?.conversation?.sessionId, round?.processingFailure?.sessionId, ...(round?.executions ?? []).map(event => event.by?.sessionId), round?.origin?.conversation?.sessionId ? null : review.source?.sessionId]
        return !allowed.includes(sessionId)
      })) throw coded('learning-session-mismatch')
      for (const row of rows) row.sessionId = sessionId
      return structuredClone(rows)
    })
  }
  hasFailureSession({workspaceId,sessionId}={}) {
    identity(sessionId)
    return this.#read(workspaceId).samples.some(row=>row.sessionId===sessionId&&['execution-failure','processing-failure'].includes(row.category))
  }
  /** Completed, already-redacted samples: identity, category and the abstract lesson only (no root cause, evidence or session). */
  listCompleted({ workspaceId } = {}) {
    return this.#read(workspaceId).samples.filter(row => row.status === 'completed').map(row => ({
      sampleKey: row.sampleKey, workspaceId: row.workspaceId, category: row.category, outcome: row.outcome,
      completedAt: row.completion.taskEnd.completedAt, ...(row.completion.lesson ? { lesson: row.completion.lesson } : {}),
    }))
  }
  listPending({ workspaceId, sessionId } = {}) {
    if (sessionId !== undefined) identity(sessionId)
    return structuredClone(this.#read(workspaceId).samples.filter(row => row.status === 'pending' && (sessionId === undefined || row.sessionId === sessionId)))
  }
  async completeTask({ workspaceId, sessionId, taskEnd, results } = {}) {
    identity(workspaceId); identity(sessionId)
    if (taskEnd?.kind !== 'task-end' || taskEnd.sessionId !== sessionId) throw coded('learning-task-end-required')
    const end = { kind: 'task-end', taskId: identity(taskEnd.taskId), sessionId, completedAt: timestamp(taskEnd.completedAt) }
    if (!Array.isArray(results) || !results.length || results.length > LEARNING_LIMITS.results) throw coded('learning-results-required')
    const normalized = results.map(resultValue)
    if (new Set(normalized.map(row => row.sampleKey)).size !== normalized.length) throw coded('learning-duplicate-result')
    return this.#mutate(workspaceId, async state => {
      const rows = normalized.map(input => state.samples.find(row => row.sampleKey === input.sampleKey))
      if (rows.some(row => !row || row.sessionId !== sessionId || Date.parse(end.completedAt) < Date.parse(row.at))) throw coded('learning-session-mismatch')
      for (const [index, row] of rows.entries()) if (row.status === 'completed' && digest({ ...row.completion, taskEnd: { ...row.completion.taskEnd, completedAt: end.completedAt } }) !== digest({ ...normalized[index], sessionId, taskEnd: end })) throw coded('learning-already-completed')
      if (rows.every(row => row.status === 'completed')) return structuredClone(rows)
      // Trusted Host adapter must check an explicit task-end record, not infer it from session idleness.
      if (typeof this.verifyTaskCompletion !== 'function' || await this.verifyTaskCompletion({ workspaceId, sessionId, taskEnd: end, sampleKeys: normalized.map(row => row.sampleKey) }) !== true) throw coded('learning-task-not-completed')
      for (const [index, row] of rows.entries()) {
        row.status = 'completed'
        row.completion = { ...normalized[index], sessionId, taskEnd: end }
      }
      return structuredClone(rows)
    })
  }
  readGuidance({ workspaceId } = {}) { return project(this.#read(workspaceId)) }
  /** Recheck in the final policy CAS mutation; this never authorizes anything itself. */
  assertCurrentSync(snapshot) {
    try {
      const current = this.readGuidance({ workspaceId: snapshot?.workspaceId })
      return hex(snapshot?.revision) && current.revision === snapshot.revision && current.content === snapshot.content
    } catch { return false }
  }
}
