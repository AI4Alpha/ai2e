// 系统提示段落：注册、行配置开关与类型、子会话不注入、措辞不会在没有工具时卡住 AI。
import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'
import { DEFAULT_GUIDANCE_TYPES, SECTION_NAME, SECTION_ORDER, guidanceText, isChildSession, resolveGuidance } from '../lib/host/guidance.js'
import { SKILL } from '../lib/host/skill.js'
import { createReviewTools, nextStep } from '../lib/host/tools.js'
import { makeFixture } from './helpers.js'

function makeCtx(board, { guidanceConfig, withPrompt = true } = {}) {
  const sections = []
  const ctx = {
    review: { localService: async () => board, ...(guidanceConfig ? { guidanceConfig: () => guidanceConfig } : {}) },
    tools: { register: () => () => {} },
    effect: (fn) => { fn() },
    inject: (names, callback) => {
      if (names.includes('systemPrompt') && withPrompt) callback({ effect: (fn) => { fn() }, systemPrompt: { section: (section) => { sections.push(section); return () => {} } } })
    },
  }
  return { ctx, sections }
}
const textOf = (section, context = {}) => section.text(context)

test('注册一段 plugin:review 提示：给出工具名，默认仅 PR 合并与高风险，普通 Git 与任务同步不强制审核', async (t) => {
  const { board } = await makeFixture(t)
  const { ctx, sections } = makeCtx(board)
  apply(ctx)
  assert.equal(sections.length, 1)
  assert.deepEqual([sections[0].name, sections[0].order], [SECTION_NAME, SECTION_ORDER])
  const text = textOf(sections[0])
  for (const part of ['review_submit', 'review_get', 'review_report_execution', 'pull request', 'trading, production-deploy or destructive', 'risk_tags']) assert.ok(text.includes(part), part)
  assert.equal(text.includes('git commit'), false, '默认不强制 commit')
  assert.ok(text.length < 1300, '提示要短（含「先加载 review skill」一句，上限由 1200 放宽到 1300）')
  assert.deepEqual([...DEFAULT_GUIDANCE_TYPES], ['pr_merge']); for (const type of ['push', 'issue_mark', 'task_mark', 'commit']) assert.ok(!resolveGuidance().types.includes(type))
})

test('措辞：没有 review_submit 工具时跳过并照常工作，不会卡住', () => {
  const text = guidanceText({})
  assert.match(text, /If review_submit is not available to you, skip this rule and carry on/)
  assert.doesNotMatch(text, /never|must not proceed|cannot proceed/i)
})

test('行配置：enabled=false 关闭（段落为空）；types 可调整；非法类型被忽略；声明高风险总是包含', () => {
  assert.equal(guidanceText({ enabled: false }), '')
  const withCommit = guidanceText({ types: ['commit', 'push', 'bogus'] })
  assert.ok(withCommit.includes('git commit') && withCommit.includes('git push'))
  assert.equal(withCommit.includes('pull request'), false)
  assert.ok(guidanceText({ types: [] }).includes('trading, production-deploy or destructive'))
  assert.deepEqual(resolveGuidance({ types: ['push', 'push', 'x'] }), { enabled: true, types: ['push'] })
  assert.deepEqual(resolveGuidance('nonsense'), { enabled: true, types: [...DEFAULT_GUIDANCE_TYPES] })
})

test('配置来源：Host 行 guidance 优先；其次 review-remote 行（经服务）；都没有用默认', async (t) => {
  const { board } = await makeFixture(t)
  const own = makeCtx(board, { guidanceConfig: { enabled: true, types: ['pr_merge'] } })
  apply(own.ctx, { guidance: { enabled: false } })
  assert.equal(textOf(own.sections[0]), '')
  const remote = makeCtx(board, { guidanceConfig: { enabled: true, types: ['commit'] } })
  apply(remote.ctx)
  assert.ok(textOf(remote.sections[0]).includes('git commit'))
  assert.equal(textOf(remote.sections[0]).includes('git push'), false)
})

test('子会话（初审子代理等）不注入；没有 systemPrompt 服务时其余功能照常', async (t) => {
  const { board } = await makeFixture(t)
  const { ctx, sections } = makeCtx(board)
  apply(ctx)
  assert.equal(textOf(sections[0], { agent: { session: { header: { parentSession: 'p' } } } }), '')
  assert.ok(textOf(sections[0], { agent: { session: { header: {} } } }).length > 0)
  assert.equal(isChildSession({}), false)
  const bare = makeCtx(board, { withPrompt: false })
  assert.doesNotThrow(() => apply(bare.ctx))
  assert.equal(bare.sections.length, 0)
})

test('approval-only AI and task-completion learning stay consistent across guidance, skill and existing tools', () => {
  const prompt = guidanceText()
  for (const text of [prompt, SKILL.content]) {
    assert.match(text, /pending.*human/)
    assert.match(text, /review_learning_pending.*review_learning_complete/)
    assert.match(text, /(?:task finishes|task is complete)/)
    assert.match(text, /(?:Do not learn before task completion|do not learn until the task actually finishes)/i)
    assert.doesNotMatch(text, /AI reviewer chooses approved or rejected|Missing evidence is (?:an AI )?rejection|stay AI-assigned unavailable|retry with backoff/)
  }
  for (const reviewAssignment of ['gate', 'human']) {
    const pending = nextStep({ status: 'pending', reviewAssignment })
    assert.match(pending, /pending.*human/)
    assert.doesNotMatch(pending, /approved\/rejected decision|not submit a human approval/)
  }
  for (const status of ['approved', 'ai_approved']) assert.match(nextStep({ status }), /Run exactly the approved action.*review_report_execution/)
  for (const status of ['executed', 'rejected', 'execution_failed']) {
    const next = nextStep({ status })
    assert.match(next, /review_learning_pending.*review_learning_complete/)
    assert.match(next, /(?:task is complete|unfinished task|task work remains)/)
  }
  for (const processingFailure of [undefined, { kind: 'rework' }, { retryable: false }]) {
    const failed = nextStep({ status: 'execution_failed', processingFailure })
    assert.match(failed, /Do NOT automatically retry or archive the conversation/)
    assert.match(failed, /wait for manual handling or explicit user continuation/)
    assert.match(failed, /task is complete.*review_learning_pending.*review_learning_complete/)
  }
  const descriptions = createReviewTools(async () => ({})).map(tool => tool.description).join(' ')
  assert.match(descriptions, /approved \(human\) or ai_approved \(audited system policy\)/)
  assert.match(descriptions, /manual, missing configuration or model failure stays pending/)
  assert.match(descriptions, /review_learning_pending.*review_learning_complete/)
})

test('skill separates plugin prohibitions and adaptive user policy', () => {
  for (const text of ['Plugin prohibitions:', 'Conversation prohibitions:', 'Update method:', 'user-owned adaptive rule layer', 'preserve user overrides']) assert.ok(SKILL.content.includes(text), text)
})

test('skill 与提示一致：说明默认门禁类型、通过通知、扫描来源、撤销', () => {
  for (const part of ['review_submit', 'review_report_execution', 'guidance', 'withdrawn', 'source \"scan\"', 'does not run commit/push/merge']) assert.ok(SKILL.content.includes(part), part)
})
