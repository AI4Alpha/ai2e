import test from 'node:test'
import assert from 'node:assert/strict'
import {createSessionHost} from '../lib/host/session-host.js'
import {nextStep} from '../lib/host/tools.js'
import {makeFixture,makeRepo,AI,OWNER,COMMIT,makeSessionHost} from './helpers.js'
import {createReview,normalizeSubmission,decide,contentRevision,recordExecution,markProcessingFailure} from '../lib/model.js'
import {processingFailureOf,inspectProcessing} from '../lib/execution-watchdog.js'
const NOW=Date.parse('2026-11-23T00:00:00Z'),OLD=new Date(NOW-31*60000).toISOString()
function row(decision='approved',receipt={ok:true,sessionId:'s',at:OLD}){let r=createReview({id:'a'.repeat(16),workspaceId:'w',submission:normalizeSubmission(COMMIT),source:{kind:'ai',sessionId:'s'},now:new Date(OLD)});r=decide(r,{decision,by:{kind:'user'},comment:'exact',now:new Date(OLD)});r.rounds[0][decision==='approved'?'notify':'rework']=receipt;if(decision==='rejected')r.rounds[0].decisions[0].rework='auto';return r}
const idle={processingMetadata:async()=>({supported:true,idle:true,lastUpdatedAt:NOW-31*60000})}
test('dispatch failure missing receipt grace, explicit missing and interrupted sessions carry purpose without granting rejected work',async()=>{
 assert.equal((await processingFailureOf(row('approved',{ok:false,error:'unavailable'}),{now:NOW})).reason,'dispatch_failed')
 assert.equal((await processingFailureOf(row('approved',null),{now:NOW})).reason,'dispatch_missing')
 assert.equal(await processingFailureOf(row('approved',null),{now:NOW,isInFlight:()=>true}),null)
 assert.equal((await processingFailureOf(row(),{now:NOW,host:{processingMetadata:async()=>({supported:true,exists:false})}})).reason,'session_missing')
 assert.equal((await processingFailureOf(row(),{now:NOW,host:{processingMetadata:async()=>({supported:true,idle:true,interrupted:true})}})).reason,'session_interrupted')
 const rejected=markProcessingFailure(row('rejected'),{kind:'rework',reason:'no-report',now:new Date(NOW)});assert.equal(rejected.status,'execution_failed');assert.equal(rejected.rounds[0].decisions[0].decision,'rejected');assert.throws(()=>recordExecution(rejected,{ok:true,result:'not granted',now:new Date(NOW)}),{code:'CONFLICT'})
})
test('only known idle beyond latest progress thirty minutes fails; busy recent unknown and native waits protect',async()=>{
 assert.equal((await processingFailureOf(row(),{now:NOW,host:idle})).reason,'no-report')
 for(const metadata of [{supported:false},{supported:true,idle:false,lastUpdatedAt:NOW-99999999},{supported:true,idle:true,lastUpdatedAt:NOW-1000}])assert.equal(await processingFailureOf(row(),{now:NOW,host:{processingMetadata:async()=>metadata}}),null)
 assert.equal(await processingFailureOf(row('approved',{ok:false,sessionId:'s'}),{now:NOW,host:idle,nativePending:()=>true}),null)
 const none=row('rejected',null);none.rounds[0].decisions[0].rework='none';assert.equal(await processingFailureOf(none,{now:NOW,host:idle}),null)
})
test('cycle failure is exactly once, CAS protected and rejects failed-rework execution while permitting original-ID resubmission',async t=>{
 const f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false});const r=await f.board.store.create('ws-alpha',id=>({...row('rejected',{ok:false,error:'route'}),id,workspaceId:'ws-alpha'}));f.board.clock=()=>new Date(NOW)
 const result=await inspectProcessing({store:f.board.store,workspaceId:'ws-alpha',clock:f.board.clock,sessionHost:()=>idle});assert.equal(result.failed,1);assert.equal((await inspectProcessing({store:f.board.store,workspaceId:'ws-alpha',clock:f.board.clock})).failed,0)
 await assert.rejects(f.board.reportExecution(AI,{workspaceId:'ws-alpha',reviewId:r.id,ok:true,result:'not granted'}),{code:'CONFLICT'})
 const submitted=await f.board.submit(AI,{workspaceId:'ws-alpha',reviewId:r.id,...COMMIT,content:'new revised exact material'});assert.equal(submitted.round,2);const current=await f.board.store.get('ws-alpha',r.id);assert.equal(current.processingFailure,null);assert.equal(current.rounds[0].processingFailure.kind,'rework')
})
test('failed rework retry sends rework only; failed execution retry sends approved action; scope changed blocks replay',async t=>{
 const host=makeSessionHost(),f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:true,sessionHost:()=>host});f.board.clock=()=>new Date(NOW)
 for(const kind of ['rework','execution']){const original=row(kind==='rework'?'rejected':'approved',{ok:false,error:'delivery',sessionId:'s'});const r=await f.board.store.create('ws-alpha',id=>({...markProcessingFailure(original,{kind,reason:'dispatch_failed',now:new Date(NOW)}),id,workspaceId:'ws-alpha'}));await f.board.retryNotify(OWNER,{workspaceId:'ws-alpha',reviewId:r.id});const retried=await f.board.store.get('ws-alpha',r.id);assert.equal(retried.status,kind==='rework'?'rejected':'approved');assert.equal(retried.processingFailure,null);assert.equal(retried.processingFailureHistory.length,1);assert.match(host.log.delivered.at(-1).text,kind==='rework'?/返工|驳回/:/已批准/)}
 const old=row(),failed=markProcessingFailure(old,{kind:'execution',reason:'scope-changed',retryable:false,now:new Date(NOW)});assert.throws(()=>recordExecution(failed,{ok:true,result:'not valid',now:new Date(NOW)}),{code:'CONFLICT'})
})
test('failed-rework and scope-change tool instructions never imply rejected execution authority',()=>{
 assert.match(nextStep({status:'execution_failed',latestDecision:'rejected',processingFailure:{kind:'rework'}}),/no execution approval/);assert.match(nextStep({status:'execution_failed',latestDecision:'approved',processingFailure:{retryable:false}}),/Do NOT replay/);assert.match(nextStep({status:'execution_failed',latestDecision:'approved',processingFailure:{retryable:true}}),/still-valid exact approved/)
})
test('fresh changed Git HEAD reopens original failed scope as a new round while busy processing stays frozen',async t=>{
 for(const busy of [true,false]){const repo=await makeRepo(t);await repo.commit('one.txt','one','first ahead');const host=makeSessionHost();host.processingMetadata=async()=>({supported:true,idle:!busy,lastUpdatedAt:NOW});const f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:true,scan:{gitChanges:true},sessionHost:()=>host,workspaces:[{id:'w',path:repo.work,title:'repo',sessionIds:[]}]});t.after(()=>f.board.scanner.lock.release());await f.board.scanner.scanNow();const first=(await f.board.store.list('w')).find(r=>r.type==='push');await f.board.decide(OWNER,{workspaceId:'w',reviewId:first.id,decision:'approved',expectedRevision:contentRevision(first)});await repo.commit('two.txt','two','second ahead');await f.board.scanner.scanNow();const current=await f.board.store.get('w',first.id)
 if(busy){assert.equal(current.status,'approved');assert.equal(current.round,1)}else{assert.equal(current.id,first.id);assert.equal(current.round,2);assert.equal(current.rounds[0].processingFailure.reason,'scope-changed');assert.equal(current.rounds[0].processingFailure.retryable,false);assert.equal(current.rounds[0].decisions[0].decision,'approved');await assert.rejects(f.board.reportExecution(AI,{workspaceId:'w',reviewId:first.id,ok:true,result:'old scope cannot execute'}),{code:'CONFLICT'})}
 }
})
test('verify failure prevents a final watchdog write even when idle timeout was proved',async t=>{
 const f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false}),r=await f.board.store.create('ws-alpha',id=>({...row(),id,workspaceId:'ws-alpha'}));let count=0;const result=await inspectProcessing({store:f.board.store,workspaceId:'ws-alpha',clock:()=>new Date(NOW),sessionHost:()=>idle,verify:async()=>++count<2});assert.equal(result.failed,0);assert.equal((await f.board.store.get('ws-alpha',r.id)).status,'approved')
})
test('scope failure rechecks idle and leadership after the store lock queue, not only initial observation',async t=>{
 for(const mode of ['busy','verify']){const host=makeSessionHost();let reads=0;host.processingMetadata=async()=>({supported:true,idle:mode==='busy'?++reads===1:true,lastUpdatedAt:NOW});const f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false,sessionHost:()=>host});const original=row();original.type='push';original.source={kind:'scan',sessionId:null,key:'push:'+('a'.repeat(40))};original.rounds[0].executions=[];const r=await f.board.store.create('ws-alpha',id=>({...original,id,workspaceId:'ws-alpha'}));const n=await f.board.scanSink().failChangedScopes('ws-alpha',[{type:'push',key:'push:'+('b'.repeat(40)),riskContext:{complete:true}}],{verify:async()=>mode!=='verify'});assert.equal(n,0);assert.equal((await f.board.store.get('ws-alpha',r.id)).status,'approved')}
})
test('leader timer inspects processing without configured models or list reads; disabled scan preserves state',async t=>{
 const f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false,sessionHost:()=>idle});f.board.clock=()=>new Date(NOW);f.board.scanner.clock=()=>NOW;f.board.scanner.ready=()=>false;t.after(()=>f.board.scanner.lock.release())
 const create=()=>f.board.store.create('ws-alpha',id=>({...row(),id,workspaceId:'ws-alpha'}))
 const first=await create();await f.board.scanner.tick();const observed=await f.board.store.get('ws-alpha',first.id);assert.equal(observed.status,'execution_failed');assert.equal(observed.processingFailure.reason,'no-report');assert.equal(observed.rounds[0].executions.length,0)
 const state=await f.board.scanner.status();assert.equal(state.sources.maintenance.processing.failed,1);assert.equal(state.sources.maintenance.processing.errors,0)
 const second=await create();f.board.scanner.config.enabled=false;f.board.scanner.nextMaintenanceAt=0;await f.board.scanner.tick();assert.equal((await f.board.store.get('ws-alpha',second.id)).status,'approved')
})
test('public processing metadata proves missing without resolving or reading a cold session',async()=>{
 let restored=0;const host=createSessionHost({get:key=>key==='sessionPersistence'?{stat:async()=>null}:key==='sessionController'?{resolveAgent:async()=>{restored++;throw Error('must not restore')}}:undefined})
 assert.deepEqual(await host.processingMetadata('gone'),{supported:true,exists:false,idle:true});assert.equal(restored,0)
})
test('unknown or changed session metadata and lost leadership do not persist stale watchdog failure',async t=>{
 const f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false});const r=await f.board.store.create('ws-alpha',id=>({...row(),id,workspaceId:'ws-alpha'}));let calls=0
 const out=await inspectProcessing({store:f.board.store,workspaceId:'ws-alpha',clock:()=>new Date(NOW),sessionHost:()=>({processingMetadata:async()=>++calls===1?{supported:true,idle:true,lastUpdatedAt:NOW-99999999}:{supported:true,idle:false}})});assert.equal(out.failed,0);assert.equal((await f.board.store.get('ws-alpha',r.id)).status,'approved')
})

