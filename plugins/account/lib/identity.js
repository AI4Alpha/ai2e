// Casdoor (standard OIDC) sign-in for the desktop app: a public client using
// Authorization Code + PKCE on a loopback redirect. No client secret exists in
// the plugin. The ID token signature and claims are verified against the
// issuer's JWKS before anything is stored.
import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto'
import { AccountError, accountFetch, jsonRequest, loopback, random, form, fail, abortCheck, normalizeBase, endpoint, tokenPayload } from './oauth.js'
import { publicError } from './account.js'
import { persistGrant } from './grant-persistence.js'

export const IDENTITY_KEY = 'account/identity'
const CLOCK_SKEW_MS = 60_000
// ai2e exchanges ID tokens at most 15 minutes old; leave room for clock skew and the request.
const ID_TOKEN_FRESH_MS = 10 * 60_000
const ALGORITHMS = { RS256: 'sha256', RS384: 'sha384', RS512: 'sha512', ES256: 'sha256', ES384: 'sha384', ES512: 'sha512' }

const decodeJson = part => { try { return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) } catch { throw fail('INVALID_ID_TOKEN', 'Malformed ID token') } }
const text = value => typeof value === 'string' && value.trim() ? value.slice(0, 256) : undefined

export async function discoverOidc(issuer, fetcher = accountFetch, signal) {
  const metadata = await jsonRequest(fetcher, `${issuer}/.well-known/openid-configuration`, {}, signal)
  if (metadata?.issuer !== issuer || !metadata.code_challenge_methods_supported?.includes('S256')) throw fail('INVALID_METADATA', 'Identity provider must support PKCE S256 with the expected issuer')
  const allowHttp = new URL(issuer).protocol === 'http:'
  const result = {
    // The browser may be sent to another host; tokens and keys stay on the issuer.
    authorization_endpoint: endpoint(metadata.authorization_endpoint, issuer, allowHttp, true),
    token_endpoint: endpoint(metadata.token_endpoint, issuer, allowHttp),
    jwks_uri: endpoint(metadata.jwks_uri, issuer, allowHttp),
  }
  for (const name of ['revocation_endpoint', 'end_session_endpoint', 'userinfo_endpoint']) if (metadata[name]) result[name] = endpoint(metadata[name], issuer, allowHttp)
  return result
}

/** Verify signature and standard claims; returns the claims. */
export async function verifyIdToken(idToken, { issuer, clientId, nonce, jwksUri, fetcher = accountFetch, signal, now = Date.now() }) {
  if (typeof idToken !== 'string') throw fail('INVALID_ID_TOKEN', 'Missing ID token')
  const parts = idToken.split('.')
  if (parts.length !== 3) throw fail('INVALID_ID_TOKEN', 'Malformed ID token')
  const header = decodeJson(parts[0])
  const claims = decodeJson(parts[1])
  const digest = ALGORITHMS[header?.alg]
  if (!digest) throw fail('INVALID_ID_TOKEN', 'Unsupported ID token algorithm')
  const jwks = await jsonRequest(fetcher, jwksUri, {}, signal)
  const keys = Array.isArray(jwks?.keys) ? jwks.keys.filter(key => key && key.kty === (header.alg.startsWith('ES') ? 'EC' : 'RSA') && (!key.use || key.use === 'sig')) : []
  const candidates = header.kid ? keys.filter(key => key.kid === header.kid) : keys
  if (!candidates.length) throw fail('INVALID_ID_TOKEN', 'No matching signing key')
  const data = Buffer.from(`${parts[0]}.${parts[1]}`)
  const signature = Buffer.from(parts[2], 'base64url')
  const valid = candidates.some(jwk => {
    try {
      const key = createPublicKey({ key: jwk, format: 'jwk' })
      return verifySignature(digest, data, header.alg.startsWith('ES') ? { key, dsaEncoding: 'ieee-p1363' } : key, signature)
    } catch { return false }
  })
  if (!valid) throw fail('INVALID_ID_TOKEN', 'ID token signature is invalid')
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (claims.iss !== issuer) throw fail('INVALID_ID_TOKEN', 'ID token issuer mismatch')
  if (!audience.includes(clientId) || (audience.length > 1 && claims.azp !== clientId)) throw fail('INVALID_ID_TOKEN', 'ID token audience mismatch')
  if (!Number.isFinite(claims.exp) || claims.exp * 1000 <= now - CLOCK_SKEW_MS) throw fail('INVALID_ID_TOKEN', 'ID token expired')
  if (Number.isFinite(claims.nbf) && claims.nbf * 1000 > now + CLOCK_SKEW_MS) throw fail('INVALID_ID_TOKEN', 'ID token not yet valid')
  if (nonce !== undefined && claims.nonce !== nonce) throw fail('INVALID_ID_TOKEN', 'ID token nonce mismatch')
  if (typeof claims.sub !== 'string' || !claims.sub) throw fail('INVALID_ID_TOKEN', 'ID token has no subject')
  return claims
}

