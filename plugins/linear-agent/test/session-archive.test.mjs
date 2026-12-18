import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createArchiveMaintenance} from '../lib/archive-maintenance.js'
import {MemoryStateStore} from '../lib/store.js'
import {createLinearAgent} from '../index.js'
import {resolveConfig} from '../lib/config.js'
import {createMemoryVault} from '../lib/vault.js'
import {createSessionHost} from '../lib/session-host.js'
const H=3600000,NOW=20*H
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'linear-idle-'));t.after(()=>rm(root,{recursive:true,force:true}));const store=new MemoryStateStore();let metadata={supported:true,idle:true,archived:false,lastUpdatedAt:NOW-6*H,revision:'v1'},archived=0;const host={archiveMetadata:async()=>({...metadata}),archiveIdleSession:async({beforeArchive})=>{if(await beforeArchive({...metadata})){archived++;return {status:'archived'}}return {status:'skipped'}}};const coordinator={humanPending:new Map(),humanRequestChains:new Map(),permissionSync:{pending:()=>false}},weekly={active:new Set()};const maintenance=createArchiveMaintenance({root,store,host,coordinator,weekly,clock:()=>NOW});return {root,store,host,coordinator,weekly,maintenance,set:v=>{metadata={...metadata,...v}},count:()=>archived}}
test('active empty issue can archive at exact six hours, recent tool event and cold unknown remain protected',async t=>{
 const f=await fixture(t);await f.maintenance.ledger.recordCreated({sessionId:'s',kind:'issue',objectId:'i',created:true});await f.store.update(s=>{s.issues.i={issueId:'i',sessionId:'s',startedAt:'2026-01-01',phase:'active',pending:[]}})
 assert.equal((await f.maintenance.run()).archived,1);assert.equal(f.count(),1);assert.equal((await f.maintenance.run()).archived,0)
 await f.maintenance.ledger.recordCreated({sessionId:'recent',kind:'issue',objectId:'orphan',created:true});f.set({lastUpdatedAt:NOW-6*H+1});assert.equal((await f.maintenance.run()).archived,0)
 f.set({idle:false,lastUpdatedAt:0});assert.equal((await f.maintenance.run()).archived,0)
})
test('pending human permission merge and weekly drafting activity cannot be archived',async t=>{
 for(const mode of ['pending','human','auto','merging','request','permission','running','weekly']){const f=await fixture(t);await f.maintenance.ledger.recordCreated({sessionId:'s',kind:mode==='weekly'?'weekly':'issue',objectId:'i',created:true});await f.store.update(s=>{s.issues.i={issueId:'i',sessionId:'s',phase:['human','auto','merging'].includes(mode)?mode:'active',pending:mode==='pending'?['work']:[]};if(mode==='weekly')s.weekly={projects:{i:{sessionId:'s',status:'drafting',via:'session'}}}});if(mode==='request')f.coordinator.humanPending.set('s',true);if(mode==='permission')f.coordinator.permissionSync.pending=()=>true;if(mode==='running')f.coordinator.running=Promise.resolve();assert.equal((await f.maintenance.run()).archived,0,mode)}
})
test('unknown metadata and concurrent instances stay safe; creation orphan remains owned without title matching',async t=>{
 const f=await fixture(t);await f.maintenance.ledger.recordCreated({sessionId:'orphan',kind:'issue',objectId:'i',created:true});const other=createArchiveMaintenance({root:f.root,store:f.store,host:f.host,coordinator:f.coordinator,weekly:f.weekly,clock:()=>NOW});const result=await Promise.all([f.maintenance.run(),other.run()]);assert.equal(result.reduce((n,r)=>n+r.archived,0),1)
 await f.maintenance.ledger.recordCreated({sessionId:'unknown',kind:'weekly',objectId:'w',created:true});f.set({supported:false});assert.equal((await f.maintenance.run()).archived,0)
})
test('independent maintenance timer respects disable and stop while archive metadata awaits',async t=>{
 const f=await fixture(t);await f.maintenance.ledger.recordCreated({sessionId:'s',kind:'issue',objectId:'i',created:true});let release,entered;const wait=new Promise(r=>{entered=r});f.host.archiveMetadata=async()=>{entered();await new Promise(r=>{release=r});return {supported:true,idle:true,lastUpdatedAt:0,revision:'r'}}
 let scheduled=0,cancelled=0;const m=createArchiveMaintenance({root:f.root,store:f.store,host:f.host,coordinator:f.coordinator,weekly:f.weekly,clock:()=>NOW,setTimer:()=>{scheduled++;return ()=>{cancelled++}}});const stop=m.start(),running=m.run();await wait;stop();release();await running;assert.equal(f.count(),0);assert.equal(cancelled,1);assert.equal(scheduled,1)
 const disabled=createArchiveMaintenance({root:f.root,store:f.store,host:f.host,enabled:false,setTimer:()=>{throw Error('disabled timer')}});disabled.start();assert.equal((await disabled.run()).archived,0)
})
test('passive Host metadata uses all event times and protects busy inbox native activity and cold sessions',async()=>{
 let activity=[],agent={status:'idle',inbox:{nextTurn:[],nextStep:[]}},restored=0
 const events=[{sessionId:'s',seq:0,type:'tool/end',time:NOW-1000,surface:'current'}]
 const services={sessionQuery:{listEvents:async()=>events},sessionPersistence:{stat:async()=>({revision:'r',header:{id:'s',createdAt:0},eventCount:1})},sessions:{get:()=>({header:{id:'s',createdAt:0},seq:1})},agents:{get:()=>agent},workspaceRegistry:{archivedSessionIds:[],archiveSession:async()=>{}},sessionController:{resolveAgent:async()=>{restored++;throw Error('no restore')}}}
 const host=createSessionHost({get:k=>services[k],waterfall:async()=>activity,on:()=>()=>{}})
 assert.equal((await host.archiveMetadata('s')).lastUpdatedAt,NOW-1000);assert.equal((await host.archiveMetadata('s')).idle,true)
 agent.status='running';assert.equal((await host.archiveMetadata('s')).idle,false);agent.status='idle';agent.inbox.nextStep.push('queued');assert.equal((await host.archiveMetadata('s')).idle,false);agent.inbox.nextStep=[];activity=[{kind:'permission'}];assert.equal((await host.archiveMetadata('s')).idle,false);activity=[];agent=null;assert.equal((await host.archiveMetadata('s')).idle,false);assert.equal(restored,0)
})
test('creation ownership conflict is rejected and archive failures retry without duplicate successful receipt',async t=>{
 const f=await fixture(t);await f.maintenance.ledger.recordCreated({sessionId:'s',kind:'issue',objectId:'one',created:true});assert.equal(await f.maintenance.ledger.recordCreated({sessionId:'s',kind:'weekly',objectId:'two',created:true}),false)
 let attempts=0;const original=f.host.archiveIdleSession;f.host.archiveIdleSession=async input=>{attempts++;if(attempts===1)throw Error('host failure');return original(input)}
 assert.equal((await f.maintenance.run()).failed,1);assert.equal((await f.maintenance.run()).archived,1);assert.equal((await f.maintenance.run()).archived,0);assert.equal(attempts,2)
})
test('final revision changes prevent archival and failed creation orphan can be archived after idle boundary',async t=>{
 const f=await fixture(t);await f.maintenance.ledger.recordCreated({sessionId:'orphan',kind:'issue',objectId:'i',created:true});f.host.archiveIdleSession=async ({beforeArchive})=>({status:await beforeArchive({supported:true,idle:true,lastUpdatedAt:0,revision:'new'})?'archived':'skipped'});assert.equal((await f.maintenance.run()).archived,0)
})
test('public archival admission rechecks business state and revision and always disposes its listener',async()=>{
 let listener,disposals=0,archived=0,business=true,revision='r1'
 const event={sessionId:'s',seq:0,type:'tool/end',time:0,surface:'current'};Object.defineProperty(event,'data',{get(){throw Error('body must not be read')}})
 const services={sessionQuery:{listEvents:async()=>[event]},sessionPersistence:{stat:async()=>({revision,header:{id:'s',createdAt:0},eventCount:1})},sessions:{get:()=>({header:{id:'s',createdAt:0},seq:1})},agents:{get:()=>({status:'idle',inbox:{nextTurn:[],nextStep:[]}})},workspaceRegistry:{archivedSessionIds:[],archiveSession:async(_id,options)=>{assert.equal(options.stopActivity,false);await listener({sessionId:'s'},async()=>[]);archived++}}}
 const host=createSessionHost({get:k=>services[k],waterfall:async()=>[],on:(_event,fn)=>{listener=fn;return ()=>{disposals++}}})
 const metadata=await host.archiveMetadata('s');assert.equal((await host.archiveIdleSession({sessionId:'s',expectedRevision:metadata.revision,beforeArchive:async()=>business})).status,'archived');assert.equal(archived,1);assert.equal(disposals,1)
 business=true;let checks=0;assert.equal((await host.archiveIdleSession({sessionId:'s',expectedRevision:metadata.revision,beforeArchive:async()=>++checks===1})).status,'skipped');assert.equal(archived,1);assert.equal(disposals,2)
 revision='changed';assert.equal((await host.archiveIdleSession({sessionId:'s',expectedRevision:metadata.revision,beforeArchive:async()=>true})).status,'skipped')
})
test('index local maintenance does not require credentials models or weekly enabled',async t=>{
 const f=await fixture(t);const config=resolveConfig({root:f.root,enabled:true,weekly:{enabled:false}})
 const agent=createLinearAgent({logger:{warn(){}}},config,{store:f.store,host:f.host,vault:createMemoryVault(),ownerVault:createMemoryVault(),clock:()=>NOW,api:{viewer:async()=>{throw Error('no network')}}})
 await agent.archiveMaintenance.ledger.recordCreated({sessionId:'orphan',kind:'issue',objectId:'i',created:true});assert.equal((await agent.archiveMaintenance.run()).archived,1);assert.equal(agent.archiveMaintenance.status().archived,1)
})
test('paused and excluded held feedback remains live even with empty pending inbox',async t=>{
 for(const phase of ['paused','excluded']){const f=await fixture(t);await f.maintenance.ledger.recordCreated({sessionId:'s',kind:'issue',objectId:'i',created:true});await f.store.update(s=>{s.issues.i={issueId:'i',sessionId:'s',startedAt:'2026-01-01',phase,pending:[],held:['owner comment awaiting return']}});assert.equal((await f.maintenance.run()).archived,0);await f.store.update(s=>{s.issues.i.held=[]});assert.equal((await f.maintenance.run()).archived,1)}
})
test('host creation callback is durable before model application fails',async t=>{
 const f=await fixture(t);let recorded=false;const ctx={get:name=>({llm:{listProviders:()=>[{id:'p'}],listModels:async()=>[{id:'m'}]},sessionController:{create:async()=>({sessionId:'created-failure'}),resolveAgent:async()=>({error:{code:'no-model'}})},workspaceRegistry:{}}[name])};const host=createSessionHost(ctx,{logger:{warn(){}}})
 await assert.rejects(host.createSession({cwd:'/tmp/fixture',title:'not identity',route:{provider:'p',model:'m'},onCreated:async entry=>{recorded=await f.maintenance.ledger.recordCreated({...entry,kind:'issue',objectId:'i'})}}))
 assert.equal(recorded,true);assert.equal((await readdir(join(f.root,'_sessions'))).length,1)
})
