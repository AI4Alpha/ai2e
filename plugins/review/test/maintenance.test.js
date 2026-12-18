import test from 'node:test'
import assert from 'node:assert/strict'
import {makeFixture,COMMIT,OWNER} from './helpers.js'
import {createReview,normalizeSubmission,contentRevision} from '../lib/model.js'
async function fixture(t,ready=true){let time=Date.parse('2026-11-23T01:00:00Z');const f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false,scanOptions:{ready:()=>ready,clock:()=>time,linear:()=>undefined,git:async()=>({ok:false,code:1,stdout:'',stderr:'offline'})}});t.after(()=>f.board.scanner.lock.release());return {...f,set:n=>{time=n},now:()=>time}}
async function seed(f,type,title,extra={}){return f.board.store.create('ws-alpha',id=>({...createReview({id,workspaceId:'ws-alpha',submission:normalizeSubmission({...COMMIT,type,title}),source:{kind:title==='scan'?'scan':'ai',sessionId:'s-alpha',key:type+':old'},now:f.clock.date()}),...extra}))}
test('scanner cycle reconciles existing AI+scan pending without list/get even when git fails',async t=>{
 const f=await fixture(t);const a=await seed(f,'push','ai'),b=await seed(f,'push','scan')
 await f.board.scanner.scanNow()
 const rows=await f.board.store.list('ws-alpha');assert.equal(rows.filter(r=>r.type==='push'&&r.status==='pending').length,1)
 assert.equal((await f.board.store.get('ws-alpha',b.id)).supersededBy,a.id)
 assert.equal((await f.board.scanner.status()).sources.maintenance.superseded,1,'pre/post counters preserve actual cleanup')
})
test('model-blocked leader tick maintains on independent cadence and disabled scanner does nothing',async t=>{
 const f=await fixture(t,false);const a=await seed(f,'push','ai'),b=await seed(f,'push','scan')
 await f.board.scanner.tick();assert.equal((await f.board.store.get('ws-alpha',b.id)).status,'withdrawn')
 const deadline=f.board.scanner.nextMaintenanceAt;await f.board.scanner.tick();assert.equal(f.board.scanner.nextMaintenanceAt,deadline)
 f.board.scanner.config.enabled=false;const c=await seed(f,'push','later');f.set(deadline+1);await f.board.scanner.tick();assert.equal((await f.board.store.get('ws-alpha',c.id)).status,'pending')
})
test('explicit expiry and invalid action retire only pending; approved and unknown objects survive failures',async t=>{
 const f=await fixture(t,false),expired=await seed(f,'other','expired',{expiresAt:f.clock.state.now-1}),invalid=await seed(f,'other','invalid')
 await f.board.store.update('ws-alpha',invalid.id,r=>({...r,rounds:[{...r.rounds[0],action:null}]}))
 const approved=await seed(f,'other','approved',{status:'approved',expiresAt:f.clock.state.now-1}),unknown=await seed(f,'confirmation','unknown')
 await f.board.scanner.tick()
 assert.equal((await f.board.store.get('ws-alpha',expired.id)).status,'withdrawn');assert.equal((await f.board.store.get('ws-alpha',invalid.id)).status,'withdrawn')
 assert.equal((await f.board.store.get('ws-alpha',approved.id)).status,'approved');assert.equal((await f.board.store.get('ws-alpha',unknown.id)).status,'pending')
})
test('ambiguous dates and old createdAt never expire; leadership loss prevents local mutation',async t=>{
 const f=await fixture(t,false),a=await seed(f,'other','ambiguous',{expiresAt:'2025-02-30T00:00:00Z',createdAt:'2000-01-01T00:00:00Z'}),b=await seed(f,'push','ai'),c=await seed(f,'push','scan')
 await f.board.scanSink().maintain({verify:async()=>false})
 assert.equal((await f.board.store.get('ws-alpha',c.id)).status,'pending')
 await f.board.scanner.tick();assert.equal((await f.board.store.get('ws-alpha',a.id)).status,'pending')
})
test('zero epoch expiry and native registry expiry do not require UI reads',async t=>{
 const f=await fixture(t,false),a=await seed(f,'other','epoch-zero',{expiresAt:0})
 const native=f.board.permissions.open({requestId:'native',sessionId:'s-alpha',workspaceId:'ws-alpha',expiresAt:1},{respond:async()=>({accepted:true,decision:'approved'})})
 await f.board.scanner.tick();assert.equal((await f.board.store.get('ws-alpha',a.id)).status,'withdrawn');assert.equal(f.board.permissions.get({id:native.id}).state,'expired')
})
test('lost leadership while waiting on mutation lock leaves state unchanged and reports no withdrawals',async t=>{
 const f=await fixture(t,false),a=await seed(f,'other','expiry',{expiresAt:0});let release,entered
 const held=new Promise(r=>{entered=r}),gate=new Promise(r=>{release=r});let live=true
 const lock=f.board.store.workspaceExclusive('ws-alpha',async()=>{entered();await gate});await held
 const pending=f.board.scanSink().maintain({verify:async()=>live});live=false;release();await lock
 const result=await pending;assert.equal(result.expired,0);assert.equal(result.invalid,0);assert.equal((await f.board.store.get('ws-alpha',a.id)).status,'pending')
})
test('stop during active maintenance prevents delayed writes and clears owned timer',async t=>{
 const f=await fixture(t,false),a=await seed(f,'other','stop-expiry',{expiresAt:0});let release,entered
 const gate=new Promise(r=>{release=r}),held=new Promise(r=>{entered=r})
 const lock=f.board.store.workspaceExclusive('ws-alpha',async()=>{entered();await gate});await held
 const stop=f.board.scanner.start();const pending=f.board.scanner.tick();stop();release();await lock;await pending
 assert.equal((await f.board.store.get('ws-alpha',a.id)).status,'pending');assert.equal(f.board.scanner.stopped,true)
})
test('stop during asynchronous leadership verification cannot authorize a delayed expiry write',async t=>{
 const f=await fixture(t,false),a=await seed(f,'other','verify-stop',{expiresAt:0});await f.board.scanner.lock.ensure()
 let count=0,release,entered;const gate=new Promise(r=>{release=r}),waiting=new Promise(r=>{entered=r})
 f.board.scanner.lock.verify=async()=>{count++;if(count===4){entered();await gate}return true}
 const stop=f.board.scanner.start(),pending=f.board.scanner.tick();await waiting;stop();release();await pending
 assert.equal((await f.board.store.get('ws-alpha',a.id)).status,'pending');assert.equal(f.board.scanner.stopped,true)
})
test('same commit argv with distinct content or risk constraints must not merge',async t=>{
 const f=await fixture(t,false),a=await seed(f,'commit','scope-a'),b=await seed(f,'commit','scope-b')
 for(const [id,content] of [[a.id,'only file A'],[b.id,'only file B']])await f.board.store.update('ws-alpha',id,r=>({...r,rounds:[{...r.rounds[0],content,action:{description:'same',cwd:'/secret/alpha',argv:['git','commit','-m','same']}}]}))
 await f.board.scanner.tick();assert.equal((await f.board.store.get('ws-alpha',a.id)).status,'pending');assert.equal((await f.board.store.get('ws-alpha',b.id)).status,'pending')
})
test('malformed round source and createdAt remain intact while healthy expiry and duplicates maintain',async t=>{
 const f=await fixture(t,false),broken=[]
 for(const field of ['round','source','createdAt']){const a=await seed(f,'push','bad-'+field);await f.board.store.update('ws-alpha',a.id,r=>field==='round'?{...r,rounds:[null]}:field==='source'?{...r,source:'invalid'}:{...r,createdAt:null});broken.push(await f.board.store.get('ws-alpha',a.id))}
 const expired=await seed(f,'other','valid-expired',{expiresAt:0}),a=await seed(f,'push','ai'),b=await seed(f,'push','scan')
 const result=await f.board.scanSink().maintain()
 assert.equal(result.skipped,3);assert.equal(result.failed,0)
 for(const row of broken)assert.deepEqual(await f.board.store.get('ws-alpha',row.id),row)
 assert.equal((await f.board.store.get('ws-alpha',expired.id)).status,'withdrawn');assert.equal((await f.board.store.get('ws-alpha',b.id)).supersededBy,a.id)
})
test('commit cleanup requires same explicit workspace action; uncertain or different scope remains',async t=>{
 const f=await fixture(t,false),a=await seed(f,'commit','a'),b=await seed(f,'commit','b'),c=await seed(f,'commit','c')
 for(const id of [a.id,b.id])await f.board.store.update('ws-alpha',id,r=>({...r,rounds:[{...r.rounds[0],action:{description:'same',cwd:'/secret/alpha',argv:['git','commit','-m','same']}}]}))
 await f.board.scanner.tick();assert.equal((await f.board.store.get('ws-alpha',b.id)).supersededBy,a.id);assert.equal((await f.board.store.get('ws-alpha',c.id)).status,'pending')
})

test('AI-approved commit duplicate is canonical, never expired or rewritten, and pending duplicate is superseded',async t=>{
 const f=await fixture(t,false),pending=await seed(f,'commit','pending duplicate'),approved=await seed(f,'commit','ai-approved duplicate',{status:'ai_approved',expiresAt:0})
 for(const id of [pending.id,approved.id])await f.board.store.update('ws-alpha',id,r=>({...r,rounds:[{...r.rounds[0],action:{description:'same',cwd:'/secret/alpha',argv:['git','commit','-m','same']}}]}))
 const before=await f.board.store.get('ws-alpha',approved.id)
 await f.board.scanSink().maintain()
 assert.deepEqual(await f.board.store.get('ws-alpha',approved.id),before)
 assert.equal((await f.board.store.get('ws-alpha',pending.id)).supersededBy,approved.id)
})
