// Resident memory falls back to the last complete read when the service does not answer in time.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { createResidentStore } from '../lib/resident-store.js'
import { createMemoryService } from '../lib/memory.js'
import { MemoryError } from '../lib/cognee-client.js'
import { createRecallStep, renderContext } from '../lib/recall.js'

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ME = uuid(1), DS = uuid(10)
const tmp = () => fs.mkdtempSync(join(os.tmpdir(), 'tm-resident-'))

/** cognee stand-in: `mode` is 'ok' | 'down' | 'slow' | 'rejected'. */
function fakeClient(state) {
  const wait = () => state.mode === 'slow' ? new Promise((r) => setTimeout(r, 80)) : null
  const fail = () => {
    if (state.mode === 'down') throw new MemoryError('UNAVAILABLE', 'down')
    if (state.mode === 'rejected') throw new MemoryError('UNAUTHENTICATED', 'rejected')
  }
  const call = async (value) => { await wait(); fail(); state.calls += 1; return value }
  return {
    me: () => call({ id: ME, email: 'me@example.com' }),
    datasets: () => call([{ id: DS, name: 'wb:me', ownerId: ME }]),
    listData: () => call(state.entries.map((e, i) => ({ id: e.id, createdAt: '2026-12-0' + (i + 1) }))),
    rawData: (_ds, id) => call(state.entries.find((e) => e.id === id).text),
  }
}

test('the local copy round-trips per service address and ignores other addresses', () => {
  const root = tmp()
  let endpoint = 'https://memory.example'
  const store = createResidentStore({ root, endpoint: () => endpoint, now: () => Date.UTC(2026, 11, 9, 15, 40) })
  assert.equal(store.load(), null)
  store.save({ userId: ME, scope: { id: DS, name: 'wb:me', scope: 'personal', label: '个人全局', owned: true, extra: 'x' }, items: [{ id: 'a', text: 'rule' }] })
  const file = fs.readdirSync(root)[0]
  assert.equal(fs.statSync(join(root, file)).mode & 0o777, 0o600)
  assert.deepEqual(store.load(), { userId: ME, savedAt: '2026-12-09T15:40:00.000Z', scope: { id: DS, name: 'wb:me', scope: 'personal', label: '个人全局', owned: true }, items: [{ id: 'a', text: 'rule' }] })
  endpoint = 'https://other.example'
  assert.equal(store.load(), null)
  endpoint = ''
  assert.equal(store.load(), null)
})

test('resident memory uses the last complete read when the service is down, never after a rejected sign-in', async () => {
  const root = tmp()
  const state = { mode: 'ok', calls: 0, entries: [{ id: uuid(20), text: 'answer in Chinese' }, { id: uuid(21), text: 'explain before pushing' }] }
  const store = createResidentStore({ root, endpoint: () => 'https://memory.example' })
  const first = createMemoryService({ client: fakeClient(state), cacheMs: 0, residentStore: store })
  const fresh = await first.resident()
  assert.equal(fresh.stale, undefined)
  assert.equal(fresh.items.length, 2)

  // A new run (DSH restarted) with the service down: the copy on disk.
  state.mode = 'down'
  const restarted = createMemoryService({ client: fakeClient(state), cacheMs: 0, residentStore: store })
  const copy = await restarted.resident()
  assert.equal(copy.stale, true)
  assert.match(copy.savedAt, /^\d{4}-\d\d-\d\dT/)
  assert.deepEqual(copy.items.map((i) => i.text), fresh.items.map((i) => i.text))

  state.mode = 'rejected'
  await assert.rejects(restarted.resident(), (e) => e.code === 'UNAUTHENTICATED')

  // No copy at all: the error goes through (the turn skips resident memory).
  state.mode = 'down'
  const empty = createMemoryService({ client: fakeClient(state), cacheMs: 0, residentStore: createResidentStore({ root: tmp(), endpoint: () => 'https://memory.example' }) })
  await assert.rejects(empty.resident(), (e) => e.code === 'UNAVAILABLE')
})

