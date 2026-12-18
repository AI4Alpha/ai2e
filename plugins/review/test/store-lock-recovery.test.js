import test from 'node:test'
import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {mkdtemp,mkdir,readFile,writeFile,readdir,rename,rm,lstat} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir,hostname} from 'node:os'
import {ReviewStore} from '../lib/store.js'
const storeUrl=new URL('../lib/store.js',import.meta.url).href
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'review-owner-lock-'));t.after(()=>rm(root,{recursive:true,force:true}));return {root,store:new ReviewStore({root,lockWaitMs:100})}}
function worker(file,root){const p=fork(file,[],{env:{...process.env,ROOT:root},stdio:['ignore','pipe','pipe','ipc']});let error='';p.stderr.on('data',s=>error+=s);return {p,exit:new Promise((resolve,reject)=>p.once('exit',code=>code===0?resolve():reject(Error(error+' exit '+code))))}}
async function deadOwner(t){const f=await fixture(t),file=join(f.root,'die.mjs');await writeFile(file,'import {ReviewStore} from '+JSON.stringify(storeUrl)+';await new ReviewStore({root:process.env.ROOT}).workspaceExclusive("w",async()=>{process.send("owned");process.exit(0)})');const child=worker(file,f.root);await new Promise(r=>child.p.once('message',r));await child.exit;return f}
test('hard-exited owner is quarantined with durable metadata; two independent reclaimers serialize',async t=>{
 const f=await deadOwner(t),dir=join(f.root,'w'),lock=join(dir,'.slots.lock'),old=JSON.parse(await readFile(join(lock,'owner.json'),'utf8'))
 assert.equal(old.host,hostname());assert.match(old.token,/^[a-f0-9]{32}$/);assert.ok(old.createdAt);assert.ok(old.processInstance)
 const script=join(f.root,'reclaim.mjs');await writeFile(script,'import {ReviewStore} from '+JSON.stringify(storeUrl)+';import{appendFile}from"node:fs/promises";await new ReviewStore({root:process.env.ROOT}).workspaceExclusive("w",async()=>{await appendFile(process.env.ROOT+"/done",String(process.pid)+String.fromCharCode(10));await new Promise(r=>setTimeout(r,25))})')
 const a=worker(script,f.root),b=worker(script,f.root);await Promise.all([a.exit,b.exit]);assert.equal((await readFile(join(f.root,'done'),'utf8')).trim().split('\n').length,2)
 const names=await readdir(dir),orphans=names.filter(n=>n.startsWith('.slots.lock.orphan-'));assert.equal(orphans.length,1);assert.deepEqual(JSON.parse(await readFile(join(dir,orphans[0],'owner.json'),'utf8')),old);assert.equal(names.includes('.slots.lock'),false)
})
test('alive PID, EPERM, remote host, malformed owner and legacy empty locks never recovered',async t=>{
 for(const mode of ['alive','eperm','remote','malformed','empty']){
  const f=await fixture(t),lock=join(f.root,'w','.slots.lock');await mkdir(lock,{recursive:true})
  if(mode!=='empty')await writeFile(join(lock,'owner.json'),JSON.stringify(mode==='malformed'?{pid:process.pid}:{format:'workbench-review-lock@1',pid:process.pid,host:mode==='remote'?'remote-host':hostname(),processInstance:'a'.repeat(32),token:'b'.repeat(32),createdAt:new Date().toISOString()}))
  const inode=await lstat(lock);const s=new ReviewStore({root:f.root,lockWaitMs:30,...(mode==='eperm'?{probePid:()=>{throw Object.assign(Error('denied'),{code:'EPERM'})}}:{})})
  await assert.rejects(s.workspaceExclusive('w',()=>{throw Error('must not run')}),e=>e.details?.reason==='SLOT_LOCKED')
  assert.equal((await lstat(lock)).ino,inode.ino);assert.equal((await readdir(join(f.root,'w'))).some(n=>n.includes('orphan')),false)
 }
})
test('release gets a fresh guard budget after a long task',async t=>{
 const f=await fixture(t),store=new ReviewStore({root:f.root,lockWaitMs:50}),guard=join(f.root,'w','.slots.guard')
 await store.workspaceExclusive('w',async()=>{await new Promise(r=>setTimeout(r,70));await mkdir(guard);setTimeout(()=>{rm(guard,{recursive:true,force:true}).catch(()=>{})},15)})
 assert.equal((await readdir(join(f.root,'w'))).includes('.slots.lock'),false)
})
test('release cannot delete replacement lock; nested ALS and subsequent work remain safe',async t=>{
 const f=await fixture(t),dir=join(f.root,'w'),lock=join(dir,'.slots.lock');let replacement
 await f.store.workspaceExclusive('w',async()=>{
  await f.store.workspaceExclusive('w',async()=>{})
  await rename(lock,join(dir,'old-owned'));await mkdir(lock)
  replacement={format:'workbench-review-lock@1',pid:process.pid,host:hostname(),processInstance:'c'.repeat(32),token:'d'.repeat(32),createdAt:new Date().toISOString()};await writeFile(join(lock,'owner.json'),JSON.stringify(replacement))
 })
 assert.deepEqual(JSON.parse(await readFile(join(lock,'owner.json'),'utf8')),replacement)
})
