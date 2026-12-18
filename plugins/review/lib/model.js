/**
 * 审核单模型（纯函数，无 I/O）：校验与规范化、风险分级、状态机。
 *
 * 审核单是一份 JSON：id（16 位随机小写字符）、类型、来源对话、状态、多轮 rounds。每一轮记录提交内容、待执行动作、
 * 风险、初审意见、用户决定与执行结果；驳回后重新提交追加新一轮，不另建审核单。
 * 状态：pending（待审）→ approved（人工通过）/ ai_approved（AI 通过）/ rejected（驳回）/ withdrawn（系统撤销）；两种通过 → executed / execution_failed（可重试）；
 * rejected → 重新提交后回到 pending；withdrawn 是终态。来源（source.kind）只有两种：ai（AI 用 review_submit 提交）与 scan（定时扫描发现对象后创建）。
 * 面板用户的通过保持 approved；Host 有效系统授权的通过记为 ai_approved，决定事件仍为 approved。AI 初审只写入意见；系统撤销不是驳回，也不触发返工。
 */
import { createHash } from 'node:crypto'
import { RISK_LEVELS, normalizeRiskLevel, classifyHostRisk, evaluateRiskPolicy, maxRisk, reviewRisk, assessmentReason, actionAuthorizationAllowed, evaluateReviewAssignment } from './risk-policy.js'
import { conflict, forbidden, invalid } from './errors.js'

export const FORMAT = 'workbench-review@1'
/** sync（分支同步）只由定时扫描创建：本地分支与上游的同步状态（落后、分叉、未发布、上游已删除）。 */
export const TYPES = Object.freeze(['commit', 'push', 'sync', 'pr_merge', 'issue_mark', 'task_mark', 'confirmation', 'other'])
export const STATUSES = Object.freeze(['pending', 'approved', 'ai_approved', 'rejected', 'executed', 'execution_failed', 'withdrawn'])
/** Both approval states await execution; historical system + approved records remain unchanged. */
export const isApprovedStatus = status => status === 'approved' || status === 'ai_approved'
export const RISK_TAGS = Object.freeze(['trade', 'production', 'destructive'])
export const INITIAL_VERDICTS = Object.freeze(['pass', 'concern', 'unknown'])
export const RELATED_KINDS = Object.freeze(['commit', 'branch', 'pr', 'issue'])
export const LIMITS = Object.freeze({
  title: 120, summary: 4000, evidence: 20000, comment: 4000, result: 4000,
  description: 1000, argvItems: 64, argvItem: 2000, cwd: 1000, params: 4000, initialComment: 2000,
  content: 4000, reason: 500, related: 10, relatedLabel: 200, relatedUrl: 500, conversationTitle: 200,
})
/** AI 提交时 content / reason 的最短长度：挡掉「请审核」这类没有信息量的写法。 */
export const MIN_CONTENT = 6
export const MIN_REASON = 4
/** 初审开始后超过这个时间仍没有结果，按失败显示（进程重启会丢掉在途的初审）。 */
export const INITIAL_REVIEW_TIMEOUT_MS = 10 * 60 * 1000

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function text(value, label, { max, required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw invalid(label + ' 不能为空')
    return ''
  }
  if (typeof value !== 'string') throw invalid(label + ' 必须是字符串')
  const out = value.trim()
  if (required && out === '') throw invalid(label + ' 不能为空')
  if (out.length > max) throw invalid(label + ' 过长（最多 ' + max + ' 个字符）')
  if (out.includes('\0')) throw invalid(label + ' 含有非法字符')
  return out
}

function jsonValue(value, label, depth = 0) {
  if (depth > 6) throw invalid(label + ' 嵌套过深')
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw invalid(label + ' 含有非有限数字')
    return value
  }
  if (Array.isArray(value)) return value.map((item) => jsonValue(item, label, depth + 1))
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonValue(item, label, depth + 1)]))
  throw invalid(label + ' 必须是 JSON 值')
}

