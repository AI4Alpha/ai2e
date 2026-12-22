// Memory service: scopes, recall, save, edit, delete and membership on top of the cognee client.
// Shared by the agent tools, the per-turn recall and the browser page so all three behave alike.
import { MemoryError, isUuid } from './cognee-client.js'
import { buildMeta, checkFields, entryOf, keywordScore, planUpgrade, FORMAT } from './record.js'
import {
  SCOPES, SHARED_SCOPES, applicable, classify, describe, newTeamId,
  personalName, personalProjectName, projectName, teamName,
} from './scopes.js'

const MAX_UPGRADE = 500
const PREFIX = /^[0-9a-f]{8,}$/i

/** A promise that rejects when the signal aborts (never settles otherwise). */
function aborted(signal) {
  return new Promise((_, reject) => {
    if (signal.aborted) return reject(signal.reason ?? new Error('aborted'))
    signal.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')), { once: true })
  })
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MEMBER_PERMISSIONS = ['read', 'write']
// Revoked in this order: `share` last, because every revoke call needs the caller to still hold `share`.
const ALL_PERMISSIONS = ['read', 'write', 'delete', 'share']
const ADMIN_PERMISSIONS = ['delete', 'share']
const ROLES = ['admin', 'writer']

/** cognee permissions → page role: `share` makes an admin (manages members, deletes the shared scope). */
const roleOf = (permissions) => (permissions?.includes('share') ? 'admin' : permissions?.includes('write') ? 'writer' : 'reader')

/**
 * @param {{ client: ReturnType<import('./cognee-client.js').createCogneeClient>, now?: () => number, cacheMs?: number,
 *           residentStore?: ReturnType<import('./resident-store.js').createResidentStore>, log?: (m: string) => void }} options
 */
export function createMemoryService({ client, now = Date.now, cacheMs = 60000, residentStore = null, log = () => {} }) {
  let cache = null // { at, me, scopes }
  let status = { state: 'unknown', at: 0 } // last outcome, shown on the page

  const note = (state, error) => {
    status = { state, at: now(), ...(error ? { code: error.code ?? 'INTERNAL' } : {}) }
  }

  async function load({ fresh = false, signal, timeout } = {}) {
    if (!fresh && cache && now() - cache.at < cacheMs) return cache
    try {
      const [me, datasets] = await Promise.all([
        cache?.me && !fresh ? cache.me : client.me({ signal, timeout }),
        client.datasets({ signal, timeout }),
      ])
      cache = { at: now(), me, scopes: classify(datasets, me.id) }
      note('ok')
      return cache
    } catch (error) {
      note('error', error)
      throw error
    }
  }
  let residentCache = null // { at, scope, items }: the last complete read; kept (expired) as the fallback after writes
  let residentRead = null // the read in progress
  const expireResident = () => { if (residentCache) residentCache = { ...residentCache, at: 0 } }
  const invalidate = () => { cache = cache ? { ...cache, at: 0 } : null; expireResident() }

  function findScope(scopes, datasetId) {
    const scope = scopes.find((s) => s.id === datasetId)
    if (!scope) throw new MemoryError('NOT_FOUND', 'No such memory scope')
    return scope
  }
  function sharedScope(scopes, datasetId) {
    const scope = findScope(scopes, datasetId)
    if (!SHARED_SCOPES.includes(scope.scope)) throw new MemoryError('BAD_REQUEST', 'Personal memory has no members')
    return scope
  }
  /** Members with their raw permissions (the role is derived from them). */
  async function memberList(datasetId) {
    const list = await client.members(datasetId)
    return (Array.isArray(list) ? list : []).filter((m) => isUuid(m?.id)).map((m) => {
      const permissions = Array.isArray(m.permissions) ? m.permissions : []
      return { id: m.id, email: m.email ?? null, permissions, role: roleOf(permissions) }
    })
  }
  const LAST_ADMIN = () => new MemoryError('LAST_ADMIN', 'The only admin cannot leave or step down; make another member an admin first')
  async function revokeHeld(userId, datasetId, held, permissions) {
    for (const permission of permissions) {
      if (!held.includes(permission)) continue
      try { await client.revoke(userId, datasetId, permission) } catch (error) {
        if (!(error instanceof MemoryError) || error.code !== 'NOT_FOUND') throw error
      }
    }
  }

  /** Pick (or create) the dataset a save goes to. */
  async function target(scope, project, team) {
    if (!SCOPES.includes(scope)) throw new MemoryError('BAD_REQUEST', 'scope must be one of ' + SCOPES.join(', '))
    const { scopes } = await load()
    if (scope === 'team') {
      const teams = scopes.filter((s) => s.scope === 'team')
      const wanted = typeof team === 'string' && team.trim() ? team.trim() : null
      const match = wanted ? teams.filter((s) => s.id === wanted || s.key === wanted || s.label === wanted) : teams
      if (match.length === 1) return match[0]
      if (!teams.length) throw new MemoryError('NO_TEAM', 'You are not in any team yet. Create one on the memory page or ask a team admin to add you.')
      throw new MemoryError('TEAM_REQUIRED', 'Name the team: ' + teams.map((s) => `${s.label} (${s.key})`).join(', '))
    }
    if (scope !== 'personal' && !project) throw new MemoryError('NO_PROJECT', 'This conversation has no project directory')
    const own = scopes.find((s) => (scope === 'personal' ? s.scope === 'personal' && s.owned
      : s.scope === scope && s.key === project.key && (scope === 'project' || s.owned)))
    if (own) return own
    const name = scope === 'personal' ? personalName() : scope === 'personal_project' ? personalProjectName(project) : projectName(project)
    await client.createDataset(name)
    const fresh = await load({ fresh: true })
    const created = fresh.scopes.find((s) => s.name === name && s.owned)
    if (!created) throw new MemoryError('INVALID_RESPONSE', 'The memory scope was not created')
    return created
  }

  async function author() {
    const { me } = await load()
    return typeof me?.email === 'string' && me.email ? me.email : null
  }

  function fields(input) {
    try { return checkFields(input ?? {}) } catch (message) { throw new MemoryError('BAD_REQUEST', String(message)) }
  }

  /**
   * Editing and upgrading store the new version and then delete the old one: without the delete permission the old one
   * would stay as a duplicate, so check it before writing anything. Own personal scopes always allow it.
   */
  async function requireDelete(scope) {
    if (!SHARED_SCOPES.includes(scope.scope)) return
    const { me } = await load()
    const mine = (await memberList(scope.id)).find((m) => m.id === me.id)
    if (!mine?.permissions.includes('delete')) throw new MemoryError('FORBIDDEN', 'Editing here needs the delete permission (admins)')
  }

  // Listed memories (no bodies) per dataset: { at, entries }. Kept after expiry as the fallback when a list fails.
  const catalogs = new Map()
  const expireCatalog = (datasetId) => {
    if (datasetId) { const c = catalogs.get(datasetId); if (c) c.at = 0 } else for (const c of catalogs.values()) c.at = 0
  }
  const written = (datasetId) => { expireResident(); expireCatalog(datasetId) }

  /** Listed memories of one scope, newest first, without bodies. */
  async function entriesOf(scope, { signal, timeout, fresh = false } = {}) {
    const cached = catalogs.get(scope.id)
    if (!fresh && cached && now() - cached.at < cacheMs) return cached.entries
    try {
      const data = await client.listData(scope.id, { signal, timeout })
      const entries = (Array.isArray(data) ? data : []).filter((d) => isUuid(d?.id)).map(entryOf)
        .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
      catalogs.set(scope.id, { at: now(), entries })
      if (catalogs.size > 200) catalogs.delete(catalogs.keys().next().value)
      return entries
    } catch (error) {
      if (cached && !fresh) return cached.entries
      throw error
    }
  }

  /** `known` maps memory ids to text already read: a memory's text never changes under its id (edit stores a new one). */
  async function readItems(scope, { limit = 100, signal, timeout, strict = false, known = null } = {}) {
    const list = (await entriesOf(scope, { signal, timeout, fresh: true })).slice(0, limit)
    const texts = await Promise.all(list.map((d) => known?.has(d.id) ? known.get(d.id) : client.rawData(scope.id, d.id, { signal, timeout }).catch((error) => {
      if (strict) throw error
      return null
    })))
    return list.map((d, i) => ({ ...d, text: typeof texts[i] === 'string' ? texts[i] : null }))
  }

  /** Find a listed memory by its id or an id prefix (8+ hex characters) among `scopes`. */
  async function locate(scopes, ref, { datasetId } = {}) {
    const key = typeof ref === 'string' ? ref.trim().toLowerCase().replace(/^#/, '') : ''
    if (!isUuid(key) && !PREFIX.test(key)) throw new MemoryError('BAD_REQUEST', 'invalid memory id')
    const pool = datasetId ? scopes.filter((s) => s.id === datasetId) : scopes
    const found = []
    for (const scope of pool) {
      for (const entry of await entriesOf(scope)) {
        if (entry.id === key || entry.memoryId === key || (!isUuid(key) && (entry.id.startsWith(key) || entry.memoryId.startsWith(key)))) found.push({ scope, entry })
      }
    }
    if (!found.length) throw new MemoryError('NOT_FOUND', 'No memory with this id')
    if (found.length > 1) throw new MemoryError('BAD_REQUEST', 'The id prefix matches several memories; use the full id')
    return found[0]
  }

  return {
    status: () => status,
    /** False while the client pauses after the service could not be reached. */
    reachable: () => (typeof client.reachable === 'function' ? client.reachable() : true),
    invalidate,
    load,

    /** The scope of a dataset from the cached list (synchronous; null when unknown). */
    cachedScope: (datasetId) => cache?.scopes.find((s) => s.id === datasetId) ?? null,

    /**
     * Resident memory: the user's personal (all-project) memories, newest first, included in every turn.
     * Cached for `cacheMs`; any write through this service expires the cache. Only a complete read replaces it and
     * the local copy; when the service does not answer, the last complete read (this run, else the local copy)
     * is returned with `stale: true` and `savedAt`.
     * @returns {Promise<{ scope: object|null, items: Array<{ id: string, text: string }>, stale?: boolean, savedAt?: string }>}
     */
    async resident({ limit = 50, signal, offline = false } = {}) {
      if (residentCache && now() - residentCache.at < cacheMs) return residentCache
      const savedCopy = (error) => {
        const saved = residentCache ?? (() => { try { return residentStore?.load() ?? null } catch { return null } })()
        if (!saved || (saved.userId && cache?.me?.id && saved.userId !== cache.me.id)) throw error
        return { scope: saved.scope, items: saved.items, stale: true, savedAt: saved.savedAt }
      }
      // The service was just unreachable: answer from the last complete read without touching the network.
      if (offline) return savedCopy(new MemoryError('UNAVAILABLE', 'Memory service cannot be reached'))
      // One read at a time, not bound to the caller: a caller that stops waiting falls back to the last read,
      // and the read still completes for the next turn.
      residentRead ??= (async () => {
        const { me, scopes } = await load()
        const scope = scopes.find((s) => s.scope === 'personal' && s.owned) ?? null
        // Only new memories need their text fetched: the list is one light request, while a text read per memory
        // would queue up with this turn's recall on the service.
        const known = new Map()
        const previous = residentCache ?? (() => { try { return residentStore?.load() ?? null } catch { return null } })()
        if (scope && previous?.scope?.id === scope.id && (!previous.userId || previous.userId === me?.id)) for (const i of previous.items) known.set(i.id, i.text)
        const items = scope ? (await readItems(scope, { limit, strict: true, known })).filter((i) => i.text && i.text.trim()) : []
        residentCache = { at: now(), savedAt: new Date(now()).toISOString(), userId: me?.id ?? null, scope, items: items.map((i) => ({ id: i.id, text: i.text.trim() })) }
        try { residentStore?.save({ userId: me?.id ?? null, scope, items: residentCache.items }) } catch (error) { log('team-memory: local copy of resident memory not saved: ' + String(error?.message ?? error)) }
        return residentCache
      })().finally(() => { residentRead = null })
      try {
        return await (signal ? Promise.race([residentRead, aborted(signal)]) : residentRead)
      } catch (error) {
        // Signed out (the account component answered without a token) or the sign-in was rejected: no saved copy.
        // The account component merely not loaded yet (no cause) still gets it.
        if (error?.code === 'UNAUTHENTICATED' || (error?.code === 'IDENTITY_REQUIRED' && error.cause)) throw error
        return savedCopy(error)
      }
    },

    /** Scopes in effect for a project (all four kinds), for recall and display. */
    async scopesFor(project, options) {
      const { me, scopes } = await load(options)
      return { me, scopes: applicable(scopes, project?.key ?? null) }
    },

    /**
     * Search chunks across scopes. `scope` narrows to one kind; `datasetIds` to explicit datasets.
     * @returns {Promise<Array<{ text: string, scope: object, dataId: string|null, score: number|null }>>}
     */
    async search(query, { project, scope, datasetIds, topK = 8, signal, timeout } = {}) {
      const q = typeof query === 'string' ? query.trim().slice(0, 2000) : ''
      if (!q) throw new MemoryError('BAD_REQUEST', 'query is empty')
      const poolOf = (scopes) => {
        let pool = datasetIds ? scopes.filter((s) => datasetIds.includes(s.id)) : project === undefined ? scopes : applicable(scopes, project?.key ?? null)
        if (scope) pool = pool.filter((s) => s.scope === scope)
        return pool
      }
      let pool = poolOf((await load({ signal, timeout })).scopes)
      if (!pool.length) return []
      let results
      try {
        results = await client.recall(q, pool.map((s) => s.id), { topK, signal, timeout })
      } catch (error) {
        // A cached scope may have been revoked since: reload the list once and retry.
        if (!(error instanceof MemoryError) || error.code !== 'FORBIDDEN') { note('error', error); throw error }
        pool = poolOf((await load({ fresh: true, signal, timeout })).scopes)
        if (!pool.length) return []
        try {
          results = await client.recall(q, pool.map((s) => s.id), { topK, signal, timeout })
        } catch (retryError) {
          note('error', retryError)
          throw retryError
        }
      }
      note('ok')
      const byId = new Map(pool.map((s) => [s.id, s]))
      const hits = (Array.isArray(results) ? results : [])
        .filter((r) => r && r.kind === 'chunk' && typeof r.text === 'string' && r.text.trim() && byId.has(r.dataset_id))
        .map((r) => ({
          text: r.text.trim(),
          scope: byId.get(r.dataset_id),
          dataId: isUuid(r.metadata?.data_id) ? r.metadata.data_id : null,
          score: typeof r.score === 'number' ? r.score : null,
        }))
      // Attach the title and description of the memory each chunk belongs to (from the listing; no body reads).
      const scopesHit = [...new Set(hits.map((h) => h.scope))]
      const lists = await Promise.all(scopesHit.map((s) => entriesOf(s, { signal, timeout }).catch(() => [])))
      const entries = new Map(lists.flat().map((e) => [e.id, e]))
      return hits.map((h) => ({ ...h, entry: (h.dataId && entries.get(h.dataId)) || null }))
    },

    /**
     * The memory index of a project: title and description of every memory in the scopes that apply, except
     * personal memory (it is included whole every turn). No bodies are read.
     * @returns {Promise<Array<object>>} entries with `scope`, newest first per scope
     */
    async catalog(project, { signal, timeout } = {}) {
      const { scopes } = await load({ signal, timeout })
      const pool = applicable(scopes, project?.key ?? null).filter((s) => s.scope !== 'personal')
      const lists = await Promise.all(pool.map((scope) => entriesOf(scope, { signal, timeout }).then((entries) => entries.map((e) => ({ ...e, scope })), () => [])))
      return lists.flat()
    },

    /** Memories whose title or description matches the query (keyword score, best first). */
    async match(query, { project, scope, limit = 8 } = {}) {
      const { scopes } = await load()
      let pool = project === undefined ? scopes : applicable(scopes, project?.key ?? null)
      if (scope) pool = pool.filter((s) => s.scope === scope)
      const lists = await Promise.all(pool.map((s) => entriesOf(s).then((entries) => entries.map((e) => ({ ...e, scope: s })), () => [])))
      return lists.flat().map((e) => ({ e, score: keywordScore(e, query) })).filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score).slice(0, limit).map((x) => x.e)
    },

    /** Full memories by id (or id prefix from the per-turn index), with their fields. */
    async read(refs, { datasetId } = {}) {
      const { scopes } = await load()
      const out = []
      for (const ref of (Array.isArray(refs) ? refs : [refs]).slice(0, 10)) {
        const { scope, entry } = await locate(scopes, ref, { datasetId })
        const body = await client.rawData(scope.id, entry.id)
        out.push({ ...entry, scope, body: typeof body === 'string' ? body : '' })
      }
      return out
    },

    /**
     * Save one memory: title, description and body, with the conversation it came from. `replaces` (a memory id in
     * the same scope) makes it an edit of that memory. Indexing finishes on the server in the background.
     */
    async save({ title, description, content, scope = 'personal_project', project, team, sessionIds = [], sourcePaths, replaces }) {
      const f = fields({ title, description, content })
      const dataset = await target(scope, project, team)
      if (replaces) {
        await this.edit(dataset.id, replaces, { ...f, content: f.body, sessionIds, sourcePaths })
        return { scope: dataset, described: describe(dataset), updated: true }
      }
      await client.remember(dataset.id, f.body, buildMeta({ ...f, sessionIds, sourcePaths, author: await author(), now: now() }))
      written(dataset.id)
      return { scope: dataset, described: describe(dataset), updated: false }
    },

    /** Add a memory to an explicit dataset (page). */
    async add(datasetId, input) {
      const f = fields(input)
      const { scopes } = await load()
      const scope = findScope(scopes, datasetId)
      await client.remember(scope.id, f.body, buildMeta({ ...f, author: await author(), now: now() }))
      written(scope.id)
      return scope
    },

    /** Memories of one dataset with their fields and body (`text`), newest first. */
    async items(datasetId, { limit = 100 } = {}) {
      const { scopes } = await load()
      return readItems(findScope(scopes, datasetId), { limit })
    },

    /** Listed memories of one dataset (fields, no bodies). */
    async entries(datasetId) {
      const { scopes } = await load()
      return entriesOf(findScope(scopes, datasetId))
    },

    async remove(datasetId, dataId) {
      const { scopes } = await load()
      const scope = findScope(scopes, datasetId)
      await client.deleteData(scope.id, dataId)
      written(scope.id)
      return scope
    },

    /**
     * Edit a memory: cognee has no in-place edit, so the new version is stored and the old one deleted. The memory
     * keeps its id, creation time, author, origin and source conversations; `updatedAt` becomes now.
     */
    async edit(datasetId, dataId, input) {
      const f = fields(input)
      const { scopes } = await load()
      const scope = findScope(scopes, datasetId)
      if (!isUuid(dataId)) throw new MemoryError('BAD_REQUEST', 'invalid memory id')
      await requireDelete(scope)
      const rows = await client.listData(scope.id)
      const row = (Array.isArray(rows) ? rows : []).find((d) => d?.id === dataId || d?.externalMetadata?.memoryId === dataId)
      if (!row) throw new MemoryError('NOT_FOUND', 'No memory with this id')
      const entry = entryOf(row)
      const previous = row.externalMetadata ?? null
      const meta = buildMeta({ ...f, sessionIds: input?.sessionIds ?? [], sourcePaths: input?.sourcePaths, author: await author(), now: now(),
        previous: previous && typeof previous === 'object' ? previous : null, createdAt: entry.createdAt, memoryId: entry.memoryId })
      await client.remember(scope.id, f.body, meta)
      await client.deleteData(scope.id, entry.id)
      written(scope.id)
      return scope
    },

    /**
     * Memories of one dataset still in the old format (no title), with what the upgrade would store: dsh-mnemon notes
     * keep every front-matter field (title, description, times, session ids, source paths; id, content hash, status and
     * body ids as `origin`); other old memories get their first line as the title.
     */
    async upgradePlan(datasetId) {
      const { scopes } = await load()
      const scope = findScope(scopes, datasetId)
      const old = (await entriesOf(scope, { fresh: true })).filter((e) => e.format !== FORMAT).slice(0, MAX_UPGRADE)
      const plan = []
      for (const entry of old) {
        const text = await client.rawData(scope.id, entry.id)
        const upgraded = planUpgrade(entry, typeof text === 'string' ? text : '')
        if (upgraded) plan.push(upgraded)
      }
      return { scope, plan }
    },

    /** Apply the upgrade to the listed memory ids of one dataset. Returns { upgraded, failed: [{ id, code }] }. */
    async upgrade(datasetId, ids) {
      const wanted = new Set((Array.isArray(ids) ? ids : []).filter(isUuid))
      const { scope, plan } = await this.upgradePlan(datasetId)
      await requireDelete(scope)
      let upgraded = 0
      const failed = []
      for (const item of plan) {
        if (!wanted.has(item.id)) continue
        try {
          const meta = buildMeta({ title: item.title, description: item.description, body: item.body, sessionIds: item.sessionIds,
            sourcePaths: item.sourcePaths, author: item.author, now: Date.parse(item.updatedAt ?? '') || now(), createdAt: item.createdAt, origin: item.origin ?? undefined })
          await client.remember(scope.id, item.body, meta)
          await client.deleteData(scope.id, item.id)
          upgraded += 1
        } catch (error) {
          failed.push({ id: item.id, code: error?.code ?? 'INTERNAL' })
        }
      }
      written(scope.id)
      return { upgraded, failed }
    },

    async createTeam(label) {
      const name = typeof label === 'string' ? label.trim() : ''
      if (!name || name.length > 60) throw new MemoryError('BAD_REQUEST', 'team name must be 1–60 characters')
      const dataset = await client.createDataset(teamName(newTeamId(), name))
      invalidate()
      return dataset
    },

    /** Delete a whole team or project scope (admins only: cognee requires the delete permission). */
    async deleteScope(datasetId) {
      const { scopes } = await load()
      const scope = findScope(scopes, datasetId)
      if (!SHARED_SCOPES.includes(scope.scope)) throw new MemoryError('BAD_REQUEST', 'Only team and project scopes can be deleted here')
      await client.deleteDataset(scope.id)
      invalidate()
      return scope
    },

    async members(datasetId) {
      const { scopes } = await load()
      const scope = findScope(scopes, datasetId)
      return (await memberList(scope.id)).map(({ id, email, role }) => ({ id, email, role }))
    },

    /**
     * What the page shows on each scope card without opening it: the number of memories (one light list request,
     * no texts) and, for team and project scopes, the members. A scope that cannot be read gets null fields.
     * @returns {Promise<Record<string, { count: number|null, members?: Array<{ id: string, email: string|null, role: string }>|null }>>}
     */
    async summary() {
      const { scopes } = await load()
      const entries = await Promise.all(scopes.map(async (scope) => {
        const shared = SHARED_SCOPES.includes(scope.scope)
        const [count, members] = await Promise.all([
          client.listData(scope.id).then((data) => (Array.isArray(data) ? data.filter((d) => isUuid(d?.id)).length : 0), () => null),
          shared ? memberList(scope.id).then((list) => list.map(({ id, email, role }) => ({ id, email, role })), () => null) : undefined,
        ])
        return [scope.id, shared ? { count, members } : { count }]
      }))
      return Object.fromEntries(entries)
    },

    /**
     * Make a member an admin (all four permissions) or a plain member (read and write). Needs `share` (cognee checks).
     * The only admin cannot step down: the scope would be left without anyone to manage it.
     */
    async setRole(datasetId, userId, role) {
      if (!isUuid(userId)) throw new MemoryError('BAD_REQUEST', 'invalid member id')
      if (!ROLES.includes(role)) throw new MemoryError('BAD_REQUEST', 'role must be one of ' + ROLES.join(', '))
      const { scopes } = await load()
      const scope = sharedScope(scopes, datasetId)
      const members = await memberList(scope.id)
      const target = members.find((m) => m.id === userId)
      if (!target) throw new MemoryError('NOT_FOUND', 'Not a member')
      if (role === 'admin') {
        for (const permission of ALL_PERMISSIONS) if (!target.permissions.includes(permission)) await client.grant(userId, scope.id, permission)
        return
      }
      if (target.role === 'admin' && !members.some((m) => m.role === 'admin' && m.id !== userId)) throw LAST_ADMIN()
      for (const permission of MEMBER_PERMISSIONS) if (!target.permissions.includes(permission)) await client.grant(userId, scope.id, permission)
      await revokeHeld(userId, scope.id, target.permissions, ADMIN_PERMISSIONS)
    },

    /**
     * Leave a team or project scope. An admin gives up their own permissions through the permission API (it needs
     * `share`, which an admin holds), unless they are the only admin. A plain member cannot revoke through that API,
     * so the service's own leave endpoint is used; a service without it answers 404/405 → LEAVE_UNSUPPORTED.
     */
    async leave(datasetId) {
      const { me, scopes } = await load()
      const scope = sharedScope(scopes, datasetId)
      const members = await memberList(scope.id)
      const mine = members.find((m) => m.id === me.id)
      if (mine?.role === 'admin') {
        if (!members.some((m) => m.role === 'admin' && m.id !== me.id)) throw LAST_ADMIN()
        await revokeHeld(me.id, scope.id, mine.permissions, ALL_PERMISSIONS)
      } else {
        try { await client.leave(scope.id) } catch (error) {
          if (error instanceof MemoryError && (error.status === 404 || error.status === 405)) throw new MemoryError('LEAVE_UNSUPPORTED', 'The memory service does not let members leave yet', { cause: error })
          throw error
        }
      }
      invalidate()
      return scope
    },

    async addMember(datasetId, email) {
      const address = typeof email === 'string' ? email.trim().toLowerCase() : ''
      if (!EMAIL.test(address) || address.length > 320) throw new MemoryError('BAD_REQUEST', 'invalid email')
      const { me, scopes } = await load()
      const scope = findScope(scopes, datasetId)
      if (!SHARED_SCOPES.includes(scope.scope)) throw new MemoryError('BAD_REQUEST', 'Personal memory cannot be shared')
      if (address === String(me.email ?? '').toLowerCase()) throw new MemoryError('SELF_SHARE', 'You are already a member')
      const userId = await client.userIdByEmail(address)
      if (!userId) throw new MemoryError('PRINCIPAL_NOT_FOUND', 'No account uses this email yet')
      for (const permission of MEMBER_PERMISSIONS) await client.grant(userId, scope.id, permission)
      return { userId }
    },

    async removeMember(datasetId, userId) {
      if (!isUuid(userId)) throw new MemoryError('BAD_REQUEST', 'invalid member id')
      const { me, scopes } = await load()
      const scope = findScope(scopes, datasetId)
      if (userId === me.id) throw new MemoryError('BAD_REQUEST', 'You cannot remove yourself')
      for (const permission of ALL_PERMISSIONS) {
        try { await client.revoke(userId, scope.id, permission) } catch (error) {
          if (!(error instanceof MemoryError) || error.code !== 'NOT_FOUND') throw error
        }
      }
    },
  }
}
