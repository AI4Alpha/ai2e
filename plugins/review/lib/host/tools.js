import { RELATED_KINDS, RISK_TAGS, STATUSES, TYPES, latestRound } from '../model.js'
import { LEARNING_COMPLETION_CONTRACT, LEARNING_COMPLETION_PARAMETERS, validateLearningCompleteInput } from './learning-tool-input.js'

/**
 * AI 工具 review_*（Linear A4A-2195）：提交审核单、查询审核结果、通过后回报执行结果。
 * 工具默认作用于当前会话所属工作区，也可显式传 workspace_id（来自 review_list 的 workspace）。
 * 没有通过/驳回工具：只有面板用户可以决定；插件不执行 commit、push、合并等操作，通过后由 AI 自己执行并回报。
 * actor 由工具自己构造（kind:'ai'），不接受模型传入身份。
 */

const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]
const output = { schema: { type: 'object', additionalProperties: true }, render }

export const TOOL_NAMES = Object.freeze(['review_submit', 'review_get', 'review_list', 'review_learning_pending', 'review_learning_complete', 'review_report_execution'])

const workspaceId = { type: 'string', description: 'Workspace id from review_list. Omit to use the workspace of the current conversation.' }
const reviewId = { type: 'string', description: 'Review id (16 lowercase letters/digits) from review_submit or review_list.' }
const action = {
  type: 'object',
  description: 'What will be executed after approval, structured (never a shell string). description is required; argv is the program and its arguments as an array; params carries structured details such as a PR number or issue id.',
  properties: {
    description: { type: 'string', description: 'One sentence: what you will do once approved.' },
    argv: { type: 'array', items: { type: 'string' }, description: 'Program and arguments, e.g. ["git","commit","-m","fix: …"].' },
    cwd: { type: 'string', description: 'Working directory, when it matters.' },
    params: { type: 'object', additionalProperties: true, description: 'Structured parameters (JSON), e.g. {"pr": 42, "method": "squash"}.' },
  },
  required: ['description'],
  additionalProperties: false,
}

const related = {
  type: 'array',
  description: 'Optional links to the objects under review: commits, branches, PRs, issues. label is required; url only http(s).',
  items: {
    type: 'object',
    properties: { kind: { type: 'string', enum: [...RELATED_KINDS] }, label: { type: 'string' }, url: { type: 'string' } },
    required: ['kind', 'label'],
    additionalProperties: false,
  },
}

/** 由工具执行上下文构造 AI actor。 */
export function aiActor(exec) {
  const agent = exec?.agent
  return { kind: 'ai', userId: null, sessionId: agent?.id !== undefined ? String(agent.id) : null, device: 'host', via: 'tool', principal: null }
}

/** 审核结果给 AI 的下一步提示（AI 必须据此行动，而不是自行放行）。 */
export function nextStep(review) {
  if (review.type === 'permission') return 'Native permission request: only the authenticated user or verified Linear owner can respond. Do not replay commands, resubmit, report execution, or change session permissions based on this record.'
  switch (review.status) {
    case 'pending': if(review.reviewAssignment==='gate')return 'Assigned to the AI gate for possible automatic approval. Manual, missing configuration or model failure stays pending for human review, not automatic rejection. Do NOT execute while pending.'; return 'Waiting for the user (the panel, not you, decides approval/rejection and rework). AI non-approval stays pending for human review without raising risk. Do NOT run the action. Check again with review_get later or continue other work; no learning until the task finishes.'
    case 'ai_approved':
    case 'approved': return 'Authorized for this exact content revision by the user or audited risk policy. Run exactly the approved action, then call review_report_execution with ok and the result; do not replay a successful action.'
    case 'rejected': return 'Rejected; do not run the action. Read the current decision and rework/startAi choice. Rejection alone is not a request to start AI, open a conversation or resubmit. If repair was explicitly requested, reuse the existing handler and resubmit this review_id only after actual changes and verification. Otherwise leave it rejected; Host projection gaps, stale objects and user choices do not warrant automatic rework. After this human-handled or failed review task is complete, call review_learning_pending then review_learning_complete using their registered schemas in the existing conversation; do not learn while repair or other task work remains.'
    case 'withdrawn': return 'Withdrawn by the plugin because the object changed (for example already pushed or committed). Do NOT run the action; nothing more to do.'
    case 'executed': return 'Already executed successfully. Do NOT run the action again. When this human-handled or failed review task is complete, call review_learning_pending then review_learning_complete using their registered schemas; no new conversation is needed. Do not learn for an unfinished task.'
    case 'execution_failed': if(review.processingFailure?.kind==='rework'||review.latestDecision==='rejected')return 'Rework failed after rejection. There is no execution approval. Do NOT automatically retry or archive the conversation; wait for manual handling or explicit user continuation. Only then fix evidence or retry rework and resubmit the same review_id; do NOT execute the rejected action. Only after this failed review task is complete, call review_learning_pending then review_learning_complete per registered schemas in the existing conversation.'; if(review.processingFailure?.retryable===false)return 'The original approved scope changed. Do NOT replay its action. Do NOT automatically retry or archive the conversation; wait for manual handling or explicit user continuation. Only then submit the new exact scope for a fresh review. Only after this failed review task is complete, call review_learning_pending then review_learning_complete per registered schemas in the existing conversation.';return 'Execution failed after approval. Do NOT automatically retry or archive the conversation; wait for manual handling or explicit user continuation. Only then retry the still-valid exact approved action and report; do not repeat a step that succeeded. Failure alone is not task completion. Once this failed review task is complete, call review_learning_pending then review_learning_complete using their registered schemas in the existing conversation.'
    default: return ''
  }
}

