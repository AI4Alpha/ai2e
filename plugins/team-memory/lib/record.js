// The memory record format (pure functions, no I/O).
//
// A memory is stored in cognee as its body text (indexed for search) plus external metadata:
//   { source: 'workbench', format: 2, memoryId, title, description, contentHash, sessionIds, sourcePaths,
//     author, createdAt, updatedAt, editedBy?, origin? }
// - memoryId: stable id of the memory; an edit stores a new cognee item (cognee has no in-place edit) and keeps it.
// - contentHash: sha256 of the body, to find duplicates and to tell whether a body changed.
// - sessionIds: the conversations the memory came from; sourcePaths: files it is about.
// - createdAt is kept across edits; updatedAt is the last edit.
// - origin: where an imported memory came from, with that system's own fields (e.g. dsh-mnemon's id and content_hash).
// Memories written before this format (format missing) have only { source, author }: their title is unknown.
import { createHash, randomUUID } from 'node:crypto'

export const FORMAT = 2
export const MAX_TITLE = 120
export const MAX_DESCRIPTION = 400
export const MAX_BODY = 20000
const MAX_IDS = 20
const MAX_PATH = 500

export const hashOf = (body) => createHash('sha256').update(body, 'utf8').digest('hex')

const line = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const list = (value, max) => [...new Set((Array.isArray(value) ? value : [])
  .filter((v) => typeof v === 'string' && v.trim() && v.length <= max).map((v) => v.trim()))].slice(0, MAX_IDS)
const isoOrNull = (value) => {
  if (typeof value !== 'string' || !value) return null
  const at = Date.parse(value)
  return Number.isFinite(at) ? new Date(at).toISOString() : null
}

/** Validated { title, description, body } of a new or edited memory; throws a message string when invalid. */
export function checkFields({ title, description, content }) {
  const t = line(title, MAX_TITLE + 1)
  const d = line(description, MAX_DESCRIPTION + 1)
  const body = typeof content === 'string' ? content.trim() : ''
  if (!t) throw 'title is empty'
  if (t.length > MAX_TITLE) throw `title is longer than ${MAX_TITLE} characters`
  if (d.length > MAX_DESCRIPTION) throw `description is longer than ${MAX_DESCRIPTION} characters`
  if (!body) throw 'content is empty'
  if (body.length > MAX_BODY) throw `content is longer than ${MAX_BODY} characters`
  return { title: t, description: d, body }
}

/**
 * Metadata stored with a memory. `previous` (the metadata of the memory being edited) keeps memoryId, createdAt,
 * author, origin and earlier session ids.
 */
export function buildMeta({ title, description, body, sessionIds = [], sourcePaths, author, now, previous = null, createdAt, memoryId, origin }) {
  const at = new Date(now).toISOString()
  const prev = previous && previous.format === FORMAT ? previous : null
  const meta = {
    source: 'workbench',
    format: FORMAT,
    memoryId: prev?.memoryId ?? (typeof memoryId === 'string' && memoryId ? memoryId : randomUUID()),
    title, description,
    contentHash: hashOf(body),
    sessionIds: list([...(prev?.sessionIds ?? []), ...list(sessionIds, 300)], 300),
    sourcePaths: list(sourcePaths ?? prev?.sourcePaths ?? [], MAX_PATH),
    author: prev?.author ?? previous?.author ?? author ?? null,
    createdAt: prev?.createdAt ?? isoOrNull(createdAt) ?? at,
    updatedAt: at,
  }
  if (prev && author && author !== meta.author) meta.editedBy = author
  const from = origin ?? prev?.origin
  if (from && typeof from === 'object') meta.origin = from
  return meta
}

/**
 * One listed memory (cognee data row) as the plugin sees it, without the body.
 * @returns {{ id: string, memoryId: string, title: string|null, description: string, contentHash: string|null,
 *   sessionIds: string[], sourcePaths: string[], author: string|null, createdAt: string|null, updatedAt: string|null,
 *   editedBy: string|null, origin: object|null, format: number }}
 */
export function entryOf(row) {
  const m = row?.externalMetadata && typeof row.externalMetadata === 'object' ? row.externalMetadata : {}
  const current = m.format === FORMAT
  return {
    id: row.id,
    memoryId: current && typeof m.memoryId === 'string' ? m.memoryId : row.id,
    title: current ? line(m.title, MAX_TITLE) || null : null,
    description: current ? line(m.description, MAX_DESCRIPTION) : '',
    contentHash: current && typeof m.contentHash === 'string' ? m.contentHash : null,
    sessionIds: current ? list(m.sessionIds, 300) : [],
    sourcePaths: current ? list(m.sourcePaths, MAX_PATH) : [],
    author: typeof m.author === 'string' && m.author ? m.author : null,
    createdAt: (current ? isoOrNull(m.createdAt) : null) ?? isoOrNull(row.createdAt),
    updatedAt: (current ? isoOrNull(m.updatedAt) : null) ?? isoOrNull(row.updatedAt) ?? isoOrNull(row.createdAt),
    editedBy: current && typeof m.editedBy === 'string' ? m.editedBy : null,
    origin: current && m.origin && typeof m.origin === 'object' ? m.origin : null,
    format: current ? FORMAT : 1,
  }
}

