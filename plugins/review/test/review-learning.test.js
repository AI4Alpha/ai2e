import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, readFile, readdir, stat, writeFile, symlink, link, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { ReviewStore } from '../lib/store.js'
import { ReviewLearning, extractReviewSamples, LEARNING_LIMITS } from '../lib/review-learning.js'

const at = '2026-11-23T08:00:00.000Z', ended = '2026-11-23T09:00:00.000Z'
function fixtureReview() {
  return { id: 'abcdefghijklmnop', workspaceId: 'ws-alpha', type: 'commit', title: 'business title', source: { sessionId: 'session-source' }, rounds: [{ n: 1, submittedAt: at, content: 'EXTERNAL PRIVATE BODY', summary: 'PRIVATE SUMMARY', evidence: 'token=PRIVATE_EXTERNAL_VALUE', action: { description: 'PRIVATE ACTION' }, decisions: [{ by: { kind: 'user' }, decision: 'approved', at, comment: 'PRIVATE USER COMMENT' }], executions: [], notify: { ok: true, sessionId: 'session-handle' } }] }
}
async function setup(t, options = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'review-learning-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = new ReviewStore({ root })
  return { root, store, learning: new ReviewLearning({ store, verifyTaskCompletion: () => true, ...options }) }
}
function completion(row, extra = {}) {
  return { sampleKey: row.sampleKey, rootCause: '遗漏了执行前范围核对。', lesson: '处理申请前先核对当前范围与实际对象是否一致。', validationSummary: '独立回归用例通过；没有运行真实业务。', ...extra }
}
function taskInput(rows, extra = {}) {
  return { workspaceId: 'ws-alpha', sessionId: 'session-handle', taskEnd: { kind: 'task-end', taskId: 'explicit-declaration', sessionId: 'session-handle', completedAt: ended }, results: rows.map(row => completion(row)), ...extra }
}
const code = expected => error => error.code === expected
async function ledgerPath(root) { return join(root, '_learning', (await readdir(join(root, '_learning'))).find(name => name.endsWith('.json'))) }

test('pure extraction covers every round user decision and failure, not system decisions or successes', () => {
  const review = fixtureReview(), round = review.rounds[0]
  round.decisions.push({ by: { kind: 'system' }, decision: 'approved', at })
  round.executions.push({ ok: false, result: 'PRIVATE RESULT', by: { sessionId: 'session-failed' }, at }, { ok: true, result: 'success', at })
  round.processingFailure = { kind: 'execution', reason: 'PRIVATE FAILURE', at, sessionId: 'session-failed' }
  review.processingFailure = structuredClone(round.processingFailure)
  review.processingFailureHistory = [structuredClone(round.processingFailure)]
  review.rounds.push({ n: 2, submittedAt: ended, content: 'new', decisions: [{ by: { kind: 'user' }, decision: 'rejected', at: ended }], executions: [], rework: { sessionId: 'session-repair' } })
  const samples = extractReviewSamples(review)
  assert.equal(samples.length, 4)
  assert.equal(samples.filter(row => row.category === 'manual-decision').length, 2)
  assert.equal(samples.find(row => row.category === 'execution-failure').sessionId, 'session-failed')
  assert.equal(samples.find(row => row.round === 2).sessionId, 'session-repair')
  assert.doesNotMatch(JSON.stringify(samples), /PRIVATE|EXTERNAL|business title/)
  assert.deepEqual(samples, extractReviewSamples(structuredClone(review)))
  const reordered = structuredClone(review); reordered.rounds[0].action = { ...reordered.rounds[0].action }
  assert.deepEqual(samples, extractReviewSamples(reordered))
})

test('idempotence keys survive lifecycle changes and separate workspace, review, round, version and result', () => {
  const review = fixtureReview(), original = extractReviewSamples(review)[0]
  const changedTitle = structuredClone(review); changedTitle.title = 'resubmission title'; changedTitle.status = 'executed'
  assert.equal(extractReviewSamples(changedTitle)[0].sampleKey, original.sampleKey)
  for (const mutate of [r => { r.workspaceId = 'ws-beta' }, r => { r.id = 'abcdefghijklmnox' }, r => { r.rounds[0].n = 2 }, r => { r.rounds[0].content = 'changed' }, r => { r.rounds[0].decisions[0].at = ended }]) {
    const next = structuredClone(review); mutate(next)
    assert.notEqual(extractReviewSamples(next)[0].sampleKey, original.sampleKey)
  }
})