/** 待执行动作的结构化描述：说明 + 可选的参数数组（不经 shell）+ 可选工作目录与参数对象。 */
export function normalizeAction(action, { required }) {
  if (action === undefined || action === null) {
    if (required) throw invalid('action 不能为空：写明审核通过后要执行的动作')
    return null
  }
  if (!isPlainObject(action)) throw invalid('action 必须是对象')
  const out = { description: text(action.description, 'action.description', { max: LIMITS.description, required: true }) }
  if (action.argv !== undefined && action.argv !== null) {
    if (!Array.isArray(action.argv) || action.argv.length === 0 || action.argv.length > LIMITS.argvItems) throw invalid('action.argv 必须是 1–' + LIMITS.argvItems + ' 项的字符串数组')
    out.argv = action.argv.map((item, index) => {
      if (typeof item !== 'string' || item === '' || item.length > LIMITS.argvItem || item.includes('\0')) throw invalid('action.argv[' + index + '] 必须是 1–' + LIMITS.argvItem + ' 个字符的字符串')
      return item
    })
  }
  const cwd = text(action.cwd, 'action.cwd', { max: LIMITS.cwd })
  if (cwd) out.cwd = cwd
  if (action.params !== undefined && action.params !== null) {
    if (!isPlainObject(action.params)) throw invalid('action.params 必须是对象')
    const params = jsonValue(action.params, 'action.params')
    if (Buffer.byteLength(JSON.stringify(params), 'utf8') > LIMITS.params) throw invalid('action.params 过大（最多 ' + LIMITS.params + ' 字节）')
    if (Object.keys(params).length > 0) out.params = params
  }
  return out
}

/** 相关对象链接：commit / branch / pr / issue，标签必填，链接只收 http(s)。 */
export function normalizeRelated(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > LIMITS.related) throw invalid('related 必须是至多 ' + LIMITS.related + ' 项的数组')
  return value.map((item, index) => {
    if (!isPlainObject(item) || !RELATED_KINDS.includes(item.kind)) throw invalid('related[' + index + '].kind 必须是 ' + RELATED_KINDS.join(' / '))
    const label = text(item.label, 'related[' + index + '].label', { max: LIMITS.relatedLabel, required: true })
    const url = text(item.url, 'related[' + index + '].url', { max: LIMITS.relatedUrl })
    if (url && !/^https?:\/\/\S+$/i.test(url)) throw invalid('related[' + index + '].url 只能是 http(s) 链接')
    return { kind: item.kind, label, ...(url ? { url } : {}) }
  })
}

/**
 * 来源（origin）：插件根据调用上下文生成，AI 只提供 reason 与 related。conversation（sessionId 来自调用身份，title 读不到为 null）与
 * workspace 由插件填写，AI 无法伪造；at 是提交或扫描的时间。
 */
export function buildOrigin({ kind, reason, related = [], conversation, workspace, now }) {
  return {
    kind: kind === 'scan' ? 'scan' : 'ai',
    reason: text(reason, 'reason', { max: LIMITS.reason }),
    ...(conversation && conversation.sessionId ? { conversation: { sessionId: String(conversation.sessionId), title: typeof conversation.title === 'string' && conversation.title.trim() ? conversation.title.trim().slice(0, LIMITS.conversationTitle) : null } } : {}),
    workspace: { id: String(workspace.id), title: String(workspace.title ?? workspace.id) },
    ...(related.length > 0 ? { related } : {}),
    at: iso(now),
  }
}

/**
 * @param {object} input
 * @param {{requireOrigin?: boolean}} [options] requireOrigin（AI 提交）：content（审核内容）与 reason（为什么需要审核）必填且要有信息量。
 * @returns {{type, title, summary, evidence, action, riskTags, content, reason, related}}
 */
