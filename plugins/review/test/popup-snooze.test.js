import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url),{createPopupQueue}=require('../client/src/popup-queue')
const MIN=60000,key='same-key-v1'
const row=(rev='v1',over={})=>({workspaceId:'w',id:'a',round:1,contentRevision:rev,status:'pending',updatedAt:'2026-01-01T00:00:00Z',...over})
function fixture(){let time=0,serial=0;const data=new Map(),storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)};const make=()=>createPopupQueue({storage,key,now:()=>time,eventId:()=> 'test-'+(++serial)});return {storage,data,make,set:n=>{time=n},get:()=>time}}
const visible=q=>{q.enterComplete(q.getSnapshot().token);return q.getSnapshot().token}
const finish=q=>q.exitComplete(q.getSnapshot().token)
const state=f=>JSON.parse(f.storage.getItem(key))
test('15/30/60 minute exponential identity backoff suppresses changed revisions and only latest returns at exact deadline',()=>{
 const f=fixture(),q=f.make();q.ingest([row()]);q.dismiss(visible(q));finish(q)
 q.ingest([row('v2')]);f.set(15*MIN-1);q.tick();assert.equal(q.getSnapshot().current,null)
 f.set(15*MIN);q.tick();assert.equal(q.getSnapshot().current.contentRevision,'v2')
 q.dismiss(visible(q));finish(q);q.ingest([row('v3')]);q.ingest([row('v4')])
 f.set(45*MIN-1);q.tick();assert.equal(q.getSnapshot().current,null);f.set(45*MIN);q.tick();assert.equal(q.getSnapshot().current.contentRevision,'v4')
 q.dismiss(visible(q));finish(q);q.ingest([row('v5')]);f.set(105*MIN-1);q.tick();assert.equal(q.getSnapshot().current,null)
 f.set(105*MIN);q.tick();q.dismiss(visible(q));finish(q);q.ingest([row('v6')]);f.set(165*MIN);q.tick();assert.equal(q.getSnapshot().current.contentRevision,'v6');assert.equal(state(f).snoozes.length,4)
})
test('same consumed revision never returns after expiry; restore keeps cooldown, workspace independent and terminal never queues',()=>{
 const f=fixture(),q=f.make();q.ingest([row()]);q.dismiss(visible(q));finish(q);f.set(999*MIN);q.tick();assert.equal(q.getSnapshot().current,null)
 const reload=f.make();reload.ingest([row('v2',{status:'withdrawn'})]);assert.equal(reload.getSnapshot().current,null)
 f.set(0);const other=f.make();other.ingest([row('v2'),row('v2',{workspaceId:'other'})]);assert.equal(other.getSnapshot().current.workspaceId,'other')
})
test('successful current rejection counts once; approval failure stale success and automatic exit do not increment',()=>{
 const f=fixture(),q=f.make();q.ingest([row()]);let op=q.decideStart(visible(q));q.decideFailure(op);assert.equal(f.storage.getItem(key),null)
 op=q.decideStart(q.getSnapshot().token);q.decideSuccess(op,{decision:'rejected'});assert.equal(state(f).snoozes.length,1);assert.equal(q.decideSuccess(op,{decision:'rejected'}).ok,false);finish(q)
 q.ingest([row('v2')]);f.set(15*MIN);q.tick();op=q.decideStart(visible(q));q.decideSuccess(op,{decision:'approved'});assert.equal(state(f).snoozes.length,1);finish(q)
 q.ingest([row('v3')]);op=q.decideStart(visible(q));q.ingest([row('v4')]);q.decideSuccess(op,{decision:'rejected'});assert.equal(state(f).snoozes.length,1);finish(q)
 q.ingest([row('v4',{status:'rejected'})]);finish(q);assert.equal(state(f).snoozes.length,1)
})
test('corrupt or failed storage keeps identity cooldown in-page and never claims persistence',()=>{
 for(const broken of ['read','write']){
  let time=0;const storage={getItem:()=>broken==='read'?'invalid':null,setItem:()=>{throw Error('quota')}}
  const q=createPopupQueue({storage,key,now:()=>time});q.ingest([row()]);const outcome=q.dismiss(visible(q));finish(q)
  assert.equal(outcome.persisted,false);assert.ok(q.getSnapshot().persistenceError)
  q.ingest([row('v2')]);time=15*MIN-1;q.tick();assert.equal(q.getSnapshot().current,null)
  time=15*MIN;q.tick();assert.equal(q.getSnapshot().current.contentRevision,'v2');assert.ok(q.getSnapshot().persistenceError)
 }
})
test('storage-event reconciliation persists union after simultaneous stale-read overwrites',()=>{
 const f=fixture(),a=f.make(),b=f.make();let forceEmpty=true;const original=f.storage.getItem;f.storage.getItem=k=>forceEmpty?null:original(k)
 a.ingest([row()]);b.ingest([row('v1',{id:'b'})]);a.dismiss(visible(a));const first=original(key);b.dismiss(visible(b));const second=original(key);forceEmpty=false
 a.ingestDismissals(second);b.ingestDismissals(first);const merged=state(f);assert.equal(merged.snoozes.length,2)
 const reload=f.make();reload.ingest([row('v2'),row('v2',{id:'b'})]);assert.equal(reload.getSnapshot().current,null)
 a.ingestDismissals(first);b.ingestDismissals(second);assert.deepEqual(state(f),merged)
})
test('v1 migrates same key without invented cooldown; multiwindow union deduplicates events and stale storage cannot downgrade',()=>{
 const f=fixture();f.storage.setItem(key,JSON.stringify({format:1,dismissed:[['w','a','v1']]}))
 const a=f.make();a.ingest([row('v2')]);a.dismiss(visible(a));finish(a)
 const first=f.storage.getItem(key),b=f.make();b.ingest([row('v3')]);assert.equal(b.getSnapshot().current,null)
 f.set(15*MIN);b.tick();b.dismiss(visible(b));finish(b);const second=f.storage.getItem(key)
 a.ingestDismissals(second);a.ingestDismissals(first);a.ingest([row('v4')]);f.set(44*MIN);a.tick();assert.equal(a.getSnapshot().current,null)
 f.set(45*MIN);a.tick();assert.equal(a.getSnapshot().current.contentRevision,'v4');assert.equal(state(f).snoozes.length,2)
 const before=state(f);for(let n=0;n<5;n++){a.tick();a.ingest([row('v4')])}assert.deepEqual(state(f),before)
})
