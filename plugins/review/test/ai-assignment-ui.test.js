import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url)
const {createPopupQueue}=require('../client/src/popup-queue.js')
const {createPendingFeed}=require('../client/src/pending-feed.js')
const {isHumanReview,aiReviewStatusKey}=require('../client/src/risk-view.js')
const row=(id,assignment='gate',state='pending')=>({id,workspaceId:'w',status:'pending',round:1,contentRevision:id,reviewAssignment:assignment,gateState:state,submittedAt:'2026-11-23T00:00:00Z',updatedAt:'2026-11-23T00:00:00Z'})
test('legacy AI-assigned unavailable snapshots stay suppressed until Host projects human assignment',()=>{
 for(const state of ['pending','unavailable']){const q=createPopupQueue({storage:{getItem:()=>null,setItem(){}}});q.ingest([row('gate','gate',state)]);assert.equal(q.getSnapshot().current,null);assert.equal(q.getSnapshot().queue.length,0);q.destroy()}
 assert.equal(isHumanReview(row('ai')),false);assert.equal(isHumanReview(row('human','human')),true);assert.equal(isHumanReview({}),true)
 assert.equal(aiReviewStatusKey(row('ai','gate','unavailable')),'gate.unavailable')
 for(const state of ['manual','decided'])assert.equal(aiReviewStatusKey(row('human','human',state)),null)
})
test('switching an open human confirmation to AI immediately invalidates decision callbacks',()=>{
 const q=createPopupQueue({storage:{getItem:()=>null,setItem(){}}});q.ingest([row('same','human')]);const token=q.getSnapshot().token;q.enterComplete(token);const operation=q.decideStart(token);q.ingest([row('same','gate')]);assert.equal(q.isCurrent(token),false);assert.equal(q.isCurrent(operation),false);assert.equal(q.decideSuccess(operation).ok,false);assert.equal(q.getSnapshot().phase,'exiting');q.exitComplete(q.getSnapshot().token);assert.equal(q.getSnapshot().current,null);q.destroy()
})
test('AI waiting and legacy unavailable snapshots do not contribute human attention; list snapshot stays complete',async()=>{
 let count;const feed=createPendingFeed({setCount:v=>{count=v.total}});const fallback=async()=>({workspaceId:'w'});await feed.poll('s',fallback)
 feed.ingest({reviews:[row('ai'),row('failed','gate','unavailable')]});assert.equal(count,0);assert.equal(await(await feed.poll('s',fallback)).tone(0),'')
 feed.ingest({reviews:[row('ai'),row('human','human')]});assert.equal(count,1);assert.equal(await(await feed.poll('s',fallback)).tone(0),'blue')
 for(const [manualReason,gateState]of [['gate-manual','manual'],['gate-unavailable','decided'],['gate-model-not-configured','decided']]){
  const q=createPopupQueue({storage:{getItem:()=>null,setItem(){}}}),waiting=row('same');q.ingest([waiting]);feed.ingest({reviews:[waiting]});assert.equal(count,0)
  const manual={...waiting,reviewAssignment:'human',gateState,manualReason,risk:{level:'low'}}
  q.ingest([manual]);feed.ingest({reviews:[manual]});assert.equal(q.getSnapshot().current.id,'same');assert.equal(count,1);assert.equal(await(await feed.poll('s',fallback)).tone(0),'blue');q.destroy()
 }
 for(const status of ['ai_approved','approved']){const approved={...row('done','human','decided'),status};const q=createPopupQueue({storage:{getItem:()=>null,setItem(){}}});q.ingest([approved]);feed.ingest({reviews:[approved]});assert.equal(q.getSnapshot().current,null);assert.equal(count,0);assert.equal(await(await feed.poll('s',fallback)).tone(0),'');q.destroy()}
})