function view(review) {
  const last = latestRound(review)
  return {
    id: review.id, type: review.type, title: review.title, status: review.status, round: review.round, risk: last.risk,
    reviewAssignment:review.reviewAssignment,gateState:review.gateState,latestDecision:review.latestDecision,processingFailure:review.processingFailure, source: review.source, createdAt: review.createdAt, updatedAt: review.updatedAt, deliveryTarget: review.deliveryTarget ?? null, sessionLinks: review.sessionLinks ?? [],
    rounds: review.rounds.map((round) => ({
      n: round.n, submittedAt: round.submittedAt, content: round.content ?? '', origin: round.origin ?? null, summary: round.summary, action: round.action, risk: round.risk,
      ...(round.n === last.n && round.evidence ? { evidence: round.evidence } : {}),
      initialReview: round.initialReview, decisions: round.decisions, executions: round.executions, rework: round.rework, notify: round.notify ?? null, notifyHistory: round.notifyHistory ?? [], reworkHistory: round.reworkHistory ?? [],
      reworkChoice: typeof round.gate?.startAi === 'boolean' ? { startAi: round.gate.startAi } : null, processingFailure: round.processingFailure ?? null,
    })),
    next: nextStep(review),
  }
}

/**
 * @param {() => Promise<import('../service.js').ReviewBoard>} getService
 * @param {{afterSubmit?: (info: {service: object, workspaceId: string, reviewId: string, exec: object}) => void}} [hooks]
 *   afterSubmit 在提交成功后同步调用（不等待），index.js 用它启动初审。
 */
