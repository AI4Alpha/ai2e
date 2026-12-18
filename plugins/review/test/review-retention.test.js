import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile,symlink,link,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {makeFixture,COMMIT} from './helpers.js'
import {createReview,normalizeSubmission} from '../lib/model.js'
import {ReviewStore} from '../lib/store.js'
import {retainReviews,retentionEligible,REVIEW_RETENTION_MS} from '../lib/review-retention.js'
const NOW=Date.parse('2026-11-23T00:00:00Z'),OLD=new Date(NOW-REVIEW_RETENTION_MS-1).toISOString()
async function fixture(t){const f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false});const seed=(status,extra={})=>f.board.store.create('ws-alpha',id=>({...createReview({id,workspaceId:'ws-alpha',submission:normalizeSubmission(COMMIT),source:{kind:'ai',sessionId:null},now:new Date(OLD)}),status,...extra}));const run=options=>retainReviews({store:f.board.store,workspaceId:'ws-alpha',clock:()=>new Date(NOW),...options});return {...f,seed,run}}
test('only terminal strictly older than last update thirty days archives; get history survives and updates cannot resurrect',async t=>{
 const f=await fixture(t),ended=[];for(const status of ['executed','rejected','withdrawn'])ended.push(await f.seed(status))
 for(const status of ['pending','approved','ai_approved','execution_failed'])await f.seed(status)
 await f.seed('rejected',{updatedAt:new Date(NOW-REVIEW_RETENTION_MS).toISOString()});await f.seed('withdrawn',{updatedAt:new Date(NOW+1).toISOString()})
 const original=await readFile(f.board.store.file('ws-alpha',ended[0].id),'utf8'),result=await f.run();assert.equal(result.archived,3);assert.equal((await f.board.store.list('ws-alpha')).length,6)
 const archived=await f.board.store.get('ws-alpha',ended[0].id);assert.equal(archived.archived,true);assert.equal(await readFile(f.board.store.archiveFile('ws-alpha',ended[0].id),'utf8'),original)
 await assert.rejects(f.board.store.update('ws-alpha',ended[0].id,r=>({...r,status:'pending'})),{code:'NOT_FOUND'});assert.equal((await f.run()).archived,0)
})
test('running model, fresh receipt, failed or unknown rework stays active; confirmed idle receipt can archive',async t=>{
 const f=await fixture(t);for(const extra of [{initialReview:{status:'running'}},{rework:{ok:false}},{rework:{ok:true,sessionId:'unknown'}},{notify:{ok:true,sessionId:'idle',at:new Date(NOW).toISOString()}}]){const r=await f.seed('rejected');await f.board.store.update('ws-alpha',r.id,v=>({...v,rounds:[{...v.rounds[0],...extra}]}))}
 const idle=await f.seed('rejected');await f.board.store.update('ws-alpha',idle.id,v=>({...v,rounds:[{...v.rounds[0],rework:{ok:true,sessionId:'idle'}}]}))
 const result=await f.run({sessionHost:()=>({archiveMetadata:async id=>id==='idle'?{supported:true,idle:true}:{supported:false}})});assert.equal(result.archived,1)
})
test('stale CAS, leadership loss, archive collision and symlink fail closed without overwriting history',async t=>{
 const f=await fixture(t),r=await f.seed('rejected');const original=await f.board.store.get('ws-alpha',r.id)
 await f.board.store.update('ws-alpha',r.id,v=>({...v,title:'changed'}));assert.equal(await f.board.store.archiveRecord('ws-alpha',r.id,{expected:original,eligible:async()=>true}),false)
 let calls=0;const verify=async()=>++calls<2;const changed=await f.board.store.get('ws-alpha',r.id);assert.equal(await f.board.store.archiveRecord('ws-alpha',r.id,{expected:changed,eligible:async()=>true,verify}),false)
 assert.equal((await f.run()).archived,1,'rollback newly-created link allows subsequent archive')
 const other=await f.seed('withdrawn'),target=f.board.store.archiveFile('ws-alpha',other.id);await writeFile(target,'existing',{flag:'wx'});assert.equal((await f.run()).failed,1);assert.equal(await readFile(target,'utf8'),'existing')
 const a=await f.seed('executed');await symlink(f.board.store.file('ws-alpha',a.id),f.board.store.archiveFile('ws-alpha',a.id));assert.ok((await f.run()).failed>=1)
})
test('interrupted hardlink transfer resumes without deleting history and archived IDs cannot be reused',async t=>{
 const f=await fixture(t),r=await f.seed('executed'),target=f.board.store.archiveFile('ws-alpha',r.id);await mkdir(join(f.root,'_archive','ws-alpha'),{recursive:true});await link(f.board.store.file('ws-alpha',r.id),target)
 assert.equal((await f.run()).archived,1)
 let calls=0;const next='z'.repeat(16),store=new ReviewStore({root:f.root,generateId:()=>calls++<2?r.id:next});const made=await store.create('ws-alpha',id=>({...r,id}));assert.equal(made.id,next);assert.equal(calls,3)
})
test('invalid calendar timestamps never become old enough through Date normalization',async t=>{
 const f=await fixture(t),row=await f.seed('rejected')
 for(const updatedAt of ['2025-02-30T00:00:00Z','2025-02-29T00:00:00Z','2025-04-31T00:00:00Z','2025-01-01','2025-01-01T24:00:00Z','2025-01-01T00:00:00+24:00'])assert.equal(await retentionEligible({...row,updatedAt},{now:NOW}),false,updatedAt)
 assert.equal(await retentionEligible({...row,updatedAt:'2024-02-29T00:00:00Z'},{now:NOW}),true)
 const malformed={...row,rounds:row.rounds.map(r=>({...r,initialReview:{status:'done',finishedAt:'2025-02-30T00:00:00Z'}}))};assert.equal(await retentionEligible(malformed,{now:NOW}),false)
})
test('archive link and parent directories are persisted before source entry removal',async()=>{
 const source=await readFile(new URL('../lib/store.js',import.meta.url),'utf8'),start=source.indexOf('async archiveRecord('),body=source.slice(start,source.indexOf('async get(',start))
 const remove=body.indexOf('await unlink(source)');assert.ok(remove>0);for(const line of ["await syncDir(join(this.root,'_archive',workspaceSegment(workspaceId)))","await syncDir(join(this.root,'_archive'))","await syncDir(this.root)"])assert.ok(body.indexOf(line)>=0&&body.indexOf(line)<remove,line)
})
test('model-disabled scanner maintenance performs retention without list get or separate daemon',async t=>{
 const f=await fixture(t),r=await f.seed('withdrawn');f.board.clock=()=>new Date(NOW);f.board.scanner.ready=()=>false;f.board.scanner.clock=()=>NOW;t.after(()=>f.board.scanner.lock.release());await f.board.scanner.tick();assert.equal((await f.board.store.get('ws-alpha',r.id)).archived,true);assert.equal((await f.board.scanner.status()).sources.maintenance.retention.archived,1)
})
