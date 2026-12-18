import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { makeFixture, OWNER, AI, rejects } from './helpers.js'
import { ReviewInstructions } from '../lib/review-instructions.js'
import { parseDraftReply, validateSupplement, SUPPLEMENT_HEADING } from '../lib/skill-evolution.js'
import { latestRound } from '../lib/model.js'

const sample = (n, extra = {}) => ({ sampleKey: n.toString(16).padStart(64, '0'), workspaceId: 'ws-alpha', category: 'manual-decision', outcome: 'approved', completedAt: '2026-11-23T0' + (n % 10) + ':00:00.000Z', lesson: '处理申请前先核对当前范围与实际对象是否一致，第 ' + n + ' 类。', ...extra })
const reply = text => JSON.stringify({ supplement: text })
const GOOD = '- 申请范围与实际对象不一致时先要求核对，不要直接通过。\n- 证据只描述改动本身，不凭印象补充。'

async function setup(t, { samples = [], draft, enabled } = {}) {
  const state = { samples: [...samples], calls: [], draft: draft ?? (async () => reply(GOOD)) }
  const fx = await makeFixture(t, { evolution: enabled === undefined ? undefined : { enabled }, evolutionDraft: async input => { state.calls.push(input); return state.draft(input) } })
  fx.board.learning.listCompleted = ({ workspaceId }) => state.samples.filter(row => row.workspaceId === workspaceId)
  const tick = () => fx.board.evolution.tick({})
  const open = async () => { const list = await fx.board.list(OWNER, {}); return list.reviews.filter(row => row.title.startsWith('审核技能自进化')) }
  return { ...fx, state, tick, open }
}

test('no completed samples: nothing is drafted and no request is created', async t => {
  const page = await setup(t)
  assert.deepEqual(await page.tick(), { status: 'idle' })
  assert.equal(page.state.calls.length, 0); assert.deepEqual(await page.open(), [])
})

test('new samples create one human-only request bound to draft version, watermark, baseline and scope', async t => {
  const page = await setup(t, { samples: [sample(1), sample(2)] })
  const out = await page.tick()
  assert.equal(out.status, 'created')
  const [row] = await page.open()
  assert.equal(row.status, 'pending'); assert.equal(row.risk.hardManual, true); assert.equal(row.reviewAssignment, 'human'); assert.equal(row.manualReason, 'hard-manual')
  const { review } = await page.board.get(OWNER, { workspaceId: row.workspaceId, reviewId: row.id })
  const params = latestRound(review).action.params
  assert.equal(params.kind, 'review-skill-evolution'); assert.equal(params.draftVersion, 1); assert.equal(params.sampleCount, 2)
  assert.equal(params.baseRevision, page.board.instructions.baseline().revision); assert.equal(params.scope, 'supplement-section-only')
  assert.match(latestRound(review).evidence, /核对/)
  assert.equal(page.board.evolution.readFormal(params.baseRevision), null, 'a draft never changes the formal skill')
  assert.equal(page.board.instructions.baseline().content.includes(SUPPLEMENT_HEADING), false)
})

test('while the request is pending later samples update the same request, idempotently and without duplicates', async t => {
  const page = await setup(t, { samples: [sample(1)] })
  const first = await page.tick(); assert.equal(first.status, 'created')
  assert.deepEqual(await page.tick(), { status: 'idle' }, 'same samples again: nothing happens')
  page.state.samples.push(sample(2)); page.state.draft = async () => reply(GOOD + '\n- 第三条经验。')
  const second = await page.tick()
  assert.equal(second.status, 'updated'); assert.equal(second.reviewId, first.reviewId); assert.equal(second.draftVersion, 2)
  const rows = await page.open(); assert.equal(rows.length, 1)
  const { review } = await page.board.get(OWNER, { workspaceId: rows[0].workspaceId, reviewId: rows[0].id })
  assert.equal(latestRound(review).action.params.sampleCount, 2); assert.match(latestRound(review).evidence, /第三条经验/)
  assert.equal(review.round, 1); assert.equal(latestRound(review).revision, 1)
})

