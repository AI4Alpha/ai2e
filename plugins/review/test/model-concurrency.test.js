import test from 'node:test'
import assert from 'node:assert/strict'
import {ModelConcurrency} from '../lib/model-concurrency.js'
const tick=()=>new Promise(r=>setImmediate(r))
test('shared model FIFO respects default3, lowering leaves active calls and waits before new calls',async()=>{
 let limit=3,peak=0,active=0;const pool=new ModelConcurrency({getLimit:()=>limit}),release=[],started=[]
 const jobs=Array.from({length:6},(_,n)=>pool.run(async()=>{started.push(n);active++;peak=Math.max(peak,active);await new Promise(r=>{release[n]=r});active--}))
 await tick();assert.deepEqual(started,[0,1,2]);limit=1;release[0]();release[1]();await tick();assert.deepEqual(started,[0,1,2]);release[2]();await tick();assert.deepEqual(started,[0,1,2,3]);release[3]();await tick();release[4]();await tick();release[5]();await Promise.all(jobs);assert.equal(peak,3)
})
test('active model ignoring abort retains real permit until completion',async()=>{
 const pool=new ModelConcurrency({getLimit:()=>1});const abort=new AbortController();let release,started=false
 const running=pool.run(()=>new Promise(r=>{release=r}),{signal:abort.signal});await tick();abort.abort()
 const queued=pool.run(()=>{started=true});await tick();assert.equal(started,false);assert.equal(pool.active,1)
 release();await running;await queued;assert.equal(started,true)
})
test('queued cancel removes entry, failures release permits, dispose refuses queued work and bounded queue fails closed',async()=>{
 const pool=new ModelConcurrency({getLimit:()=>1,maxQueue:1});let release
 const first=pool.run(()=>new Promise(r=>{release=r}));await tick()
 const cancel=new AbortController();const waiting=pool.run(()=>{throw Error('must not start')},{signal:cancel.signal});await assert.rejects(pool.run(()=>{}),/queue-full/);cancel.abort();await assert.rejects(waiting,/cancelled/)
 release();await first;await assert.rejects(pool.run(()=>{throw Error('model failed')}),/model failed/);await pool.run(()=>1)
 const blocker=pool.run(()=>new Promise(r=>{release=r}));await tick();const queued=pool.run(()=>1);pool.dispose();await assert.rejects(queued,/disposed|cancelled/);release();await blocker;await assert.rejects(pool.run(()=>1),/cancelled/)
})