test('a partial read does not replace the copy', async () => {
  const root = tmp()
  const state = { mode: 'ok', calls: 0, entries: [{ id: uuid(20), text: 'one' }, { id: uuid(21), text: 'two' }] }
  const store = createResidentStore({ root, endpoint: () => 'https://memory.example' })
  const client = fakeClient(state)
  const memory = createMemoryService({ client, cacheMs: 0, residentStore: store })
  await memory.resident()
  state.entries = [...state.entries, { id: uuid(23), text: 'new' }]
  client.rawData = async () => { throw new MemoryError('UNAVAILABLE', 'flaky') }
  const result = await memory.resident()
  assert.equal(result.stale, true)
  assert.equal(result.items.length, 2)
  assert.equal(store.load().items.length, 2)
})

test('a slow first read: the turn gets the copy at its timeout and the read still finishes for the next turn', async () => {
  const root = tmp()
  const state = { mode: 'ok', calls: 0, entries: [{ id: uuid(20), text: 'old rule' }] }
  const store = createResidentStore({ root, endpoint: () => 'https://memory.example' })
  await createMemoryService({ client: fakeClient(state), cacheMs: 0, residentStore: store }).resident()
  state.entries = [{ id: uuid(22), text: 'new rule' }]
  state.mode = 'slow'
  const memory = createMemoryService({ client: fakeClient(state), cacheMs: 60000, residentStore: store })
  const step = createRecallStep({ memory, projectFor: async () => null, enabled: () => true, settings: () => ({ topK: 5, recallTimeoutMs: 30, residentMemory: true, residentChars: 2000 }) })
  const user = { id: 'u', role: 'user', content: [{ type: 'text', text: '' }], source: { kind: 'user' } }
  const decision = await step({}, { step: 1, turn: 1, messages: [user] }, async () => ({ kind: 'enter', messages: [user] }))
  const text = decision.messages[1].content[0].text
  assert.match(text, /saved copy read \d{4}-.*did not answer this turn\):\n- old rule/)
  await new Promise((r) => setTimeout(r, 400))
  const later = await memory.resident()
  assert.equal(later.stale, undefined)
  assert.deepEqual(later.items.map((i) => i.text), ['new rule'])
})

test('the saved copy is labelled in the turn message', () => {
  const out = renderContext({ project: null, resident: [{ id: 'a', text: 'rule' }], residentSavedAt: '2026-12-09T15:40:00.000Z' })
  assert.match(out.text, /Personal memory \(applies in every project; newest first; saved copy read 2026-12-09T15:40:00.000Z, the memory service did not answer this turn\):\n- rule/)
  assert.doesNotMatch(renderContext({ project: null, resident: [{ id: 'a', text: 'rule' }] }).text, /saved copy/)
})

test('a refresh fetches the text of new memories only', async () => {
  const root = tmp()
  const state = { mode: 'ok', calls: 0, entries: [{ id: uuid(20), text: 'one' }, { id: uuid(21), text: 'two' }] }
  const client = fakeClient(state)
  let raw = 0
  const rawData = client.rawData
  client.rawData = (...a) => { raw += 1; return rawData(...a) }
  const store = createResidentStore({ root, endpoint: () => 'https://memory.example' })
  const memory = createMemoryService({ client, cacheMs: 0, residentStore: store })
  await memory.resident()
  assert.equal(raw, 2)
  state.entries = [{ id: uuid(22), text: 'three' }, ...state.entries.filter((e) => e.id !== uuid(20))]
  const next = await memory.resident()
  assert.equal(raw, 3)
  assert.deepEqual(next.items.map((i) => i.text).sort(), ['three', 'two'])
  // A new run reuses the texts of the copy on disk.
  const restarted = createMemoryService({ client, cacheMs: 0, residentStore: store })
  await restarted.resident()
  assert.equal(raw, 3)
})

test('the turn record notes resident memory and whether the local copy was used', async () => {
  const { createActivityLog } = await import('../lib/activity.js')
  const log = createActivityLog()
  const scope = { id: DS, name: 'wb:me', scope: 'personal', label: '个人全局', owned: true }
  log.context('s', 1, { resident: [{ id: 'a', text: 'x' }], recalled: [], residentScope: scope, residentSavedAt: '2026-12-09T16:49:39.146Z' })
  log.context('s', 2, { resident: [{ id: 'a', text: 'x' }], recalled: [], residentScope: scope, residentSavedAt: null })
  assert.equal(log.get('s', 1).resident, 1)
  assert.equal(log.get('s', 1).residentCopy, '2026-12-09T16:49:39.146Z')
  assert.equal(log.get('s', 2).residentCopy, null)
  assert.equal(log.get('s', 1).residentScope.datasetId, DS)
})

