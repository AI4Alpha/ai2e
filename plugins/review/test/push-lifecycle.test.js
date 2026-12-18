import test from 'node:test'
import assert from 'node:assert/strict'
import { makeFixture, AI, OWNER, COMMIT } from './helpers.js'
import { createReview, normalizeSubmission, contentRevision, commitDecision } from '../lib/model.js'
const push = (text='one') => ({...COMMIT,type:'push',title:'Push '+text,content:'Current push scope '+text,action:{description:'Push '+text,argv:['git','push','origin','develop'],params:{commit:text}}})
const scan = (key='push:abc') => ({...push('scan'),key,reason:COMMIT.reason})
const input = id=>({workspaceId:'ws-alpha',reviewId:id})
test('AI + scan + concurrent submits share earliest push ID; changed scope invalidates displayed CAS',async t=>{
 const {board}=await makeFixture(t,{notifyOnApprove:false,reviewer:{auto:false}})
 const first=await board.submit(AI,{workspaceId:'ws-alpha',...push()})
 const shown=(await board.get(OWNER,input(first.reviewId))).review
 const second=await board.submit(AI,{workspaceId:'ws-alpha',...push('two')})
 assert.equal(second.reviewId,first.reviewId)
 const third=await board.scanSink().create('ws-alpha',scan())
 assert.equal(third.reviewId,first.reviewId)
 const current=(await board.get(OWNER,input(first.reviewId))).review
 assert.notEqual(contentRevision(current),shown.contentRevision)
 assert.match(current.rounds[0].evidence,/旧动作仅作历史/)
 await assert.rejects(board.decide(OWNER,{...input(first.reviewId),decision:'approved',expectedRevision:shown.contentRevision}),{code:'CONFLICT'})
 const results=await Promise.all(Array.from({length:5},(_,n)=>board.submit(AI,{workspaceId:'ws-alpha',...push('parallel'+n)})))
 assert.equal(new Set(results.map(x=>x.reviewId)).size,1)
 await board.pushes.reconcile('ws-alpha');assert.equal((await board.list(OWNER,{status:'pending',type:'push'})).reviews.length,1)
})
test('historical duplicate pending rows are superseded without deleting history; approved scope stays frozen',async t=>{
 const {board,clock}=await makeFixture(t,{notifyOnApprove:false,reviewer:{auto:false}})
 const ids=[]
 for(let i=0;i<4;i++){const submission=normalizeSubmission(push('old'+i),{requireOrigin:true});const r=await board.store.create('ws-alpha',id=>createReview({id,workspaceId:'ws-alpha',submission,source:{kind:i===3?'scan':'ai',sessionId:'s-alpha',key:'push:old'},now:clock.date()}));ids.push(r.id)}
 await board.pushes.reconcile('ws-alpha');await board.list(OWNER,{type:'push'})
 const all=await board.store.list('ws-alpha');assert.equal(all.length,4)
 assert.equal(all.filter(r=>r.status==='pending').length,1)
 assert.equal(all.find(r=>r.status==='pending').id,ids[0])
 assert.equal(all.find(r=>r.status==='pending').title,'Push old3')
 assert.equal(all.find(r=>r.status==='pending').scopeChange.fromReviewId,ids[3])
 for(const old of all.filter(r=>r.status==='withdrawn'))assert.equal(old.supersededBy,ids[0])
 await board.decide(OWNER,{...input(ids[0]),decision:'approved',expectedRevision:contentRevision(await board.store.get('ws-alpha',ids[0]))})
 await assert.rejects(board.submit(AI,{workspaceId:'ws-alpha',...push('expanded')}),{code:'CONFLICT'})
 const result=await board.scanSink().create('ws-alpha',scan('push:new'));assert.equal(result.reviewId,ids[0])
 assert.equal((await board.store.get('ws-alpha',ids[0])).status,'approved')
})
test('stale scanner withdrawal/revision cannot erase revised AI scope or a new approval',async t=>{
 const {board}=await makeFixture(t,{notifyOnApprove:false,reviewer:{auto:false}})
 const a=await board.submit(AI,{workspaceId:'ws-alpha',...push('old')})
 const old=(await board.scanSink().listScanReviews('ws-alpha'))[0]
 await board.submit(AI,{workspaceId:'ws-alpha',...push('new')})
 await board.scanSink().withdraw('ws-alpha',a.reviewId,'stale gone',{expected:old,includeSettled:true})
 await board.scanSink().revise('ws-alpha',a.reviewId,scan('push:stale'),{expected:old})
 assert.equal((await board.store.get('ws-alpha',a.reviewId)).title,'Push new')
 const pending=(await board.scanSink().listScanReviews('ws-alpha'))[0]
 await board.decide(OWNER,{...input(a.reviewId),decision:'approved',expectedRevision:contentRevision(await board.store.get('ws-alpha',a.reviewId))})
 await board.scanSink().withdraw('ws-alpha',a.reviewId,'stale gone',{expected:pending,includeSettled:true})
 assert.equal((await board.store.get('ws-alpha',a.reviewId)).status,'approved')
})
test('earliest rejected canonical resumes with later pending scope and preserves rejection round',async t=>{
 const {board,clock}=await makeFixture(t,{notifyOnApprove:false,reviewer:{auto:false}})
 const first=await board.submit(AI,{workspaceId:'ws-alpha',...push('rejected-old')})
 await board.decide(OWNER,{...input(first.reviewId),decision:'rejected',comment:'keep rejection',rework:'none'})
 const submission=normalizeSubmission(push('later-pending'),{requireOrigin:true})
 const later=await board.store.create('ws-alpha',id=>createReview({id,workspaceId:'ws-alpha',submission,source:{kind:'ai',sessionId:'s-alpha'},now:clock.date()}))
 await board.pushes.reconcile('ws-alpha');await board.list(OWNER,{type:'push'})
 const current=await board.store.get('ws-alpha',first.reviewId)
 assert.equal(current.status,'pending');assert.equal(current.title,'Push later-pending');assert.equal(current.round,2)
 assert.equal(current.rounds[0].decisions[0].comment,'keep rejection')
 assert.equal((await board.store.get('ws-alpha',later.id)).supersededBy,first.reviewId)
 await board.pushes.reconcile('ws-alpha');assert.equal((await board.list(OWNER,{type:'push',status:'pending'})).reviews.length,1)
})
test('rejection history remains on original ID after new scope, worktree scopes stay distinct',async t=>{
 const {board}=await makeFixture(t,{notifyOnApprove:false,reviewer:{auto:false}})
 const first=await board.submit(AI,{workspaceId:'ws-alpha',...push()})
 await board.decide(OWNER,{...input(first.reviewId),decision:'rejected',rework:'none'})
 const next=await board.scanSink().create('ws-alpha',scan());assert.equal(next.reviewId,first.reviewId)
 const r=await board.store.get('ws-alpha',first.reviewId);assert.equal(r.round,2);assert.equal(r.rounds[0].decisions[0].decision,'rejected')
 const wt=await board.scanSink().create('ws-alpha',scan('push:wt-side:abc'));assert.notEqual(wt.reviewId,first.reviewId)
})

