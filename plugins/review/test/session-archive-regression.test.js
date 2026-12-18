import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SessionArchive, SESSION_ARCHIVE_FAILURE_LIMIT } from '../lib/session-archive.js'
import { makeFixture, AI, COMMIT, makeSessionHost } from './helpers.js'

function archiveHost() {
  const host = makeSessionHost(), archived = []
  host.archiveMetadata = async () => ({ supported: true, idle: true, archived: false, revision: 'one', lastUpdatedAt: 0 })
  host.archiveIdleSession = async ({ sessionId, beforeArchive }) => {
    if (!await beforeArchive(await host.archiveMetadata(sessionId))) return { status: 'skipped' }
    archived.push(sessionId); return { status: 'archived' }
  }
  return { host, archived }
}

test('created evidence backfills even after becoming another terminal review source; original sources stay unowned', async t => {
  const { host, archived } = archiveHost(), f = await makeFixture(t, { reviewer: { auto: false }, notifyOnApprove: false, sessionHost: () => host })
  const parent = await f.board.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT })
  await f.board.store.update('ws-alpha', parent.reviewId, r => ({ ...r, status: 'executed', rounds: [{ ...r.rounds[0], notify: { created: true, sessionId: 'owned-later-source' } }] }))
  const child = await f.board.submit({ ...AI, sessionId: 'owned-later-source' }, { workspaceId: 'ws-beta', ...COMMIT })
  await f.board.store.update('ws-beta', child.reviewId, r => ({ ...r, status: 'executed' }))
  const result = await f.board.maintainReviewSessions('ws-alpha')
  assert.equal(result.archived, 1); assert.deepEqual(archived, ['owned-later-source'])
  await assert.rejects(readFile(f.board.sessionArchive.file(AI.sessionId)), { code: 'ENOENT' })
})

test('pending, approved and retryable execution_failed source dependencies protect owned sessions across workspaces', async t => {
  const { host, archived } = archiveHost(), f = await makeFixture(t, { reviewer: { auto: false }, notifyOnApprove: false, sessionHost: () => host })
  await f.board.sessionArchive.recordCreated({ workspaceId: 'ws-alpha', sessionId: 'owned-source', created: true })
  const child = await f.board.submit({ ...AI, sessionId: 'owned-source' }, { workspaceId: 'ws-beta', ...COMMIT })
  for (const status of ['pending', 'approved', 'ai_approved', 'execution_failed']) {
    await f.board.store.update('ws-beta', child.reviewId, r => ({ ...r, status }))
    assert.equal((await f.board.maintainReviewSessions('ws-alpha')).archived, 0, status)
  }
  assert.deepEqual(archived, [])
  assert.equal((await f.board.store.get('ws-beta', child.reviewId)).status, 'execution_failed')
})

test('a new active source dependency or stopped lifetime at final admission prevents archival', async t => {
  for (const stop of [false, true]) {
    const { host, archived } = archiveHost(), f = await makeFixture(t, { reviewer: { auto: false }, notifyOnApprove: false, sessionHost: () => host })
    await f.board.sessionArchive.recordCreated({ workspaceId: 'ws-alpha', sessionId: 'owned-race', created: true })
    host.archiveIdleSession = async ({ beforeArchive }) => {
      if (stop) f.board.disposeModelWork()
      else await f.board.submit({ ...AI, sessionId: 'owned-race' }, { workspaceId: 'ws-beta', ...COMMIT })
      if (await beforeArchive(await host.archiveMetadata())) archived.push('owned-race')
      return { status: archived.length ? 'archived' : 'skipped' }
    }
    assert.equal((await f.board.maintainReviewSessions('ws-alpha')).archived, 0)
    assert.deepEqual(archived, [])
  }
})

test('failure receipts are bounded, stage-coded and survive scan maintenance aggregation without secrets', async t => {
  const { host } = archiveHost(), f = await makeFixture(t, { sessionHost: () => host })
  host.archiveMetadata = async () => { throw new Error('SECRET session body /private/path') }
  for (let i = 0; i < SESSION_ARCHIVE_FAILURE_LIMIT + 3; i++) await f.board.sessionArchive.recordCreated({ workspaceId: 'ws-alpha', sessionId: 'failed-' + i, created: true })
  const result = (await f.board.scanSink().maintain()).sessions
  assert.equal(result.failed, SESSION_ARCHIVE_FAILURE_LIMIT + 3)
  assert.equal(result.failures.length, SESSION_ARCHIVE_FAILURE_LIMIT)
  assert.ok(result.failures.every(row => row.sessionId.startsWith('failed-') && row.code === 'metadata-read-failed' && Object.keys(row).length === 2))
  assert.equal(JSON.stringify(result).includes('SECRET'), false)
})

test('post-lock ownership replacement revalidates format, created proof, workspace and session hash', async t => {
  for (const patch of [{ format: 'wrong' }, { created: false }, { workspaceId: 'other' }, { sessionId: 'not-owned' }, { sessionId: '' }]) {
    const root = await mkdtemp(join(tmpdir(), 'review-archive-owner-race-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const { host, archived } = archiveHost(), archive = new SessionArchive({ root, sessionHost: () => host, clock: () => new Date(1800000) })
    await archive.recordCreated({ workspaceId: 'ws', sessionId: 'owned', created: true })
    const path = archive.file('owned'), original = JSON.parse(await readFile(path, 'utf8'))
    const file = archive.file.bind(archive)
    let calls = 0, eligibilityCalls = 0
    // Local fixture injection: replace the ledger after lock creation, just before its second read.
    archive.file = sessionId => {
      if (++calls === 2) writeFileSync(path, JSON.stringify({ ...original, ...patch }))
      return file(sessionId)
    }
    const result = await archive.maintain({ workspaceId: 'ws', canArchive: async () => { eligibilityCalls++; return true } })
    assert.equal(result.skipped, 1); assert.equal(result.failed, 0)
    assert.equal(eligibilityCalls, 0); assert.deepEqual(archived, [])
  }
})

test('host failure and successful archive with failed receipt have distinct diagnostics and retryable ownership', async t => {
  const root = await mkdtemp(join(tmpdir(), 'review-archive-receipt-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { host } = archiveHost(), archive = new SessionArchive({ root, sessionHost: () => host, clock: () => new Date(1800000) })
  await archive.recordCreated({ workspaceId: 'ws', sessionId: 'owned', created: true })
  host.archiveIdleSession = async () => { throw new Error('SECRET') }
  let result = await archive.maintain({ workspaceId: 'ws', canArchive: async () => true })
  assert.deepEqual(result.failures, [{ sessionId: 'owned', code: 'host-archive-failed' }])
  const owner = JSON.parse(await readFile(archive.file('owned'), 'utf8'))
  assert.equal(owner.archived, undefined)
  host.archiveIdleSession = async () => {
    await rm(archive.file('owned')); await mkdir(archive.file('owned'))
    return { status: 'archived' }
  }
  result = await archive.maintain({ workspaceId: 'ws', canArchive: async () => true })
  assert.equal(result.failed, 1); assert.equal(result.archived, 0)
  assert.deepEqual(result.failures, [{ sessionId: 'owned', code: 'archive-receipt-failed' }])
  assert.equal(JSON.stringify(result).includes('SECRET'), false)
})