test('AI-approved watchdog preserves approved event and guards concurrent changes and native waits',async t=>{
 const original={...row(),status:'ai_approved'}
 assert.equal((await processingFailureOf(original,{now:NOW,host:idle})).kind,'execution')
 assert.equal(await processingFailureOf(original,{now:NOW,host:idle,nativePending:()=>true}),null)
 const f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false})
 const record=await f.board.store.create('ws-alpha',id=>({...original,id,workspaceId:'ws-alpha'}))
 let reads=0
 const racing=await inspectProcessing({store:f.board.store,workspaceId:'ws-alpha',clock:()=>new Date(NOW),sessionHost:()=>({processingMetadata:async()=>++reads===1?{supported:true,idle:true,lastUpdatedAt:0}:{supported:true,idle:false}})})
 assert.equal(racing.failed,0);assert.equal((await f.board.store.get('ws-alpha',record.id)).status,'ai_approved')
 const out=await inspectProcessing({store:f.board.store,workspaceId:'ws-alpha',clock:()=>new Date(NOW),sessionHost:()=>idle})
 assert.equal(out.checked,1);assert.equal(out.failed,1)
 const failed=await f.board.store.get('ws-alpha',record.id)
 assert.equal(failed.status,'execution_failed');assert.equal(failed.processingFailure.kind,'execution');assert.equal(failed.rounds[0].decisions[0].decision,'approved')
 assert.equal((await inspectProcessing({store:f.board.store,workspaceId:'ws-alpha',clock:()=>new Date(NOW),sessionHost:()=>idle})).checked,0)
})
