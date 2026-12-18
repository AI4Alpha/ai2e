import test from 'node:test'
import assert from 'node:assert/strict'
import { createReviewTools, nextStep } from '../lib/host/tools.js'
import { guidanceText } from '../lib/host/guidance.js'
import { auditReviews } from '../skills/review-policy/scripts/audit-reviews.mjs'
test('rejected tool and system guidance never mandate a new repair conversation or unchanged resubmission',()=>{
 const next=nextStep({status:'rejected'})
 assert.match(next,/Rejection alone is not a request/);assert.match(next,/actual changes/)
 assert.match(guidanceText(),/no AI repair means no new conversation/);assert.doesNotMatch(guidanceText(),/Rejected: rework and resubmit/)
})
test('review_get exposes nullable notification and bounded rework choice but not raw gate grants',async()=>{
 const review={id:'r',workspaceId:'w',type:'push',title:'x',round:1,status:'rejected',source:{kind:'scan'},rounds:[{n:1,content:'x',decisions:[{decision:'rejected'}],gate:{startAi:false,token:'SECRET_GRANT'},notify:{sessionId:'owned',created:true},rework:null}]}
 const service={get:async()=>({workspace:{id:'w'},review})}
 const tool=createReviewTools(async()=>service).find(x=>x.name==='review_get')
 const result=await tool.execute({workspace_id:'w',review_id:'r'},{}), round=result.review.rounds[0]
 assert.deepEqual(round.reworkChoice,{startAi:false});assert.deepEqual(round.notify,{sessionId:'owned',created:true})
 assert.ok(!JSON.stringify(result).includes('SECRET_GRANT'))
 const out=auditReviews(result);assert.equal(out.partial,false);assert.equal(out.rejected[0].startAi,false);assert.equal(out.sessions[0].created,true);assert.equal(out.sessions[0].canArchive,false)
 const legacy=structuredClone(result);delete legacy.review.rounds[0].notify
 assert.equal(auditReviews(legacy).partial,true);assert.equal(auditReviews(legacy).missingFields[0].field,'notify')
})
