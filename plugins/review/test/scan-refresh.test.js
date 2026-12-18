import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { writeJsonAtomic } from '../lib/scan/files.js'
import { join } from 'node:path'
import { makeFixture, makeRepo, OWNER, until } from './helpers.js'
import { ModelSettings } from '../lib/model-settings.js'
import { ScanService } from '../lib/scan/scanner.js'
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }
const route = { provider: 'fixture', model: 'gate' }
async function fixture(t) {
  const repo = await makeRepo(t)
  await repo.commit('ahead.txt', 'two', 'ahead')
  await repo.write('dirty.txt', 'dirty')
  const f = await makeFixture(t, { clock: () => new Date(), reviewer: { auto: false }, notifyOnApprove: false, scan: { gitChanges: true, linear: false }, workspaces: [{ id: 'w', title: 'repo', path: repo.work, sessionIds: [] }] })
  f.board.models = new ModelSettings({ memory: { reviewer: route, describer: route, session: route, gate: route } })
  return { ...f, repo }
}
test('fast acceptance and real Git facts complete while maintenance and gate remain blocked; no fetch', async t => {
  const f = await fixture(t), maintenance = deferred(), gate = deferred(), ready = deferred()
  let maintenanceCalls = 0, gateCalls = 0, network = 0
  const scan = f.board.scanner, originalGit = scan.git
  scan.git = (args, options) => { if (args.includes('fetch')) network++; return originalGit(args, options) }
  scan.sink.maintain = async () => { maintenanceCalls++; await maintenance.promise; return { checked: 1 } }
  f.board.setGateRunner(async () => { gateCalls++; ready.resolve(); return gate.promise })
  try {
    const requestedAt = performance.now()
    const ack = await Promise.race([f.board.scanNow(OWNER), new Promise((_, reject) => setTimeout(() => reject(Error('ack blocked')), 1000))])
    const acceptedMs = performance.now() - requestedAt
    assert.ok(['started', 'queued'].includes(ack.mode)); assert.ok(ack.requestId)
    await ready.promise
    await until(async () => (await scan.status()).progress?.phase === 'completed')
    const state = await scan.status(), rows = await f.board.store.list('w')
    t.diagnostic('isolated blocked-phase sample: ack=' + acceptedMs.toFixed(1) + 'ms; facts=' + (performance.now() - requestedAt).toFixed(1) + 'ms; discovery=' + state.timings.discoveryMs + 'ms')
    assert.equal(maintenanceCalls, 1); assert.ok(gateCalls >= 1)
    assert.equal(rows.length, 2); assert.ok(rows.every(r => r.status === 'pending' && !r.rounds[0].decisions.length))
    assert.equal(state.scanning, false); assert.ok(state.scannedAt); assert.ok(state.progress.finishedAt)
    assert.equal(state.progress.requestId, ack.requestId); assert.equal(network, 0)
    const disk = JSON.parse(await readFile(join(f.root, '_scan', 'state.json'), 'utf8'))
    assert.equal(disk.sources.git.created, 2); assert.ok(disk.timings.discoveryMs >= 0)
    assert.equal(JSON.stringify(state).includes(f.repo.work), false)
  } finally { maintenance.resolve(); gate.resolve(JSON.stringify({ decision: 'approved', comment: 'exact verified scope' })); await scan.drain() }
  await until(async () => (await f.board.store.list('w')).some(r => r.status === 'ai_approved'))
  assert.equal(maintenanceCalls, 1)
})
test('inflight requests coalesce before slow readiness; follower sees shared progress', async t => {
  const f = await fixture(t), blocker = deferred(), entered = deferred(); let calls = 0
  const scan = f.board.scanner
  scan.scanBlocker = async () => { calls++; entered.resolve(); await blocker.promise }
  const follower = new ScanService({ dir: scan.dir, workspaces: () => [], sink: {}, instanceId: 'follower', config: { linear: false } })
  try {
    const ack = await scan.requestScan(); await entered.promise
    const again = await scan.requestScan()
    assert.equal(again.mode, 'running'); assert.equal(again.requestId, ack.requestId); assert.equal(calls, 1)
    assert.equal((await follower.status()).scanning, true)
    assert.equal((await scan.status()).scannedAt, null)
  } finally { blocker.resolve(); await scan.drain() }
  assert.equal((await scan.status()).progress.phase, 'completed')
})
test('background readiness errors are recorded without completion or unhandled rejection', async t => {
  const f = await fixture(t), scan = f.board.scanner
  scan.scanBlocker = async () => { throw Error('private path must not leak') }
  await scan.requestScan(); await scan.drain()
  const state = await scan.status()
  assert.equal(state.progress.phase, 'failed'); assert.equal(state.scannedAt, null); assert.equal(state.scanning, false)
  assert.ok(state.lastError); assert.equal(JSON.stringify(state).includes('private path'), false)
})
test('stop during readiness releases lock and prevents late scan writes; foreign requests survive', async t => {
  const f = await fixture(t), scan = f.board.scanner, blocker = deferred(), entered = deferred()
  scan.scanBlocker = async () => { entered.resolve(); await blocker.promise }
  const ack = await scan.requestScan(); await entered.promise; scan.stop(); blocker.resolve(); await scan.drain()
  assert.equal(scan.isLeader, false); assert.equal((await f.board.store.list('w')).length, 0)
  assert.ok((await readdir(scan.requestsDir)).includes(ack.requestId + '.json'))
  assert.equal((await scan.status()).scannedAt, null)
})