test('AI approval and legacy system approved freeze canonical push scope through reconciliation and concurrent upserts',async t=>{
 const {board,clock}=await makeFixture(t,{notifyOnApprove:false,reviewer:{auto:false}})
 for(const [n,status]of ['ai_approved','approved'].entries()){
  const source={kind:'scan',sessionId:null,key:'push:wt-'+n+':old'},submission=normalizeSubmission({...push('exact'),action:{description:'Exact nonforce push',cwd:'/repo',argv:['git','push','origin','develop']}})
  const pending=await board.store.create('ws-alpha',id=>createReview({id,workspaceId:'ws-alpha',submission,source,now:clock.date()}))
  const approved=await board.store.create('ws-alpha',id=>{
   const review=createReview({id,workspaceId:'ws-alpha',submission,source,now:clock.date()})
   const ai=commitDecision(review,{decision:'approved',by:{kind:'system'},now:clock.date(),authorization:{contentRevision:contentRevision(review),policyRevision:'a'.repeat(64),instructionRevision:'b'.repeat(64),scopeVerified:true,threshold:'high',gate:{decision:'approved',riskLevel:'low',route:{provider:'fixture',model:'gate'}}}})
   return {...ai,status}
  })
  const before=JSON.stringify(approved)
  await board.pushes.reconcile('ws-alpha')
  assert.equal((await board.store.get('ws-alpha',pending.id)).supersededBy,approved.id)
  assert.equal(JSON.stringify(await board.store.get('ws-alpha',approved.id)),before)
  const requests=await Promise.allSettled(Array.from({length:3},()=>board.pushes.upsert({workspaceId:'ws-alpha',submission:normalizeSubmission(push('expanded')),source:{kind:'ai',sessionId:'s-alpha',key:source.key},now:clock.date()})))
  assert.ok(requests.every(out=>out.status==='rejected'&&out.reason.details.reason==='APPROVED_SCOPE_FROZEN'))
  const scanResult=await board.pushes.upsert({workspaceId:'ws-alpha',submission:normalizeSubmission(push('scan expanded')),source:{...source,key:'push:wt-'+n+':new'},now:clock.date()})
  assert.equal(scanResult.id,approved.id);assert.equal(scanResult.status,status)
  const stale=await board.pushes.upsert({workspaceId:'ws-alpha',reviewId:approved.id,expected:{contentRevision:contentRevision(approved),status:'pending'},submission,source,now:clock.date()})
  assert.equal(stale.status,status);assert.equal(JSON.stringify(await board.store.get('ws-alpha',approved.id)),before)
 }
})
