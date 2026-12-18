import test from 'node:test'
import assert from 'node:assert/strict'
import {makeFixture,makeRepo,AI,OWNER} from './helpers.js'
import {ModelSettings} from '../lib/model-settings.js'
import {contentRevision} from '../lib/model.js'
const route={provider:'fixture',model:'gate'}
async function setup(t){const repo=await makeRepo(t);await repo.commit('ahead.txt','one','ahead');const f=await makeFixture(t,{scan:{gitChanges:true},reviewer:{auto:false},notifyOnApprove:false,workspaces:[{id:'w',path:repo.work,title:'repo',sessionIds:['s-alpha']}]});t.after(()=>f.board.scanner.lock.release());f.board.models=new ModelSettings({memory:{reviewer:route,describer:route,session:route,gate:route}});return {...f,repo}}
test('real ahead push scan invokes configured gate and accepts audited execution receipt without git push',async t=>{
 const f=await setup(t);let calls=0;f.board.setGateRunner(async()=>{calls++;return JSON.stringify({decision:'approved',comment:'exact nonforce target'})})
 await f.board.scanner.scanNow();const row=(await f.board.store.list('w')).find(r=>r.type==='push')
 assert.equal(row.status,'ai_approved');assert.equal(calls,1);assert.equal(row.rounds[0].decisions[0].by.kind,'system');assert.equal(row.rounds[0].riskContext.endpointVerified,true)
 assert.equal(JSON.stringify(row).includes(f.repo.work),false)
 assert.equal((await f.board.reportExecution(AI,{workspaceId:'w',reviewId:row.id,ok:true,result:'isolated receipt; no push executed'})).status,'executed')
})
test('legacy same-key pending scan context upgrades original ID and reattempts newly available gate runner',async t=>{
 const f=await setup(t);await f.board.scanner.scanNow();let row=(await f.board.store.list('w')).find(r=>r.type==='push');const id=row.id
 await f.board.store.update('w',id,r=>{const {riskContext,...round}=r.rounds[0];return {...r,rounds:[round]}});row=await f.board.store.get('w',id);const old=contentRevision(row)
 f.board.setGateRunner(async()=>JSON.stringify({decision:'approved',comment:'exact fresh scope'}));await f.board.scanner.scanNow()
 row=await f.board.store.get('w',id);assert.notEqual(contentRevision(row),old);assert.equal(row.status,'ai_approved');assert.equal(row.id,id)
})
test('same-key context upgrade skips incomplete observations and terminal or foreign scan identities',async t=>{
 const f=await setup(t);await f.board.scanner.scanNow();const record=(await f.board.store.list('w')).find(r=>r.type==='push');const context=record.rounds[0].riskContext
 await f.board.store.update('w',record.id,r=>{const {riskContext,...round}=r.rounds[0];return {...r,rounds:[round]}});const before=contentRevision(await f.board.store.get('w',record.id))
 const object={...record.rounds[0],type:'push',title:record.title,key:record.source.key,reason:record.rounds[0].origin.reason,riskContext:{...context,complete:false}}
 assert.equal(await f.board.scanSink().upgradeRiskContexts('w',[object]),0);assert.equal(contentRevision(await f.board.store.get('w',record.id)),before)
 for(const status of ['approved','rejected']){await f.board.store.update('w',record.id,r=>({...r,status}));assert.equal(await f.board.scanSink().upgradeRiskContexts('w',[{...object,riskContext:context}]),0)}
 await f.board.store.update('w',record.id,r=>({...r,status:'pending',source:{...r.source,key:'push:wt-other:'+context.head}}));assert.equal(await f.board.scanSink().upgradeRiskContexts('w',[{...object,riskContext:context}]),0)
})
test('previously trusted same-head endpoint downgrades to unsafe before newly available gate can grant',async t=>{
 const f=await setup(t);await f.board.scanner.scanNow();const before=(await f.board.store.list('w')).find(r=>r.type==='push'),revision=contentRevision(before);assert.equal(before.rounds[0].riskContext.complete,true)
 f.repo.git('config','remote.origin.pushurl','ext::sh -c never-execute');let calls=0;f.board.setGateRunner(async()=>{calls++;return JSON.stringify({decision:'approved',comment:'approve'})})
 await f.board.scanner.scanNow();const current=await f.board.store.get('w',before.id)
 assert.equal(current.status,'pending');assert.equal(current.rounds[0].riskContext.complete,false);assert.equal(current.rounds[0].riskContext.endpointVerified,false);assert.notEqual(contentRevision(current),revision);assert.equal(calls,0);assert.equal(current.rounds[0].decisions.length,0)
})
test('trusted same-key context downgrades on incomplete observation and stale in-flight gate cannot authorize it',async t=>{
 const f=await setup(t);await f.board.scanner.scanNow();const row=(await f.board.store.list('w')).find(r=>r.type==='push');const context=row.rounds[0].riskContext
 let release,started,calls=0;const ready=new Promise(r=>{started=r});f.board.setGateRunner(()=>{calls++;if(calls>1)return JSON.stringify({decision:'manual',comment:'fresh incomplete proof'});started();return new Promise(r=>{release=r})})
 const running=f.board.evaluateRiskPolicy('w',row.id);await ready
 const object={...row.rounds[0],type:'push',title:row.title,key:row.source.key,reason:row.rounds[0].origin.reason,riskContext:{...context,complete:false}}
 const update=f.board.scanSink().upgradeRiskContexts('w',[object]);for(let i=0;i<100;i++){const current=await f.board.store.get('w',row.id);if(current.rounds[0].riskContext.complete===false)break;await new Promise(r=>setTimeout(r,2))}
 release(JSON.stringify({decision:'approved',comment:'stale scope'}));await Promise.all([running,update]);const current=await f.board.store.get('w',row.id);assert.equal(current.status,'pending');assert.equal(current.rounds[0].riskContext.complete,false);assert.equal(current.rounds[0].decisions.length,0);assert.equal(current.rounds[0].gate.decision,'manual')
})
test('origin remote-helper endpoint remains pending even when gate would approve; no helper execution',async t=>{
 const f=await setup(t);f.repo.git('config','remote.origin.pushurl','ext::sh -c echo-never-execute');let calls=0;f.board.setGateRunner(async()=>{calls++;return JSON.stringify({decision:'approved',comment:'approve'})})
 await f.board.scanner.scanNow();const row=(await f.board.store.list('w')).find(r=>r.type==='push');assert.equal(row.status,'pending');assert.equal(calls,0);assert.equal(row.rounds[0].riskContext.complete,false);assert.equal(JSON.stringify(row).includes('echo-never-execute'),false)
})
