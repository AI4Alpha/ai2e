// Memory service: scopes, recall, save, edit, delete and membership on top of the cognee client.
// Shared by the agent tools, the per-turn recall and the browser page so all three behave alike.
import { MemoryError, isUuid } from './cognee-client.js'
import {
  SCOPES, SHARED_SCOPES, applicable, classify, describe, newTeamId,
  personalName, personalProjectName, projectName, teamName,
} from './scopes.js'

const MAX_TEXT = 20000

/** A promise that rejects when the signal aborts (never settles otherwise). */
function aborted(signal) {
  return new Promise((_, reject) => {
    if (signal.aborted) return reject(signal.reason ?? new Error('aborted'))
    signal.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')), { once: true })
  })
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MEMBER_PERMISSIONS = ['read', 'write']
const ALL_PERMISSIONS = ['read', 'write', 'delete', 'share']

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

  /** Pick (or create) the dataset a save goes to. */
  async function target(scope, project, team) {
    if (!SCOPES.includes(scope)) throw new MemoryError('BAD_REQUEST', 'scope must be one of ' + SCOPES.join(', '))
    const { scopes } = await load()
    if (scope === 'team') {
      const teams = scopes.filter((s) => s.scope === 'team')
      const wanted = typeof team === 'string' && team.trim() ? team.trim() : null
      const match = wanted ? teams.filter((s) => s.id === wanted || s.key === wanted || s.label === wanted) : teams
      if (match.length === 1) return match[0]
      if (!teams.length) throw new MemoryError('NO_TEAM', 'You are not in any team yet. Create one on the memory page or ask a team owner to add you.')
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

  /** Stored with each memory: who wrote it (shown on the page). */
  async function meta() {
    const { me } = await load()
    return { source: 'workbench', ...(typeof me?.email === 'string' && me.email ? { author: me.email } : {}) }
  }

  function text(value) {
    const content = typeof value === 'string' ? value.trim() : ''
    if (!content) throw new MemoryError('BAD_REQUEST', 'content is empty')
    if (content.length > MAX_TEXT) throw new MemoryError('BAD_REQUEST', `content is longer than ${MAX_TEXT} characters`)
    return content
  }

  /** `known` maps memory ids to text already read: a memory's text never changes under its id (edit stores a new one). */
  async function readItems(scope, { limit = 100, signal, timeout, strict = false, known = null } = {}) {
    const data = await client.listData(scope.id, { signal, timeout })
    const list = (Array.isArray(data) ? data : [])
      .filter((d) => isUuid(d?.id))
      .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
      .slice(0, limit)
    const texts = await Promise.all(list.map((d) => known?.has(d.id) ? known.get(d.id) : client.rawData(scope.id, d.id, { signal, timeout }).catch((error) => {
      if (strict) throw error
      return null
    })))
    return list.map((d, i) => ({
      id: d.id,
      createdAt: d.createdAt ?? null,
      updatedAt: d.updatedAt ?? null,
      author: typeof d.externalMetadata?.author === 'string' ? d.externalMetadata.author : null,
      text: typeof texts[i] === 'string' ? texts[i] : null,
    }))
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
      return (Array.isArray(results) ? results : [])
        .filter((r) => r && r.kind === 'chunk' && typeof r.text === 'string' && r.text.trim() && byId.has(r.dataset_id))
        .map((r) => ({
          text: r.text.trim(),
          scope: byId.get(r.dataset_id),
          dataId: isUuid(r.metadata?.data_id) ? r.metadata.data_id : null,
          score: typeof r.score === 'number' ? r.score : null,
        }))
    },

    /** Save one memory. Indexing finishes on the server in the background. */
    async save({ content, scope = 'personal_project', project, team }) {
      const body = text(content)
      const dataset = await target(scope, project, team)
      await client.remember(dataset.id, body, await meta())
      expireResident()
      return { scope: dataset, described: describe(dataset) }
    },

    /** Add a memory to an explicit dataset (page). */
    async add(datasetId, content) {
      const body = text(content)
      const { scopes } = await load()
      const scope = findScope(scopes, datasetId)
      await client.remember(scope.id, body, await meta())
      expireResident()
      return scope
    },

    /** Memories of one dataset with their text, newest first. */
    async items(datasetId, { limit = 100 } = {}) {
      const { scopes } = await load()
      return readItems(findScope(scopes, datasetId), { limit })
    },

    async remove(datasetId, dataId) {
      const { scopes } = await load()
      const scope = findScope(scopes, datasetId)
      await client.deleteData(scope.id, dataId)
      expireResident()
      return scope
    },

    /** Replace a memory's text: store the new text, then delete the old one. */
    async edit(datasetId, dataId, content) {
      const body = text(content)
      const { scopes } = await load()
      const scope = findScope(scopes, datasetId)
      if (!isUuid(dataId)) throw new MemoryError('BAD_REQUEST', 'invalid memory id')
      await client.remember(scope.id, body, await meta())
      await client.deleteData(scope.id, dataId)
      expireResident()
      return scope
    },

    async createTeam(label) {
      const name = typeof label === 'string' ? label.trim() : ''
      if (!name || name.length > 60) throw new MemoryError('BAD_REQUEST', 'team name must be 1–60 characters')
      const dataset = await client.createDataset(teamName(newTeamId(), name))
      invalidate()
      return dataset
    },

    /** Delete a whole team or project scope (owner only, enforced by cognee). */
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
      const list = await client.members(scope.id)
      return (Array.isArray(list) ? list : []).map((m) => ({
        id: m.id,
        email: m.email ?? null,
        role: m.permissions?.includes('share') ? 'owner' : m.permissions?.includes('write') ? 'writer' : 'reader',
      }))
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