// Only presentation fields are kept; nothing else from the token is exposed.
export const profileFromClaims = claims => {
  const profile = { sub: claims.sub.slice(0, 256) }
  const nickname = text(claims.displayName) || text(claims.name) || text(claims.preferred_username)
  if (nickname) profile.nickname = nickname
  if (text(claims.email)) profile.email = text(claims.email)
  return profile
}

/**
 * @param {object} options
 * @param {(callback: object) => void} [options.onHandoff] - when given, the
 *   browser's callback request is held open and its owner receives it after a
 *   successful exchange, so the same tab can be redirected to the next step.
 */
export async function authorizeIdentity({ issuer, clientId, fetcher = accountFetch, signal, notify, onHandoff, onIdToken }) {
  let stage = 'discovery', callback, handedOff = false
  try {
    const metadata = await discoverOidc(issuer, fetcher, signal)
    stage = 'callback'
    callback = await loopback(signal, { hold: Boolean(onHandoff) })
    const verifier = random()
    const nonce = random()
    const url = new URL(metadata.authorization_endpoint)
    url.search = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: callback.redirectUri, scope: 'openid profile email', state: callback.state, nonce, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' }).toString()
    notify({ message: 'Sign in with your account in the browser.', url: url.href })
    const code = await callback.code
    abortCheck(signal)
    stage = 'exchange'
    // Public client: no client_secret and no Authorization header.
    const reply = await jsonRequest(fetcher, metadata.token_endpoint, form({ grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: callback.redirectUri, code_verifier: verifier }), signal)
    const claims = await verifyIdToken(reply?.id_token, { issuer, clientId, nonce, jwksUri: metadata.jwks_uri, fetcher, signal })
    abortCheck(signal)
    const grant = { ...tokenPayload(reply, { issuer, clientId, metadata }), profile: profileFromClaims(claims) }
    // The raw ID token is handed out (ai2e token exchange) but never stored with the grant.
    onIdToken?.(reply.id_token)
    if (onHandoff) { handedOff = true; onHandoff(callback) }
    return grant
  } catch (error) {
    if (error instanceof AccountError) { error.stage ||= stage; throw error }
    throw new AccountError(stage === 'exchange' ? 'TOKEN_EXCHANGE_FAILED' : 'ACCOUNT_ERROR', 'Identity sign-in failed', { stage })
  } finally { if (callback && !handedOff) await callback.close() }
}

export async function refreshIdentity(grant, fetcher = accountFetch, signal, onIdToken) {
  if (!grant.refreshToken) throw fail('LOGIN_REQUIRED', 'Please sign in again')
  const reply = await jsonRequest(fetcher, grant.metadata.token_endpoint, form({ grant_type: 'refresh_token', client_id: grant.clientId, refresh_token: grant.refreshToken }), signal)
  const next = tokenPayload(reply, grant)
  if (reply?.id_token) {
    // A refreshed ID token carries no nonce; its subject must not change.
    const claims = await verifyIdToken(reply.id_token, { issuer: grant.issuer, clientId: grant.clientId, jwksUri: grant.metadata.jwks_uri, fetcher, signal })
    if (claims.sub !== grant.profile?.sub) throw fail('INVALID_ID_TOKEN', 'ID token subject changed')
    next.profile = profileFromClaims(claims)
    onIdToken?.(reply.id_token)
  }
  return next
}