export function createReviewTools(getService, hooks = {}) {
  const tool = (name, description, properties, required, call) => ({
    name,
    description,
    parameters: name==='review_learning_complete'?LEARNING_COMPLETION_PARAMETERS:{ type: 'object', properties: { workspace_id: workspaceId, ...properties }, required, additionalProperties: false },
    output,
    async execute(args, exec) {
      if(name==='review_learning_complete')validateLearningCompleteInput(args)
      const service = await getService()
      const actor = aiActor(exec)
      const a = args ?? {}
      let ws = a.workspace_id
      if (ws === undefined) ws = (await service.sessionWorkspaceId(actor.sessionId)) ?? undefined
      // Public tool values must be lossless JSON; optional legacy fields are omitted, never undefined.
      return JSON.parse(JSON.stringify(await call(service, actor, a, ws, exec)))
    },
  })
  const needWorkspace = (ws) => {
    if (!ws) throw new Error('This conversation belongs to no workspace; pass workspace_id (see review_list).')
    return ws
  }

  return [
    tool('review_submit',
      'Load the `review` skill (skill tool) before your first call in this conversation. Submit work for review instead of executing it. The review panel shows it to the user; after the user approves you run the action yourself and report the result with review_report_execution. Omit review_id to create a new review; pass review_id of a REJECTED review to submit a new round after reworking. Types: commit, push, pr_merge, issue_mark (issue checkbox/status), task_mark (task board), confirmation (permission/plan/status confirmation in the conversation; action is optional), other (anything above does not cover; the action says what you will do once approved). Always say WHAT is reviewed (content) and WHY it needs review (reason); the plugin records the conversation and workspace as the source itself. Run only when the returned status is approved (human) or ai_approved (audited system policy); manual, missing configuration or model failure stays pending for normal human approval/rejection and rework choice, without automatic rejection. High-risk actions (trading, production deployment, destructive operations) always need the user; declare them with risk_tags (the plugin also detects them from argv/params).',
      {
        type: { type: 'string', enum: [...TYPES] },
        title: { type: 'string', description: 'Short title (at most 120 characters).' },
        content: { type: 'string', description: 'REQUIRED. What exactly is under review, concrete and checkable by the user: the objects and their scope, e.g. "3 unpushed commits on develop: abc1234 fix login, …", "merge of PR #12", "acceptance items of A4A-2195". Never just "please review". Also required when submitting a new round with review_id (restate it even if unchanged).' },
        reason: { type: 'string', description: 'REQUIRED. One sentence: why this needs the user\'s review (the risk or rule that triggers it). Also required for a new round with review_id.' },
        related,
        summary: { type: 'string', description: 'What was done and why it is ready for review.' },
        evidence: { type: 'string', description: 'Diff, test results or other evidence (optional, long text allowed).' },
        action,
        risk_level: { type: 'string', enum:['low','medium','high','critical'], description:'Optional risk declaration: can only raise the Host floor, never lower it.' },
        risk_tags: { type: 'array', items: { type: 'string', enum: [...RISK_TAGS] }, description: 'trade, production or destructive when the action is of that kind.' },
        review_id: reviewId,
      },
      ['type', 'title', 'content', 'reason', 'summary'],
      async (service, actor, a, ws, exec) => {
        const workspace = needWorkspace(ws)
        const result = await service.submit(actor, {
          workspaceId: workspace, reviewId: a.review_id, type: a.type, title: a.title, content: a.content, reason: a.reason, related: a.related, summary: a.summary, evidence: a.evidence, action: a.action, riskTags: a.risk_tags, riskLevel:a.risk_level,
        })
        try {
          hooks.afterSubmit?.({ service, workspaceId: result.workspace.id, reviewId: result.reviewId, exec })
        } catch {
          // 初审启动失败不影响提交
        }
        return { ...result, next: nextStep({ status: result.status }) }
      }),

    tool('review_get',
      'Read one review: status, rounds (submission, action, initial review opinion, user decisions or audited AI approvals with comments, execution results). AI non-approval remains pending for human review; the next field says what to do.',
      { review_id: reviewId }, ['review_id'],
      async (service, actor, a, ws) => {
        const found = await service.get(actor, { workspaceId: needWorkspace(ws), reviewId: a.review_id })
        return { workspace: found.workspace, review: view(found.review) }
      }),

    tool('review_list',
      'List reviews (newest first) with status, type, risk and round. Defaults to the current conversation\'s workspace; with no workspace it lists all. Filter by status (pending, ai_approved, approved, rejected, executed, execution_failed, withdrawn) and type.',
      { status: { type: 'string', enum: [...STATUSES] }, type: { type: 'string', enum: [...TYPES] }, limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Default 20.' } }, [],
      async (service, actor, a, ws) => {
        const result = await service.list(actor, { workspaceId: ws, status: a.status, type: a.type })
        return { workspaces: result.workspaces, counts: result.counts, reviews: result.reviews.slice(0, a.limit ?? 20).map((row) => ({ ...row, next: nextStep(row) })) }
      }),

    tool('review_learning_pending',
      'Read this original handling conversation’s pending human-decision and failure learning samples. This does not finish a task, modify policy, run an action or archive.',
      {}, [], async (service,actor,a,ws)=>({...await service.learningPending(actor,{workspaceId:needWorkspace(ws)}),completionContract:LEARNING_COMPLETION_CONTRACT})),
    tool('review_learning_complete',
      'After the original conversation task and manual failure handling finish, submit exactly {task_completed:true, task_id:"stable-finished-task-id", results:[{sample_key:"copy pending.samples[i].sampleKey", root_cause:"actual root cause", no_rule_change_reason:"actual reason OR use lesson instead", validation_summary:"actual evidence"}]}. task_id is required. Wire keys are snake_case: sample_key and lesson, not sampleKey/generalized_lesson. Use results, not samples/items/sampleResults. Do not guess after validation failure; follow completionContract returned by review_learning_pending. Stores bounded supplemental skill guidance without overwriting user skill, changing permissions, opening conversations or archiving. Do not include secrets, paths, URLs or verbatim transcripts.',
      LEARNING_COMPLETION_PARAMETERS.properties,
      ['task_completed','task_id','results'],(service,actor,a,ws)=>service.completeReviewLearning(actor,{workspaceId:needWorkspace(ws),taskCompleted:a.task_completed,taskId:a.task_id,results:a.results.map(row=>({sampleKey:row.sample_key,rootCause:row.root_cause,lesson:row.lesson,noRuleChangeReason:row.no_rule_change_reason,validationSummary:row.validation_summary}))})),
    tool('review_report_execution',
      'After human approval (approved) or audited AI approval (ai_approved) and execution of its exact action, record the outcome: ok=true marks it executed (it can never be executed again), ok=false marks it execution_failed (you may retry and report again). Only valid for approved, ai_approved or execution_failed reviews. After each human-handled or failed review task actually finishes, call review_learning_pending then review_learning_complete using their registered schemas in the existing conversation; do not learn for ongoing tasks.',
      { review_id: reviewId, ok: { type: 'boolean', description: 'Whether the approved action succeeded.' }, result: { type: 'string', description: 'What happened: commit SHA, PR URL, error message, …' } },
      ['review_id', 'ok', 'result'],
      (service, actor, a, ws) => service.reportExecution(actor, { workspaceId: needWorkspace(ws), reviewId: a.review_id, ok: a.ok, result: a.result })),
  ]
}