test('sync preserves pending failures after successful retry and stores no business evidence', async t => {
  const { learning, root } = await setup(t), review = fixtureReview()
  review.rounds[0].executions = [{ ok: false, result: 'PRIVATE RESULT', by: { sessionId: 'session-handle' }, at }]
  await learning.syncReview({ review })
  review.status = 'executed'; review.rounds[0].executions.push({ ok: true, result: 'success', at: ended })
  await Promise.all(Array.from({ length: 5 }, () => learning.syncReview({ review })))
  assert.equal(learning.listPending({ workspaceId: 'ws-alpha' }).length, 2)
  const raw = await readFile(await ledgerPath(root), 'utf8')
  assert.doesNotMatch(raw, /PRIVATE|EXTERNAL|business title|success/)
  assert.equal(learning.readGuidance({ workspaceId: 'ws-alpha' }).content, '')
})

test('only explicit bound task end with trusted verifier completes samples; idle and reportExecution do not', async t => {
  let verified = 0
  const { learning, store } = await setup(t, { verifyTaskCompletion: input => { verified++; return input.taskEnd.taskId === 'explicit-declaration' } })
  const rows = await learning.syncReview({ review: fixtureReview() })
  const unavailable = new ReviewLearning({ store })
  await assert.rejects(unavailable.completeTask(taskInput(rows)), code('learning-task-not-completed'))
  for (const kind of ['idle', 'reportExecution']) await assert.rejects(learning.completeTask(taskInput(rows, { taskEnd: { kind, taskId: 'explicit-declaration', sessionId: 'session-handle', completedAt: ended } })), code('learning-task-end-required'))
  await assert.rejects(learning.completeTask(taskInput(rows, { sessionId: 'session-other' })), code('learning-task-end-required'))
  const before = learning.readGuidance({ workspaceId: 'ws-alpha' })
  assert.equal(learning.assertCurrentSync(before), true)
  const completed = await learning.completeTask(taskInput(rows))
  assert.equal(completed[0].status, 'completed'); assert.equal(verified, 1)
  assert.equal(learning.listPending({ workspaceId: 'ws-alpha' }).length, 0)
  const guidance = learning.readGuidance({ workspaceId: 'ws-alpha' })
  assert.match(guidance.content, /NOT authorization/); assert.match(guidance.content, /用户|user skill overrides/)
  assert.equal(learning.assertCurrentSync(before), false); assert.equal(learning.assertCurrentSync(guidance), true)
  assert.equal(learning.assertCurrentSync({ ...guidance, content: 'forged' }), false)
  assert.deepEqual(await learning.completeTask(taskInput(rows)), completed); assert.equal(verified, 1)
  await assert.rejects(learning.completeTask(taskInput(rows, { results: [completion(rows[0], { lesson: '不同经验不能覆盖旧收据。' })] })), code('learning-already-completed'))
})

test('no-rule-change reason records actual validation without inventing an optimization', async t => {
  const { learning } = await setup(t), rows = await learning.syncReview({ review: fixtureReview() })
  const before = learning.readGuidance({ workspaceId: 'ws-alpha' })
  const results = [completion(rows[0], { lesson: undefined, noRuleChangeReason: '此次为临时环境故障，现有规则无需修改。' })]
  const done = await learning.completeTask(taskInput(rows, { results }))
  assert.equal(done[0].completion.noRuleChangeReason, results[0].noRuleChangeReason)
  assert.equal(learning.readGuidance({ workspaceId: 'ws-alpha' }).content, '')
  assert.equal(learning.assertCurrentSync(before), true)
})