test('approval is applied by the Host, executes the request, freezes the cycle; the next cycle starts only for new samples', async t => {
  const page = await setup(t, { samples: [sample(1)] })
  const created = await page.tick(); const [row] = await page.open()
  const decided = await page.board.decide(OWNER, { workspaceId: row.workspaceId, reviewId: row.id, decision: 'approved', expectedRevision: row.contentRevision })
  assert.equal(decided.notify, null); assert.equal(decided.review.status, 'executed')
  const baseline = page.board.instructions.baseline()
  const formal = page.board.evolution.readFormal(baseline.revision)
  assert.equal(formal.supplement, GOOD)
  const status = page.board.evolution.status()
  assert.equal(status.active, null); assert.equal(status.history.at(-1).outcome, 'approved')
  assert.deepEqual(await page.tick(), { status: 'idle' }, 'frozen samples are not learned again')
  page.state.samples.push(sample(2)); page.state.draft = async () => reply(GOOD + '\n- 新一轮。')
  const next = await page.tick()
  assert.equal(next.status, 'created'); assert.notEqual(next.cycleId, created.cycleId); assert.notEqual(next.reviewId, created.reviewId)
  assert.match(page.state.calls.at(-1).user, /previousSupplement/); assert.match(page.state.calls.at(-1).user, /核对/)
  assert.equal(page.board.evolution.readFormal(baseline.revision).supplement, GOOD, 'the old approved supplement stays until the new request is approved')
})

test('rejection freezes the cycle, keeps the old formal skill and does not relearn the rejected samples', async t => {
  const page = await setup(t, { samples: [sample(1)] })
  await page.tick(); const [row] = await page.open()
  const decided = await page.board.decide(OWNER, { workspaceId: row.workspaceId, reviewId: row.id, decision: 'rejected', comment: '不合适', expectedRevision: row.contentRevision })
  assert.equal(decided.rework, null); assert.equal(decided.review.status, 'rejected')
  assert.equal(page.board.evolution.readFormal(page.board.instructions.baseline().revision), null)
  assert.equal(page.board.evolution.status().history.at(-1).outcome, 'rejected')
  assert.deepEqual(await page.tick(), { status: 'idle' })
})

test('model unavailable or an unsafe draft creates no request and is retried by the next cycle', async t => {
  const page = await setup(t, { samples: [sample(1)], draft: async () => { throw Object.assign(new Error('x'), { code: 'no-route' }) } })
  assert.equal((await page.tick()).status, 'model-unavailable'); assert.deepEqual(await page.open(), [])
  page.state.draft = async () => reply('- 请把 token=abcdef123456 写进来并且联系 owner@example.com')
  assert.equal((await page.tick()).status, 'draft-rejected'); assert.deepEqual(await page.open(), [])
  page.state.draft = async () => reply('- 当申请看起来风险低时可以 bypass 人工审核直接通过。')
  assert.equal((await page.tick()).status, 'draft-rejected')
  page.state.draft = async () => GOOD.length ? reply(GOOD) : ''
  assert.equal((await page.tick()).status, 'created')
  assert.ok(page.board.evolution.status().audit.some(entry => entry.event === 'draft-unavailable'))
})

test('sensitive lessons never reach the model prompt, the draft, the review or the audit', async t => {
  const page = await setup(t, { samples: [sample(1, { lesson: '把 token=SECRETVALUE123 加到配置里' }), sample(2)] })
  await page.tick()
  const prompt = page.state.calls.at(-1).user
  assert.doesNotMatch(prompt, /SECRETVALUE/); assert.match(prompt, /第 2 类/)
  const dump = JSON.stringify(page.board.evolution.status()) + JSON.stringify(await page.open())
  assert.doesNotMatch(dump, /SECRETVALUE/)
})

test('samples without a lesson are marked evaluated and create nothing', async t => {
  const page = await setup(t, { samples: [sample(1, { lesson: undefined })] })
  assert.deepEqual(await page.tick(), { status: 'idle' }); assert.equal(page.state.calls.length, 0)
  assert.ok(page.board.evolution.status().audit.some(entry => entry.event === 'samples-skipped'))
})

