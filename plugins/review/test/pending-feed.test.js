import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require=createRequire(import.meta.url)
const { createPendingFeed }=require('../client/src/pending-feed.js')
const { createPopupQueue }=require('../client/src/popup-queue.js')
const row=(id,status='pending')=>({id,workspaceId:'w',round:1,contentRevision:id,submittedAt:'2026-11-22T10:00:00Z',updatedAt:'2026-11-22T10:00:00Z',status})
test('one popup snapshot immediately updates count and current workspace tone; dismiss is not removal',async()=>{
  let count,changes=0,queries=0
  const feed=createPendingFeed({setCount:value=>{count=value.total},onChange:()=>{changes++}})
  const fallback=async()=>{queries++;return {workspaceId:'w',tone:async()=>''}}
  await feed.poll('s',fallback)
  const q=createPopupQueue({storage:{getItem:()=>null,setItem(){}}})
  const ingest=reviews=>{feed.ingest({reviews});q.ingest(reviews)}
  ingest([row('a'),row('b')])
  assert.equal(count,2);assert.equal(q.getSnapshot().current.id,'a')
  assert.equal(await (await feed.poll('s',fallback)).tone(0),'blue');assert.equal(queries,1)
  q.dismiss(q.getSnapshot().token)
  assert.equal(count,2);assert.equal(await (await feed.poll('s',fallback)).tone(0),'blue')
  ingest([row('a','approved'),row('b','withdrawn')])
  assert.equal(count,0);assert.equal(await (await feed.poll('s',fallback)).tone(0),'');assert.equal(queries,1)
  assert.equal(changes,2)
  const version=feed.version();const state=q.getSnapshot()
  assert.equal(feed.ingest({reviews:[{...row('a','approved')},{...row('b','withdrawn')}]}),false)
  assert.equal(changes,2);assert.equal(feed.version(),version);assert.strictEqual(q.getSnapshot(),state)
})
test('failed or partial data cannot clear a known pending snapshot and refresh version advances only on full data',()=>{
  let count;const feed=createPendingFeed({setCount:v=>{count=v.total}})
  feed.ingest({reviews:[row('a')]});const version=feed.version()
  assert.equal(feed.ingest({error:'offline'}),false);assert.equal(feed.version(),version);assert.equal(count,1)
})
