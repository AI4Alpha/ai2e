import test from 'node:test'
import assert from 'node:assert/strict'
import {createReview,normalizeSubmission,commitDecision,contentRevision,decide} from '../lib/model.js'

const now=new Date('2026-11-23T08:00:00Z')
function pending(){return createReview({id:'0123456789abcdef',workspaceId:'ws',source:{kind:'ai',sessionId:'source'},now,submission:normalizeSubmission({type:'issue_mark',title:'Bounded progress',summary:'Check verified item',content:'Only update the named item',action:{description:'Check item',params:{issue:'A4A-2231',operation:'checklist',checkedItems:['verified']}}})})}
function grant(r,decision){return {decision,by:{kind:'system'},comment:'Exact scope',now,authorization:{contentRevision:contentRevision(r),policyRevision:'a'.repeat(64),instructionRevision:'b'.repeat(64),threshold:'high',scopeVerified:true,gate:{decision,riskLevel:'low',route:{provider:'fixture',model:'gate'}}}}}

test('system cannot reject even with an otherwise matching policy authorization',()=>{
 const r=pending(),before=JSON.stringify(r)
 assert.throws(()=>commitDecision(r,grant(r,'rejected')),e=>e.code==='FORBIDDEN')
 assert.equal(JSON.stringify(r),before)
 assert.equal(r.status,'pending');assert.equal(r.rounds[0].decisions.length,0)
})
test('system approval and the owner final rejection remain distinct valid capabilities',()=>{
 const r=pending(),approved=commitDecision(r,grant(r,'approved'))
 assert.equal(approved.rounds[0].decisions[0].decision,'approved')
 assert.equal(approved.rounds[0].decisions[0].by.kind,'system')
 const rejected=decide(pending(),{decision:'rejected',by:{kind:'user'},comment:'Owner decision',now})
 assert.equal(rejected.status,'rejected');assert.equal(rejected.rounds[0].decisions[0].by.kind,'user')
})