export function normalizeSubmission(input, { requireOrigin = false } = {}) {
  if (!isPlainObject(input)) throw invalid('提交内容必须是对象')
  if (!TYPES.includes(input.type)) throw invalid('type 必须是 ' + TYPES.join(' / '))
  const riskTags = input.riskTags === undefined || input.riskTags === null ? [] : input.riskTags
  if (!Array.isArray(riskTags) || riskTags.some((tag) => !RISK_TAGS.includes(tag))) throw invalid('risk_tags 只能取 ' + RISK_TAGS.join(' / '))
  return {
    type: input.type,
    title: text(input.title, 'title', { max: LIMITS.title, required: true }),
    summary: text(input.summary, 'summary', { max: LIMITS.summary, required: true }),
    evidence: text(input.evidence, 'evidence', { max: LIMITS.evidence }),
    action: normalizeAction(input.action, { required: input.type !== 'confirmation' }),
    riskTags: [...new Set(riskTags)],
    ...(input.riskLevel === undefined ? {} : {riskLevel: RISK_LEVELS.includes(input.riskLevel) ? input.riskLevel : (()=>{throw invalid('riskLevel 必须是四级风险值')})()}),
    ...originFields(input, requireOrigin),
  }
}

function originFields(input, requireOrigin) {
  const content = text(input.content, 'content（审核内容）', { max: LIMITS.content })
  const reason = text(input.reason, 'reason（为什么需要审核）', { max: LIMITS.reason })
  if (requireOrigin) {
    if (content.length < MIN_CONTENT) throw invalid('content（审核内容）不能为空且要具体可核对：写明要审核的对象与范围，例如「develop 上 3 个未推送提交：abc1234 修复登录…」「PR #12 的合并」，不要只写「请审核」')
    if (reason.length < MIN_REASON) throw invalid('reason（为什么需要审核）不能为空：用一句话说明为什么这个动作需要用户确认')
  }
  return { content, reason, related: normalizeRelated(input.related) }
}

// ---- 风险分级 ----------------------------------------------------------------------------------------------------------

// 只认整个参数（或 --flag=值）就是 prod / production，避免提交说明里出现这个词就被当成生产部署。
const PROD_RE = /^(--?[\w-]+=)?(prod|production)$/i
const TRADE_RE = /^(trade|trading|place[-_]?order|submit[-_]?order|cancel[-_]?order|live[-_]?trad(e|ing))$/i
const SQL_DROP_RE = /\b(drop|truncate)\s+(table|database|schema)\b/i
const SQL_DELETE_RE = /\bdelete\s+from\b/i
const base = (program) => String(program).split('/').pop().toLowerCase()
const flagged = (args, ...names) => args.some((arg) => names.includes(arg))

function gitSubcommand(args) {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    if (arg === '-C' || arg === '-c' || arg === '--git-dir' || arg === '--work-tree') { i += 1; continue }
    if (arg.startsWith('-')) continue
    return { name: arg, rest: args.slice(i + 1) }
  }
  return { name: '', rest: [] }
}

function destructiveReasons(argv) {
  const reasons = []
  const program = base(argv[0])
  const args = argv.slice(1)
  if (program === 'rm' && args.some((arg) => /^-[a-zA-Z]*[rRf][a-zA-Z]*$/.test(arg) || arg === '--recursive' || arg === '--force')) reasons.push('rm-recursive-or-force')
  if (program === 'git') {
    const { name, rest } = gitSubcommand(args)
    if (name === 'push' && (flagged(rest, '--force', '-f', '--force-with-lease', '--delete', '-d', '--mirror') || rest.some((arg) => /^[:+]/.test(arg) || /^--force-with-lease=/.test(arg)))) reasons.push('git-push-force-or-delete')
    if (name === 'reset' && flagged(rest, '--hard')) reasons.push('git-reset-hard')
    if (name === 'clean' && rest.some((arg) => /^-[a-zA-Z]*f/.test(arg) || arg === '--force')) reasons.push('git-clean-force')
    if (name === 'branch' && flagged(rest, '-D', '--delete')) reasons.push('git-branch-delete')
    if (name === 'filter-branch' || name === 'filter-repo') reasons.push('git-rewrite-history')
  }
  if (program === 'kubectl' && args[0] === 'delete') reasons.push('kubectl-delete')
  if (program === 'terraform' && args[0] === 'destroy') reasons.push('terraform-destroy')
  if (program === 'shred' || program.startsWith('mkfs') || (program === 'dd' && args.some((arg) => arg.startsWith('of=')))) reasons.push('disk-overwrite')
  if (argv.some((arg) => SQL_DROP_RE.test(arg) || SQL_DELETE_RE.test(arg))) reasons.push('sql-destructive')
  return reasons
}

