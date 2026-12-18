import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createReviewTools } from '../lib/host/tools.js'
import { createSessionHost } from '../lib/host/session-host.js'
import { ReviewInstructions, buildInstructionPrompt } from '../lib/review-instructions.js'
import { ModelSettings } from '../lib/model-settings.js'
import { OWNER, COMMIT, makeFixture, makeSessionHost } from './helpers.js'

const WORKSPACE = 'ws-alpha'
const LESSON = '执行前核对实际对象与批准范围，并逐项验证回执。'
const route = { provider: 'fixture', model: 'gate' }
const skill = body => ['---', 'name: review-policy', 'description: Integration fixture policy', '---', body, ''].join(String.fromCharCode(10))

// All persistence is under makeFixture's temporary root. Tool execute() calls are
// local definitions, not actual Harness tools; session/model ports are doubles.
async function fixture(t, options = {}) {
  const host = makeSessionHost()
  const titles = new Map([['s-alpha', '原处理任务'], ['s-handler', '返工任务'], ['s-actor', '失败报告任务']])
  const reads = [], renames = [], archived = []
  const titleHost = createSessionHost({
    sessionQuery: { readTitle: async sessionId => { reads.push(sessionId); return titles.has(sessionId) ? { title: titles.get(sessionId) } : null } },
    sessionController: { rename: async input => { renames.push(input); titles.set(input.sessionId, input.title) } },
  })
  host.markExecutionFailed = id => titleHost.markExecutionFailed(id)
  host.archiveMetadata = async () => ({ supported: true, idle: true, archived: false, revision: 'fixture-v1', lastUpdatedAt: 0 })
  host.archiveIdleSession = async ({ sessionId, beforeArchive }) => {
    if (!await beforeArchive(await host.archiveMetadata(sessionId))) return { status: 'skipped' }
    archived.push(sessionId)
    return { status: 'archived' }
  }
  const f = await makeFixture(t, {
    reviewer: { auto: false }, sessionHost: () => host,
    workspaces: [
      { id: WORKSPACE, title: 'alpha', path: '/fixture/alpha', sessionIds: ['s-alpha', 's-handler', 's-actor', 's-other'] },
      { id: 'ws-beta', title: 'beta', path: '/fixture/beta', sessionIds: ['s-beta'] },
    ],
    ...options,
  })
  const userSkillPath = join(f.root, 'user', 'SKILL.md')
  f.board.instructions = new ReviewInstructions({ userSkillPath, learning: f.board.learning })
  const definitions = createReviewTools(async () => f.board)
  const call = (name, args = {}, sessionId = 's-alpha') => {
    const tool = definitions.find(entry => entry.name === name)
    assert.ok(tool, name + ' must be registered')
    return tool.execute(args, { agent: { id: sessionId }, sessionId: 'untrusted-top-level-session' })
  }
  const submit = (extra = {}, sessionId = 's-alpha') => call('review_submit', { ...COMMIT, ...extra }, sessionId)
  const decide = (reviewId, decision = 'approved', extra = {}) => f.board.decide(OWNER, { workspaceId: WORKSPACE, reviewId, decision, ...extra })
  return { ...f, host, titles, reads, renames, archived, userSkillPath, definitions, call, submit, decide }
}

function completeArgs(samples, extra = {}) {
  return {
    task_completed: true, task_id: 'review-task-finished',
    results: samples.map(row => ({ sample_key: row.sampleKey, root_cause: '执行前范围核对遗漏。', lesson: LESSON, validation_summary: '隔离集成用例验证通过，未运行真实业务。' })),
    ...extra,
  }
}

async function approved(f) {
  const submitted = await f.submit()
  assert.equal(submitted.status, 'pending')
  await f.decide(submitted.reviewId)
  return submitted.reviewId
}