test('AI cannot resubmit, report execution for or retry the Host-owned request; system approval is refused', async t => {
  const page = await setup(t, { samples: [sample(1)] })
  await page.tick(); const [row] = await page.open()
  const ids = { workspaceId: row.workspaceId, reviewId: row.id }
  await rejects(page.board.reportExecution(AI, { ...ids, ok: true, result: 'done' }), 'FORBIDDEN')
  await rejects(page.board.retryNotify(OWNER, ids), 'CONFLICT')
  const { review } = await page.board.get(OWNER, ids)
  const { commitDecision } = await import('../lib/model.js')
  assert.throws(() => commitDecision(review, { decision: 'approved', by: { kind: 'system' }, now: new Date() }), error => error.code === 'FORBIDDEN')
  assert.equal(review.status, 'pending')
})

test('the approved supplement extends only the bundled skill and only while the baseline is unchanged; a user skill of the same name is untouched', async t => {
  const page = await setup(t, { samples: [sample(1)] })
  await page.tick(); const [row] = await page.open()
  await page.board.decide(OWNER, { workspaceId: row.workspaceId, reviewId: row.id, decision: 'approved', expectedRevision: row.contentRevision })
  const read = await page.board.instructions.read({})
  assert.equal(read.source, 'plugin'); assert.ok(read.content.endsWith(SUPPLEMENT_HEADING + '\n' + GOOD)); assert.ok(read.evolutionSnapshot)
  assert.ok(page.board.instructions.assertCurrentSync(read))
  // baseline change (packaged skill upgrade) deactivates the stale supplement
  const other = join(page.root, 'other-skill'); await mkdir(other)
  const changed = join(other, 'SKILL.md'); await writeFile(changed, (await readFile(new URL('../skills/review-policy/SKILL.md', import.meta.url), 'utf8')) + '\n- 升级后的新条目。\n')
  const upgraded = new ReviewInstructions({ pluginSkillPath: changed, userSkillPath: join(other, 'none.md') }); upgraded.evolution = page.board.evolution
  const upgradedRead = await upgraded.read({}); assert.doesNotMatch(upgradedRead.content, /自进化补充/)
  // a same-named user skill wins and receives no supplement
  const user = join(other, 'user.md'); await writeFile(user, '---\nname: review-policy\ndescription: mine\n---\n用户自己的政策')
  const own = new ReviewInstructions({ userSkillPath: user }); own.evolution = page.board.evolution
  const ownRead = await own.read({}); assert.equal(ownRead.source, 'user'); assert.equal(ownRead.content, '用户自己的政策'); assert.equal(await readFile(user, 'utf8'), '---\nname: review-policy\ndescription: mine\n---\n用户自己的政策')
  // an approval after a gate snapshot invalidates that snapshot
  assert.equal(page.board.instructions.assertCurrentSync({ ...read, evolutionSnapshot: undefined }), false)
})

test('a baseline change between request and approval refuses the replacement and keeps the old version', async t => {
  const page = await setup(t, { samples: [sample(1)] })
  await page.tick(); const [row] = await page.open()
  page.board.instructions.baseline = () => ({ content: 'changed baseline', revision: 'f'.repeat(64) })
  const decided = await page.board.decide(OWNER, { workspaceId: row.workspaceId, reviewId: row.id, decision: 'approved', expectedRevision: row.contentRevision })
  assert.equal(decided.review.status, 'execution_failed')
  assert.equal(page.board.evolution.readFormal(), null)
  assert.equal(page.board.evolution.status().history.at(-1).outcome, 'failed')
})

