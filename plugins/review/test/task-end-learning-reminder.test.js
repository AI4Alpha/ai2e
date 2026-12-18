import test from 'node:test'
import assert from 'node:assert/strict'
import {approvalMessage} from '../lib/service.js'
import {AI,OWNER,COMMIT,makeFixture} from './helpers.js'
test('plugin approval message contains same-conversation pre-final learning obligation',async t=>{
 const {board}=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false});const s=await board.submit(AI,{workspaceId:'ws-alpha',...COMMIT});const {review}=await board.decide(OWNER,{workspaceId:'ws-alpha',reviewId:s.reviewId,decision:'approved'});const message=approvalMessage(review)
 assert.match(message,/最终回复前调用 review_learning_pending/);assert.match(message,/review_learning_complete/);assert.match(message,/不要伪造 task_completed/);assert.match(message,/不为学习新开对话/)
})
test('execution receipt exposes actual bound learning obligations without completing samples or replaying actions',async t=>{
 const {board}=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false});const s=await board.submit(AI,{workspaceId:'ws-alpha',...COMMIT});await board.decide(OWNER,{workspaceId:'ws-alpha',reviewId:s.reviewId,decision:'approved'});const out=await board.reportExecution(AI,{workspaceId:'ws-alpha',reviewId:s.reviewId,ok:true,result:'mock verified'})
 assert.equal(out.status,'executed');assert.equal(out.pendingLearning.length,1);assert.equal(out.pendingLearning[0].reviewId,s.reviewId);assert.match(out.next,/BEFORE the final response/);assert.match(out.next,/without falsely declaring task completion/)
 assert.equal(board.learning.listPending({workspaceId:'ws-alpha',sessionId:AI.sessionId}).length,1);assert.equal(board.learning.readGuidance({workspaceId:'ws-alpha'}).content,'')
 await assert.rejects(board.reportExecution(AI,{workspaceId:'ws-alpha',reviewId:s.reviewId,ok:true,result:'duplicate'}))
})