test('unbound manual requests remain pending; only existing original session can bind', async t => {
  const { learning } = await setup(t), review = fixtureReview(); delete review.rounds[0].notify; delete review.source.sessionId
  const rows = await learning.syncReview({ review })
  assert.equal(rows[0].sessionId, null)
  await assert.rejects(learning.completeTask(taskInput(rows)), code('learning-session-mismatch'))
  await assert.rejects(learning.bindSession({ review, sessionId: 'arbitrary-session', sampleKeys: [rows[0].sampleKey] }), code('learning-session-mismatch'))
  review.source.sessionId = 'session-source'
  await learning.bindSession({ review, sessionId: 'session-source', sampleKeys: [rows[0].sampleKey] })
  assert.equal(learning.listPending({ workspaceId: 'ws-alpha', sessionId: 'session-source' }).length, 1)
})

test('manual decisions without receipt use round conversation before review source, with no session creation', async t => {
  const { learning } = await setup(t), review = fixtureReview()
  delete review.rounds[0].notify
  review.rounds[0].decisions[0].decision = 'rejected'
  review.rounds[0].origin = { conversation: { sessionId: 'original-round-session' } }
  assert.equal((await learning.syncReview({ review }))[0].sessionId, 'original-round-session')
  const other = fixtureReview(); other.id = 'abcdefghijklmnox'; delete other.rounds[0].notify
  assert.equal((await learning.syncReview({ review: other }))[0].sessionId, 'session-source')
})

test('completion input is bounded, requires root cause and validation, rejects secrets and unknown samples', async t => {
  const { learning, root } = await setup(t), rows = await learning.syncReview({ review: fixtureReview() })
  for (const extra of [{ rootCause: '' }, { validationSummary: '' }, { lesson: '长'.repeat(801) }, { lesson: undefined }, { noRuleChangeReason: '同时两个结果不允许。' }, { lesson: 'token=very-private' }, { lesson: 'https://example.com/raw' }, { lesson: '/private/secret' }]) {
    await assert.rejects(learning.completeTask(taskInput(rows, { results: [completion(rows[0], extra)] })))
  }
  await assert.rejects(learning.completeTask(taskInput(rows, { results: [completion({ sampleKey: 'a'.repeat(64) })] })), code('learning-session-mismatch'))
  await assert.rejects(learning.completeTask(taskInput(rows, { results: [completion(rows[0]), completion(rows[0])] })), code('learning-duplicate-result'))
  assert.doesNotMatch(await readFile(await ledgerPath(root), 'utf8'), /very-private|example.com/)
})

test('guidance is bounded, independent per workspace and derived only from completed samples', async t => {
  const { learning } = await setup(t), review = fixtureReview()
  review.rounds[0].executions = Array.from({ length: 25 }, (_, i) => ({ ok: false, at: new Date(Date.parse(at) + i * 1000).toISOString(), by: { sessionId: 'session-handle' } }))
  const rows = await learning.syncReview({ review })
  await learning.completeTask(taskInput(rows, { results: rows.map((row, index) => completion(row, { lesson: '先核对范围。编号 ' + index })) }))
  const guidance = learning.readGuidance({ workspaceId: 'ws-alpha' })
  assert.equal(guidance.content.split('\n').filter(line => line.startsWith('- ')).length, LEARNING_LIMITS.guidanceEntries)
  assert.ok(Buffer.byteLength(guidance.content) <= LEARNING_LIMITS.guidanceBytes)
  assert.equal(learning.readGuidance({ workspaceId: 'ws-beta' }).content, '')
  assert.equal(learning.assertCurrentSync({ ...guidance, workspaceId: 'ws-beta' }), false)
})

test('persistence uses private modes, atomic replacement and reentrant workspace exclusion', async t => {
  const { learning, store, root } = await setup(t)
  const rows = await store.workspaceExclusive('ws-alpha', () => learning.syncReview({ review: fixtureReview() }))
  const file = await ledgerPath(root), oldInode = (await stat(file)).ino
  assert.equal((await stat(join(root, '_learning'))).mode & 0o777, 0o700)
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  await learning.completeTask(taskInput(rows))
  assert.notEqual((await stat(file)).ino, oldInode)
  assert.deepEqual((await readdir(join(root, '_learning'))).filter(name => name.includes('.tmp-')), [])
  const fresh = new ReviewLearning({ store })
  assert.match(fresh.readGuidance({ workspaceId: 'ws-alpha' }).content, /核对/)
})

