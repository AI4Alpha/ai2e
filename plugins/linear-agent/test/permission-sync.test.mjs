import assert from 'node:assert/strict'
import { test } from 'node:test'
import { authorized } from './helpers.mjs'
import { HUMAN, COLLEAGUE, APP_USER } from './mock-linear.mjs'
import { createPermissionSync, parsePermissionCommand, permissionComment } from '../lib/permission-sync.js'
const ID = '0123456789abcdef'
async function setup() {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'TEST-1' })
  await m.coordinator.runRound()
  let p = { id: ID, sessionId: 'sess-1', workspaceId: 'w1', contentRevision: 'a'.repeat(64), state: 'pending', title: '本地只读检查', nativePermission: { state: 'pending', requestedMode: 'danger-full-access', reason: 'test only' } }
  const calls = []
  const changes = []
  const listeners = new Set()
  let mode = 'workspace-write'
  const service = {
    list: ({sessionId}) => sessionId === p.sessionId ? [structuredClone(p)] : [],
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    async respond(input) { calls.push(input); p.state = input.decision; p.nativePermission.state = input.decision; for (const fn of listeners) fn(p); return structuredClone(p) },
  }
  const sessionPermissions = { read: async () => ({ mode, agentId: 'agent-1' }), change: async input => {
    assert.equal(input.sessionId, 'sess-1'); assert.equal(input.expectedMode, mode); assert.equal(input.expectedAgentId, 'agent-1')
    changes.push(input); mode = input.mode; return { mode }
  } }
  const sync = createPermissionSync({ coordinator: m.coordinator, getPermissions: () => service, sessionPermissions })
  m.coordinator.permissionSync = sync
  const stop = sync.start()
  await sync.notify('sess-1')
  return { ...m, sync, calls, changes, service, stop, get p() { return p } }
}
test('exact commands only, no ambiguous business agreement or embedded command', () => {
  assert.deepEqual(parsePermissionCommand('/dsh approve ' + ID), {action:'approve', id:ID})
  assert.equal(parsePermissionCommand('采用'), null)
  assert.equal(parsePermissionCommand('请 /dsh approve ' + ID), null)
  assert.equal(parsePermissionCommand('/dsh approve ' + ID + '\nextra'), null)
  assert.equal(parsePermissionCommand('/dsh approve ' + ID + ' danger-full-access'), null)
  assert.equal(parsePermissionCommand('/dsh permissions ' + ID), null)
  assert.equal(parsePermissionCommand('/dsh permissions ' + ID + ' never'), null)
})
test('permission notice bypasses question throttle and updates same comment through terminal state', async () => {
  const m = await setup()
  await m.coordinator.requestHuman('sess-1', '业务问题', {automatic:true})
  const count = m.linear.appComments('i1').length
  await Promise.all([m.sync.notify('sess-1'), m.sync.notify('sess-1')])
  assert.equal(m.linear.appComments('i1').length, count)
  assert.equal(m.coordinator.sessionStatus('sess-1'), 'needs-human')
  const command = m.linear.addComment('i1', {body:'/dsh approve ' + ID})
  await m.coordinator.runRound()
  assert.equal(m.calls.length, 1)
  assert.equal(m.calls[0].evidence.commentId, command.id)
  assert.equal(m.calls[0].evidence.authorId, HUMAN.id)
  const record = await m.coordinator.record('i1')
  const notice = m.linear.appComments('i1').find(x => x.id === record.permissionNotices[ID].commentId)
  assert.match(notice.body, /approved/)
  await m.coordinator.runRound()
  assert.equal(m.calls.length, 1)
  assert.equal(m.host.sessions.get('sess-1').messages.length, 1, 'permission command never follows up the model')
  m.stop()
})
test('ordinary agreement never grants and stays queued while native request pending', async () => {
  const m = await setup()
  m.linear.addComment('i1', {body:'采用'})
  await m.coordinator.runRound()
  assert.equal(m.calls.length, 0)
  assert.equal(m.changes.length, 0)
  assert.equal(m.host.sessions.get('sess-1').messages.length, 1)
  assert.equal((await m.coordinator.record('i1')).pending.length, 1)
  m.stop()
})
for (const [name, author] of [['colleague',COLLEAGUE], ['app',APP_USER]]) test(name + ' cannot grant', async () => {
  const m = await setup()
  m.linear.addComment('i1', {body:'/dsh approve ' + ID,author})
  await m.coordinator.runRound()
  assert.equal(m.calls.length, 0)
  assert.equal(m.host.sessions.get('sess-1').messages.length, 1)
  m.stop()
})
test('edited owner command and stale request cannot grant', async () => {
  const m = await setup()
  const c = m.linear.addComment('i1',{body:'/dsh approve ' + ID})
  c.updatedAt = m.linear.tick()
  await m.coordinator.runRound()
  assert.equal(m.calls.length, 0)
  m.p.nativePermission.state = 'cancelled'
  m.linear.addComment('i1',{body:'/dsh approve ' + ID})
  await m.coordinator.runRound()
  assert.equal(m.calls.length, 0)
  m.stop()
})
test('owner commands in Human Review are consumed without business status return', async () => {
  const m = await setup()
  await m.coordinator.requestHuman('sess-1','业务确认')
  const state = m.linear.issueView('i1').stateId
  m.linear.addComment('i1',{body:'/dsh reject ' + ID})
  await m.coordinator.runRound()
  assert.equal(m.calls[0].decision, 'rejected')
  assert.equal(m.linear.issueView('i1').stateId,state)
  assert.equal(m.host.sessions.get('sess-1').messages.length,1)
  m.stop()
})
test('explicit session permission change is separate from approving current call and global policy', async () => {
  const m = await setup()
  m.linear.addComment('i1',{body:'/dsh permissions ' + ID + ' danger-full-access'})
  await m.coordinator.runRound()
  assert.equal(m.calls.length,0)
  assert.equal(m.changes.length,1)
  assert.equal(m.changes[0].mode,'danger-full-access')
  assert.equal(m.host.sessions.get('sess-1').messages.length,1)
  m.stop()
})
test('fresh owner API failure never falls back to cached identity', async () => {
  const m = await setup()
  m.linear.addComment('i1',{body:'/dsh approve ' + ID})
  m.linear.personalViewer = async () => { throw new Error('network unavailable') }
  const result = await m.coordinator.runRound()
  assert.equal(result.errors,1)
  assert.equal(m.calls.length,0)
  m.stop()
})
test('response failure is persisted and never automatically retried', async () => {
  const m = await setup()
  m.service.respond = async input => {m.calls.push(input);throw new Error('lost receipt')}
  m.linear.addComment('i1',{body:'/dsh approve ' + ID})
  await m.coordinator.runRound()
  await m.coordinator.runRound()
  assert.equal(m.calls.length,1)
  assert.match(m.linear.appComments('i1').at(-1).body,/未确认/)
  m.stop()
})
test('session sandbox can be narrowed again after one-shot approval, until request expiry', async () => {
  const m = await setup()
  m.linear.addComment('i1',{body:'/dsh approve ' + ID})
  await m.coordinator.runRound()
  m.linear.addComment('i1',{body:'/dsh permissions ' + ID + ' read-only'})
  await m.coordinator.runRound()
  assert.equal(m.calls.length,1);assert.equal(m.changes.length,1);assert.equal(m.changes[0].mode,'read-only')
  m.stop()
})
test('host restart closes persisted pending notices without reconstructing capabilities', async () => {
  const m = await setup()
  m.service.list = () => []
  await m.coordinator.runRound()
  const record = await m.coordinator.record('i1')
  assert.match(record.permissionNotices[ID].fingerprint,/unavailable/)
  const notice=m.linear.appComments('i1').find(x=>x.id===record.permissionNotices[ID].commentId)
  assert.match(notice.body,/不再等待批准/);assert.equal(m.calls.length,0)
  m.stop()
})
test('disposal during fresh authentication cannot grant a pending request', async () => {
  const m = await setup()
  m.linear.addComment('i1',{body:'/dsh approve ' + ID})
  const gate=Promise.withResolvers(), entered=Promise.withResolvers()
  const original=m.linear.personalViewer.bind(m.linear)
  m.linear.personalViewer=async key=>{entered.resolve();await gate.promise;return original(key)}
  const run=m.coordinator.runRound()
  await entered.promise;m.stop();gate.resolve();await run
  assert.equal(m.calls.length,0);assert.equal(m.changes.length,0)
})
test('already consumed business command cannot become a new grant on adapter attach', async () => {
  const m=await setup()
  const command=m.linear.addComment('i1',{body:'/dsh approve '+ID})
  await m.coordinator.patch('i1',r=>({seenCommentIds:[...r.seenCommentIds,command.id]}))
  await m.coordinator.runRound()
  assert.equal(m.calls.length,0)
  m.stop()
})
test('notice distinguishes single grant and durable session scope', () => {
  const body = permissionComment({sessionId:'s'}, {id:ID,state:'pending'}, {mode:'read-only'})
  assert.match(body,/仅本次调用/);assert.match(body,/再次调整/);assert.match(body,/不改变全局默认或审批策略/)
})
