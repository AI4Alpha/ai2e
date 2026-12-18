import test from 'node:test'
import assert from 'node:assert/strict'
import {AI,OWNER,COMMIT,makeFixture} from './helpers.js'
test('failed handler stays manually retained after successful retry and completed learning',async t=>{
 const archived=[]
 const host={archiveMetadata:async()=>({supported:true,idle:true,archived:false,revision:'r',lastUpdatedAt:0}),archiveIdleSession:async({sessionId,beforeArchive})=>{if(!await beforeArchive(await host.archiveMetadata()))return {status:'skipped'};archived.push(sessionId);return {status:'archived'}}}
 const {board}=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false,sessionHost:()=>host})
 await board.sessionArchive.recordCreated({workspaceId:'ws-alpha',sessionId:'s-alpha',created:true})
 const r=await board.submit(AI,{workspaceId:'ws-alpha',...COMMIT});await board.decide(OWNER,{workspaceId:'ws-alpha',reviewId:r.reviewId,decision:'approved'})
 await board.reportExecution(AI,{workspaceId:'ws-alpha',reviewId:r.reviewId,ok:false,result:'fixture failure'})
 await board.reportExecution(AI,{workspaceId:'ws-alpha',reviewId:r.reviewId,ok:true,result:'fixture later handled'})
 const samples=(await board.learningPending(AI,{workspaceId:'ws-alpha'})).samples
 await board.completeReviewLearning(AI,{workspaceId:'ws-alpha',taskCompleted:true,taskId:'manual-handled',results:samples.map(s=>({sampleKey:s.sampleKey,rootCause:'临时执行故障。',noRuleChangeReason:'已由原会话手动处理，不改变规则。',validationSummary:'隔离回执通过，无真实操作。'}))})
 assert.equal(board.learning.hasFailureSession({workspaceId:'ws-alpha',sessionId:'s-alpha'}),true)
 assert.equal((await board.maintainReviewSessions('ws-alpha')).archived,0);assert.deepEqual(archived,[])
})