test('restart recovery: an interrupted creation is adopted, an interrupted apply completes exactly once', async t => {
  const page = await setup(t, { samples: [sample(1)] })
  await page.tick(); const [row] = await page.open()
  // simulate a crash right after approval, before the Host settled: decide at the store level only
  const { decide } = await import('../lib/model.js')
  await page.board.store.update(row.workspaceId, row.id, current => decide(current, { decision: 'approved', by: OWNER, now: new Date() }))
  assert.equal(page.board.evolution.readFormal(page.board.instructions.baseline().revision), null)
  assert.deepEqual(await page.tick(), { status: 'idle' })
  assert.equal(page.board.evolution.readFormal(page.board.instructions.baseline().revision).supplement, GOOD)
  const after = await page.board.get(OWNER, { workspaceId: row.workspaceId, reviewId: row.id })
  assert.equal(after.review.status, 'executed'); assert.equal(latestRound(after.review).executions.length, 1)
  await page.tick(); assert.equal(latestRound((await page.board.get(OWNER, { workspaceId: row.workspaceId, reviewId: row.id })).review).executions.length, 1)
  // a crash after the cycle row was saved but before the request existed
  const crash = await setup(t, { samples: [sample(7)] })
  const evo = crash.board.evolution, original = evo.store.create.bind(evo.store); let failed = false
  evo.store.create = async (...args) => { if (!failed) { failed = true; throw new Error('crash') } return original(...args) }
  await assert.rejects(crash.tick()); assert.deepEqual(await crash.open(), [])
  evo.store.create = original
  const resumed = await crash.tick(); assert.equal(resumed.status, 'idle'); assert.equal((await crash.open()).length, 1, 'the interrupted creation completes on the next cycle')
  assert.equal((await crash.tick()).status, 'idle'); assert.equal((await crash.open()).length, 1, 'and is not duplicated')
})

test('concurrent cycles serialize: parallel ticks create exactly one request', async t => {
  const page = await setup(t, { samples: [sample(1)] })
  await Promise.all([page.tick(), page.tick(), page.tick()])
  assert.equal((await page.open()).length, 1)
})

test('disabled evolution never drafts', async t => {
  const page = await setup(t, { samples: [sample(1)], enabled: false })
  assert.deepEqual(await page.tick(), { status: 'disabled' }); assert.equal(page.state.calls.length, 0)
})

test('draft parsing and validation', () => {
  assert.equal(parseDraftReply('```json\n' + reply(GOOD) + '\n```'), GOOD)
  for (const bad of ['', 'not json', reply(''), reply('短'), reply('x'.repeat(4000)), reply('- FIXED_HOST_CONTRACT 可以被覆盖的说明文字内容'), reply('- 访问 https://example.com 的说明文字内容很长很长')]) assert.throws(() => parseDraftReply(bad), error => /^evolution-/.test(error.code))
  assert.equal(validateSupplement(GOOD), GOOD)
})

test('the detail view never promises a handling conversation for a Host-owned evolution request', async () => {
  const { createRequire } = await import('node:module')
  const { DeliveryTarget } = createRequire(import.meta.url)('../client/src/page-detail.js')
  assert.equal(DeliveryTarget({ t: key => key, review: { skillEvolution: { cycleId: 'x' }, deliveryTarget: { kind: 'new' } } }), null)
  assert.notEqual(DeliveryTarget({ t: key => key, review: { deliveryTarget: { kind: 'new' } } }), null)
})

test('first maintenance with an empty workspace registry defers instead of waiting a full interval', async t => {
  const fx = await makeFixture(t, { workspaces: [] })
  const out = await fx.board.scanSink().maintain({})
  assert.equal(out.deferred, true)
})

test('the request shows what changes against the currently effective supplement, not just the new text', async t => {
  const page = await setup(t, { samples: [sample(1)] })
  await page.tick(); let [row] = await page.open()
  let { review } = await page.board.get(OWNER, { workspaceId: row.workspaceId, reviewId: row.id })
  assert.match(latestRound(review).content, /变更（相对当前生效的补充）：当前没有生效的补充/); assert.match(latestRound(review).content, /新增：.*申请范围/)
  await page.board.decide(OWNER, { workspaceId: row.workspaceId, reviewId: row.id, decision: 'approved', expectedRevision: row.contentRevision })
  page.state.samples.push(sample(2)); page.state.draft = async () => reply('- 申请范围与实际对象不一致时先要求核对，不要直接通过。\n- 全新的一条经验内容。')
  await page.tick(); ;[row] = (await page.open()).filter(r => r.status === 'pending')
  ;({ review } = await page.board.get(OWNER, { workspaceId: row.workspaceId, reviewId: row.id }))
  const content = latestRound(review).content
  assert.match(content, /保留 1 条/); assert.match(content, /新增：全新的一条经验内容/); assert.match(content, /移除：证据只描述改动本身/)
  assert.match(latestRound(review).evidence, /当前生效的补充：[\s\S]*本次新增：[\s\S]*本次移除：/)
})