test('resident memory past the length limit keeps the newest and says how many were left out', async () => {
  const { renderContext } = await import('../lib/recall.js')
  const resident = [1, 2, 3, 4].map((n) => ({ id: 'r' + n, text: 'x'.repeat(80) + n }))
  const shown = renderContext({ project: null, resident, residentChars: 200 })
  assert.equal(shown.resident.length, 2)
  assert.ok(shown.text.includes('x1') && shown.text.includes('x2') && !shown.text.includes('x3'))
  assert.match(shown.text, /2 older personal memories omitted/)
  assert.doesNotMatch(renderContext({ project: null, resident: resident.slice(0, 1), residentChars: 200 }).text, /omitted/)
})

test('client: an unreachable service pauses for a growing interval; any HTTP answer or a new address ends it', async () => {
  const { createCogneeClient, OFFLINE_BACKOFF_MS, OFFLINE_BACKOFF_MAX_MS } = await import('../lib/cognee-client.js')
  let clock = 1_000_000
  let mode = 'down'
  let endpoint = 'https://memory.example'
  const client = createCogneeClient({
    endpoint: () => endpoint, identity: () => ({ accessToken: async () => 't' }), now: () => clock,
    fetcher: async () => { if (mode === 'down') throw new TypeError('fetch failed'); return new Response('[]', { status: mode === 'error' ? 500 : 200 }) },
  })
  assert.equal(client.reachable(), true)
  await assert.rejects(client.datasets(), (e) => e.code === 'UNAVAILABLE')
  assert.equal(client.reachable(), false)
  clock += OFFLINE_BACKOFF_MS
  assert.equal(client.reachable(), true)
  await assert.rejects(client.datasets(), (e) => e.code === 'UNAVAILABLE')
  clock += OFFLINE_BACKOFF_MS
  assert.equal(client.reachable(), false, 'the second failure pauses twice as long')
  for (let i = 0; i < 8; i += 1) await assert.rejects(client.datasets())
  clock += OFFLINE_BACKOFF_MAX_MS
  assert.equal(client.reachable(), true, 'the pause is capped')
  await assert.rejects(client.datasets())
  endpoint = 'https://other.example'
  assert.equal(client.reachable(), true, 'a changed address is tried at once')
  endpoint = 'https://memory.example'
  mode = 'error'
  await assert.rejects(client.datasets(), (e) => e.code === 'UNAVAILABLE')
  assert.equal(client.reachable(), true, 'an HTTP error is an answer, not an outage')
  // A caller giving up (its own signal) says nothing about the service.
  mode = 'down'
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(client.datasets({ signal: controller.signal }))
  assert.equal(client.reachable(), true)
})

test('while the service is paused, the turn takes the local copy at once and does not search', async () => {
  const root = tmp()
  const state = { mode: 'ok', calls: 0, entries: [{ id: uuid(20), text: 'kept rule' }] }
  const store = createResidentStore({ root, endpoint: () => 'https://memory.example' })
  await createMemoryService({ client: fakeClient(state), cacheMs: 0, residentStore: store }).resident()
  state.mode = 'slow'
  state.calls = 0
  const client = { ...fakeClient(state), reachable: () => false, recall: async () => { state.calls += 1; return [] } }
  const memory = createMemoryService({ client, cacheMs: 60000, residentStore: store })
  const step = createRecallStep({ memory, projectFor: async () => null, enabled: () => true, settings: () => ({ topK: 5, recallTimeoutMs: 4000, residentMemory: true, residentChars: 2000 }) })
  const user = { id: 'u', role: 'user', content: [{ type: 'text', text: 'what are the rules' }], source: { kind: 'user' } }
  const started = Date.now()
  const decision = await step({}, { step: 1, turn: 1, messages: [user] }, async () => ({ kind: 'enter', messages: [user] }))
  assert.ok(Date.now() - started < 60, 'no wait for the service')
  assert.match(decision.messages[1].content[0].text, /saved copy read .*\n- kept rule/)
  assert.equal(state.calls, 0, 'no request while paused')
})
