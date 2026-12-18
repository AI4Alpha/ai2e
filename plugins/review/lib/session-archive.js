// Only explicit plugin-created identities enter this ledger. No title matching or session bodies.
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile, open, lstat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join } from 'node:path'
import { defaultRoot } from './store.js'

export const SESSION_ARCHIVE_IDLE_MS = 30 * 60 * 1000
export const SESSION_ARCHIVE_FAILURE_LIMIT = 20
const FORMAT = 'workbench-review-session-owner@1'
const identity = value => typeof value === 'string' && value.length > 0 && value.length <= 512
const hash = value => createHash('sha256').update(value).digest('hex')

export class SessionArchive {
  constructor({ root = defaultRoot(), sessionHost, clock = () => new Date() } = {}) {
    this.dir = join(root, '_sessions')
    this.sessionHost = sessionHost
    this.clock = clock
  }
  file(sessionId) { return join(this.dir, hash(sessionId) + '.json') }
  async owns({workspaceId,sessionId}={}) {
    if(!identity(workspaceId)||!identity(sessionId))return false
    let handle
    try {
      const dir=await lstat(this.dir)
      if(!dir.isDirectory()||dir.isSymbolicLink())return false
      handle=await open(this.file(sessionId),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
      const info=await handle.stat()
      if(!info.isFile()||info.nlink!==1||info.size>4096)return false
      const bytes=Buffer.alloc(4097),{bytesRead}=await handle.read(bytes,0,bytes.length,0)
      if(bytesRead>4096)return false
      const value=JSON.parse(bytes.subarray(0,bytesRead).toString('utf8'))
      return value?.format===FORMAT&&value.created===true&&value.workspaceId===workspaceId&&value.sessionId===sessionId
    } catch { return false } finally {await handle?.close().catch(()=>{})}
  }
  async recordCreated({ workspaceId, sessionId, created } = {}) {
    if (created !== true || !identity(workspaceId) || !identity(sessionId)) return false
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const value = { format: FORMAT, workspaceId, sessionId, created: true }
    try { await writeFile(this.file(sessionId), JSON.stringify(value), { flag: 'wx', mode: 0o600 }); return true }
    catch (error) {
      if (error?.code !== 'EEXIST') throw error
      const current = JSON.parse(await readFile(this.file(sessionId), 'utf8'))
      return current.format === FORMAT && current.workspaceId === workspaceId && current.sessionId === sessionId && current.created === true
    }
  }
  async maintain({ workspaceId, canArchive, verify } = {}) {
    const result = { checked: 0, archived: 0, skipped: 0, failed: 0, unsupported: 0, failures: [], skippedReasons: {} }
    // Fixed reason codes only (never messages, bodies or paths), so a scan can say why sessions were kept.
    const skip = reason => { result.skipped++; result.skippedReasons[reason] = (result.skippedReasons[reason] ?? 0) + 1 }
    // Fixed stage codes only: never return exception messages, bodies or paths.
    const failed = (sessionId, code) => {
      result.failed++
      if (result.failures.length < SESSION_ARCHIVE_FAILURE_LIMIT) result.failures.push({ sessionId: identity(sessionId) ? sessionId : null, code })
    }
    try {
      if (!identity(workspaceId) || typeof canArchive !== 'function') return result
      let files
      try { files = await readdir(this.dir) } catch (error) { if (error?.code === 'ENOENT') return result; throw error }
      for (const name of files.filter(name => /^[a-f0-9]{64}\.json$/.test(name))) {
        let owned
        try { owned = JSON.parse(await readFile(join(this.dir, name), 'utf8')) } catch { failed(null, 'owner-read-failed'); continue }
        if (owned?.workspaceId !== workspaceId) continue
        result.checked++
        if (owned.format !== FORMAT || owned.created !== true || !identity(owned.sessionId) || name !== hash(owned.sessionId) + '.json') { skip('invalid-record'); continue }
        const lock = this.file(owned.sessionId) + '.lock'
        try { await mkdir(lock, { mode: 0o700 }) } catch (error) { if (error?.code === 'EEXIST') { skip('owner-locked'); continue } failed(owned.sessionId, 'owner-lock-failed'); continue }
        let stage = 'owner-read-failed'
        try {
          // Re-read after taking the cross-process lock; archived receipts are never replayed.
          owned = JSON.parse(await readFile(this.file(owned.sessionId), 'utf8'))
          if (owned?.format !== FORMAT || owned.created !== true || owned.workspaceId !== workspaceId || !identity(owned.sessionId) || name !== hash(owned.sessionId) + '.json') { skip('invalid-record'); continue }
          if (owned.archived === true) { skip('already-archived'); continue }
          stage = 'eligibility-check-failed'
          const allowed = async () => (!verify || await verify() === true) && await canArchive(owned) === true && (!verify || await verify() === true)
          if (!(await allowed())) { skip('blocked-by-review-state'); continue }
          const host = this.sessionHost?.()
          if (typeof host?.archiveMetadata !== 'function' || typeof host?.archiveIdleSession !== 'function') { result.unsupported++; continue }
          stage = 'metadata-read-failed'
          const metadata = await host.archiveMetadata(owned.sessionId)
          if (metadata?.supported !== true) { result.unsupported++; continue }
          if (!eligible(metadata, this.clock().getTime())) { skip(skipReason(metadata, this.clock().getTime())); continue }
          stage = 'host-archive-failed'
          const outcome = await host.archiveIdleSession({ sessionId: owned.sessionId, expectedRevision: metadata.revision,
            beforeArchive: async fresh => eligible(fresh, this.clock().getTime()) && fresh.revision === metadata.revision && await allowed() })
          if (outcome?.status === 'unsupported') { result.unsupported++; continue }
          if (outcome?.status === 'failed') { failed(owned.sessionId, stage); continue }
          if (outcome?.status !== 'archived') { skip('host-declined'); continue }
          stage = 'archive-receipt-failed'
          // Host archive is idempotent if a crash occurs before this receipt is written.
          const path = this.file(owned.sessionId), tmp = path + '.' + randomUUID() + '.tmp'
          try {
            await writeFile(tmp, JSON.stringify({ ...owned, archived: true }), { flag: 'wx', mode: 0o600 })
            await rename(tmp, path)
          } finally { await rm(tmp, { force: true }) }
          result.archived++
        } catch { failed(owned?.sessionId, stage) }
        finally { try { await rm(lock, { recursive: true, force: true }) } catch { failed(owned?.sessionId, 'owner-unlock-failed') } }
      }
    } catch { failed(null, 'owner-list-failed') }
    return result
  }
}

function skipReason(metadata, now) {
  if (metadata?.archived === true) return 'host-already-archived'
  if (metadata?.idle !== true) return metadata?.reason ?? 'not-idle'
  if (!Number.isSafeInteger(metadata.lastUpdatedAt) || !Number.isSafeInteger(now) || now - metadata.lastUpdatedAt < SESSION_ARCHIVE_IDLE_MS) return 'too-recent'
  return 'not-eligible'
}

function eligible(metadata, now) {
  return metadata?.supported === true && metadata.idle === true && metadata.archived !== true &&
    typeof metadata.revision === 'string' && metadata.revision.length > 0 &&
    Number.isSafeInteger(metadata.lastUpdatedAt) && metadata.lastUpdatedAt >= 0 &&
    Number.isSafeInteger(now) && now - metadata.lastUpdatedAt >= SESSION_ARCHIVE_IDLE_MS
}
