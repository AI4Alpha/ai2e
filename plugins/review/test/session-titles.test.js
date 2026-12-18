import test from 'node:test'
import assert from 'node:assert/strict'
import {createSessionHost} from '../lib/host/session-host.js'
import {makeFixture,makeSessionHost,AI,OWNER,COMMIT} from './helpers.js'

test('title adapter reads public log-backed title without restoring or renaming session',async()=>{
 let reads=0;const host=createSessionHost({get:key=>key==='sessionQuery'?{readTitle:async(id,signal)=>{reads++;assert.equal(id,'s');assert.ok(signal);return {title:'  真正的对话标题  '}}}:key==='sessions'?{get:()=>({header:{title:'过期标题'}})}:key==='sessionController'?{resolveAgent(){throw Error('must not restore')}}:undefined})
 assert.equal(await host.sessionTitle('s'),'真正的对话标题');assert.equal(reads,1)
 const fallback=createSessionHost({get:key=>key==='sessionQuery'?{readTitle:async()=>{throw Error('unavailable')}}:key==='sessions'?{get:()=>({title:'旧宿主标题'})}:undefined});assert.equal(await fallback.sessionTitle('s'),'旧宿主标题')
 const missing=createSessionHost({get:()=>undefined});assert.equal(await missing.sessionTitle('s'),null)
})

test('detail projects current titles for origin handling and historical rounds without altering boolean existence or stored audit',async t=>{
 const titles={'s-alpha':'原来的标题','old-session':'历史对话','missing-session':'已删除标题'};const host=makeSessionHost({titles,exists:id=>id!=='missing-session'});const f=await makeFixture(t,{sessionHost:()=>host,reviewer:{auto:false}})
 const created=await f.board.submit(AI,{workspaceId:'ws-alpha',...COMMIT});await f.board.store.update('ws-alpha',created.reviewId,r=>({...r,rounds:r.rounds.map(q=>({...q,notify:{ok:true,sessionId:'old-session',title:'旧快照'},rework:{ok:true,sessionId:'missing-session'}}))}))
 const stored=await f.board.store.get('ws-alpha',created.reviewId);titles['s-alpha']='改名后的真实标题';const detail=await f.board.get(OWNER,{workspaceId:'ws-alpha',reviewId:created.reviewId})
 assert.deepEqual(detail.sessionTitles,{'s-alpha':'改名后的真实标题','old-session':'历史对话','missing-session':'已删除标题'});assert.deepEqual(detail.sessions,{'s-alpha':true,'old-session':true,'missing-session':false});assert.deepEqual(await f.board.store.get('ws-alpha',created.reviewId),stored)
})
