import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,writeFile,readFile,lstat,link,symlink,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {makeFixture,COMMIT} from './helpers.js'
import {createReview,normalizeSubmission} from '../lib/model.js'
import {ReviewStore} from '../lib/store.js'
import {retainReviews,retentionEligible,REVIEW_PURGE_MS} from '../lib/review-retention.js'
const NOW=Date.parse('2026-11-23T00:00:00Z'),OLD=new Date(NOW-REVIEW_PURGE_MS-1).toISOString()
async function fixture(t){const f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false});const seed=async(status,extra={})=>{const r=await f.board.store.create('ws-alpha',id=>({...createReview({id,workspaceId:'ws-alpha',submission:normalizeSubmission({...COMMIT,content:'private review content to delete',evidence:'private evidence'}),source:{kind:'ai',sessionId:null},now:new Date(OLD)}),status,...extra}));return r};const run=options=>retainReviews({store:f.board.store,workspaceId:'ws-alpha',clock:()=>new Date(NOW),...options});return {...f,seed,run}}
test('strict last-update 180 days purges archived terminal bodies, reserves only empty IDs, and protects exact boundary and active states',async t=>{
 const f=await fixture(t),old=[];for(const status of ['executed','rejected','withdrawn'])old.push(await f.seed(status))
 for(const status of ['pending','approved','ai_approved','execution_failed'])await f.seed(status)
 const exact=await f.seed('rejected',{updatedAt:new Date(NOW-REVIEW_PURGE_MS).toISOString()}),future=await f.seed('withdrawn',{updatedAt:new Date(NOW+1).toISOString()})
 const result=await f.run();assert.equal(result.purged,3);assert.equal(result.archived,4)
 for(const r of old){await assert.rejects(f.board.store.get('ws-alpha',r.id),{code:'NOT_FOUND'});await assert.rejects(readFile(f.board.store.archiveFile('ws-alpha',r.id)),{code:'ENOENT'});assert.equal((await lstat(f.board.store.purgedFile('ws-alpha',r.id))).size,0)}
 assert.equal((await f.board.store.get('ws-alpha',exact.id)).archived,true);assert.equal((await f.board.store.get('ws-alpha',future.id)).archived,undefined)
 assert.equal((await f.run()).purged,0)
 let n=0;const next='z'.repeat(16),store=new ReviewStore({root:f.root,generateId:()=>n++<2?old[0].id:next});assert.equal((await store.create('ws-alpha',id=>({...old[0],id}))).id,next)
})
test('archive date is not the deadline; fresh nested activity unknown sessions and malformed future records remain',async t=>{
 const f=await fixture(t),r=await f.seed('rejected');await f.board.store.update('ws-alpha',r.id,v=>({...v,rounds:[{...v.rounds[0],rework:{ok:true,sessionId:'unknown'}}]}))
 await f.seed('executed',{updatedAt:'not-a-date'});const fresh=await f.seed('withdrawn');await f.board.store.update('ws-alpha',fresh.id,v=>({...v,rounds:[{...v.rounds[0],decisions:[{decision:'withdrawn',by:{kind:'system'},at:new Date(NOW-1000).toISOString()}]}]}))
 assert.equal((await f.run()).purged,0)
 const malformed=await f.seed('rejected');await mkdir(join(f.root,'_archive','ws-alpha'),{recursive:true});await writeFile(f.board.store.archiveFile('ws-alpha',malformed.id),'{broken');assert.equal((await f.board.store.listArchived('ws-alpha')).some(v=>v.id===malformed.id),false)
})
test('active counterpart hardlinks, symlinks and reservation collisions never purge',async t=>{
 const f=await fixture(t),r=await f.seed('executed');await mkdir(join(f.root,'_archive','ws-alpha'),{recursive:true});await link(f.board.store.file('ws-alpha',r.id),f.board.store.archiveFile('ws-alpha',r.id))
 const expected={...r,archived:true};assert.equal(await f.board.store.purgeRecord('ws-alpha',r.id,{expected,eligible:async()=>true}),false)
 const s=await f.seed('withdrawn');await symlink(f.board.store.file('ws-alpha',s.id),f.board.store.archiveFile('ws-alpha',s.id));assert.equal((await f.board.store.listArchived('ws-alpha')).some(v=>v.id===s.id),false)
 const c=await f.seed('rejected');await f.board.store.archiveRecord('ws-alpha',c.id,{expected:c,eligible:async()=>true});await mkdir(join(f.root,'_purged','ws-alpha'),{recursive:true});await writeFile(f.board.store.purgedFile('ws-alpha',c.id),'collision')
 await assert.rejects(f.board.store.purgeRecord('ws-alpha',c.id,{expected:{...c,archived:true},eligible:async()=>true}),{code:'INVALID'});assert.equal((await f.board.store.get('ws-alpha',c.id)).archived,true)
})
test('final snapshot and leadership failures keep body; empty reservation permits safe retry',async t=>{
 const f=await fixture(t),r=await f.seed('executed');await f.board.store.archiveRecord('ws-alpha',r.id,{expected:r,eligible:async()=>true});const expected={...r,archived:true}
 assert.equal(await f.board.store.purgeRecord('ws-alpha',r.id,{expected:{...expected,title:'stale'},eligible:async()=>true}),false)
 let count=0;assert.equal(await f.board.store.purgeRecord('ws-alpha',r.id,{expected,eligible:async()=>true,verify:async()=>++count<2}),false);assert.equal((await f.board.store.get('ws-alpha',r.id)).archived,true)
 assert.equal(await f.board.store.purgeRecord('ws-alpha',r.id,{expected,eligible:async()=>true,verify:async()=>true}),true);await assert.rejects(f.board.store.get('ws-alpha',r.id),{code:'NOT_FOUND'})
})
test('worker becoming busy during final verification preserves the archived body',async t=>{
 const f=await fixture(t),r=await f.seed('rejected');await f.board.store.update('ws-alpha',r.id,v=>({...v,rounds:[{...v.rounds[0],rework:{ok:true,sessionId:'worker'}}]}));const current=await f.board.store.get('ws-alpha',r.id);await f.board.store.archiveRecord('ws-alpha',r.id,{expected:current,eligible:async()=>true})
 const expected={...current,archived:true};let idle=true,checks=0;const eligible=value=>retentionEligible(value,{now:NOW,ageMs:REVIEW_PURGE_MS,allowArchived:true,sessionHost:()=>({archiveMetadata:async()=>({supported:true,idle})})})
 const removed=await f.board.store.purgeRecord('ws-alpha',r.id,{expected,eligible,verify:async()=>{checks++;if(checks===2)idle=false;return true}})
 assert.equal(removed,false);assert.equal((await f.board.store.get('ws-alpha',r.id)).archived,true);assert.equal((await lstat(f.board.store.purgedFile('ws-alpha',r.id))).size,0)
 idle=true;assert.equal(await f.board.store.purgeRecord('ws-alpha',r.id,{expected,eligible,verify:async()=>true}),true);await assert.rejects(f.board.store.get('ws-alpha',r.id),{code:'NOT_FOUND'})
})
test('model-disabled leader maintenance can purge, disabled scan does not run',async t=>{
 const f=await fixture(t),r=await f.seed('withdrawn');f.board.clock=()=>new Date(NOW);f.board.scanner.clock=()=>NOW;f.board.scanner.ready=()=>false;t.after(()=>f.board.scanner.lock.release());await f.board.scanner.tick();assert.equal((await f.board.scanner.status()).sources.maintenance.retention.purged,1);await assert.rejects(f.board.store.get('ws-alpha',r.id),{code:'NOT_FOUND'})
 const newer=await f.seed('withdrawn');f.board.scanner.config.enabled=false;f.board.scanner.nextMaintenanceAt=0;await f.board.scanner.tick();assert.equal((await f.board.store.get('ws-alpha',newer.id)).status,'withdrawn')
})