// ---- dsh-mnemon notes -------------------------------------------------------------------------------------------------
// Notes imported from dsh-mnemon project documents carry its YAML front matter inside the body:
//   ---\nid: "…"\ntitle: "…"\ndescription: "…"\nstatus: "active"\ncreated_at: "…"\nupdated_at: "…"\ncontent_hash: "…"\n
//   source_paths:\n  - "…"\nsession_ids:\n  - "…"\nmemory_body_ids:\n  []\n---
// Every field is kept: title, description and the times become this format's fields; id, content_hash, status and
// memory_body_ids go to `origin`; session_ids and source_paths become sessionIds and sourcePaths.

const FRONT = /(^|\n)---\n([\s\S]*?)\n---(\n|$)/

function yamlValue(raw) {
  const value = raw.trim()
  if (value.startsWith('"')) { try { return JSON.parse(value) } catch { return value.slice(1, -1) } }
  return value
}

/** Parse the front matter of an imported dsh-mnemon note; null when the body has none. */
export function parseMnemonNote(text) {
  if (typeof text !== 'string') return null
  const match = FRONT.exec(text)
  if (!match) return null
  const fields = {}
  let key = null
  for (const raw of match[2].split('\n')) {
    const item = /^\s+-\s+(.*)$/.exec(raw)
    if (item && key) { (fields[key] = Array.isArray(fields[key]) ? fields[key] : []).push(yamlValue(item[1])); continue }
    if (/^\s+\[\]\s*$/.test(raw) && key) { fields[key] = []; continue }
    const pair = /^([a-z_]+):\s*(.*)$/.exec(raw)
    if (!pair) continue
    key = pair[1]
    fields[key] = pair[2].trim() === '' ? [] : yamlValue(pair[2])
  }
  if (typeof fields.title !== 'string' || !fields.title.trim()) return null
  const body = (text.slice(0, match.index) + (match[1] ? '\n' : '') + text.slice(match.index + match[0].length)).replace(/\n{3,}/g, '\n\n').trim()
  const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [])
  return {
    title: line(fields.title, MAX_TITLE),
    description: line(fields.description, MAX_DESCRIPTION),
    body,
    createdAt: isoOrNull(fields.created_at),
    updatedAt: isoOrNull(fields.updated_at),
    sessionIds: strings(fields.session_ids),
    sourcePaths: strings(fields.source_paths),
    origin: {
      kind: 'dsh-mnemon',
      ...(typeof fields.id === 'string' ? { id: fields.id } : {}),
      ...(typeof fields.content_hash === 'string' ? { contentHash: fields.content_hash } : {}),
      ...(typeof fields.status === 'string' ? { status: fields.status } : {}),
      memoryBodyIds: strings(fields.memory_body_ids),
    },
  }
}

// ---- keyword match over titles and descriptions (as dsh-mnemon scores documents) ---------------------------------------

/** Title of an old memory without one: its first non-empty line, cut at a sentence end or MAX_TITLE characters. */
export function titleFromBody(body) {
  const first = (typeof body === 'string' ? body : '').split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).find(Boolean) ?? ''
  const sentence = /^(.{8,}?(?:[。！？；]|[.!?;](?=\s|$)))/u.exec(first)
  const text = sentence ? sentence[1] : first
  return text.length > MAX_TITLE ? text.slice(0, MAX_TITLE - 1) + '…' : text
}

/**
 * What upgrading one old-format memory would store, or null when it has no body. dsh-mnemon notes (imported with a
 * heading line such as 【dsh-mnemon 笔记｜workbench 项目｜2026-11-29】 and the front matter) keep every field; the
 * heading line stays in the body.
 */
export function planUpgrade(entry, text) {
  const raw = typeof text === 'string' ? text.trim() : ''
  if (!raw) return null
  const note = parseMnemonNote(raw)
  if (note && note.body) {
    return {
      id: entry.id, kind: 'dsh-mnemon', title: note.title, description: note.description, body: note.body.slice(0, MAX_BODY),
      createdAt: note.createdAt ?? entry.createdAt, updatedAt: note.updatedAt ?? entry.updatedAt,
      sessionIds: note.sessionIds, sourcePaths: note.sourcePaths, author: entry.author, origin: note.origin,
    }
  }
  return {
    id: entry.id, kind: 'plain', title: titleFromBody(raw), description: '', body: raw.slice(0, MAX_BODY),
    createdAt: entry.createdAt, updatedAt: entry.updatedAt, sessionIds: [], sourcePaths: [], author: entry.author, origin: null,
  }
}

const norm = (s) => (typeof s === 'string' ? s.toLowerCase() : '')

/** Score of an entry for a query: the whole query in the title 12 / description 7, plus each word 4 / 2. 0 = no match. */
export function keywordScore(entry, query) {
  const q = norm(query).trim()
  if (!q) return 0
  const title = norm(entry.title), description = norm(entry.description)
  let score = title.includes(q) ? 12 : description.includes(q) ? 7 : 0
  const words = q.split(/[\s,，。；;:：、/|]+/).filter((w) => w.length >= 2)
  if (words.length > 1) for (const w of words) score += title.includes(w) ? 4 : description.includes(w) ? 2 : 0
  return score
}