test('manual decisions bind after real lifecycle receipts and pending stays in the original handling session', async t => {
  const f = await fixture(t)
  for (const decision of ['approved', 'rejected']) {
    const submitted = await f.submit({ title: 'manual ' + decision })
    const outcome = await f.decide(submitted.reviewId, decision)
    const receipt = decision === 'approved' ? outcome.notify : outcome.rework
    assert.equal(receipt.ok, true)
    assert.equal(receipt.sessionId, 's-alpha')
    assert.equal(receipt.created, false)
    const samples = (await f.call('review_learning_pending')).samples.filter(row => row.reviewId === submitted.reviewId)
    assert.equal(samples.length, 1)
    assert.equal(samples[0].category, 'manual-decision')
    assert.equal(samples[0].outcome, decision)
    assert.equal(samples[0].sessionId, receipt.sessionId)
  }
  assert.equal((await f.call('review_learning_pending', {}, 's-other')).samples.length, 0)
  assert.equal((await f.call('review_learning_pending', {}, 's-beta')).samples.length, 0)
  assert.equal(f.host.log.created.length, 0)
  assert.equal(f.host.log.delivered.length, 2)
  assert.equal(f.board.learning.readGuidance({ workspaceId: WORKSPACE }).content, '')
})

test('owned failed report returns exact Host title receipt, keeps private evidence out of samples, and success retry retains failures', async t => {
  const f = await fixture(t), reviewId = await approved(f)
  await f.board.sessionArchive.recordCreated({ workspaceId: WORKSPACE, sessionId: 's-actor', created: true })
  const failed = await f.call('review_report_execution', { review_id: reviewId, ok: false, result: 'PRIVATE_EXECUTION_DETAIL' }, 's-actor')
  assert.equal(failed.status, 'execution_failed')
  assert.deepEqual(failed.learning, {
    samples: 'pending', failureTitle: { sessionId: 's-actor', selectedBy: 'execution-actor', status: 'marked', reason: 'title-prefixed' },
  })
  assert.deepEqual(f.renames, [{ sessionId: 's-actor', title: '【执行失败】失败报告任务' }])
  assert.equal(f.titles.get('s-alpha'), '原处理任务')
  const pending = await f.call('review_learning_pending', {}, 's-actor')
  assert.equal(pending.captureFailed, 0)
  assert.equal(pending.samples.length, 1)
  assert.equal(pending.samples[0].category, 'execution-failure')
  assert.equal(pending.samples[0].sessionId, 's-actor')
  assert.doesNotMatch(JSON.stringify(pending.samples), /PRIVATE|fix: login/)
  const manual = (await f.call('review_learning_pending')).samples
  assert.equal(manual.length, 1)
  assert.equal(manual[0].category, 'manual-decision')
  const succeeded = await f.call('review_report_execution', { review_id: reviewId, ok: true, result: 'MOCK_RETRY_SUCCESS' }, 's-actor')
  assert.equal(succeeded.status, 'executed')
  assert.equal(succeeded.learning.failureTitle, null)
  assert.deepEqual((await f.call('review_learning_pending', {}, 's-actor')).samples, pending.samples)
  assert.equal(f.renames.length, 1)
  assert.equal(f.host.log.created.length, 0)
  assert.equal(f.board.learning.readGuidance({ workspaceId: WORKSPACE }).content, '')
})

test('explicit completion rejects unfinished and wrong-session claims, generates guidance, invalidates old instructions and retries idempotently', async t => {
  const f = await fixture(t), reviewId = await approved(f)
  await f.call('review_report_execution', { review_id: reviewId, ok: true, result: 'MOCK_EXECUTION_SUCCESS' })
  const pending = await f.call('review_learning_pending')
  const args = completeArgs(pending.samples)
  const before = await f.board.instructions.read({ workspaceId: WORKSPACE })
  assert.equal(f.board.instructions.assertCurrentSync(before), true)
  await assert.rejects(f.call('review_learning_complete', { ...args, task_completed: false }), { code: 'INVALID' })
  await assert.rejects(f.call('review_learning_complete', args, 's-other'), { code: 'learning-session-mismatch' })
  await assert.rejects(f.call('review_learning_complete', { ...args, workspace_id: WORKSPACE }, 's-beta'), { code: 'FORBIDDEN' })
  assert.equal((await f.call('review_learning_pending')).samples.length, 1)
  assert.equal(f.board.instructions.assertCurrentSync(before), true)
  const completed = await f.call('review_learning_complete', args)
  assert.deepEqual(completed.completed, pending.samples.map(row => ({ sampleKey: row.sampleKey, status: 'completed' })))
  assert.equal((await f.call('review_learning_pending')).samples.length, 0)
  const guidance = f.board.learning.readGuidance({ workspaceId: WORKSPACE })
  assert.match(guidance.content, /NOT authorization/)
  assert.ok(guidance.content.includes(LESSON))
  const after = await f.board.instructions.read({ workspaceId: WORKSPACE })
  assert.ok(after.content.includes(LESSON))
  assert.notEqual(after.revision, before.revision)
  assert.equal(f.board.instructions.assertCurrentSync(before), false)
  assert.equal(f.board.instructions.assertCurrentSync(after), true)
  // makeClock advances on every access: this exercises the tool's newly generated
  // completedAt, not just a replay with an identical internal taskEnd object.
  assert.deepEqual(await f.call('review_learning_complete', args), completed)
  assert.equal(f.board.instructions.assertCurrentSync(after), true)
  await assert.rejects(f.call('review_learning_complete', { ...args, task_id: 'different-task' }), { code: 'learning-already-completed' })
  const changed = structuredClone(args)
  changed.results[0].lesson = '不同任务结论不得覆盖已记录样本。'
  await assert.rejects(f.call('review_learning_complete', changed), { code: 'learning-already-completed' })
  assert.equal(f.board.learning.readGuidance({ workspaceId: WORKSPACE }).revision, guidance.revision)
  assert.equal((await f.board.store.get(WORKSPACE, reviewId)).status, 'executed')
  assert.equal(f.host.log.created.length, 0)
  assert.equal(f.archived.length, 0)
})

