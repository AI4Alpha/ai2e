import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {makeFixture,AI,OWNER,COMMIT,makeSessionHost} from './helpers.js'

function archiveHost(){const host=makeSessionHost();const archived=[];host.archiveMetadata=async()=>({supported:true,idle:true,archived:false,revision:'v1',lastUpdatedAt:0});host.archiveIdleSession=async({sessionId,beforeArchive})=>{const fresh=await host.archiveMetadata(sessionId);if(!await beforeArchive(fresh))return {status:'skipped'};archived.push(sessionId);return {status:'archived'}};return {host,archived}}

test('only plugin-created review conversations archive through maintenance; borrowed source never enters ownership',async t=>{
 const {host,archived}=archiveHost(),f=await makeFixture(t,{reviewer:{auto:false},sessionHost:()=>host})
 const original=await f.board.submit(AI,{workspaceId:'ws-alpha',...COMMIT});await f.board.decide(OWNER,{workspaceId:'ws-alpha',reviewId:original.reviewId,decision:'approved'});await f.board.reportExecution(AI,{workspaceId:'ws-alpha',reviewId:original.reviewId,ok:true,result:'done'})
 await assert.rejects(readFile(f.board.sessionArchive.file('s-alpha')),{code:'ENOENT'})
 const created=await f.board.scanSink().create('ws-alpha',{type:'commit',key:'commit:new',title:'scan-created',content:'specific tracked changes',reason:'scan detects changes',summary:'scan',action:{description:'inspect tracked changes'}})
 await f.board.decide(OWNER,{workspaceId:'ws-alpha',reviewId:created.reviewId,decision:'approved'})
 const record=await f.board.store.get('ws-alpha',created.reviewId),id=record.rounds[0].notify.sessionId
 assert.equal(record.rounds[0].notify.created,true);assert.equal(JSON.parse(await readFile(f.board.sessionArchive.file(id),'utf8')).created,true)
 assert.equal((await f.board.scanSink().maintain()).sessions.archived,0,'approved action stays protected')
 await f.board.reportExecution(AI,{workspaceId:'ws-alpha',reviewId:created.reviewId,ok:true,result:'done'})
 assert.equal((await f.board.scanSink().maintain()).sessions.archived,1);assert.deepEqual(archived,[id])
 assert.equal((await f.board.scanSink().maintain()).sessions.archived,0,'success never replays')
})

test('legacy created evidence is recovered without title matching; pending permissions and stopped lifetimes protect',async t=>{
 const {host,archived}=archiveHost(),f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false,sessionHost:()=>host})
 const a=await f.board.submit(AI,{workspaceId:'ws-alpha',...COMMIT})
 await f.board.store.update('ws-alpha',a.reviewId,r=>({...r,status:'executed',rounds:[{...r.rounds[0],notify:{ok:true,created:true,sessionId:'legacy-created'}}]}))
 const permission=f.board.permissions.open({requestId:'archive-native',sessionId:'legacy-created',workspaceId:'ws-alpha',requestedMode:'workspace-write',scope:'once',title:'pending',description:'pending permission'},{respond:async()=>({accepted:false})})
 assert.equal((await f.board.maintainReviewSessions('ws-alpha')).archived,0)
 f.board.permissions.settle(permission.id,{state:'cancelled'});assert.equal((await f.board.maintainReviewSessions('ws-alpha')).archived,1);assert.deepEqual(archived,['legacy-created'])
 const b=await f.board.submit(AI,{workspaceId:'ws-alpha',...COMMIT,title:'same title is no ownership'})
 await f.board.store.update('ws-alpha',b.reviewId,r=>({...r,status:'executed',rounds:[{...r.rounds[0],notify:{ok:true,created:false,sessionId:'borrowed'}}]}))
 await f.board.maintainReviewSessions('ws-alpha');assert.deepEqual(archived,['legacy-created'])
 await f.board.sessionArchive.recordCreated({workspaceId:'ws-alpha',sessionId:'stopped-owned',created:true});f.board.disposeModelWork();assert.equal((await f.board.maintainReviewSessions('ws-alpha')).archived,0)
})

test('cross-workspace source reuse and unfinished review links protect the owned conversation',async t=>{
 const {host,archived}=archiveHost(),f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false,sessionHost:()=>host})
 await f.board.sessionArchive.recordCreated({workspaceId:'ws-alpha',sessionId:'cross-source',created:true})
 await f.board.submit({...AI,sessionId:'cross-source'},{workspaceId:'ws-beta',...COMMIT})
 assert.equal((await f.board.maintainReviewSessions('ws-alpha')).archived,0)
 await f.board.sessionArchive.recordCreated({workspaceId:'ws-alpha',sessionId:'cross-target',created:true})
 const review=await f.board.submit({...AI,sessionId:'s-beta'},{workspaceId:'ws-beta',...COMMIT,title:'other workspace pending'})
 await f.board.store.update('ws-beta',review.reviewId,r=>({...r,rounds:[{...r.rounds[0],notify:{ok:true,created:true,sessionId:'cross-target'}}]}))
 assert.equal((await f.board.maintainReviewSessions('ws-alpha')).archived,0)
 assert.deepEqual(archived,[])
})

test('creation ownership survives failed delivery before any notification receipt',async t=>{
 const {host}=archiveHost();host.deliver=async()=>{throw Object.assign(Error('offline'),{code:'offline'})}
 const f=await makeFixture(t,{reviewer:{auto:false},sessionHost:()=>host})
 const a=await f.board.scanSink().create('ws-alpha',{type:'commit',key:'commit:failed',title:'create fail delivery',content:'specific changes owned',reason:'explicit scan reason',summary:'s',action:{description:'inspect and decide'}})
 await f.board.decide(OWNER,{workspaceId:'ws-alpha',reviewId:a.reviewId,decision:'approved'})
 const record=await f.board.store.get('ws-alpha',a.reviewId),note=record.rounds[0].notify
 assert.equal(note.ok,false);assert.equal(note.created,true);assert.equal(JSON.parse(await readFile(f.board.sessionArchive.file(note.sessionId),'utf8')).sessionId,note.sessionId)
})
