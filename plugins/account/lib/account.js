import { authorize, exchangeIdToken, refreshGrant, revokeGrant, readProfile, normalizeBase, AccountError, accountFetch } from './oauth.js'

import { persistGrant } from './grant-persistence.js'

export const KEY = 'account/ai2e'
export const publicError = error => ({
  code: error instanceof AccountError ? error.code : error?.code === 'NOT_COMMITTED' ? 'NOT_COMMITTED' : 'ACCOUNT_ERROR',
  message: error instanceof AccountError ? error.message : 'Account operation failed',
  ...(error instanceof AccountError && error.stage ? { stage: error.stage } : {}),
  ...(error instanceof AccountError && error.code === 'STORAGE' && error.persistence === 'unknown' ? { persistence: 'unknown' } : {}),
  ...(error instanceof AccountError && error.httpStatus ? { httpStatus: error.httpStatus } : {}),
})
export class AccountController {
  constructor({ credentials, authorization, baseUrl, fetcher = accountFetch, timeoutMs = 180000, allowHttp = false, openUrl }) {
    this.credentials = credentials
    this.authorization = authorization
    this.base = allowHttp ? baseUrl : normalizeBase(baseUrl)
    this.fetcher = fetcher
    this.timeoutMs = timeoutMs
    // Endpoint metadata may be plain HTTP only when the server itself is local.
    this.allowHttp = allowHttp || new URL(this.base).protocol === 'http:'
    this.openUrl = openUrl
    this.generation = 0
    this.inFlight = false
    this.profile = undefined
    this.lifecycle = new AbortController()
    this.profileTasks = new Set()
  }
  flow() {
    return { key: KEY, label: 'AI4A Account · ai2e', methods: [{ id: 'browser', label: 'Sign in with browser' }], run: session => {
      const running = this.run(session)
      this.running = running
      running.finally(() => { if (this.running === running) this.running = undefined }).catch(() => {})
      return running
    } }
  }
  async run(session) {
    if (this.active) throw new AccountError('ALREADY_IN_FLIGHT', 'Authorization is already running')
    const generation = ++this.generation
    const controller = new AbortController()
    const signal = AbortSignal.any([session.signal, controller.signal, this.lifecycle.signal])
    this.active = controller
    this.inFlight = true
    this.error = undefined
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      const grant = await authorize({ base: this.base, fetcher: this.fetcher, signal, allowHttp: this.allowHttp, notify: notice => { this.authorizationUrl = notice.url; session.notify(notice); this.openUrl?.(notice.url) } })
      if (generation !== this.generation || signal.aborted) throw new AccountError('CANCELLED', 'Authorization cancelled')
      await persistGrant(() => session.commit({ kind: 'grant', payload: grant }))
      if (generation !== this.generation) throw new AccountError('CANCELLED', 'Authorization cancelled')
    } catch (error) {
      if (generation === this.generation && !session.signal.aborted) this.error = error?.code === 'STORAGE' ? publicError(error) : signal.aborted ? { code: 'TIMEOUT', message: 'Authorization timed out. Please try again.' } : publicError(error)
      throw error
    } finally {
      clearTimeout(timer)
      if (this.active === controller) { this.active = undefined; this.inFlight = false; this.authorizationUrl = undefined }
    }
  }
  async grant() {
    const record = await this.credentials.readRecord(KEY)
    return record?.kind === 'grant' && record.payload?.base === this.base && !record.payload?.invalidated ? record.payload : undefined
  }
  async status() {
    return { connected: !!(await this.grant()), inFlight: this.inFlight || !!this.pending, ...(this.authorizationUrl ? { authorizationUrl: this.authorizationUrl } : {}), ...(this.error ? { error: this.error } : {}), ...(this.profile ? { profile: this.profile, profileUpdatedAt: this.profileUpdatedAt } : {}) }
  }
  async login() {
    if (!this.pending && !this.inFlight) {
      this.error = undefined
      this.pending = this.authorization.begin({ key: KEY, method: 'browser', interaction: { notify() {}, prompt: async () => { throw new AccountError('UNSUPPORTED_PROMPT', 'Use the browser to authorize') } } })
        .then(outcome => { if (outcome?.status === 'authorized') this.onAuthorized?.() })
        .catch(error => { if (error?.code !== 'CANCELLED') this.error ||= publicError(error) })
        .finally(() => { this.pending = undefined })
    }
    return this.status()
  }
  /**
   * Authorize ai2e with the ID token of a fresh AI4A sign-in (RFC 8693 token exchange): a read-write grant without
   * the consent page. Resolves true when a grant was stored; false when the exchange is unavailable or refused (the
   * caller then falls back to `login()`); an operation in flight also yields false. Cancellation rejects with CANCELLED.
   * Storage failures reject with STORAGE and unknown persistence; they must never trigger consent fallback.
   */
  async exchange(idToken) {
    if (this.pending || this.inFlight || !idToken) return false
    const generation = ++this.generation
    this.inFlight = true
    this.error = undefined
    const task = (async () => {
      const signal = AbortSignal.any([this.lifecycle.signal, AbortSignal.timeout(this.timeoutMs)])
      const grant = await exchangeIdToken({ base: this.base, idToken, fetcher: this.fetcher, signal, allowHttp: this.allowHttp })
      if (generation !== this.generation) { try { await revokeGrant(grant, this.fetcher) } catch {} throw new AccountError('CANCELLED', 'Authorization cancelled') }
      await persistGrant(() => this.credentials.modifyRecord(KEY, async () => ({ kind: 'grant', payload: grant })))
      if (generation !== this.generation) throw new AccountError('CANCELLED', 'Authorization cancelled')
      return true
    })()
    this.pending = task
    try { return await task }
    catch (error) {
      if (error?.code === 'STORAGE') { this.error = publicError(error); throw error }
      if (error?.code === 'CANCELLED' || generation !== this.generation) throw new AccountError('CANCELLED', 'Authorization cancelled')
      return false
    }
    finally { if (this.pending === task) this.pending = undefined; this.inFlight = Boolean(this.active) }
  }
  async cancel() {
    this.generation++
    this.authorization.cancel(KEY)
    this.active?.abort()
    // Settle the raw exchange task without letting its rejection skip logout cleanup.
    // The exchange caller still receives the original STORAGE/CANCELLED rejection.
    if (this.pending) await Promise.allSettled([this.pending])
    this.error = undefined
    return this.status()
  }
  /**
   * A one-time ai2e website sign-in URL that lands on `redirect` (a site path), from
   * `POST /api/v1/mcp/login-ticket` with this grant (read-write grants only). UNSUPPORTED when ai2e does not offer it
   * or refuses this grant, so callers open the page itself. The URL is a bearer credential for about a minute.
   */
  async loginTicket(redirect) {
    const request = grant => this.fetcher(`${this.base}/api/v1/mcp/login-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${grant.accessToken}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ redirect }),
      redirect: 'error',
      signal: AbortSignal.any([this.lifecycle.signal, AbortSignal.timeout(15000)]),
    })
    let response
    try {
      response = await request(await this.validGrant())
      if (response.status === 401) response = await request(await this.validGrant(true))
    } catch (error) {
      if (error instanceof AccountError) throw error
      throw new AccountError('NETWORK', 'The account server could not be reached')
    }
    if (response.status === 401) throw new AccountError('UNAUTHORIZED', 'Authorize ai2e again')
    if ([403, 404, 405].includes(response.status)) throw new AccountError('UNSUPPORTED', 'The account server does not offer web sign-in for this authorization', { httpStatus: response.status })
    if (!response.ok) throw new AccountError('SERVER_ERROR', 'Web sign-in link failed', { httpStatus: response.status })
    let data
    try { data = await response.json() } catch { throw new AccountError('UNSUPPORTED', 'The account server does not offer web sign-in') }
    const url = data?.login_url ?? data?.data?.login_url
    if (typeof url !== 'string') throw new AccountError('INVALID_RESPONSE', 'Invalid web sign-in link')
    return url
  }
  async validGrant(force = false) {
    if (this.refreshing) return this.refreshing
    this.refreshing = this.refreshInner(force).finally(() => { this.refreshing = undefined })
    return this.refreshing
  }
  async refreshInner(force) {
    const generation = this.generation
    // Refresh inside the credential lock, so rotating refresh tokens cannot race across processes.
    const record = await this.credentials.modifyRecord(KEY, async current => {
      const grant = current?.kind === 'grant' && current.payload?.base === this.base ? current.payload : undefined
      if (!grant || grant.invalidated) throw new AccountError('LOGIN_REQUIRED', 'Please sign in')
      if (!force && grant.expiresAt > Date.now() + 30000) return undefined
      let replacement
      try { replacement = await refreshGrant(grant, this.fetcher, this.lifecycle.signal) }
      catch (error) {
        if (generation === this.generation && ['LOGIN_REQUIRED', 'UNAUTHORIZED'].includes(error?.code)) {
          // A non-secret tombstone atomically scrubs rejected tokens while holding
          // the credential lock. Returning undefined would retain the old tokens.
          this.profile = undefined
          return { kind: 'grant', payload: { base: this.base, invalidated: true } }
        }
        throw error
      }
      if (generation !== this.generation) {
        try { await revokeGrant(replacement, this.fetcher) } catch {}
        return undefined
      }
      return { kind: 'grant', payload: replacement }
    })
    if (generation !== this.generation) throw new AccountError('CANCELLED', 'Account operation cancelled')
    if (record?.payload?.invalidated) throw new AccountError('LOGIN_REQUIRED', 'Authorization expired or was revoked. Please sign in again.')
    return record?.payload
  }
  refresh() {
    if (this.lifecycle.signal.aborted) return Promise.resolve({ connected: false, inFlight: false })
    const task = this.refreshProfile()
    this.profileTasks.add(task)
    task.finally(() => this.profileTasks.delete(task)).catch(() => {})
    return task
  }
  async refreshProfile() {
    const generation = this.generation
    try {
      let grant = await this.validGrant()
      let profile
      try { profile = await readProfile(grant, this.fetcher, this.lifecycle.signal) }
      catch (error) { if (error?.code !== 'UNAUTHORIZED') throw error; grant = await this.validGrant(true); profile = await readProfile(grant, this.fetcher, this.lifecycle.signal) }
      // The timestamp lets the client keep the newest profile even when replies arrive out of order.
      if (generation === this.generation) { this.profile = profile; this.profileUpdatedAt = Date.now(); this.error = undefined }
    } catch (error) {
      if (generation === this.generation) {
        if (error?.code === 'UNAUTHORIZED') {
          await this.credentials.modifyRecord(KEY, async current => generation === this.generation && current?.payload?.base === this.base ? { kind: 'grant', payload: { base: this.base, invalidated: true } } : undefined)
          this.profile = undefined
          this.error = { code: 'LOGIN_REQUIRED', message: 'Authorization was rejected. Please sign in again.' }
        } else this.error = { ...publicError(error), stage: 'profile' }
      }
    }
    return this.status()
  }
  async logout() {
    await this.cancel()
    // Delete first, wait for any locked refresh, then revoke the latest grant.
    const grant = await this.grant()
    await this.credentials.deleteRecord(KEY)
    this.profile = undefined
    this.error = undefined
    if (grant) { try { await revokeGrant(grant, this.fetcher) } catch { this.error = { code: 'REVOCATION_FAILED', message: 'Signed out locally; server revocation could not be confirmed' } } }
    return this.status()
  }
  async dispose() {
    this.generation++
    this.lifecycle.abort()
    this.active?.abort()
    this.authorization.cancel(KEY)
    await Promise.allSettled([this.running, this.pending, this.refreshing, ...this.profileTasks].filter(Boolean))
  }
}