function* paramStrings(value, depth = 0) {
  if (depth > 4) return
  if (typeof value === 'string') yield value
  else if (Array.isArray(value)) for (const item of value) yield* paramStrings(item, depth + 1)
  else if (isPlainObject(value)) for (const item of Object.values(value)) yield* paramStrings(item, depth + 1)
}

/**
 * 风险等级：AI 声明的标签与按动作参数数组/参数对象识别出的标签取并集；任何标签即高风险。
 * 识别只会增加标签，AI 不能用声明压低风险。高风险审核单必须由用户通过，AI 初审没有通过权。
 * @returns {{level: 'high' | 'normal', tags: string[], reasons: string[]}}
 */
export function classifyRisk({ type, action, riskTags = [], riskLevel, riskContext }) {
  const tags = new Set(riskTags)
  const reasons = riskTags.map((tag) => 'declared:' + tag)
  const argv = action && Array.isArray(action.argv) ? action.argv : []
  if (argv.length > 0) {
    const destructive = destructiveReasons(argv)
    if (destructive.length > 0) { tags.add('destructive'); reasons.push(...destructive) }
    const program = base(argv[0])
    if (argv.slice(1).some((arg) => arg === 'deploy' || PROD_RE.test(arg)) || (program === 'terraform' && argv[1] === 'apply')) { tags.add('production'); reasons.push('production-argv') }
    if (argv.some((arg) => TRADE_RE.test(arg))) { tags.add('trade'); reasons.push('trade-argv') }
  }
  if (action && action.params) {
    const strings = [...paramStrings(action.params)]
    if (strings.some((value) => PROD_RE.test(value))) { tags.add('production'); reasons.push('production-params') }
    if (strings.some((value) => TRADE_RE.test(value))) { tags.add('trade'); reasons.push('trade-params') }
  }
  const risk=classifyHostRisk({type,action,riskTags:[...tags],riskLevel,riskContext})
  return {...risk,reasons:[...new Set([...risk.reasons,...reasons])]}
}

// ---- 状态机 ------------------------------------------------------------------------------------------------------------

const iso = (now) => (now instanceof Date ? now : new Date(now)).toISOString()
export const latestRound = (review) => review.rounds[review.rounds.length - 1]
export const currentDecision = (round) => (round.decisions.length > 0 ? round.decisions[round.decisions.length - 1] : null)

// Canonical JSON: object key order is immaterial; array order remains part of the content.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (isPlainObject(value)) return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
  return value
}

/** Host-only CAS identity of the authoritative current round, never a projection or lifecycle timestamp. */
export function contentRevision(review) {
  const round = latestRound(review)
  const origin = round.origin
  const identity = {
    id: review.id, workspaceId: review.workspaceId, type: review.type, title: review.title,
    source: sourceOf(review.source), round: round.n,
    content: round.content ?? '', summary: round.summary, evidence: round.evidence,
    action: round.action, risk: round.risk, ...(round.riskContext?{riskContext:round.riskContext}:{}),
    origin: origin ? {
      kind: origin.kind, reason: origin.reason, related: origin.related ?? [],
      conversation: origin.conversation ?? null, workspace: origin.workspace,
    } : null,
  }
  return createHash('sha256').update(JSON.stringify(canonical(identity))).digest('hex')
}

function makeRound(n, submission, source, now, origin) {
  const risk = {...classifyRisk({...submission,riskContext:submission.riskContext}),...(submission.riskLevel?{declaredLevel:submission.riskLevel}:{})}
  return {
    n,
    submittedAt: iso(now),
    submittedBy: { kind: source.kind === 'user' ? 'user' : source.kind === 'scan' ? 'scan' : 'ai', sessionId: source.sessionId ?? null },
    content: submission.content ?? '',
    origin: origin ?? null,
    summary: submission.summary,
    evidence: submission.evidence,
    action: submission.action,
    ...(submission.riskContext?{riskContext:submission.riskContext}:{}),
    risk,
    initialReview: null,
    decisions: [],
    executions: [],
    rework: null,
    notify: null,
  }
}

