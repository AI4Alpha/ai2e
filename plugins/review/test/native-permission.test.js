import test from 'node:test'
import assert from 'node:assert/strict'
import { NativePermissionBoard } from '../lib/native-permission.js'
import { attachNativePermissions } from '../lib/host/native-permission-host.js'
import { AI, GUEST, OWNER, makeFixture, makeSessionHost } from './helpers.js'
const T = Date.parse('2026-11-22T10:00:00Z')
const request = (extra = {}) => ({ requestId: 'native-1', sessionId: 's-alpha', workspaceId: 'ws-alpha', callId: 'call-1', requestedMode: 'danger-full-access', scope: 'once', expiresAt: T + 10000, ...extra })
const answer = (r, extra = {}) => ({ id: r.id, sessionId: r.sessionId, workspaceId: r.workspaceId, expectedRevision: r.contentRevision, decision: 'approved', ...extra })
const evidence = { authority: 'linear-owner', issueId: 'issue', commentId: 'comment', authorId: 'owner', assigneeId: 'owner', verifiedAt: new Date(T).toISOString(), sessionId: 's-alpha' }
test('native registry requires owner, current revision and exact session/workspace; capabilities never project', async () => {
  const board = new NativePermissionBoard({ clock: () => T }); let calls = 0
  const respond = async ({ decision }) => { calls++; return { accepted: true, decision } }
  const r = board.open(request(), { respond })
  assert.match(r.id, /^[a-z0-9]{16}$/); assert.equal(r.risk.level, 'high'); assert.equal(r.nativePermission.state, 'pending')
  assert.equal(JSON.stringify(r).includes('respond'), false)
  assert.equal(board.open(request(), { respond }).id, r.id)
  assert.throws(() => board.open(request({ scope: 'permanent' }), { respond }), { code: 'CONFLICT' })
  for (const changed of [{title:'Changed operation title'},{description:'Changed operation reason'}]) assert.throws(() => board.open(request(changed), { respond }), {code:'CONFLICT'})
  for (const actor of [AI,GUEST,{ ...OWNER, via:'in-process' }]) await assert.rejects(board.decide(actor, answer(r)), { code: 'FORBIDDEN' })
  await assert.rejects(board.decide(OWNER, answer(r, { expectedRevision: undefined })), { code: 'CONFLICT' })
  await assert.rejects(board.decide(OWNER, answer(r, { sessionId:'wrong' })), { code: 'FORBIDDEN' })
  const done = await board.decide(OWNER, answer(r)); assert.equal(done.nativePermission.state, 'approved'); assert.equal(calls,1)
  await assert.rejects(board.decide(OWNER, answer(r)), {code:'CONFLICT'}); assert.equal(calls,1)
})
test('single settle: native cancellation wins a late approve receipt; no retry after unknown', async () => {
  const board = new NativePermissionBoard({clock:()=>T}); let release
  const r=board.open(request(),{respond:()=>new Promise(resolve=>{release=resolve})})
  const running=board.decide(OWNER,answer(r))
  await assert.rejects(board.decide(OWNER,answer(r)),{code:'CONFLICT'})
  board.settle('native-1',{state:'cancelled',reason:'native-abort'})
  release({accepted:true,decision:'approved'}); assert.equal((await running).state,'cancelled')
  const fail=board.open(request({requestId:'two'}),{respond:async()=>{throw Error('network')}})
  assert.equal((await board.decide(OWNER,answer(fail))).state,'response_unknown')
  await assert.rejects(board.decide(OWNER,answer(fail)),{code:'CONFLICT'})
  const mismatched=board.open(request({requestId:'mismatch'}),{respond:async()=>({accepted:true,decision:'rejected'})})
  assert.equal((await board.decide(OWNER,answer(mismatched))).state,'response_unknown')
})
test('expiry abort dispose and restart fail closed; rejected is not rework', async()=>{
  let now=T;const board=new NativePermissionBoard({clock:()=>now});let calls=0
  const respond=async()=>{calls++;return {accepted:true,decision:'rejected'}}
  const r=board.open(request(),{respond});now+=10001
  assert.equal(board.get({id:r.id}).state,'expired');await assert.rejects(board.decide(OWNER,answer(r)),{code:'CONFLICT'})
  const abort=new AbortController();const r2=board.open(request({requestId:'abort',expiresAt:null}),{respond,signal:abort.signal});abort.abort()
  assert.equal(board.get({id:r2.id}).state,'cancelled')
  const r3=board.open(request({requestId:'reject',expiresAt:null}),{respond});assert.equal((await board.decide(OWNER,answer(r3,{decision:'rejected'}))).state,'rejected')
  assert.equal(calls,1);board.dispose();assert.throws(()=>board.open(request(),{respond}),{code:'CONFLICT'})
  assert.throws(()=>new NativePermissionBoard().get({id:r.id}),{code:'NOT_FOUND'})
})
test('Linear capability validates latest owner evidence and cannot impersonate Remote actor',async()=>{
  const board=new NativePermissionBoard({clock:()=>T});const r=board.open(request(),{respond:async({decision})=>({accepted:true,decision})})
  const bound = { ...evidence, requestId:r.id, expectedRevision:r.contentRevision, decision:'approved' }
  for(const e of [undefined,{...bound,authorId:'app'},{...bound,verifiedAt:new Date(T-61000).toISOString()},{...bound,sessionId:'wrong'},{...bound,decision:'rejected'},{...bound,requestId:'another'}]) await assert.rejects(board.respond({...answer(r),evidence:e}),{code:'FORBIDDEN'})
  assert.equal((await board.respond({...answer(r),evidence:bound})).state,'approved')
})
test('ReviewBoard shows native requests without models and never starts followup or stores resolver', async t=>{
  const host=makeSessionHost();const fx=await makeFixture(t,{sessionHost:()=>host})
  fx.board.models={ready:()=>false}
  const r=fx.board.permissions.open(request({expiresAt:null}),{respond:async({decision})=>({accepted:true,decision})})
  assert.equal((await fx.board.getPendingCounts(OWNER)).total,1)
  assert.equal((await fx.board.list(OWNER,{type:'permission'})).reviews[0].id,r.id)
  assert.equal((await fx.board.get(OWNER,{workspaceId:r.workspaceId,reviewId:r.id})).review.type,'permission')
  const result=await fx.board.decide(OWNER,{...answer(r),reviewId:r.id})
  assert.equal(result.notify,null);assert.equal(result.rework,null);assert.deepEqual(host.log,{created:[],delivered:[]})
  assert.equal((await fx.board.store.list(r.workspaceId)).length,0)
  await assert.rejects(fx.board.reportExecution(AI,{workspaceId:r.workspaceId,reviewId:r.id,ok:true,result:'fake'}))
})
test('actual Host adapter resumes original operation once with no native pending interaction', async () => {
  for (const kind of ['approve', 'reject', 'abort', 'timeout', 'never', 'dispose']) {
    const permissions = new NativePermissionBoard(); let handler, nativeFactories = 0, operations = 0, requests = 0
    const agent = { id: 'agent', session: { id: 's-alpha', header: { workspaceId: 'ws-alpha' } } }
    const ctx = { agents: { get: () => agent }, approval: { effectivePolicy: () => kind === 'never' ? 'never' : 'ask' }, on: (_event, fn) => { handler = fn; return () => {} } }
    const dispose = attachNativePermissions(ctx, { permissions, timeoutMs: 10 })
    const abort = new AbortController()
    const originalRequest = Object.freeze({ agent, toolName: 'bash', reason: 'escalate sandbox to danger-full-access: test', signal: abort.signal })
    const originalOperation = async () => {
      requests++
      const outcome = await handler(originalRequest, () => { nativeFactories++; return 'allowed-once' })
      if (outcome === 'allowed-once') operations++
      return outcome
    }
    const result = originalOperation()
    await new Promise(resolve => setImmediate(resolve))
    const pending = permissions.list()[0]
    if (kind === 'never') assert.equal(pending, undefined)
    else {
      assert.equal(pending.state, 'pending')
      if (kind === 'approve' || kind === 'reject') {
        const response = await permissions.decide(OWNER, answer(pending, { decision: kind === 'approve' ? 'approved' : 'rejected' }))
        assert.equal(response.state, kind === 'approve' ? 'approved' : 'rejected')
      } else if (kind === 'abort') abort.abort()
      else if (kind === 'dispose') dispose()
      else await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert.equal(await result, kind === 'approve' ? 'allowed-once' : kind === 'reject' || kind === 'never' ? 'rejected' : kind === 'dispose' ? 'unavailable' : 'cancelled')
    assert.equal(requests, 1); assert.equal(operations, kind === 'approve' ? 1 : 0); assert.equal(nativeFactories, 0)
    assert.equal(permissions.list().filter(row => ['pending', 'settling'].includes(row.state)).length, 0)
    if (pending) await assert.rejects(permissions.decide(OWNER, answer(pending)), { code: 'CONFLICT' })
    dispose(); permissions.dispose()
  }
})
