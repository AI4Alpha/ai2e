import test from 'node:test'
import assert from 'node:assert/strict'
import {AI,OWNER,makeFixture} from './helpers.js'
test('native owner decision creates a metadata-only sample in the same session without permission replay',async t=>{
 const {board}=await makeFixture(t,{reviewer:{auto:false}})
 let responses=0
 const native=board.permissions.open({requestId:'native-request',workspaceId:'ws-alpha',sessionId:'s-alpha',description:'private requested permission',expiresAt:null},{respond:async({decision})=>{responses++;return {accepted:true,decision}}})
 await board.decide(OWNER,{workspaceId:'ws-alpha',reviewId:native.id,expectedRevision:native.contentRevision,decision:'approved',comment:'只允许本次授权，不能写成长期自动放行。'})
 const pending=await board.learningPending(AI,{workspaceId:'ws-alpha'})
 assert.equal(pending.samples.length,1);assert.equal(pending.samples[0].reviewId,native.id);assert.equal(pending.samples[0].category,'manual-decision');assert.equal(responses,1)
 assert.ok(!JSON.stringify(pending.samples).includes('private requested permission'))
 assert.equal(pending.samples[0].evidence.requestSummary,'[native permission request omitted]')
 assert.equal(pending.samples[0].evidence.humanInput,'只允许本次授权，不能写成长期自动放行。')
 assert.equal(pending.samples[0].evidence.manualDecision,'approved')
 const done=await board.completeReviewLearning(AI,{workspaceId:'ws-alpha',taskCompleted:true,taskId:'native-completed',results:[{sampleKey:pending.samples[0].sampleKey,rootCause:'本人核验当前权限请求。',noRuleChangeReason:'原生权限必须本人确认，不应降低规则。',validationSummary:'隔离回执只执行一次，权限边界保持。'}]})
 assert.equal(done.completed[0].status,'completed');assert.equal(responses,1);assert.equal(board.learning.readGuidance({workspaceId:'ws-alpha'}).content,'')
 assert.equal((await board.store.list('ws-alpha')).length,0)
})
