// HTTP client for the self-hosted cognee build (cognee-ai4a). Host-only: every request carries the
// signed-in user's AI4A access token, taken from the account component's `workbenchIdentity` port at
// the request boundary and never stored, logged or sent to the browser.
export class MemoryError extends Error {
  /** @param {string} code @param {string} message @param {{ status?: number, cause?: unknown }} [extra] */
  constructor(code, message, extra = {}) {
    super(message, extra.cause !== undefined ? { cause: extra.cause } : undefined)
    this.name = 'MemoryError'
    this.code = code
    if (extra.status !== undefined) this.status = extra.status
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (value) => typeof value === 'string' && UUID.test(value)

/** Normalize a service address: https origin (+ optional path prefix); http only for loopback. Returns '' when invalid. */
export function serviceBase(value) {
  if (typeof value !== 'string' || !value.trim()) return ''
  let url
  try { url = new URL(value.trim()) } catch { return '' }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return ''
  if (url.username || url.password || url.search || url.hash) return ''
  return url.origin + url.pathname.replace(/\/+$/, '')
}

const STATUS_CODES = { 400: 'BAD_REQUEST', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 422: 'BAD_REQUEST', 429: 'TOO_MANY_REQUESTS' }

/** First pause after the service could not be reached; doubles per consecutive failure up to the max. */
export const OFFLINE_BACKOFF_MS = 60000
export const OFFLINE_BACKOFF_MAX_MS = 600000

/**
 * @param {{ endpoint: () => string, identity: () => ({ accessToken(o?: { force?: boolean }): Promise<string> } | undefined),
 *           fetcher?: typeof fetch, timeoutMs?: number, now?: () => number }} options
 */
export function createCogneeClient({ endpoint, identity, fetcher = globalThis.fetch, timeoutMs = 20000, now = Date.now }) {
  // Reachability: a request that cannot reach the service (network error or its own timeout, not a caller abort)
  // starts a pause, during which per-turn recall uses the local copy instead of waiting; any HTTP answer ends it.
  let failures = 0
  let offlineUntil = 0
  let offlineBase = ''
  const unreachable = () => {
    failures += 1
    offlineUntil = now() + Math.min(OFFLINE_BACKOFF_MS * 2 ** (failures - 1), OFFLINE_BACKOFF_MAX_MS)
    offlineBase = endpoint()
  }
  const answered = () => { failures = 0; offlineUntil = 0 }
  async function token(force) {
    const port = identity()
    if (!port || typeof port.accessToken !== 'function') throw new MemoryError('IDENTITY_REQUIRED', 'AI4A account component is not available')
    try {
      return await port.accessToken(force ? { force: true } : {})
    } catch (error) {
      throw new MemoryError('IDENTITY_REQUIRED', 'Sign in to the AI4A account first', { cause: error })
    }
  }

  /** @param {string} method @param {string} path @param {{ json?: any, form?: FormData, timeout?: number, signal?: AbortSignal, text?: boolean }} [options] */
  async function request(method, path, options = {}) {
    const base = endpoint()
    if (!base) throw new MemoryError('NOT_CONFIGURED', 'Memory service address is not configured')
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const headers = { authorization: 'Bearer ' + await token(attempt > 0) }
      let body
      if (options.json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(options.json) }
      else if (options.form) body = options.form
      const signals = [AbortSignal.timeout(options.timeout ?? timeoutMs)]
      if (options.signal) signals.push(options.signal)
      let response
      try {
        response = await fetcher(base + path, { method, headers, body, signal: AbortSignal.any(signals), redirect: 'error' })
      } catch (error) {
        if (options.signal?.aborted) throw error
        if (endpoint() === base) unreachable()
        throw new MemoryError('UNAVAILABLE', 'Memory service cannot be reached', { cause: error })
      }
      answered()
      if (!response.ok) {
        let detail = ''
        try { const payload = await response.json(); detail = typeof payload?.detail === 'string' ? payload.detail : typeof payload?.error === 'string' ? payload.error : '' } catch { /* not JSON */ }
        // cognee answers 401 both for a rejected token and for a dataset the user may not touch
        // (UnauthorizedDataAccessError); only the former is worth one forced token refresh.
        const dataAccess = response.status === 401 && /UnauthorizedDataAccessError|not accessible/.test(detail)
        if (response.status === 401 && !dataAccess && attempt === 0) continue
        const code = dataAccess ? 'FORBIDDEN' : STATUS_CODES[response.status] ?? (response.status >= 500 ? 'UNAVAILABLE' : 'BAD_REQUEST')
        throw new MemoryError(code, detail.slice(0, 300) || 'Memory service answered HTTP ' + response.status, { status: response.status })
      }
      if (options.text) return response.text()
      try { return await response.json() } catch { throw new MemoryError('INVALID_RESPONSE', 'Memory service returned an unexpected reply') }
    }
    throw new MemoryError('UNAUTHENTICATED', 'The memory service did not accept the AI4A sign-in')
  }

  const id = (value, what) => { if (!isUuid(value)) throw new MemoryError('BAD_REQUEST', 'invalid ' + what); return value }

  return {
    request,
    /** False while paused after the configured service could not be reached (a changed address is tried at once). */
    reachable: () => !offlineUntil || now() >= offlineUntil || endpoint() !== offlineBase,
    /** @returns {Promise<{ id: string, email: string }>} */
    me: (o) => request('GET', '/api/v1/ai4a/me', o),
    /** Datasets the user can read: own and shared. [{ id, name, ownerId, createdAt }] */
    datasets: (o) => request('GET', '/api/v1/datasets', o),
    createDataset: (name) => request('POST', '/api/v1/datasets', { json: { name } }),
    /** Store text in a dataset; indexing continues in the background on the server. */
    remember(datasetId, text, metadata = {}) {
      const form = new FormData()
      form.append('raw_data', text)
      form.append('datasetId', id(datasetId, 'dataset id'))
      form.append('run_in_background', 'true')
      form.append('external_metadata', JSON.stringify([metadata]))
      return request('POST', '/api/v1/remember', { form, timeout: Math.max(timeoutMs, 60000) })
    },
    /** Raw chunk retrieval (no LLM): [{ kind, text, score, dataset_id, metadata: { data_id } }] */
    recall(query, datasetIds, { topK = 8, timeout, signal } = {}) {
      return request('POST', '/api/v1/recall', { json: { query, search_type: 'CHUNKS', dataset_ids: datasetIds, top_k: topK }, timeout, signal })
    },
    listData: (datasetId, o) => request('GET', `/api/v1/datasets/${id(datasetId, 'dataset id')}/data`, o),
    rawData: (datasetId, dataId, o) => request('GET', `/api/v1/datasets/${id(datasetId, 'dataset id')}/data/${id(dataId, 'memory id')}/raw`, { ...o, text: true }),
    deleteData: (datasetId, dataId) => request('DELETE', `/api/v1/datasets/${id(datasetId, 'dataset id')}/data/${id(dataId, 'memory id')}`),
    deleteDataset: (datasetId) => request('DELETE', `/api/v1/datasets/${id(datasetId, 'dataset id')}`),
    /** [{ id, email, permissions: [...] }] (requires read permission) */
    members: (datasetId) => request('GET', `/api/v1/ai4a/datasets/${id(datasetId, 'dataset id')}/members`),
    /** The caller gives up every permission of theirs on a dataset (AI4A endpoint; no share permission needed). */
    leave: (datasetId) => request('DELETE', `/api/v1/ai4a/datasets/${id(datasetId, 'dataset id')}/members/me`),
    async userIdByEmail(email) {
      try {
        const result = await request('POST', '/api/v1/users/get-user-id', { json: { email } })
        return isUuid(result?.user_id) ? result.user_id : null
      } catch (error) {
        if (error instanceof MemoryError && error.code === 'NOT_FOUND') return null
        throw error
      }
    },
    grant: (userId, datasetId, permission) => request('POST', `/api/v1/permissions/datasets/${id(userId, 'user id')}?permission_name=${encodeURIComponent(permission)}`, { json: [id(datasetId, 'dataset id')] }),
    revoke: (userId, datasetId, permission) => request('DELETE', `/api/v1/permissions/datasets/${id(userId, 'user id')}?permission_name=${encodeURIComponent(permission)}`, { json: [id(datasetId, 'dataset id')] }),
  }
}
