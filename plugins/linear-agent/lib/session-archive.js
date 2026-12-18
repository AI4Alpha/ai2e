// Only explicit plugin-created identities enter this ledger. No title matching or session bodies.
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, opendir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defaultRoot } from './store.js'

export const SESSION_ARCHIVE_IDLE_MS = 6 * 60 * 60 * 1000
const FORMAT = 'workbench-linear-session-owner@1'
const validOwned=value=>value?.format===FORMAT&&value.created===true&&['issue','weekly'].includes(value.kind)&&identity(value.objectId)&&identity(value.sessionId)&&identity(value.workspaceId)
const identity = value => typeof value === 'string' && value.length > 0 && value.length <= 512
const hash = value => createHash('sha256').update(value).digest('hex')
const issueOwned = value => validOwned(value) && value.workspaceId === 'linear' && value.kind === 'issue' && value.provenance === 'host-session-create@1'
export const PROMPT_ORIGIN_MAX_RECORDS = 4096
export const PROMPT_ORIGIN_MAX_BYTES = 8192

export class SessionArchive {
  constructor({ root = defaultRoot(), sessionHost, clock = () => new Date() } = {}) {
    this.dir = join(root, '_sessions')
    this.sessionHost = sessionHost
    this.clock = clock
    this.creationListeners = new Set()
  }
  file(sessionId) { return join(this.dir, hash(sessionId) + '.json') }
  async recordCreated({ workspaceId = 'linear', sessionId, created, kind, objectId, provenance } = {}) {
    if (!['issue','weekly'].includes(kind) || !identity(objectId) || created !== true || !identity(workspaceId) || !identity(sessionId)) return false
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const value = { format: FORMAT, workspaceId, sessionId, created: true, kind, objectId, ...(provenance === 'host-session-create@1' ? { provenance } : {}) }
    try {
      await writeFile(this.file(sessionId), JSON.stringify(value), { flag: 'wx', mode: 0o600 })
      if (issueOwned(value)) for (const listener of this.creationListeners) { try { listener(sessionId) } catch {} }
      return true
    }
    catch (error) {
      if (error?.code !== 'EEXIST') throw error
      const current = JSON.parse(await readFile(this.file(sessionId), 'utf8'))
      return current.format === FORMAT && current.workspaceId === workspaceId && current.sessionId === sessionId && current.created === true && current.kind===kind && current.objectId===objectId
    }
  }
  /** Read persisted creation evidence only; never backfill, restore sessions or infer from titles. */
  async ownsSession(sessionId) {
    if (!identity(sessionId)) return false
    try {
      const owned = JSON.parse(await readFile(this.file(sessionId), 'utf8'))
      return issueOwned(owned) && owned.sessionId === sessionId
    } catch { return false }
  }
  subscribeCreated(listener) {
    this.creationListeners.add(listener)
    return () => this.creationListeners.delete(listener)
  }
  /** Bounded startup projection only; never an authorization read. */
  async promptOrigins() {
    const ids = new Set()
    let dir
    try { dir = await opendir(this.dir) } catch (error) { if (error?.code === 'ENOENT') return ids; throw error }
    let count = 0
    for await (const entry of dir) {
      if (++count > PROMPT_ORIGIN_MAX_RECORDS) throw Error('origin snapshot record limit')
      if (!/^[a-f0-9]{64}\.json$/.test(entry.name)) continue
      if (!entry.isFile()) throw Error('origin snapshot non-file')
      const file = await open(join(this.dir, entry.name), constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        const stat = await file.stat()
        if (!stat.isFile() || stat.size > PROMPT_ORIGIN_MAX_BYTES) throw Error('origin snapshot byte limit or non-file')
        const bytes = Buffer.alloc(PROMPT_ORIGIN_MAX_BYTES + 1)
        let length = 0
        while (length < bytes.length) {
          const { bytesRead } = await file.read(bytes, length, bytes.length - length, length)
          if (!bytesRead) break
          length += bytesRead
        }
        if (length > PROMPT_ORIGIN_MAX_BYTES) throw Error('origin snapshot byte limit')
        const owned = JSON.parse(bytes.subarray(0, length).toString('utf8'))
        if (issueOwned(owned) && entry.name === hash(owned.sessionId) + '.json') ids.add(owned.sessionId)
      } finally { await file.close() }
    }
    return ids
  }
  async maintain({ workspaceId, canArchive, verify } = {}) {
    const result = { checked: 0, archived: 0, skipped: 0, failed: 0, unsupported: 0 }
    try {
      if (!identity(workspaceId) || typeof canArchive !== 'function') return result
      let files
      try { files = await readdir(this.dir) } catch (error) { if (error?.code === 'ENOENT') return result; throw error }
      for (const name of files.filter(name => /^[a-f0-9]{64}\.json$/.test(name))) {
        let owned
        try { owned = JSON.parse(await readFile(join(this.dir, name), 'utf8')) } catch { result.failed++; continue }
        if (owned?.workspaceId !== workspaceId) continue
        result.checked++
        if (!validOwned(owned) || name !== hash(owned.sessionId) + '.json') { result.skipped++; continue }
        const lock = this.file(owned.sessionId) + '.lock'
        try { await mkdir(lock, { mode: 0o700 }) } catch (error) { if (error?.code === 'EEXIST') { result.skipped++; continue } throw error }
        try {
          // Re-read after taking the cross-process lock; archived receipts are never replayed.
          owned = JSON.parse(await readFile(this.file(owned.sessionId), 'utf8'))
          if (!validOwned(owned)||owned.workspaceId!==workspaceId||name!==hash(owned.sessionId)+'.json'){result.skipped++;continue}
          if (owned.archived === true) { result.skipped++; continue }
          const allowed = async () => (!verify || await verify() === true) && await canArchive(owned) === true && (!verify || await verify() === true)
          if (!(await allowed())) { result.skipped++; continue }
          const host = this.sessionHost?.()
          if (typeof host?.archiveMetadata !== 'function' || typeof host?.archiveIdleSession !== 'function') { result.unsupported++; continue }
          const metadata = await host.archiveMetadata(owned.sessionId)
          if (metadata?.supported !== true) { result.unsupported++; continue }
          if (!eligible(metadata, this.clock().getTime())) { result.skipped++; continue }
          const outcome = await host.archiveIdleSession({ sessionId: owned.sessionId, expectedRevision: metadata.revision,
            beforeArchive: async fresh => eligible(fresh, this.clock().getTime()) && fresh.revision === metadata.revision && await allowed() })
          if (outcome?.status === 'unsupported') { result.unsupported++; continue }
          if (outcome?.status !== 'archived') { result.skipped++; continue }
          // Host archive is idempotent if a crash occurs before this receipt is written.
          const path = this.file(owned.sessionId), tmp = path + '.' + randomUUID() + '.tmp'
          try {
            await writeFile(tmp, JSON.stringify({ ...owned, archived: true }), { flag: 'wx', mode: 0o600 })
            await rename(tmp, path)
          } finally { await rm(tmp, { force: true }) }
          result.archived++
        } catch { result.failed++ }
        finally { await rm(lock, { recursive: true, force: true }) }
      }
    } catch { result.failed++ }
    return result
  }
}

function eligible(metadata, now) {
  return metadata?.supported === true && metadata.idle === true && metadata.archived !== true &&
    typeof metadata.revision === 'string' && metadata.revision.length > 0 &&
    Number.isSafeInteger(metadata.lastUpdatedAt) && metadata.lastUpdatedAt >= 0 &&
    Number.isSafeInteger(now) && now - metadata.lastUpdatedAt >= SESSION_ARCHIVE_IDLE_MS
}