test('learning never overwrites or appends into user skill override while retaining snapshot freshness checks', async t => {
  const f = await fixture(t)
  await mkdir(join(f.root, 'user'))
  const original = skill('USER_OVERRIDE_REQUIRES_HUMAN')
  await writeFile(f.userSkillPath, original)
  const reviewId = await approved(f)
  await f.call('review_report_execution', { review_id: reviewId, ok: true, result: 'MOCK_DONE' })
  const before = await f.board.instructions.read({ workspaceId: WORKSPACE })
  assert.equal(before.source, 'user')
  const pending = await f.call('review_learning_pending')
  await f.call('review_learning_complete', completeArgs(pending.samples))
  assert.equal(await readFile(f.userSkillPath, 'utf8'), original)
  const after = await f.board.instructions.read({ workspaceId: WORKSPACE })
  assert.equal(after.source, 'user')
  assert.equal(after.content, 'USER_OVERRIDE_REQUIRES_HUMAN')
  assert.doesNotMatch(after.content, /REVIEW_LEARNING_GUIDANCE/)
  const prompt=buildInstructionPrompt('gate',after,'Fixed approval-only schema',{})
  assert.ok(prompt.system.includes(LESSON))
  assert.ok(prompt.system.indexOf('USER_OVERRIDE_REQUIRES_HUMAN')<prompt.system.indexOf('SUBORDINATE_LEARNING_REFERENCE'))
  assert.match(prompt.system,/explicit user policy above always wins/)
  assert.notEqual(after.revision, before.revision)
  assert.equal(f.board.instructions.assertCurrentSync(before), false)
  assert.equal(f.board.instructions.assertCurrentSync(after), true)
  assert.ok(f.board.learning.readGuidance({ workspaceId: WORKSPACE }).content.includes(LESSON))
})

test('audited AI and manual approvals both notify once and execute through registered report tool without creating sessions', async t => {
  for (const authority of ['ai', 'user']) await t.test(authority, async t => {
    const f = await fixture(t)
    f.board.models = new ModelSettings({ memory: { gate: route, reviewer: route, describer: route, session: route } })
    let calls = 0
    f.board.setGateRunner(async () => { calls++; return JSON.stringify({ decision: authority === 'ai' ? 'approved' : 'manual', comment: 'fixture bounded review' }) })
    const submitted = await f.submit({ type: 'issue_mark', action: { description: 'sync bounded checklist', params: { issueId: 'A4A-2237', operation: 'checklist', checkedItems: ['fixture evidence'] } } })
    assert.equal(submitted.status, authority === 'ai' ? 'ai_approved' : 'pending')
    if (authority === 'user') await f.decide(submitted.reviewId)
    const row = await f.board.store.get(WORKSPACE, submitted.reviewId)
    assert.equal(row.rounds[0].decisions[0].by.kind, authority === 'ai' ? 'system' : 'user')
    assert.equal(row.rounds[0].notify.ok, true)
    assert.equal(row.rounds[0].notify.sessionId, 's-alpha')
    assert.equal(f.host.log.delivered.length, 1)
    assert.match(f.host.log.delivered[0].text, /review_report_execution/)
    await f.board.evaluateRiskPolicy(WORKSPACE, submitted.reviewId)
    assert.equal(calls, 1)
    assert.equal(f.host.log.delivered.length, 1)
    assert.equal((await f.call('review_report_execution', { review_id: submitted.reviewId, ok: true, result: 'MOCK_CHECKLIST_DONE' })).status, 'executed')
    const samples = (await f.call('review_learning_pending')).samples
    assert.equal(samples.length, authority === 'ai' ? 0 : 1)
    assert.equal(f.host.log.created.length, 0)
  })
})