test('leadership loss during blocked gate cannot authorize after discovery completes', async t => {
  const f = await fixture(t), gate = deferred(), entered = deferred(), scan = f.board.scanner
  f.board.setGateRunner(async () => { entered.resolve(); return gate.promise })
  try {
    await scan.requestScan(); await entered.promise
    await until(async () => (await scan.status()).progress?.phase === 'completed')
    const lock = JSON.parse(await readFile(scan.lock.path, 'utf8'))
    await writeJsonAtomic(scan.lock.path, { ...lock, instanceId: 'replacement-leader' })
    gate.resolve(JSON.stringify({ decision: 'approved', comment: 'stale leader' }))
    await Promise.allSettled([...f.board.initialWork])
    assert.ok((await f.board.store.list('w')).every(r => r.status === 'pending' && !r.rounds[0].decisions.length))
    assert.equal(scan.isLeader, false)
  } finally { gate.resolve(JSON.stringify({ decision: 'approved', comment: 'cleanup' })); await scan.drain() }
})
test('leader consumes only captured requests and preserves foreign request arriving during discovery', async t => {
  const f = await fixture(t), scan = f.board.scanner, blocked = deferred(), entered = deferred(), git = scan.git
  let once = true
  scan.git = async (args, options) => { if (once) { once = false; entered.resolve(); await blocked.promise } return git(args, options) }
  try {
    const ack = await scan.requestScan(); await entered.promise
    const foreign = '1234567890abcdef'
    await writeJsonAtomic(join(scan.requestsDir, foreign + '.json'), { id: foreign, by: 'other', requestedAt: new Date().toISOString() })
    blocked.resolve(); await scan.drain()
    const remaining = await readdir(scan.requestsDir)
    assert.equal(remaining.includes(ack.requestId + '.json'), false); assert.equal(remaining.includes(foreign + '.json'), true)
    assert.equal((await scan.status()).progress.requestIds.includes(foreign), false)
  } finally { blocked.resolve(); await scan.drain() }
})

test('joining scheduled scan after completed manual request never reports stale completion', async t => {
  const f = await fixture(t), scan = f.board.scanner, blocked = deferred(), entered = deferred(), git = scan.git
  await scan.requestScan(); await scan.drain()
  const before = (await scan.status()).progress.requestId
  let once = true
  scan.git = async (args, options) => { if (once) { once = false; entered.resolve(); await blocked.promise } return git(args, options) }
  const running = scan.scanNow()
  try {
    await entered.promise
    const ack = await scan.requestScan(), state = await scan.status()
    assert.equal(ack.mode, 'running'); assert.notEqual(ack.requestId, before)
    assert.equal(state.scanning, true); assert.equal(state.progress.phase, 'scanning'); assert.equal(state.progress.requestId, ack.requestId)
  } finally { blocked.resolve(); await running; await scan.drain() }
})

test('recent terminal receipts survive a later scan before the first requester polls', async t => {
  const f = await fixture(t), scan = f.board.scanner
  const first = await scan.requestScan(); await scan.drain()
  const second = await scan.requestScan(); await scan.drain()
  const state = await scan.status()
  assert.notEqual(first.requestId, second.requestId)
  assert.equal(state.progress.requestId, second.requestId)
  for (const id of [first.requestId, second.requestId]) assert.equal(state.recentRequests.find(receipt => receipt.requestIds.includes(id))?.phase, 'completed')
  assert.ok(state.recentRequests.length <= 16)
  scan.scanBlocker = async () => { throw Error('unavailable') }
  const failed = await scan.requestScan(); await scan.drain()
  const later = await scan.status()
  assert.equal(later.recentRequests.find(receipt => receipt.requestIds.includes(first.requestId)).phase, 'completed')
  assert.equal(later.recentRequests.find(receipt => receipt.requestIds.includes(failed.requestId)).phase, 'failed')
})
