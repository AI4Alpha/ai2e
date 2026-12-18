import test from 'node:test'
import assert from 'node:assert/strict'
import { authorized } from './helpers.mjs'
import { NativePermissionBoard } from '../../review/lib/native-permission.js'
import { attachNativePermissions } from '../../review/lib/host/native-permission-host.js'
import { createPermissionSync } from '../lib/permission-sync.js'

test('native event → review → Linear command → original outcome, with no tool replay', async () => {
  const m=await authorized()
  m.linear.addIssue({id:'i1',identifier:'TEST-1'})
  await m.coordinator.runRound()
  const permissions=new NativePermissionBoard()
  let listener
  const agent={id:'sess-1',session:{id:'sess-1',header:{workspaceId:'ws-1'}}}
  const ctx={agents:{get:()=>agent},approval:{effectivePolicy:()=> 'ask'},on:(_event,fn)=>{listener=fn;return ()=>{}}}
  const detach=attachNativePermissions(ctx,{permissions})
  const sync=createPermissionSync({coordinator:m.coordinator,getPermissions:()=>permissions})
  m.coordinator.permissionSync=sync
  const stop=sync.start()
  const native=Promise.withResolvers()
  const operation=listener({agent,toolName:'test',reason:'escalate sandbox to danger-full-access: isolated test',signal:new AbortController().signal},()=>native.promise)
  await new Promise(resolve=>setImmediate(resolve))
  await sync.notify('sess-1')
  const pending=permissions.list()[0]
  assert.equal(pending.state,'pending')
  m.linear.addComment('i1',{body:'/dsh approve '+pending.id})
  await m.coordinator.runRound()
  assert.equal(await operation,'allowed-once')
  assert.equal(permissions.get({id:pending.id}).state,'approved')
  assert.equal(m.host.sessions.get('sess-1').messages.length,1)
  native.resolve('rejected')
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(permissions.get({id:pending.id}).state,'approved')
  const notice=(await m.coordinator.record('i1')).permissionNotices[pending.id]
  assert.match(m.linear.appComments('i1').find(x=>x.id===notice.commentId).body,/approved/)
  stop();detach();permissions.dispose()
})