/** 来源：ai（默认，带提交者对话 id）或 scan（定时扫描，没有来源对话；key 是被扫描对象的稳定标识，用于去重与撤销）。 */
export function sourceOf(source) {
  const scan = source && source.kind === 'scan'
  return { kind: scan ? 'scan' : 'ai', sessionId: (source && source.sessionId) ?? null, ...(scan && typeof source.key === 'string' && source.key ? { key: source.key } : {}) }
}

/** @param {{id: string, workspaceId: string, submission: ReturnType<typeof normalizeSubmission>, source: {kind?: string, sessionId?: string|null}, now: Date|number}} input */
export function createReview({ id, workspaceId, submission, source, now, origin }) {
  const round = makeRound(1, submission, source, now, origin)
  return {
    format: FORMAT,
    id,
    workspaceId,
    type: submission.type,
    title: submission.title,
    source: sourceOf(source),
    status: 'pending',
    risk: round.risk,
    round: 1,
    createdAt: round.submittedAt,
    updatedAt: round.submittedAt,
    rounds: [round],
  }
}

/** 驳回后重新提交：同一审核单追加新一轮（类型不能改）。 */
export function resubmit(review, submission, source, now, origin) {
  if (review.status !== 'rejected' && !(review.status==='execution_failed'&&(['rework','execution'].includes(review.processingFailure?.kind)))) throw conflict('只有被驳回的审核单可以重新提交', { status: review.status })
  if (submission.type !== review.type) throw invalid('重新提交不能改变类型（' + review.type + '）')
  const round = makeRound(review.round + 1, submission, source, now, origin)
  return { ...review, title: submission.title, ...(review.source && review.source.kind === 'scan' && source && source.kind === 'scan' ? { source: sourceOf(source) } : {}), status: 'pending', processingFailure:null, risk: round.risk, round: round.n, updatedAt: round.submittedAt, rounds: [...review.rounds, round] }
}

/**
 * 扫描发现对象变了：待审且没有任何决定、执行的申请改版本——用新内容替换最新一轮（轮次不变，revision 加一；旧版本没有被审核过，不留）。
 * 已驳回的申请走 resubmit（追加一轮，保留驳回的历史）。
 */
export function revise(review, submission, source, now, origin) {
  if (review.status !== 'pending') throw conflict('只有待审的审核单可以改版本', { status: review.status })
  if (submission.type !== review.type) throw invalid('改版本不能改变类型（' + review.type + '）')
  const last = latestRound(review)
  if (last.decisions.length > 0 || last.executions.length > 0) throw conflict('这一轮已有决定，不能改版本', { status: review.status })
  const round = { ...makeRound(last.n, submission, source, now, origin), revision: (last.revision ?? 0) + 1 }
  return { ...review, title: submission.title, source: sourceOf(source), risk: round.risk, updatedAt: round.submittedAt, rounds: [...review.rounds.slice(0, -1), round] }
}

const replaceLatest = (review, round, now, extra = {}) => ({ ...review, ...extra, updatedAt: iso(now), rounds: [...review.rounds.slice(0, -1), round] })

/**
 * 面板用户通过或驳回：通过与驳回都可以带意见，也可以留空（意见会随消息发给处理对话）。已驳回的审核单不能再通过或再次驳回，只能由 AI 带 review_id 提交新一轮回到待审后再决定；
 * 人工或 AI 通过后都冻结当前轮结论和范围；历史决定不可覆盖。
 */
