/**
 * 对话内写回工具（以应用 dsh 的身份）。只在由本插件创建、仍在处理中的对话里可用：
 * 工具从执行上下文 exec.agent.id 找到对应的 issue，不接受模型传入 issue。
 * 没有改负责人（assignee）、改 delegate、标 Done 的工具（Done 只由插件在确认 PR 合并或提交已交付后转）。
 */
const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]
const OUTPUT = { schema: { type: 'object', additionalProperties: true }, render }

export const TOOL_NAMES = Object.freeze(['linear_issue_context', 'linear_issue_workpad', 'linear_issue_request_human', 'linear_issue_resolve_comments', 'linear_issue_submit_review', 'linear_weekly_report_publish'])

function sessionOf(exec) {
  const id = exec?.agent?.id
  if (id === undefined || id === null) throw new Error('只能在对话里调用')
  return String(id)
}

function text(args, key, max) {
  const value = typeof args?.[key] === 'string' ? args[key].trim() : ''
  if (value === '') throw new Error(`${key} 不能为空`)
  if (value.length > max) throw new Error(`${key} 过长（最多 ${max} 字）`)
  return value
}

/**
 * @param {() => import('./coordinator.js').Coordinator} getCoordinator
 * @param {() => import('./weekly.js').WeeklyReporter | null} [getWeekly] 项目周报（linear_weekly_report_publish）
 */
export function createLinearTools(getCoordinator, getWeekly = () => null) {
  const tool = (name, description, properties, required, call) => ({
    name,
    description,
    parameters: { type: 'object', properties, required, additionalProperties: false },
    output: OUTPUT,
    async execute(args, exec) {
      return call(getCoordinator(), sessionOf(exec), args ?? {})
    },
  })
  return [
    tool('linear_issue_context',
      'Show the Linear issue this conversation handles (identifier, title, URL, state, project, assignee, whether it is still active). Only works in a conversation opened by the Linear Delegation plugin.',
      {}, [], (c, sessionId) => c.issueContext(sessionId)),
    tool('linear_issue_workpad',
      'Create or replace the single Workpad comment on this conversation\'s Linear issue (progress, commit SHAs, check results, remaining work), written as the dsh app. Pass the complete Workpad Markdown; it replaces the previous Workpad.',
      { content: { type: 'string', description: 'Complete Workpad Markdown (in Chinese). The configured heading is added when missing.' } },
      ['content'], (c, sessionId, a) => c.writeWorkpad(sessionId, text(a, 'content', 60000))),
    tool('linear_issue_request_human',
      'Ask the issue assignee for an approval, an answer or missing information: posts a comment on the Linear issue mentioning the assignee. Then wait; their reply arrives here as a new comment. Does not change the assignee.',
      { message: { type: 'string', description: 'What the assignee needs to decide or answer (in Chinese).' } },
      ['message'], (c, sessionId, a) => c.requestHuman(sessionId, text(a, 'message', 4000))),
    tool('linear_issue_resolve_comments',
      'Mark handled or outdated comments on this conversation\'s Linear issue as resolved (written as the dsh app) so later context stays short. Only the assignee\'s comments are delivered here; resolve each one once it is handled. Replies resolve their whole thread; the Workpad is never resolved. Check which comments can be resolved before every handoff.',
      { commentIds: { type: 'array', items: { type: 'string' }, description: 'Ids of the comments to resolve.' } },
      ['commentIds'], (c, sessionId, a) => {
        const ids = Array.isArray(a.commentIds) ? a.commentIds.filter((x) => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()) : []
        if (ids.length === 0 || ids.length > 50) throw new Error('commentIds 需要 1-50 个评论 id')
        return c.resolveComments(sessionId, ids)
      }),
    tool('linear_issue_submit_review',
      'When the work is done, hand the issue off; the plugin then moves it by the configured status transitions (never changes the assignee). By default: no open questions and no linked GitHub PR → Done directly (push your commits first); a linked PR → Auto Review, then Merging once checks pass and it is mergeable, the plugin merges it and moves the issue to Done (failed checks, requested changes, conflicts or a closed PR → back to Rework here). Set needsHuman to true, or fill questions with something other than "无", when the assignee must decide or act: the issue moves to Human Review and the assignee is mentioned. Leave a three-part handoff: plan, result (commits, check results, push status) and open questions.',
      {
        plan: { type: 'string', description: '## 方案: what approach was taken (in Chinese).' },
        result: { type: 'string', description: '## 结果: what was done, commit SHAs, check results and push status (in Chinese).' },
        questions: { type: 'string', description: '## 问题 / 待确认: open questions or decisions for the assignee; "无" when none (in Chinese). Anything else is treated as needing a person.' },
        needsHuman: { type: 'boolean', description: 'true when the assignee must act or decide before the issue can be finished (moves it to Human Review). Default false.' },
        commits: { type: 'array', items: { type: 'string' }, description: 'SHAs of the commits that deliver this issue on the current branch (no PR). Only used when the team routes "completed without PR" to a review state that verifies pushes; otherwise optional.' },
      },
      ['plan', 'result', 'questions'], (c, sessionId, a) => c.submitReview(sessionId, { plan: text(a, 'plan', 4000), result: text(a, 'result', 6000), questions: text(a, 'questions', 3000), needsHuman: a.needsHuman === true, commits: a.commits })),
    {
      name: 'linear_weekly_report_publish',
      description: 'Publish this conversation\'s weekly report as a Linear Project update, written as the dsh app. Only works in a weekly-report conversation opened by the Linear Delegation plugin: it always posts to the Linear project that conversation was opened for, and only once per report. Write the body in Chinese Markdown using only the facts in the summary sent to this conversation (issue descriptions and comments, pull requests, commits), summarised by theme rather than listed one by one; never invent work, numbers, conclusions or plans. health defaults to onTrack; choose atRisk or offTrack only when the summary shows clear evidence, and explain it in the body.',
      parameters: {
        type: 'object',
        properties: {
          body: { type: 'string', description: 'The weekly report in Chinese Markdown, based only on the facts in the summary.' },
          health: { type: 'string', enum: ['onTrack', 'atRisk', 'offTrack'], description: 'Project health reported by this update. Default onTrack.' },
        },
        required: ['body'],
        additionalProperties: false,
      },
      output: OUTPUT,
      async execute(args, exec) {
        const weekly = getWeekly()
        if (!weekly) throw new Error('项目周报不可用')
        return weekly.publish(sessionOf(exec), { body: args?.body, health: args?.health, ...(args?.projectId !== undefined ? { projectId: args.projectId } : {}) })
      },
    },
  ]
}
