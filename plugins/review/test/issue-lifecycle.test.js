import test from 'node:test'
import assert from 'node:assert/strict'
import {makeFixture,AI,OWNER,COMMIT} from './helpers.js'
import {inspectLinear} from '../lib/scan/linear.js'
const submission={...COMMIT,type:'issue_mark',content:'Human Review acceptance A4A-2221',action:{description:'核对验收后改状态',params:{issue:'A4A-2221'}}}
const issue={identifier:'A4A-2221',title:'Task',state:'Human Review',updatedAt:'2026-11-22T10:00:00Z'}
function feed(result){return {result,calls:[],async listHumanReview(options){this.calls.push(options);return this.result}}}
test('fresh list/detail boundaries retire a departed Human Review pending row, never an approved row or related push',async t=>{
 const port=feed({ok:true,fresh:true,complete:true,issues:[issue]})
 const {board}=await makeFixture(t,{linear:()=>port,notifyOnApprove:false})
 const a=await board.submit(AI,{workspaceId:'ws-alpha',...submission})
 const approved=await board.submit(AI,{workspaceId:'ws-beta',...submission})
 const displayed=(await board.get(OWNER,{workspaceId:'ws-beta',reviewId:approved.reviewId})).review
 await board.decide(OWNER,{workspaceId:'ws-beta',reviewId:approved.reviewId,decision:'approved',expectedRevision:displayed.contentRevision})
 const push=await board.submit(AI,{workspaceId:'ws-alpha',...COMMIT,type:'push',related:[{kind:'issue',label:'A4A-2221'}]})
 port.result={ok:true,fresh:true,complete:true,issues:[]}
 await board.list(OWNER) // starts the background Linear refresh and does not wait for it
 await board.issueRefresh
 const list=await board.list(OWNER)
 assert.equal(list.reviews.find(r=>r.id===a.reviewId).status,'withdrawn')
 assert.equal(list.reviews.find(r=>r.id===approved.reviewId).status,'approved')
 assert.equal(list.reviews.find(r=>r.id===push.reviewId).status,'pending')
 assert.ok(port.calls.every(o=>o.fresh===true))
})
test('cached partial missing and unavailable snapshots do not revoke and cannot approve an issue handoff',async t=>{
 for(const result of [{ok:true,fresh:false,complete:true,issues:[]},{ok:true,fresh:true,complete:false,issues:[]},{ok:false,code:'unavailable'}]){
  const port=feed(result);const {board}=await makeFixture(t,{linear:()=>port,notifyOnApprove:false})
  const a=await board.submit(AI,{workspaceId:'ws-alpha',...submission})
  assert.equal((await board.list(OWNER)).reviews[0].status,'pending')
  await assert.rejects(board.decide(OWNER,{workspaceId:'ws-alpha',reviewId:a.reviewId,decision:'approved'}),{code:'UNAVAILABLE'})
  assert.equal((await board.store.get('ws-alpha',a.reviewId)).status,'pending')
 }
})
test('fresh changed acceptance revises pending content and invalidates old CAS, including AI handoffs',async t=>{
 const port=feed({ok:true,fresh:true,complete:true,issues:[issue]});const {board}=await makeFixture(t,{linear:()=>port,notifyOnApprove:false})
 const a=await board.submit(AI,{workspaceId:'ws-alpha',...submission})
 const first=(await board.get(OWNER,{workspaceId:'ws-alpha',reviewId:a.reviewId})).review
 port.result={ok:true,fresh:true,complete:true,issues:[{...issue,updatedAt:'2026-11-22T11:00:00Z',description:'- [ ] NEW acceptance'}]}
 await assert.rejects(board.decide(OWNER,{workspaceId:'ws-alpha',reviewId:a.reviewId,decision:'approved',expectedRevision:first.contentRevision}),{code:'CONFLICT'})
 const current=await board.store.get('ws-alpha',a.reviewId);assert.match(current.rounds.at(-1).content,/NEW acceptance/);assert.match(current.rounds.at(-1).evidence,/原申请证据/)
})
test('primary issue target leaving Human Review cannot be kept alive by a related context issue',async t=>{
 const port=feed({ok:true,fresh:true,complete:true,issues:[{...issue,identifier:'A4A-2000'}]});const {board}=await makeFixture(t,{linear:()=>port,notifyOnApprove:false})
 const a=await board.submit(AI,{workspaceId:'ws-alpha',...submission,related:[{kind:'issue',label:'A4A-2000'}]})
 await assert.rejects(board.decide(OWNER,{workspaceId:'ws-alpha',reviewId:a.reviewId,decision:'approved'}),{code:'CONFLICT'})
 assert.equal((await board.store.get('ws-alpha',a.reviewId)).status,'withdrawn')
})
test('same updatedAt but changed acceptance still invalidates displayed content',async t=>{
 const port=feed({ok:true,fresh:true,complete:true,issues:[issue]});const {board}=await makeFixture(t,{linear:()=>port,notifyOnApprove:false})
 const a=await board.submit(AI,{workspaceId:'ws-alpha',...submission})
 const first=(await board.get(OWNER,{workspaceId:'ws-alpha',reviewId:a.reviewId})).review
 port.result={ok:true,fresh:true,complete:true,issues:[{...issue,description:'- [ ] changed without timestamp'}]}
 await assert.rejects(board.decide(OWNER,{workspaceId:'ws-alpha',reviewId:a.reviewId,decision:'approved',expectedRevision:first.contentRevision}),{code:'CONFLICT'})
})
test('review-side cap marks otherwise complete snapshot partial',async()=>{
 const port=feed({ok:true,fresh:true,complete:true,issues:Array.from({length:501},(_,n)=>({...issue,identifier:'A4A-'+n}))})
 const out=await inspectLinear(()=>port);assert.equal(out.complete,false);assert.equal(out.objects.length,500)
})

test('list never waits for a slow Linear read',async t=>{
 let release;const port={calls:[],listHumanReview:o=>{port.calls.push(o);return new Promise(r=>{release=()=>r({ok:true,fresh:true,complete:true,issues:[]})})}}
 const {board}=await makeFixture(t,{linear:()=>port,notifyOnApprove:false})
 await board.submit(AI,{workspaceId:'ws-alpha',...submission})
 const started=Date.now();const list=await board.list(OWNER)
 assert.ok(Date.now()-started<2000);assert.equal(list.reviews.length,1)
 // The read starts in the background after list() returns; under load that can take a moment.
 for (let i = 0; i < 100 && port.calls.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 20))
 assert.equal(port.calls.length,1)
 await board.list(OWNER);assert.equal(port.calls.length,1,'one in-flight read, not one per poll')
 release();await board.issueRefresh
})
