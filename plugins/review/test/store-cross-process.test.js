import test from 'node:test'
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import {writeFile,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {makeFixture,AI,OWNER,COMMIT} from './helpers.js'
import {fileURLToPath} from 'node:url'
const storeUrl=new URL('../lib/store.js',import.meta.url).href,modelUrl=new URL('../lib/model.js',import.meta.url).href,pushUrl=new URL('../lib/push-lifecycle.js',import.meta.url).href
function child(file,env){const p=fork(file,[],{env:{...process.env,...env},stdio:['ignore','pipe','pipe','ipc']});let out='';p.stderr.on('data',s=>{out+=s});return {p,done:new Promise((resolve,reject)=>{p.once('exit',code=>code===0?resolve():reject(Error(out+' exit '+code)))})}}
test('independent processes serialize scope write before stale CAS decision, without lost revision',async t=>{
 const fx=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false})
 const first=await fx.board.submit(AI,{workspaceId:'ws-alpha',...COMMIT,type:'push'})
 const old=(await fx.board.get(OWNER,{workspaceId:'ws-alpha',reviewId:first.reviewId})).review
 const file=join(fx.root,'worker.mjs')
 await writeFile(file,
 'import {createPushLifecycle} from '+JSON.stringify(pushUrl)+';import {ReviewStore} from '+JSON.stringify(storeUrl)+';import {revise,decide,contentRevision,normalizeSubmission} from '+JSON.stringify(modelUrl)+';const s=new ReviewStore({root:process.env.ROOT});const id=process.env.ID;'+
 'if(process.env.MODE==="revise"){await s.workspaceExclusive("ws-alpha",async()=>{process.send("locked");await new Promise(resolve=>process.once("message",resolve));const r=await s.get("ws-alpha",id);await createPushLifecycle(s,()=>new Date()).upsert({workspaceId:"ws-alpha",submission:normalizeSubmission('+JSON.stringify({...COMMIT,type:'push',title:'scope changed',content:'new scope'})+'),source:r.source,now:new Date(),origin:r.rounds.at(-1).origin})});process.send("revised")}'+
 'else {try{await s.update("ws-alpha",id,r=>{if(contentRevision(r)!==process.env.REV)throw Object.assign(Error("stale"),{code:"CONFLICT"});return decide(r,{decision:"approved",by:{kind:"user"},now:new Date()})});process.send("unexpected-approved")}catch(e){process.send(e.code)}}')
 const env={ROOT:fx.root,ID:first.reviewId,REV:old.contentRevision}
 const a=child(file,{...env,MODE:'revise'});await new Promise(resolve=>a.p.once('message',resolve))
 const b=child(file,{...env,MODE:'decide'});const message=new Promise(resolve=>b.p.once('message',resolve));a.p.send('release')
 assert.equal(await message,'CONFLICT');await Promise.all([a.done,b.done])
 const current=await fx.board.store.get('ws-alpha',first.reviewId);assert.equal(current.status,'pending');assert.equal(current.title,'scope changed')
})