export function decide(review,input) { if(input.by?.kind!=='user')throw forbidden('只有面板用户可以通过或驳回审核单');return commitDecision(review,input) }
export function commitDecision(review, { decision, by, comment, now, authorization, rework }) {
  const boundRisk=reviewRisk(review,latestRound(review))
  const system=decision==='approved'&&by?.kind==='system'&&authorization?.contentRevision===contentRevision(review)&&/^[a-f0-9]{64}$/.test(authorization?.policyRevision??'')&&/^[a-f0-9]{64}$/.test(authorization?.instructionRevision??'')&&authorization?.gate?.route?.provider&&authorization?.gate?.route?.model&&authorization?.gate?.decision===decision&&evaluateReviewAssignment({...boundRisk,level:maxRisk(boundRisk.level,authorization.gate.riskLevel)},{blocked:false,threshold:authorization.threshold}).gate&&authorization.scopeVerified===true&&actionAuthorizationAllowed({...boundRisk,level:maxRisk(boundRisk.level,authorization.gate.riskLevel)},review.type,latestRound(review).action)
  if (!by || by.kind !== 'user' && !system) throw forbidden('缺少有效审核决定权限')
  if (review.skillEvolution && by.kind !== 'user') throw forbidden('审核技能自进化申请只能由用户决定')
  if (decision !== 'approved' && decision !== 'rejected') throw invalid('decision 必须是 approved 或 rejected')
  const round = latestRound(review)
  if (round.executions.length > 0 || review.status === 'executed' || review.status === 'execution_failed') throw conflict('已经开始执行，不能再改变审核结论', { status: review.status })
  if (review.status === 'withdrawn') throw conflict('审核单已被系统撤销', { status: review.status })
  if (review.status === 'rejected') throw conflict('审核单已驳回，不能再通过或再次驳回；需 AI 重新提交新一轮后再决定', { status: review.status, reason: 'ALREADY_REJECTED' })
  if (isApprovedStatus(review.status)) throw conflict('审核单已通过并已启动处理，不能再驳回；如需调整，由 AI 在原审核单提交新一轮或在处理对话里说明', { status: review.status, reason: 'ALREADY_APPROVED' })
  const note = text(comment, '意见', { max: LIMITS.comment, required: false })
  const entry = { decision, by: { kind: system?'system':'user' }, comment: note, at: iso(now),...(system?{authority:'risk-policy',authorization,rework}: {}) }
  return replaceLatest(review, { ...round, decisions: [...round.decisions, entry] }, now, { status: system && decision === 'approved' ? 'ai_approved' : decision })
}

/**
 * 系统撤销：扫描发现对象已变化（已推送、已提交）而审核单仍待审时调用。写入一条系统决定（by.kind 'system'）并进入终态 withdrawn；
 * 不是驳回，不触发返工，用户也不能再通过或驳回它。
 */
export function withdraw(review, { reason, now, includeRejected = false, includeSettled = false }) {
  const settled = includeSettled && (isApprovedStatus(review.status) || review.status === 'execution_failed')
  if (review.status !== 'pending' && !(includeRejected && review.status === 'rejected') && !settled) throw conflict('只有待审的审核单可以撤销', { status: review.status })
  const round = latestRound(review)
  const entry = { decision: 'withdrawn', by: { kind: 'system' }, comment: text(reason, '撤销原因', { max: LIMITS.comment, required: true }), at: iso(now) }
  return replaceLatest(review, { ...round, decisions: [...round.decisions, entry] }, now, { status: 'withdrawn' })
}

