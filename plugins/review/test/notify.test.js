// 通过后通知：向来源对话投递「已通过，请执行」；成功、对话不存在、投递失败（不撤销通过）、不重复、可关闭。
import test from 'node:test'
import assert from 'node:assert/strict'
import { approvalMessage } from '../lib/service.js'
import { commitDecision, contentRevision, markProcessingFailure } from '../lib/model.js'
import { AI, COMMIT, OWNER, makeFixture, makeSessionHost, rejects } from './helpers.js'

const submit = (fx, extra = {}) => fx.board.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT, ...extra })
const approve = (fx, reviewId) => fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId, decision: 'approved' })

test('通过后向来源对话投递：含审核单 id、标题、已批准的动作和回报方法；结果记入该轮', async (t) => {
  const host = makeSessionHost()
  const fx = await makeFixture(t, { sessionHost: () => host })
  const { reviewId } = await submit(fx)
  const out = await approve(fx, reviewId)
  assert.equal(host.log.delivered.length, 1)
  assert.equal(host.log.created.length, 0, '有来源对话时不新开')
  const { sessionId, text } = host.log.delivered[0]
  assert.equal(sessionId, 's-alpha')
  for (const part of [reviewId, 'fix: login', '已通过，请执行已批准的动作，然后调用 review_report_execution 回报', 'git commit', '["git","commit","-m","fix: login"]']) assert.ok(text.includes(part), part)
  assert.deepEqual([out.notify.ok, out.notify.sessionId], [true, 's-alpha'])
  const round = out.review.rounds[0]
  assert.equal(round.notify.ok, true)
  assert.equal(round.notify.decisionAt, round.decisions.at(-1).at)
  assert.ok(round.notify.at)
})

test('高风险的审核单同样通知（动作仍按已批准内容执行），并提示这是高风险', async (t) => {
  const host = makeSessionHost()
  const fx = await makeFixture(t, { sessionHost: () => host })
  const { reviewId } = await submit(fx, { action: { description: 'deploy', argv: ['npm', 'run', 'deploy', '--', 'production'] } })
  const out = await approve(fx, reviewId)
  assert.equal(out.review.rounds[0].risk.level, 'high')
  assert.equal(host.log.delivered.length, 1)
  assert.match(host.log.delivered[0].text, /高风险/)
})

test('来源对话已不存在：新开对话投递并记入该轮；新开也失败时通过仍有效、记录错误', async (t) => {
  const host = makeSessionHost({ gone: new Set(['s-alpha']) })
  const fx = await makeFixture(t, { sessionHost: () => host })
  const { reviewId } = await submit(fx)
  const out = await approve(fx, reviewId)
  assert.equal(out.review.status, 'approved')
  assert.deepEqual([out.notify.ok, out.notify.sessionId, out.notify.created], [true, 's-new-1', true])
  assert.equal(host.log.created.length, 1)
  assert.equal(out.review.rounds[0].notify.sessionId, 's-new-1')
  const dead = makeSessionHost({ gone: new Set(['s-alpha', 's-new-1']) })
  const fx2 = await makeFixture(t, { sessionHost: () => dead })
  const second = await submit(fx2)
  const failed = await approve(fx2, second.reviewId)
  assert.equal(failed.review.status, 'approved')
  assert.deepEqual([failed.notify.ok, failed.notify.error, failed.notify.created], [false, 'session-gone', true])
  assert.equal(failed.review.rounds[0].notify.error, 'session-gone', '失败也有记录')
  // AI 仍可从 review_get / review_list 看到已通过，并回报
  assert.equal((await fx.board.reportExecution(AI, { workspaceId: 'ws-alpha', reviewId, ok: true, result: 'abc' })).status, 'executed')
})

test('投递失败、没有会话服务：不撤销通过，错误码记录在案', async (t) => {
  const fail = await makeFixture(t, { sessionHost: () => makeSessionHost({ fail: 'not-persisted' }) })
  const a = await submit(fail)
  const outA = await approve(fail, a.reviewId)
  assert.deepEqual([outA.review.status, outA.notify.ok, outA.notify.error], ['approved', false, 'not-persisted'])
  const none = await makeFixture(t)
  const b = await submit(none)
  const outB = await approve(none, b.reviewId)
  assert.deepEqual([outB.review.status, outB.notify.ok, outB.notify.error], ['approved', false, 'unavailable'])
  const throwing = await makeFixture(t, { sessionHost: () => { throw new Error('boom') } })
  const c = await submit(throwing)
  const outC = await approve(throwing, c.reviewId)
  assert.deepEqual([outC.review.status, outC.notify.ok, outC.notify.error], ['approved', false, 'failed'])
})