export async function revokeIdentity(grant, fetcher = accountFetch) {
  if (!grant.metadata?.revocation_endpoint) return
  const response = await fetcher(grant.metadata.revocation_endpoint, { ...form({ client_id: grant.clientId, token: grant.refreshToken || grant.accessToken, token_type_hint: grant.refreshToken ? 'refresh_token' : 'access_token' }), redirect: 'error', signal: AbortSignal.timeout(10000) })
  if (!response.ok) throw fail('REVOCATION_FAILED', 'Signed out locally; server revocation could not be confirmed')
}

export class IdentityController {
  constructor({ credentials, authorization, issuer, clientId, fetcher = accountFetch, timeoutMs = 180000, openUrl }) {
    this.credentials = credentials
    this.authorization = authorization
    this.issuer = issuer ? normalizeBase(issuer) : undefined
    this.clientId = typeof clientId === 'string' && clientId.trim() ? clientId.trim() : undefined
    this.fetcher = fetcher
    this.timeoutMs = timeoutMs
    this.openUrl = openUrl
    this.generation = 0
    this.inFlight = false
    this.lifecycle = new AbortController()
  }
  get configured() { return Boolean(this.issuer && this.clientId) }
  flow() {
    return { key: IDENTITY_KEY, label: 'AI4A account', methods: [{ id: 'browser', label: 'Sign in with browser' }], run: session => {
      const running = this.run(session)
      this.running = running
      running.finally(() => { if (this.running === running) this.running = undefined }).catch(() => {})
      return running
    } }
  }
  async run(session) {
    if (!this.configured) throw new AccountError('IDENTITY_NOT_CONFIGURED', 'Identity provider is not configured')
    if (this.active) throw new AccountError('ALREADY_IN_FLIGHT', 'Authorization is already running')
    const generation = ++this.generation
    const controller = new AbortController()
    const signal = AbortSignal.any([session.signal, controller.signal, this.lifecycle.signal])
    this.active = controller
    this.inFlight = true
    this.error = undefined
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    let held
    try {
      let idToken
      const grant = await authorizeIdentity({ issuer: this.issuer, clientId: this.clientId, fetcher: this.fetcher, signal, onIdToken: token => { idToken = token }, notify: notice => { this.authorizationUrl = notice.url; session.notify(notice); this.openUrl?.(notice.url) }, ...(this.onHandoff ? { onHandoff: callback => { held = callback } } : {}) })
      if (generation !== this.generation || signal.aborted) throw new AccountError('CANCELLED', 'Authorization cancelled')
      await persistGrant(() => session.commit({ kind: 'grant', payload: grant }))
      if (generation !== this.generation) throw new AccountError('CANCELLED', 'Authorization cancelled')
      this.rememberIdToken(idToken)
      if (generation === this.generation && held) { const callback = held; held = undefined; this.onHandoff(callback) }
    } catch (error) {
      if (generation === this.generation && !session.signal.aborted) this.error = error?.code === 'STORAGE' ? publicError(error) : signal.aborted ? { code: 'TIMEOUT', message: 'Authorization timed out. Please try again.' } : publicError(error)
      throw error
    } finally {
      if (held) await held.close()
      clearTimeout(timer)
      if (this.active === controller) { this.active = undefined; this.inFlight = false; this.authorizationUrl = undefined }
    }
  }
  /** Keep the newest ID token in memory only, for ai2e's token exchange. */
  rememberIdToken(token) { if (typeof token === 'string' && token) this.idToken = { value: token, at: Date.now() } }
  /**
   * An ID token young enough for ai2e's token exchange (ai2e takes at most 15 minutes): the one of the last sign-in
   * or refresh, else a forced refresh when the provider returns a new ID token with it. Undefined when none.
   */
  async freshIdToken() {
    const young = () => this.idToken && Date.now() - this.idToken.at < ID_TOKEN_FRESH_MS ? this.idToken.value : undefined
    if (young()) return young()
    if (!(await this.grant())) return undefined
    try { await this.validGrant(true) } catch { return undefined }
    return young()
  }
  matches(payload) { return payload?.issuer === this.issuer && payload?.clientId === this.clientId }
  async grant() {
    if (!this.configured) return undefined
    const record = await this.credentials.readRecord(IDENTITY_KEY)
    return record?.kind === 'grant' && this.matches(record.payload) && !record.payload.invalidated ? record.payload : undefined
  }
  async status() {
    const grant = await this.grant()
    return {
      connected: Boolean(grant), inFlight: this.inFlight || Boolean(this.pending),
      ...(this.authorizationUrl ? { authorizationUrl: this.authorizationUrl } : {}),
      ...(this.error ? { error: this.error } : {}),
      ...(grant?.profile ? { profile: grant.profile } : {}),
    }
  }
  async login() {
    if (!this.configured) { this.error = { code: 'IDENTITY_NOT_CONFIGURED', message: 'Identity provider is not configured' }; return this.status() }
    if (!this.pending && !this.inFlight) {
      this.error = undefined
      this.pending = this.authorization.begin({ key: IDENTITY_KEY, method: 'browser', interaction: { notify() {}, prompt: async () => { throw new AccountError('UNSUPPORTED_PROMPT', 'Use the browser to sign in') } } })
        .then(outcome => { if (outcome?.status === 'authorized') this.onAuthorized?.() })
        .catch(error => { if (error?.code !== 'CANCELLED') this.error ||= publicError(error) })
        .finally(() => { this.pending = undefined })
    }
    return this.status()
  }
  async cancel() {
    this.generation++
    this.authorization.cancel(IDENTITY_KEY)
    this.active?.abort()
    if (this.pending) await this.pending
    this.error = undefined
    return this.status()
  }
  /** A currently valid grant, refreshed under the credential lock when near expiry. */
  async validGrant(force = false) {
    if (this.refreshing) return this.refreshing
    this.refreshing = this.refreshInner(force).finally(() => { this.refreshing = undefined })
    return this.refreshing
  }
  async refreshInner(force) {
    const generation = this.generation
    const record = await this.credentials.modifyRecord(IDENTITY_KEY, async current => {
      const grant = current?.kind === 'grant' && this.matches(current.payload) ? current.payload : undefined
      if (!grant || grant.invalidated) throw new AccountError('LOGIN_REQUIRED', 'Please sign in')
      if (!force && grant.expiresAt > Date.now() + 30000) return undefined
      let replacement
      let idToken
      try { replacement = await refreshIdentity(grant, this.fetcher, this.lifecycle.signal, token => { idToken = token }) }
      catch (error) {
        if (generation === this.generation && ['LOGIN_REQUIRED', 'UNAUTHORIZED', 'INVALID_ID_TOKEN'].includes(error?.code)) {
          // Scrub rejected tokens atomically; keep only a non-secret tombstone.
          return { kind: 'grant', payload: { issuer: this.issuer, clientId: this.clientId, invalidated: true } }
        }
        throw error
      }
      if (generation !== this.generation) { try { await revokeIdentity(replacement, this.fetcher) } catch {} return undefined }
      this.rememberIdToken(idToken)
      return { kind: 'grant', payload: replacement }
    })
    if (generation !== this.generation) throw new AccountError('CANCELLED', 'Account operation cancelled')
    if (record?.payload?.invalidated) throw new AccountError('LOGIN_REQUIRED', 'Sign-in expired or was revoked. Please sign in again.')
    return record?.payload
  }
  async logout() {
    await this.cancel()
    this.idToken = undefined
    const grant = await this.grant()
    await this.credentials.deleteRecord(IDENTITY_KEY)
    this.error = undefined
    if (grant) { try { await revokeIdentity(grant, this.fetcher) } catch { this.error = { code: 'REVOCATION_FAILED', message: 'Signed out locally; server revocation could not be confirmed' } } }
    return this.status()
  }
  async dispose() {
    this.generation++
    this.lifecycle.abort()
    this.active?.abort()
    this.authorization.cancel(IDENTITY_KEY)
    await Promise.allSettled([this.running, this.pending, this.refreshing].filter(Boolean))
  }
}