/** 通过后由 AI 执行并回报结果：成功 → executed（不会再次执行）；失败 → execution_failed（可再次回报）。 */
export function markProcessingFailure(review,{kind,reason,now,sessionId,retryable=true}) {
 const round=latestRound(review),decision=round.decisions.at(-1)
 if(!(isApprovedStatus(review.status)||review.status==='rejected')||decision?.decision!==(kind==='execution'?'approved':'rejected'))return review
 const processingFailure={kind,reason,at:iso(now),...(sessionId?{sessionId}:{}),retryable}
 return replaceLatest(review,{...round,processingFailure},now,{status:'execution_failed',processingFailure})
}
export function recordExecution(review, { ok, result, by, now }) {
  if (review.status === 'executed') throw conflict('该审核单已经执行成功，不要重复执行', { status: review.status, reason: 'ALREADY_EXECUTED' })
  if (!isApprovedStatus(review.status) && review.status !== 'execution_failed') throw conflict('审核单未通过，不能执行', { status: review.status, reason: 'NOT_APPROVED' })
  if (typeof ok !== 'boolean') throw invalid('ok 必须是布尔值')
  const round = latestRound(review)
  if(review.processingFailure?.retryable===false)throw conflict('原授权范围已失效，必须重新提交新范围审核',{reason:'SCOPE_CHANGED'})
  const decision = currentDecision(round)
  const authorization=decision?.authorization
  const host=reviewRisk(review,round)
  const effective={...host,level:maxRisk(host.level,authorization?.gate?.riskLevel)}
  const systemValid=decision?.by?.kind==='system' && decision.authority==='risk-policy' && authorization?.contentRevision===contentRevision(review) && ['approve','approved'].includes(authorization?.gate?.decision) && authorization?.scopeVerified!==false && actionAuthorizationAllowed(effective,review.type,round.action) && /^[a-f0-9]{64}$/.test(authorization?.policyRevision??'') && evaluateReviewAssignment(effective,{blocked:false,threshold:authorization?.threshold}).gate
  if (!decision || decision.decision !== 'approved' || (review.status === 'ai_approved' ? !systemValid : decision.by.kind !== 'user' && !systemValid)) throw conflict('审核单缺少有效的用户或系统策略授权', { status: review.status })
  const attempt = { ok, result: text(result, '执行结果', { max: LIMITS.result, required: true }), by: { kind: by && by.kind === 'user' ? 'user' : 'ai', sessionId: (by && by.sessionId) ?? null }, at: iso(now) }
  return replaceLatest(review, { ...round, executions: [...round.executions, attempt] }, now, { status: ok ? 'executed' : 'execution_failed' })
}

/** 写入第 n 轮的初审意见（只有意见，不改变状态）。 */
export function setInitialReview(review, n, initialReview, now) {
  const index = review.rounds.findIndex((round) => round.n === n)
  if (index < 0) throw invalid('没有第 ' + n + ' 轮')
  const rounds = review.rounds.map((round, i) => (i === index ? { ...round, initialReview } : round))
  return { ...review, updatedAt: iso(now), rounds }
}

/**
 * 便宜模型为扫描单写的具体描述（异步回写）：覆盖该轮的 content（模板描述先创建，AI 描述覆盖它），evidence 追加输入范围说明，
 * round.describer 记录 { status: 'done'|'failed', model, at, error? }（失败保留模板）。
 */
export function setDescription(review, n, { content, evidence, describer }, now) {
  const index = review.rounds.findIndex((round) => round.n === n)
  if (index < 0) throw invalid('没有第 ' + n + ' 轮')
  const rounds = review.rounds.map((round, i) => {
    if (i !== index) return round
    return {
      ...round,
      ...(typeof content === 'string' && content ? { content: content.slice(0, LIMITS.content) } : {}),
      ...(typeof evidence === 'string' && evidence ? { evidence: (round.evidence ? round.evidence + '\n\n' : '') + evidence.slice(0, 4000) } : {}),
      describer,
    }
  })
  return { ...review, updatedAt: iso(now), rounds }
}

export function setRework(review, rework, now, expected) { return setDecisionReceipt(review,'rework',rework,now,expected) }
/** Receipt attempts are append-only; the scalar remains the latest compatibility view. */
export function decisionReceipts(round, field) {
  const history = Array.isArray(round?.[field + 'History']) ? round[field + 'History'] : []
  const latest = round?.[field]
  return latest && !history.some(record => JSON.stringify(record) === JSON.stringify(latest)) ? [...history, latest] : history
}
function appendReceipt(round, field, record) {
  return { ...round, [field]: record, [field + 'History']: [...decisionReceipts(round, field), record] }
}
function setDecisionReceipt(review,field,record,now,expected) {
  if(!expected){const round=latestRound(review);return replaceLatest(review,appendReceipt(round,field,record),now)}
  const index=review.rounds.findIndex(round=>round.n===expected.n)
  if(index<0)return review
  const round=review.rounds[index],decision=round.decisions.at(-1)
  if(decision?.at!==expected.decisionAt||decision?.decision!==expected.decision||round.submittedAt!==expected.submittedAt)return review
  return {...review,updatedAt:iso(now),rounds:review.rounds.map((entry,i)=>i===index?appendReceipt(entry,field,record):entry)}
}

