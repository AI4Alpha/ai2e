import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createReviewFeed } from '../lib/review-feed.js'
import { OwnerIdentity } from '../lib/owner.js'
import { createMemoryVault } from '../lib/vault.js'
import { ownerRecord } from './helpers.mjs'
import { MockLinear, HUMAN } from './mock-linear.mjs'
import { ReviewBoard } from '../../review/lib/service.js'
const OWNER={kind:'user',via:'remote',principal:'owner'}
const AI={kind:'ai',via:'tool',sessionId:'session'}
test('real status feed and review lifecycle retire a departed issue without waiting cache expiry',async t=>{
 const root=await mkdtemp(join(tmpdir(),'review-feed-lifecycle-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const linear=new MockLinear(),owner=new OwnerIdentity({vault:createMemoryVault(ownerRecord()),api:linear})
 linear.humanReviewIssues=async(_key,{assigneeId})=>({issues:[...linear.issues.values()].map(x=>linear.render(x)).filter(x=>x.assignee.id===assigneeId&&x.state.name==='Human Review'),pageInfo:{hasNextPage:false,endCursor:null}})
 linear.addIssue({id:'i',identifier:'A4A-100',stateId:'s-human-review',assignee:HUMAN})
 const feed=createReviewFeed({api:linear,owner})
 const board=new ReviewBoard({root,registry:()=>({list:()=>[{id:'w',title:'work',path:'/fixture',sessionIds:['session']}]}),notifyOnApprove:false,linear:()=>feed.service})
 const submitted=await board.submit(AI,{workspaceId:'w',type:'issue_mark',title:'Accept A4A-100',summary:'Review Human Review acceptance',content:'Human Review A4A-100 acceptance',reason:'Explicit acceptance review',action:{description:'Review issue acceptance',params:{issue:'A4A-100'}}})
 const initial=await board.get(OWNER,{workspaceId:'w',reviewId:submitted.reviewId})
 assert.equal(initial.review.status,'pending')
 linear.setState('i','s-progress')
 const cached=await feed.service.listHumanReview()
 assert.equal(cached.fresh,false);assert.equal(cached.issues.length,1)
 const refreshed=await board.get(OWNER,{workspaceId:'w',reviewId:submitted.reviewId})
 assert.equal(refreshed.review.status,'withdrawn')
 await assert.rejects(board.decide(OWNER,{workspaceId:'w',reviewId:submitted.reviewId,decision:'approved',expectedRevision:initial.review.contentRevision}),{code:'CONFLICT'})
})