test('new learning tools derive actor and workspace only from exec.agent, never top-level session fields', async () => {
  const calls = []
  const service = {
    sessionWorkspaceId: async id => { calls.push(['workspace', id]); return WORKSPACE },
    learningPending: async (actor, input) => { calls.push(['pending', actor, input]); return { samples: [] } },
    completeReviewLearning: async (actor, input) => { calls.push(['complete', actor, input]); return { completed: [] } },
  }
  const tools = createReviewTools(async () => service)
  const exec = { agent: { id: 'trusted-agent' }, sessionId: 'forged-session', session: { id: 'forged-nested' } }
  const sampleKey = 'a'.repeat(64)
  await tools.find(tool => tool.name === 'review_learning_pending').execute({}, exec)
  await tools.find(tool => tool.name === 'review_learning_complete').execute(completeArgs([{ sampleKey }]), exec)
  const expectedActor = { kind: 'ai', userId: null, sessionId: 'trusted-agent', device: 'host', via: 'tool', principal: null }
  assert.deepEqual(calls, [
    ['workspace', 'trusted-agent'], ['pending', expectedActor, { workspaceId: WORKSPACE }],
    ['workspace', 'trusted-agent'], ['complete', expectedActor, { workspaceId: WORKSPACE, taskCompleted: true, taskId: 'review-task-finished', results: [{ sampleKey, rootCause: '执行前范围核对遗漏。', lesson: LESSON, noRuleChangeReason: undefined, validationSummary: '隔离集成用例验证通过，未运行真实业务。' }] }],
  ])
})

test('owned failure actor and watchdog processing session remain archive-protected even when neither is a notification receipt', async t => {
  const f = await fixture(t)
  for (const id of ['s-actor', 's-handler', 's-other']) await f.board.sessionArchive.recordCreated({ workspaceId: WORKSPACE, sessionId: id, created: true })
  const actorReview = await approved(f)
  await f.call('review_report_execution', { review_id: actorReview, ok: false, result: 'MOCK_FAILED' }, 's-actor')
  const processingReview = await approved(f)
  // A persisted current processing identity is authoritative independently of
  // notification/origin; seed it as a stored migration-shaped record.
  await f.board.store.update(WORKSPACE, processingReview, current => {
    const failure = { kind: 'execution', reason: 'no-report', sessionId: 's-handler', retryable: true, at: f.clock.date().toISOString() }
    return { ...current, status: 'execution_failed', processingFailure: failure, rounds: current.rounds.map(round => ({ ...round, processingFailure: failure })) }
  })
  const stored = await f.board.store.get(WORKSPACE, processingReview)
  const captured = await f.board.captureReviewOutcome(stored)
  assert.deepEqual(captured.failureTitle, { sessionId: 's-handler', selectedBy: 'processing-failure', status: 'marked', reason: 'title-prefixed' })
  const samples = (await f.call('review_learning_pending', {}, 's-handler')).samples
  assert.equal(samples.length, 1)
  assert.equal(samples[0].category, 'processing-failure')
  const maintenance = await f.board.maintainReviewSessions(WORKSPACE)
  assert.equal(maintenance.failed, 0)
  assert.equal(maintenance.archived, 1)
  assert.deepEqual(f.archived, ['s-other'], 'positive control archives while both current failure identities stay protected')
  assert.deepEqual(f.renames.map(row => row.sessionId), ['s-actor', 's-handler'])
  assert.equal(f.host.log.created.length, 0)
})