test('reject traversal, symlink roots/directories/files, hardlinks and corrupted ledger', async t => {
  const { learning, root, store } = await setup(t)
  for (const workspaceId of ['../escape', '/outside', 'x/../../y']) assert.throws(() => learning.readGuidance({ workspaceId }), code('learning-invalid-identity'))
  const outside = join(root, 'outside'); await mkdir(outside)
  await symlink(outside, join(root, '_learning'))
  await assert.rejects(learning.syncReview({ review: fixtureReview() }), code('learning-invalid-path'))
  await rm(join(root, '_learning'))
  await learning.syncReview({ review: fixtureReview() })
  const file = await ledgerPath(root), saved = await readFile(file)
  await rm(file); await writeFile(join(outside, 'data'), saved, { mode: 0o600 }); await symlink(join(outside, 'data'), file)
  assert.throws(() => learning.readGuidance({ workspaceId: 'ws-alpha' }), code('learning-invalid-path'))
  await rm(file); await link(join(outside, 'data'), file)
  assert.throws(() => learning.readGuidance({ workspaceId: 'ws-alpha' }), code('learning-invalid-path'))
  await rm(file); await writeFile(file, '{bad json')
  assert.throws(() => learning.readGuidance({ workspaceId: 'ws-alpha' }), code('learning-invalid-state'))
  assert.equal(learning.assertCurrentSync({ workspaceId: 'ws-alpha', revision: 'a'.repeat(64) }), false)
  const alias = join(root, 'root-alias'); await symlink(outside, alias)
  const aliased = new ReviewLearning({ store: new ReviewStore({ root: alias }) })
  await assert.rejects(aliased.syncReview({ review: fixtureReview() }), code('learning-invalid-path'))
  store.root = outside
  assert.throws(() => learning.readGuidance({ workspaceId: 'ws-alpha' }), code('learning-root-changed'))
})

test('independent processes deduplicate concurrent extraction and complete distinct samples without lost updates', async t => {
  const { learning, root } = await setup(t), review = fixtureReview()
  review.rounds[0].executions.push({ ok: false, at, by: { sessionId: 'session-handle' } })
  const storeUrl = new URL('../lib/store.js', import.meta.url).href, learningUrl = new URL('../lib/review-learning.js', import.meta.url).href
  async function worker(mode, index) {
    const source = 'import {ReviewStore} from ' + JSON.stringify(storeUrl) + ';import {ReviewLearning} from ' + JSON.stringify(learningUrl) + ';const l=new ReviewLearning({store:new ReviewStore({root:process.env.ROOT}),verifyTaskCompletion:()=>true});const r=' + JSON.stringify(review) + ';await l.syncReview({review:r});if(process.env.MODE==="complete"){const rows=l.listPending({workspaceId:"ws-alpha"});const all=' + JSON.stringify(extractReviewSamples(review)) + ';const key=all[Number(process.env.INDEX)].sampleKey;const row=rows.find(r=>r.sampleKey===key);if(row)await l.completeTask(' + JSON.stringify(taskInput([])) .replace('"results":[]', '"results":[{...'+JSON.stringify(completion({ sampleKey: 'a'.repeat(64) })) + ',sampleKey:key}]') + ')}'
    const child = spawn(process.execPath, ['--input-type=module', '-e', source], { env: { ...process.env, ROOT: root, MODE: mode, INDEX: String(index) } })
    let stderr = ''; child.stderr.on('data', data => { stderr += data })
    await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', exit => exit === 0 ? resolve() : reject(Error(stderr))) })
  }
  await Promise.all(Array.from({ length: 4 }, (_, i) => worker('sync', i)))
  assert.equal(learning.listPending({ workspaceId: 'ws-alpha' }).length, 2)
  await Promise.all([worker('complete', 0), worker('complete', 1)])
  assert.equal(learning.listPending({ workspaceId: 'ws-alpha' }).length, 0)
  const state = JSON.parse(await readFile(await ledgerPath(root), 'utf8'))
  assert.equal(state.samples.length, 2); assert.ok(state.samples.every(row => row.status === 'completed'))
})