/** 通过后向对话投递「请执行」消息的结果（成功、对话不存在、投递失败都记在该轮，不撤销通过）。 */
export function setNotify(review, notify, now, expected) { return setDecisionReceipt(review,'notify',notify,now,expected) }

/** 通过通知曾新开过的对话（扫描来源的审核单没有来源对话）：最近一轮里记录过的优先，之后再通知时复用。 */
export function findNotifySession(review) {
  for (const round of [...review.rounds].reverse()) {
    const records = [...decisionReceipts(round, 'notify'), ...decisionReceipts(round, 'rework')].reverse()
      .filter(record => record?.created === true && typeof record.sessionId === 'string')
      .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')))
    if (records.length) return records[0].sessionId
  }
  return null
}

/** 进程重启后在途初审不会再有结果：超时的 running 按失败显示。 */
export function effectiveInitialReview(initialReview, now = Date.now()) {
  if (!initialReview) return null
  if (initialReview.status === 'running') {
    const started = Date.parse(initialReview.startedAt)
    if (!Number.isFinite(started) || now - started > INITIAL_REVIEW_TIMEOUT_MS) return { ...initialReview, status: 'failed', error: 'timeout' }
  }
  return initialReview
}

export function sanitizeInitialComment(value) {
  const out = typeof value === 'string' ? value.trim() : ''
  return out.length > LIMITS.initialComment ? out.slice(0, LIMITS.initialComment) : out
}

/** 列表里的一行。 */
export function summarize(review, now = Date.now()) {
  const round = latestRound(review)
  const initial = effectiveInitialReview(round.initialReview, now)
  const decision = currentDecision(round)
  return {
    id: review.id,
    contentRevision: contentRevision(review),
    workspaceId: review.workspaceId,
    type: review.type,
    title: review.title,
    status: review.status,
    risk: reviewRisk(review,round),
    manualReason: assessmentReason(review,round),
    processingFailure:review.status==='execution_failed'?(review.processingFailure??round.processingFailure??null):null,
    latestDecision:round.decisions.at(-1)?.decision??null,
    round: review.round,
    source: { kind: review.source && review.source.kind === 'scan' ? 'scan' : 'ai', sessionId: (review.source && review.source.sessionId) ?? null },
    createdAt: review.createdAt,
    updatedAt: review.updatedAt,
    submittedAt: round.submittedAt,
    decidedAt: decision ? decision.at : null,
    initialReview: initial ? { status: initial.status, verdict: initial.verdict ?? null } : null,
    summary: round.summary.length > 200 ? round.summary.slice(0, 200) : round.summary,
    content: typeof round.content === 'string' ? round.content.slice(0, 300) : '',
  }
}

/** 详情：整份审核单，初审超时已折算。 */
export function detail(review, now = Date.now()) {
  return { ...review, latestDecision:latestRound(review).decisions.at(-1)?.decision??null, contentRevision: contentRevision(review), source: { ...review.source, kind: review.source && review.source.kind === 'scan' ? 'scan' : 'ai' }, rounds: review.rounds.map((round) => ({ ...round, content: typeof round.content === 'string' ? round.content : '', origin: round.origin ?? null, risk:reviewRisk(review,round),manualReason:assessmentReason(review,round), initialReview: effectiveInitialReview(round.initialReview, now) })) }
}

export function countByStatus(summaries) {
  const counts = Object.fromEntries(STATUSES.map((status) => [status, 0]))
  for (const item of summaries) counts[item.status] += 1
  return counts
}

/** 校验从磁盘读到的审核单，损坏的文件不当作审核单。 */
export function isReview(value, id) {
  return isPlainObject(value) && value.format === FORMAT && value.id === id && STATUSES.includes(value.status) && TYPES.includes(value.type)
    && Array.isArray(value.rounds) && value.rounds.length > 0 && value.rounds.length === value.round
}
