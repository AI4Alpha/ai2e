import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SessionArchive, PROMPT_ORIGIN_MAX_BYTES, PROMPT_ORIGIN_MAX_RECORDS } from '../lib/session-archive.js'
import { createSessionOrigin } from '../lib/session-origin.js'
const record = (ledger, sessionId, extra = {}) => ledger.recordCreated({sessionId,kind:'issue',objectId:'i',created:true,provenance:'host-session-create@1',...extra})
async function fixture(t) { const root=await mkdtemp(join(tmpdir(),'prompt-origin-')); t.after(()=>rm(root,{recursive:true,force:true})); return new SessionArchive({root}) }
test('ready creation merge disk divergence and unload are presentation-only',async t=>{
 const ledger=await fixture(t); await record(ledger,'s'); await record(ledger,'legacy',{provenance:undefined}); await record(ledger,'weekly',{kind:'weekly'})
 const origin=createSessionOrigin(ledger), service=origin.service
 assert.equal(service.promptReady,false); assert.equal(service.ownsSessionForPrompt('s'),false)
 await record(ledger,'during'); await origin.initialized
 assert.equal(service.promptReady,true); for(const id of ['s','during'])assert.equal(service.ownsSessionForPrompt(id),true)
 for(const id of ['legacy','weekly','unknown'])assert.equal(service.ownsSessionForPrompt(id),false)
 await record(ledger,'new'); assert.equal(service.ownsSessionForPrompt('new'),true)
 await rm(ledger.file('s')); assert.equal(service.ownsSessionForPrompt('s'),true); assert.equal(await service.ownsSession('s'),false)
 origin.dispose(); assert.equal(service.promptReady,false); assert.equal(service.ownsSessionForPrompt('new'),false)
})
test('symlink evidence and mismatched filenames never establish ownership',async t=>{
 const ledger=await fixture(t);await record(ledger,'s');await symlink(ledger.file('s'),ledger.file('linked'));const origin=createSessionOrigin(ledger);await origin.initialized;assert.equal(origin.service.promptReady,false);assert.equal(origin.service.ownsSessionForPrompt('s'),false)
 await rm(ledger.file('linked'));await rm(ledger.file('s'));await writeFile(ledger.file('other'),JSON.stringify({format:'workbench-linear-session-owner@1',workspaceId:'linear',sessionId:'s',created:true,kind:'issue',objectId:'i',provenance:'host-session-create@1'}));const mismatch=createSessionOrigin(ledger);await mismatch.initialized;assert.equal(mismatch.service.promptReady,true);assert.equal(mismatch.service.ownsSessionForPrompt('s'),false)
})
test('lifetime snapshot overflow clears presentation only',async()=>{
 let emit;const origin=createSessionOrigin({subscribeCreated:fn=>{emit=fn;return ()=>{}},promptOrigins:async()=>new Set(['restored']),ownsSession:async()=>true});await origin.initialized
 for(let i=0;i<PROMPT_ORIGIN_MAX_RECORDS;i++)emit('new-'+i)
 assert.equal(origin.service.promptReady,false);assert.equal(origin.service.ownsSessionForPrompt('restored'),false);assert.equal(await origin.service.ownsSession('restored'),true)
 emit('later');assert.equal(origin.service.ownsSessionForPrompt('later'),false)
})
test('failed initialization and late completion stay unknown',async()=>{
 let release; const origin=createSessionOrigin({promptOrigins:()=>new Promise(r=>{release=r}),ownsSession:async()=>true})
 await Promise.resolve(); origin.dispose(); release(new Set(['s'])); await origin.initialized
 assert.equal(origin.service.promptReady,false); assert.equal(origin.service.ownsSessionForPrompt('s'),false)
 for(const promptOrigins of [async()=>{throw Error('read failed')},async()=>undefined]){const failed=createSessionOrigin({promptOrigins});await failed.initialized;assert.equal(failed.service.promptReady,false);assert.equal(failed.service.ownsSessionForPrompt('s'),false)}
})
test('oversized corrupt and excessive evidence never publishes partial snapshot',async t=>{
 for(const content of ['{','x'.repeat(PROMPT_ORIGIN_MAX_BYTES+1)]){const ledger=await fixture(t);await record(ledger,'s');await writeFile(ledger.file('bad'),content);const origin=createSessionOrigin(ledger);await origin.initialized;assert.equal(origin.service.promptReady,false);assert.equal(origin.service.ownsSessionForPrompt('s'),false)}
 const ledger=await fixture(t);await record(ledger,'s');for(let i=0;i<PROMPT_ORIGIN_MAX_RECORDS;i++)await writeFile(join(ledger.dir,'ignored-'+i),'')
 const origin=createSessionOrigin(ledger);await origin.initialized;assert.equal(origin.service.promptReady,false);assert.equal(await ledger.ownsSession('s'),true)
})
