import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createSessionPermissions } from '../lib/session-permissions.js'

test('linked host runtime resolution has an explicit canonical sandbox-policy peer', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(manifest.peerDependencies['@deepseek-ai/dsh-sandbox-policy'], '>=0.2.1-rc.4 <0.4.0-0')
})

function setup() {
  const events = [], modes = new Map([['s1','workspace-write'],['s2','read-only']]), policies = new Map([['s1','ask'],['s2','never']])
  const make = id => ({ id, status: 'running', session: { id, header: { cwd: '/tmp/' + id }, append(type, data) { events.push({ id, type, data }); if (type === 'sandbox/mode') modes.set(id,data.mode) } } })
  const agents = new Map([['s1',make('s1')],['s2',make('s2')]])
  const ctx = { agents: { get: id => agents.get(id) }, sandboxPolicy: { resolve: ({session}) => ({mode:modes.get(session.id),workspaceRoot:session.header.cwd}) }, approval: { effectivePolicy: session => policies.get(session.id) }, sessions: { async flush(session) { events.push({flush:session.id}); return true } } }
  const load = async () => ({ setSandboxMode(session, mode) { session.append('sandbox/mode',{mode}) } })
  return { events, modes, agents, policies, ctx, port: createSessionPermissions(ctx, { loadSandboxPolicy: load }) }
}

test('read exposes exact target mode and approval policy without restoring or waking sessions', () => {
  const f=setup(); assert.deepEqual(f.port.read('s1'),{sessionId:'s1',agentId:'s1',mode:'workspace-write',approvalPolicy:'ask',workspaceRoot:'/tmp/s1',running:true}); assert.equal(f.events.length,0)
  assert.throws(()=>f.port.read('missing'),{code:'session-not-live'})
})

test('canonical sandbox setter changes only specified session and preserves approval policy', async () => {
  const f=setup(); const result=await f.port.change({sessionId:'s1',mode:'danger-full-access',expectedMode:'workspace-write',expectedAgentId:'s1'})
  assert.equal(result.changed,true); assert.equal(result.mode,'danger-full-access'); assert.equal(result.approvalPolicy,'ask')
  assert.equal(f.modes.get('s2'),'read-only'); assert.equal(f.policies.get('s2'),'never')
  assert.deepEqual(f.events,[{id:'s1',type:'sandbox/mode',data:{mode:'danger-full-access'}},{flush:'s1'}])
})

test('missing agent binding and unconfirmed flush never report persisted success', async () => {
  const f=setup(); await assert.rejects(f.port.change({sessionId:'s1',mode:'read-only',expectedMode:'workspace-write'}),{code:'stale-agent'})
  assert.equal(f.events.length,0)
  f.ctx.sessions.flush=async()=>false
  await assert.rejects(f.port.change({sessionId:'s1',mode:'read-only',expectedMode:'workspace-write',expectedAgentId:'s1'}),{code:'permission-persistence-unknown'})
  assert.equal(f.modes.get('s1'),'read-only')
})

test('policy change during API loading rejects; deliberate sandbox change preserves never', async () => {
  const f=setup(), gate=Promise.withResolvers(); const port=createSessionPermissions(f.ctx,{loadSandboxPolicy:()=>gate.promise})
  const pending=port.change({sessionId:'s1',mode:'read-only',expectedMode:'workspace-write',expectedAgentId:'s1'})
  f.policies.set('s1','never'); gate.resolve({setSandboxMode(){throw Error('must not run')}})
  await assert.rejects(pending,{code:'stale-permission'}); assert.equal(f.events.length,0)
  const result=await f.port.change({sessionId:'s2',mode:'danger-full-access',expectedMode:'read-only',expectedAgentId:'s2'})
  assert.equal(result.approvalPolicy,'never'); assert.equal(result.mode,'danger-full-access')
})

test('invalid enums, stale policy and wrong target reject before writes', async () => {
  for(const input of [{sessionId:'s1',mode:'full',expectedMode:'workspace-write'}, {sessionId:'s1',mode:'read-only',expectedMode:'danger-full-access'}, {sessionId:'s1',mode:'read-only',expectedMode:'workspace-write',expectedAgentId:'s2'}, {sessionId:'s2',mode:'read-only',expectedMode:'workspace-write',expectedAgentId:'s1'}]) {
    const f=setup(); await assert.rejects(f.port.change(input)); assert.equal(f.events.length,0)
  }
})

test('caller disposal during public setter load aborts before sandbox write', async () => {
  const f=setup(), gate=Promise.withResolvers(), cancel=new AbortController()
  const port=createSessionPermissions(f.ctx,{loadSandboxPolicy:()=>gate.promise})
  const run=port.change({sessionId:'s1',mode:'danger-full-access',expectedMode:'workspace-write',expectedAgentId:'s1',signal:cancel.signal})
  cancel.abort();gate.resolve({setSandboxMode(){throw Error('must not execute')}})
  await assert.rejects(run,{code:'permission-cancelled'});assert.equal(f.events.length,0)
})
test('agent replacement during dynamic API load fails closed; same-mode is a no-op', async () => {
  const f=setup(); const gate=Promise.withResolvers(); const port=createSessionPermissions(f.ctx,{loadSandboxPolicy:()=>gate.promise})
  const pending=port.change({sessionId:'s1',mode:'read-only',expectedMode:'workspace-write',expectedAgentId:'s1'}); f.agents.set('s1',{...f.agents.get('s1')}); gate.resolve({setSandboxMode(){throw Error('must not execute')}})
  await assert.rejects(pending,{code:'stale-permission'}); assert.equal(f.events.length,0)
  assert.equal((await f.port.change({sessionId:'s1',mode:'workspace-write',expectedMode:'workspace-write',expectedAgentId:'s1'})).changed,false)
})
