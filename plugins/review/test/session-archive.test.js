import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { SessionArchive, SESSION_ARCHIVE_IDLE_MS } from '../lib/session-archive.js'
import { createSessionHost } from '../lib/host/session-host.js'

// Public-contract fixture only: no real sessions, profile, restore, messages or commands.
function fixture() {
  const listeners = [], events = [], header = { id: 'owned', createdAt: 1000 }
  const live = { header, get seq() { return events.length } }
  const agent = { status: 'idle', inbox: { nextTurn: [], nextStep: [] } }
  let revision = 0, calls = 0, archived = [], activity = [], fail = false, listHook
  const ctx = {
    sessions: { get: () => live }, agents: { get: () => agent },
    sessionPersistence: { stat: async () => ({ header, revision: String(revision), eventCount: events.length }) },
    sessionQuery: { listEvents: async () => { if (listHook) listHook(); return events.map(event => ({ ...event })) } },
    on: (_name, fn) => { listeners.push(fn); return () => { listeners.splice(listeners.indexOf(fn), 1) } },
    waterfall: async (_name, request, last) => {
      const chain = [...listeners]
      const next = index => index === chain.length ? Promise.resolve(activity.length ? activity : last()) : chain[index](request, () => next(index + 1))
      return next(0)
    },
    workspaceRegistry: {
      get archivedSessionIds() { return archived },
      archiveSession: async (id, options) => {
        calls++; assert.deepEqual(options, { stopActivity: false })
        if (archived.includes(id)) return
        const busy = await ctx.waterfall('workspace/session-activity', { sessionId: id }, async () => [])
        if (busy.length) throw Object.assign(new Error('busy'), { name: 'WorkspaceActiveSessionError' })
        if (fail) throw new Error('storage failed')
        archived.push(id)
      }
    }
  }
  return { ctx, host: createSessionHost(ctx), events, agent, listeners, header,
    update(time = 1000, type = 'assistant/message') { events.push({ sessionId: 'owned', seq: events.length, time, type, surface: 'current' }); revision++ },
    set activity(value) { activity = value }, set fail(value) { fail = value }, set listHook(value) { listHook = value },
    get calls() { return calls }, get archived() { return archived } }
}
async function setup(t, f = fixture()) {
  const root = await mkdtemp(join(tmpdir(), 'review-archive-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let now = 1000 + SESSION_ARCHIVE_IDLE_MS
  const archive = new SessionArchive({ root, sessionHost: () => f.host, clock: () => new Date(now) })
  await archive.recordCreated({ workspaceId: 'ws', sessionId: 'owned', created: true })
  return { root, f, archive, set now(value) { now = value }, run: (extra = {}) => archive.maintain({ workspaceId: 'ws', canArchive: async () => true, ...extra }) }
}

test('29:59 preserves, 30:00 archives, restart and duplicate ownership are idempotent', async t => {
  const s = await setup(t)
  s.now = 1000 + SESSION_ARCHIVE_IDLE_MS - 1000
  assert.equal((await s.run()).archived, 0)
  s.now = 1000 + SESSION_ARCHIVE_IDLE_MS
  assert.equal((await s.run()).archived, 1)
  assert.deepEqual(s.f.archived, ['owned'])
  assert.equal(s.f.calls, 1)
  const restarted = new SessionArchive({ root: s.root, sessionHost: () => s.f.host })
  assert.equal(await restarted.recordCreated({ workspaceId: 'ws', sessionId: 'owned', created: true }), true)
  assert.equal((await restarted.maintain({ workspaceId: 'ws', canArchive: async () => true })).archived, 0)
  assert.equal(s.f.calls, 1)
  assert.equal(s.f.listeners.length, 0)
})

test('authoritative assistant/tool updates refresh inactivity, never list-summary time', async t => {
  const s = await setup(t)
  s.f.update(1000 + SESSION_ARCHIVE_IDLE_MS - 1, 'tool/result')
  assert.equal((await s.run()).archived, 0)
  s.now = 1000 + 2 * SESSION_ARCHIVE_IDLE_MS - 1
  assert.equal((await s.run()).archived, 1)
})

test('running, queued, provider activity, live session without agent and unknown status preserve', async t => {
  for (const change of [f => { f.agent.status = 'running' }, f => { f.agent.inbox.nextStep.push({}) }, f => { f.activity = [{ kind: 'job' }] }, f => { f.ctx.agents.get = () => undefined }, f => { f.agent.status = 'unknown' }]) {
    const s = await setup(t); change(s.f)
    assert.equal((await s.run()).archived, 0)
    assert.equal(s.f.calls, 0)
  }
})

test('persisted session after restart archives only with a settled turn, empty activity and no live session', async t => {
  const cold = f => { f.ctx.agents.get = () => undefined; f.ctx.sessions.get = () => undefined }
  const cases = [
    ['settled turn, no activity', f => f.update(1000, 'turn/end'), [], 1],
    ['settled turn but provider reports activity', f => f.update(1000, 'turn/end'), [{ kind: 'job' }], 0],
    ['last event is an assistant message, no turn/end', f => {}, [], 0],
    ['turn started and never ended', f => { f.update(1000, 'turn/start') }, [], 0],
    ['a message after the last turn/end', f => { f.update(1000, 'turn/end'); f.update(1000, 'user/message') }, [], 0],
  ]
  for (const [label, prepare, activity, expected] of cases) {
    const s = await setup(t); prepare(s.f); cold(s.f); s.f.activity = activity
    assert.equal((await s.run()).archived, expected, label)
  }
})

test('only exact created identities persist, no source/title reuse or workspace reassignment', async t => {
  const s = await setup(t)
  assert.equal(await s.archive.recordCreated({ workspaceId: 'ws', sessionId: 'source', created: false }), false)
  assert.equal(await s.archive.recordCreated({ workspaceId: 'ws', sessionId: 'same title' }), false)
  assert.equal(await s.archive.recordCreated({ workspaceId: 'different', sessionId: 'owned', created: true }), false)
  assert.equal((await s.archive.maintain({ workspaceId: 'other', canArchive: async () => true })).checked, 0)
  assert.equal((await s.run({ canArchive: async () => false })).archived, 0)
  assert.equal((await s.run({ canArchive: async () => undefined })).archived, 0)
  assert.equal((await s.run({ verify: async () => false })).archived, 0)
  assert.equal(s.f.calls, 0)
})

test('missing public capabilities and incomplete metadata fail closed with unsupported', async t => {
  const s = await setup(t)
  delete s.f.ctx.sessionQuery.listEvents
  assert.equal((await s.run()).unsupported, 1)
  assert.equal(s.f.calls, 0)
  const f = fixture(); f.update(); f.ctx.sessionQuery.listEvents = async () => []
  assert.equal((await f.host.archiveMetadata('owned')).idle, false)
  const unsupported = createSessionHost({})
  assert.equal((await unsupported.archiveMetadata('owned')).supported, false)
})

test('archive errors retain ownership for retry and always dispose admission listeners', async t => {
  const s = await setup(t); s.f.fail = true
  assert.equal((await s.run()).failed, 1)
  assert.equal(JSON.parse(await readFile(s.archive.file('owned'), 'utf8')).archived, undefined)
  assert.equal(s.f.listeners.length, 0)
  s.f.fail = false
  assert.equal((await s.run()).archived, 1)
  assert.equal(s.f.calls, 2)
  assert.equal(s.f.listeners.length, 0)
})

test('revision refresh between observation and archive skips, including final admission tail', async t => {
  const s = await setup(t)
  let calls = 0
  const result = await s.run({ canArchive: async () => { if (++calls === 2) s.f.update(2000); return true } })
  assert.equal(result.archived, 0)
  assert.deepEqual(s.f.archived, [])
  assert.equal(s.f.listeners.length, 0)
  const f = fixture(), base = await f.host.archiveMetadata('owned')
  let before = 0
  const outcome = await f.host.archiveIdleSession({ sessionId: 'owned', expectedRevision: base.revision, beforeArchive: async () => { if (++before === 2) f.update(3000); return true } })
  assert.equal(outcome.status, 'skipped')
  assert.equal(f.listeners.length, 0)
  assert.deepEqual(f.archived, [])
})

test('other session activity handlers pass through unchanged and failure cleanup has no residual handler', async () => {
  const f = fixture(), metadata = await f.host.archiveMetadata('owned')
  const original = f.ctx.workspaceRegistry.archiveSession
  f.ctx.workspaceRegistry.archiveSession = async (...args) => {
    f.activity = [{ kind: 'job' }]
    assert.deepEqual(await f.ctx.waterfall('workspace/session-activity', { sessionId: 'other' }, async () => []), [{ kind: 'job' }])
    f.activity = []
    await original(...args)
  }
  assert.equal((await f.host.archiveIdleSession({ sessionId: 'owned', expectedRevision: metadata.revision, beforeArchive: async () => true })).status, 'archived')
  assert.equal(f.listeners.length, 0)
})

test('metadata-only contract never accesses content, full sessions, resolveAgent or list summary', async () => {
  const f = fixture(); f.update(1234)
  for (const key of ['readSession', 'observeSession']) f.ctx.sessionQuery[key] = () => { throw new Error('body forbidden') }
  f.ctx.sessionController = { list: () => { throw new Error('summary forbidden') }, resolveAgent: () => { throw new Error('restore forbidden') } }
  Object.defineProperty(f.events[0], 'data', { enumerable: false, get() { throw new Error('content forbidden') } })
  assert.equal((await f.host.archiveMetadata('owned')).lastUpdatedAt, 1234)
})

test('two processes sharing root do not duplicate archive effects', async t => {
  const s = await setup(t), effects = join(s.root, 'effects.txt')
  const moduleUrl = new URL('../lib/session-archive.js', import.meta.url).href
  const script = 'import { SessionArchive } from ' + JSON.stringify(moduleUrl) + ';' +
    'import { appendFile } from "node:fs/promises";' +
    'const meta={supported:true,idle:true,archived:false,revision:"one",lastUpdatedAt:1000};' +
    'const host={archiveMetadata:async()=>meta,archiveIdleSession:async({beforeArchive})=>{if(!await beforeArchive(meta))return {status:"skipped"};await appendFile(' + JSON.stringify(effects) + ',' + JSON.stringify('archive\n') + ');return {status:"archived"}}};' +
    'const store=new SessionArchive({root:' + JSON.stringify(s.root) + ',sessionHost:()=>host,clock:()=>new Date(1801000)});' +
    'await store.maintain({workspaceId:"ws",canArchive:async()=>true});'
  const run = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'ignore', 'pipe'] })
    let error = ''; child.stderr.on('data', data => { error += data })
    child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(error)))
  })
  await Promise.all([run(), run()])
  assert.equal((await readFile(effects, 'utf8')).trim(), 'archive')
})

test('native creation ownership callback runs before rename and survives later setup failure', async () => {
  const order = []
  const host = createSessionHost({ sessionController: {
    create: async () => { order.push('create'); return { sessionId: 'new-owned' } },
    rename: async () => { order.push('rename'); throw new Error('rename failed') }
  } })
  const result = await host.createSession({ workspaceId: 'ws', title: 'label', onCreated: async owned => {
    assert.deepEqual(owned, { workspaceId: 'ws', sessionId: 'new-owned', created: true }); order.push('ownership')
  } })
  assert.deepEqual(order, ['create', 'ownership', 'rename'])
  assert.equal(result.sessionId, 'new-owned')
})

test('verify lost while review eligibility is awaited prevents native archive', async t => {
  const s = await setup(t)
  let current = true
  assert.equal((await s.run({ verify: async () => current, canArchive: async () => { current = false; return true } })).archived, 0)
  assert.equal(s.f.calls, 0)
})

