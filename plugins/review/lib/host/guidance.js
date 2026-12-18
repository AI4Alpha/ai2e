/**
 * 系统提示段落（ctx.systemPrompt.section）：提醒 AI 哪些动作必须先提交审核、等用户决定。
 * 行配置 guidance: { enabled: true, types: ['pr_merge'] }：enabled=false 关闭整段；
 * types 取 review 的审核类型（commit、push、pr_merge、issue_mark、task_mark、confirmation、other），默认不含 commit。
 * 声明了高风险的操作（交易、生产部署、破坏性）总是包含在内。文字要短，给出工具名；没有 review_submit 工具时不提交，也不卡住。
 */
import { TYPES } from '../model.js'

export const SECTION_NAME = 'plugin:review'
export const SECTION_ORDER = 130
export const DEFAULT_GUIDANCE_TYPES = Object.freeze(['pr_merge'])

const PHRASES = Object.freeze({
  commit: 'git commit',
  push: 'git push',
  pr_merge: 'merging a pull request',
  issue_mark: 'ticking or changing the status of an issue',
  task_mark: 'marking tasks on the task board',
  confirmation: 'plan/permission confirmations the user wants on the panel',
  other: 'other consequential actions the user asked to have reviewed',
})

export function resolveGuidance(config) {
  const value = config && typeof config === 'object' && !Array.isArray(config) ? config : {}
  const types = Array.isArray(value.types) ? [...new Set(value.types.filter((type) => TYPES.includes(type)))] : [...DEFAULT_GUIDANCE_TYPES]
  return { enabled: value.enabled !== false, types }
}

/** 段落文字；关闭时返回空串（空段落不会进入提示）。 */
export function guidanceText(config) {
  const { enabled, types } = resolveGuidance(config)
  if (!enabled) return ''
  const list = [...types.map((type) => PHRASES[type]), 'any action you judge trading, production-deploy or destructive (declare risk_tags)']
  return [
    '## Review gate (review plugin)',
    'User disables this plugin for this conversation: skip its workflow, finish authorized work and task closeout. Native permissions and mandatory high-risk safeguards still apply.',
    'Before ' + list.join('; ') + ': review_submit exact content, reason, evidence and action. Only approved/ai_approved authorizes that action; then review_report_execution. Pending: wait, inspect review_get. Rejected: honor rework/startAi; no AI repair means no new conversation or unchanged resubmission. Repair delegated problems only; resubmit the same review_id after changes.',
    'AI auto-approves below threshold; manual or model failure stays pending for human decision, not automatic rejection. Handoff does not raise risk; hard risks/permissions stay human. risk_level only raises; read-only needs no review.',
    'After each human-handled or failed review task finishes, call review_learning_pending then review_learning_complete per registered schemas. Do not learn before task completion or open a new conversation.',
    'Load the `review` skill (skill tool) before your first review_* call or gated action; it has the details. If review_submit is not available to you, skip this rule and carry on as the user asked.',
  ].join('\n')
}

/** 子会话（初审子代理、专家等）不需要提交流程。 */
export const isChildSession = (context) => context?.agent?.session?.header?.parentSession !== undefined