test('不重复：已通过不能再通过；已执行、执行失败后不能再决定也就不再通知；驳回不通知', async (t) => {
  const host = makeSessionHost()
  const fx = await makeFixture(t, { sessionHost: () => host })
  const { reviewId } = await submit(fx)
  await approve(fx, reviewId)
  await rejects(approve(fx, reviewId), 'CONFLICT')
  assert.equal(host.log.delivered.length, 1)
  await fx.board.reportExecution(AI, { workspaceId: 'ws-alpha', reviewId, ok: false, result: 'network' })
  await rejects(approve(fx, reviewId), 'CONFLICT')
  await fx.board.reportExecution(AI, { workspaceId: 'ws-alpha', reviewId, ok: true, result: 'abc' })
  await rejects(approve(fx, reviewId), 'CONFLICT')
  assert.equal(host.log.delivered.length, 1)
  const other = await submit(fx)
  const rejected = await fx.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId: other.reviewId, decision: 'rejected', comment: 'no', rework: 'none' })
  assert.equal(rejected.notify, null)
  assert.equal(host.log.delivered.length, 1, '驳回不发通过通知')
})

test('行配置 notifyOnApprove=false 关闭通知；默认开启', async (t) => {
  const host = makeSessionHost()
  const off = await makeFixture(t, { sessionHost: () => host, notifyOnApprove: false })
  const { reviewId } = await submit(off)
  const out = await approve(off, reviewId)
  assert.equal(out.notify, null)
  assert.equal(out.review.rounds[0].notify, null)
  assert.equal(host.log.delivered.length, 0)
  assert.equal(off.board.notifyOnApprove, false)
  assert.equal((await makeFixture(t)).board.notifyOnApprove, true)
})

test('通知文字：没有动作的 confirmation 也能生成', () => {
  const review = { id: 'abcdefghij012345', title: 'T', round: 1, rounds: [{ action: null, risk: { level: 'normal', tags: [] } }] }
  const text = approvalMessage(review)
  assert.match(text, /abcdefghij012345/)
  assert.match(text, /已通过，请执行已批准的动作/)
})

test('AI-approved and legacy system-approved notifications retry once, retain approval origin and report both outcomes',async t=>{
 for(const status of ['ai_approved','approved']){
  const host=makeSessionHost(),fx=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false,sessionHost:()=>host})
  const submitted=await submit(fx,{type:'issue_mark',action:{description:'bounded progress',params:{issue:'A4A-2237',operation:'checklist',checkedItems:['tested']}}})
  const stored=await fx.board.store.update('ws-alpha',submitted.reviewId,review=>{
   const approved=commitDecision(review,{decision:'approved',by:{kind:'system'},now:fx.clock.date(),authorization:{contentRevision:contentRevision(review),policyRevision:'a'.repeat(64),instructionRevision:'b'.repeat(64),scopeVerified:true,threshold:'high',gate:{decision:'approved',riskLevel:'low',route:{provider:'fixture',model:'gate'}}}})
   return {...approved,status}
  })
  const entry=JSON.parse(JSON.stringify(stored.rounds[0].decisions[0]))
  await fx.board.retryNotify(OWNER,{workspaceId:'ws-alpha',reviewId:stored.id})
  const notified=await fx.board.store.get('ws-alpha',stored.id)
  assert.equal(notified.status,status);assert.deepEqual(notified.rounds[0].decisions,[entry]);assert.equal(notified.rounds[0].notify.ok,true)
  assert.equal(host.log.delivered.length,1);assert.match(host.log.delivered[0].text,/已批准/)
  await fx.board.retryNotify(OWNER,{workspaceId:'ws-alpha',reviewId:stored.id});assert.equal(host.log.delivered.length,1)
  const failed=await fx.board.reportExecution(AI,{workspaceId:'ws-alpha',reviewId:stored.id,ok:false,result:'temporary fixture failure'})
  assert.equal(failed.status,'execution_failed')
  assert.equal((await fx.board.reportExecution(AI,{workspaceId:'ws-alpha',reviewId:stored.id,ok:true,result:'exact retry done'})).status,'executed')
  await rejects(fx.board.reportExecution(AI,{workspaceId:'ws-alpha',reviewId:stored.id,ok:true,result:'duplicate'}),'CONFLICT')
 }
})

test('AI-approved failed-dispatch retry restores AI status without changing immutable decisions',async t=>{
 const host=makeSessionHost(),fx=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false,sessionHost:()=>host})
 const submitted=await submit(fx,{type:'issue_mark',action:{description:'bounded progress',params:{issue:'A4A-2237',operation:'checklist',checkedItems:['tested']}}})
 const failed=await fx.board.store.update('ws-alpha',submitted.reviewId,review=>{
  const approved=commitDecision(review,{decision:'approved',by:{kind:'system'},now:fx.clock.date(),authorization:{contentRevision:contentRevision(review),policyRevision:'a'.repeat(64),instructionRevision:'b'.repeat(64),scopeVerified:true,threshold:'high',gate:{decision:'approved',riskLevel:'low',route:{provider:'fixture',model:'gate'}}}})
  return markProcessingFailure(approved,{kind:'execution',reason:'dispatch_failed',now:fx.clock.date()})
 })
 await fx.board.retryNotify(OWNER,{workspaceId:'ws-alpha',reviewId:failed.id})
 const restored=await fx.board.store.get('ws-alpha',failed.id)
 assert.equal(restored.status,'ai_approved');assert.equal(restored.processingFailure,null)
 assert.deepEqual(restored.rounds[0].decisions,JSON.parse(JSON.stringify(failed.rounds[0].decisions)));assert.equal(restored.processingFailureHistory.length,1)
})
