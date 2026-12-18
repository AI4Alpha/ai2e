import { createServer } from 'node:http'
// Do not use globalThis.fetch: model plugins can add provider API keys by origin.
// Undici's module fetch still honors the shared dispatcher (including DSH proxy).
// The component ships no dependencies, so undici comes from the DSH runtime.
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { requireFromRuntime } from './runtime.js'
const { fetch: undiciFetch, Agent } = requireFromRuntime('undici')

export const isLoopbackHost = hostname => ['localhost', '127.0.0.1', '[::1]', '::1'].includes(String(hostname).toLowerCase())
const isLoopbackUrl = value => { try { return isLoopbackHost(new URL(value).hostname) } catch { return false } }
// Local test servers must not be sent through a proxy configured for the internet.
const direct = new Agent()
export const accountFetch = (url, init = {}) => undiciFetch(url, isLoopbackUrl(url) ? { ...init, dispatcher: direct } : init)

export class AccountError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.code = code
    if (['discovery', 'callback', 'registration', 'exchange', 'commit', 'profile'].includes(details.stage)) this.stage = details.stage
    if (Number.isInteger(details.httpStatus) && details.httpStatus >= 100 && details.httpStatus <= 599) this.httpStatus = details.httpStatus
  }
}
export const fail = (code, message) => new AccountError(code, message)
export const random = () => randomBytes(32).toString('base64url')
export const abortCheck = signal => { if (signal?.aborted) throw fail('CANCELLED', 'Authorization cancelled') }
// HTTPS origin; plain HTTP is accepted only for localhost/loopback development.
export function normalizeBase(value = 'https://ai2e.ai4a.dev') {
  let u
  try { u = new URL(value) } catch { throw fail('INVALID_URL', 'Account server must be an HTTPS origin') }
  const httpAllowed = u.protocol === 'http:' && isLoopbackHost(u.hostname)
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '') || (u.protocol !== 'https:' && !httpAllowed)) throw fail('INVALID_URL', 'Account server must be an HTTPS origin')
  return u.origin
}
export function endpoint(value, base, allowHttp = false, crossOrigin = false) {
  const u = new URL(value)
  if (u.username || u.password || u.hash || (!allowHttp && u.protocol !== 'https:') || (!crossOrigin && u.origin !== base)) throw fail('INVALID_METADATA', 'Untrusted OAuth endpoint')
  return u.href
}
export async function jsonRequest(fetcher, url, init, signal) {
  abortCheck(signal)
  let response
  try { response = await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(20000)]) }) }
  catch { abortCheck(signal); throw fail('NETWORK', 'Account server could not be reached') }
  if (response.status === 503) throw fail('MCP_DISABLED', 'MCP is unavailable (HTTP 503). The server administrator must enable MCP_PUBLIC_URL.')
  if (!response.ok) {
    let oauthCode, knownClientReason
    try {
      const body = await response.json(); oauthCode = body?.error
      // Exact upstream literals only: never reflect arbitrary descriptions.
      if (oauthCode === 'invalid_client') {
        if (body.error_description === 'Unknown client') knownClientReason = 'INVALID_CLIENT_UNKNOWN'
        if (body.error_description === 'Only public clients using token_endpoint_auth_method=none are supported') knownClientReason = 'INVALID_CLIENT_AUTH'
      }
    } catch {}
    const known = { invalid_grant: 'LOGIN_REQUIRED', invalid_client: 'INVALID_CLIENT', invalid_request: 'INVALID_REQUEST', invalid_scope: 'INVALID_SCOPE', invalid_target: 'INVALID_TARGET', unsupported_grant_type: 'UNSUPPORTED_GRANT_TYPE' }
    const code = knownClientReason || (Object.hasOwn(known, oauthCode) ? known[oauthCode] : response.status === 401 ? 'UNAUTHORIZED' : 'SERVER_ERROR')
    throw new AccountError(code, `Account request failed (HTTP ${response.status})`, { httpStatus: response.status })
  }
  const text = await response.text()
  if (text.length > 1024 * 1024) throw fail('INVALID_RESPONSE', 'Account response is too large')
  try { return JSON.parse(text) } catch { throw fail('INVALID_RESPONSE', 'Account server returned invalid JSON') }
}
export async function discover(base, fetcher = accountFetch, signal, allowHttp = false) {
  const metadata = await jsonRequest(fetcher, `${base}/.well-known/oauth-authorization-server`, {}, signal)
  if (metadata.issuer !== base || !metadata.code_challenge_methods_supported?.includes('S256')) throw fail('INVALID_METADATA', 'Account server must support PKCE S256 with the expected issuer')
  const result = {}
  for (const name of ['authorization_endpoint', 'token_endpoint', 'registration_endpoint']) result[name] = endpoint(metadata[name], base, allowHttp, name === 'authorization_endpoint')
  if (metadata.revocation_endpoint) result.revocation_endpoint = endpoint(metadata.revocation_endpoint, base, allowHttp)
  // ai2e lists RFC 8693 token exchange only when it trusts some sign-in client's ID tokens.
  if (Array.isArray(metadata.grant_types_supported) && metadata.grant_types_supported.includes(TOKEN_EXCHANGE)) result.tokenExchange = true
  return result
}
const RECEIVED_PAGE = 'Authorization code received. DeepSeek Harness is still exchanging the token and saving credentials. Return to the account menu to check the final result.\n\n已收到授权码，尚不代表登录完成。请返回 DeepSeek Harness 账号菜单查看令牌交换和保存结果。'
const receivedPage = res => res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(RECEIVED_PAGE)
const isBrowserUrl = value => { try { const u = new URL(value); return (u.protocol === 'https:' || (u.protocol === 'http:' && isLoopbackHost(u.hostname))) && !u.username && !u.password } catch { return false } }
/**
 * Loopback redirect target. With `hold`, the successful callback response is
 * kept open so the same browser tab can later be sent on to the next
 * authorization page (`handoff(url)`), instead of leaving a page behind and
 * opening another tab. `close()` always answers a held request first.
 */
export async function loopback(signal, { hold = false } = {}) {
  abortCheck(signal)
  const state = random()
  let settle, reject, held
  const code = new Promise((resolve, no) => { settle = resolve; reject = no })
  // Install the rejection handler before discovery/browser notification can fail.
  code.catch(() => {})
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Security-Policy', "default-src 'none'")
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname !== '/callback' || req.method !== 'GET') { res.writeHead(404).end(); return }
    const received = url.searchParams.get('state') || ''
    if (url.searchParams.getAll('state').length !== 1 || Buffer.byteLength(received) !== Buffer.byteLength(state) || !timingSafeEqual(Buffer.from(received), Buffer.from(state))) { res.writeHead(400).end('Invalid state'); return }
    if (url.searchParams.has('error')) { res.writeHead(400).end('Authorization declined'); reject(fail('DENIED', 'Authorization declined')); return }
    const value = url.searchParams.get('code')
    if (!value || url.searchParams.getAll('code').length !== 1) { res.writeHead(400).end('Missing code'); return }
    if (hold && !held) { held = res; res.on('close', () => { if (held === res) held = undefined }) }
    else receivedPage(res)
    settle(value)
  })
  await new Promise((resolve, no) => { server.once('error', no); server.listen(0, '127.0.0.1', resolve) })
  const onAbort = () => reject(fail('CANCELLED', 'Authorization cancelled'))
  signal.addEventListener('abort', onAbort, { once: true })
  if (signal.aborted) onAbort()
  /** Answer a held callback: redirect to `url` when it is a browser URL, else show the received page. */
  const handoff = url => {
    const res = held
    held = undefined
    if (!res || res.writableEnded) return Promise.resolve(false)
    const finished = new Promise(resolve => { res.once('finish', resolve); res.once('close', resolve); setTimeout(resolve, 2000).unref?.() })
    if (isBrowserUrl(url)) res.writeHead(302, { Location: url }).end()
    else receivedPage(res)
    return finished.then(() => true)
  }
  return {
    state, code, redirectUri: `http://127.0.0.1:${server.address().port}/callback`,
    get holding() { return Boolean(held) },
    handoff,
    close: async () => { signal.removeEventListener('abort', onAbort); await handoff(undefined); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) },
  }
}
export function tokenPayload(reply, prior = {}) {
  if (typeof reply?.access_token !== 'string' || !reply.access_token || typeof reply.token_type !== 'string' || reply.token_type.toLowerCase() !== 'bearer' || !Number.isFinite(reply.expires_in) || reply.expires_in <= 0 || (reply.refresh_token !== undefined && (typeof reply.refresh_token !== 'string' || !reply.refresh_token))) throw fail('INVALID_TOKEN', 'Invalid OAuth token response')
  const refreshToken = reply.refresh_token || prior.refreshToken
  // credentials-local rejects undefined anywhere in a grant payload.
  return { ...prior, accessToken: reply.access_token, ...(refreshToken ? { refreshToken } : {}), expiresAt: Date.now() + reply.expires_in * 1000 }
}
export const TOKEN_EXCHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange'
export const ID_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:id_token'
export const form = body => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) })
export async function authorize({ base, fetcher = accountFetch, signal, notify, allowHttp = false }) {
  let stage = 'discovery', callback
  try {
    const metadata = await discover(base, fetcher, signal, allowHttp)
    stage = 'callback'
    callback = await loopback(signal)
    stage = 'registration'
    const client = await jsonRequest(fetcher, metadata.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'DeepSeek Harness Account', token_endpoint_auth_method: 'none', redirect_uris: [callback.redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }) }, signal)
    if (typeof client.client_id !== 'string' || !client.client_id) throw fail('INVALID_CLIENT', 'Invalid OAuth client registration')
    const verifier = random()
    const url = new URL(metadata.authorization_endpoint)
    url.search = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: callback.redirectUri, scope: 'mcp', resource: `${base}/api/v1/mcp`, state: callback.state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' }).toString()
    notify({ message: 'Open the account authorization page. Select user access and change Permissions from Read-only to Read-write so model routes can be added.', url: url.href })
    stage = 'callback'
    const code = await callback.code
    abortCheck(signal)
    stage = 'exchange'
    const token = await jsonRequest(fetcher, metadata.token_endpoint, form({ grant_type: 'authorization_code', client_id: client.client_id, code, redirect_uri: callback.redirectUri, code_verifier: verifier, resource: `${base}/api/v1/mcp` }), signal)
    abortCheck(signal)
    return tokenPayload(token, { base, clientId: client.client_id, metadata })
  } catch (error) {
    if (error instanceof AccountError) { error.stage ||= stage; throw error }
    throw new AccountError(stage === 'exchange' ? 'TOKEN_EXCHANGE_FAILED' : 'ACCOUNT_ERROR', 'Account authorization failed', { stage })
  } finally { if (callback) await callback.close() }
}
/**
 * Exchange the ID token of a fresh AI4A sign-in (Casdoor) for a read-write ai2e MCP grant (RFC 8693), without the
 * consent page. The server must trust the sign-in client (`mcp.trusted_oidc_audiences`) and accepts ID tokens at most
 * 15 minutes old. A registered public client is still needed: grants and refresh tokens are bound to it.
 * Throws UNSUPPORTED_GRANT_TYPE when the server does not offer the exchange.
 */
export async function exchangeIdToken({ base, idToken, fetcher = accountFetch, signal, allowHttp = false }) {
  let stage = 'discovery'
  try {
    if (typeof idToken !== 'string' || !idToken) throw fail('LOGIN_REQUIRED', 'No fresh sign-in to exchange')
    const metadata = await discover(base, fetcher, signal, allowHttp)
    if (!metadata.tokenExchange) throw fail('UNSUPPORTED_GRANT_TYPE', 'The account server does not offer token exchange')
    stage = 'registration'
    // Never used for a redirect: the exchange has no browser step, but registration needs one loopback URI.
    const client = await jsonRequest(fetcher, metadata.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'DeepSeek Harness Account', token_endpoint_auth_method: 'none', redirect_uris: ['http://127.0.0.1/callback'], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }) }, signal)
    if (typeof client.client_id !== 'string' || !client.client_id) throw fail('INVALID_CLIENT', 'Invalid OAuth client registration')
    stage = 'exchange'
    const resource = `${base}/api/v1/mcp`
    const token = await jsonRequest(fetcher, metadata.token_endpoint, form({ grant_type: TOKEN_EXCHANGE, client_id: client.client_id, subject_token: idToken, subject_token_type: ID_TOKEN_TYPE, scope: 'mcp', resource }), signal)
    abortCheck(signal)
    return tokenPayload(token, { base, clientId: client.client_id, metadata })
  } catch (error) {
    if (error instanceof AccountError) { error.stage ||= stage; throw error }
    throw new AccountError(stage === 'exchange' ? 'TOKEN_EXCHANGE_FAILED' : 'ACCOUNT_ERROR', 'Account authorization failed', { stage })
  }
}
export async function refreshGrant(grant, fetcher = accountFetch, signal) {
  if (!grant.refreshToken) throw fail('LOGIN_REQUIRED', 'Please sign in again')
  return tokenPayload(await jsonRequest(fetcher, grant.metadata.token_endpoint, form({ grant_type: 'refresh_token', client_id: grant.clientId, refresh_token: grant.refreshToken, resource: `${grant.base}/api/v1/mcp` }), signal), grant)
}
export async function revokeGrant(grant, fetcher = accountFetch) {
  if (!grant.metadata?.revocation_endpoint) return
  // Revocation invalidates the grant, so either token suffices; prefer refresh token.
  const response = await fetcher(grant.metadata.revocation_endpoint, { ...form({ client_id: grant.clientId, token: grant.refreshToken || grant.accessToken, token_type_hint: grant.refreshToken ? 'refresh_token' : 'access_token' }), redirect: 'error', signal: AbortSignal.timeout(10000) })
  if (!response.ok) throw fail('REVOCATION_FAILED', 'Signed out locally; server revocation could not be confirmed')
}
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
// ai2e management MCP text wraps the REST envelope as
// {http_status: 200, result: {code: 0, message: 'success', data: …}}.
// Only unwrap known layers; never recursively search arbitrary user data.
export function unwrapToolResult(result, what = 'Account request') {
  if (result?.isError) {
    // ai2e flags non-2xx replies as errors and still reports the status (a deleted key reads 404).
    const status = result?.structuredContent?.http_status
    throw new AccountError('MCP_FAILED', `${what} failed`, { httpStatus: Number.isInteger(status) ? status : undefined })
  }
  let value = result?.structuredContent
  if (value === undefined) {
    const text = result?.content?.find(item => item.type === 'text')?.text
    try { value = JSON.parse(text) } catch { throw fail('INVALID_RESPONSE', `Invalid response for ${what}`) }
  }
  if (isObject(value) && Object.hasOwn(value, 'http_status')) {
    if (!Number.isInteger(value.http_status) || value.http_status < 200 || value.http_status >= 300) throw new AccountError('MCP_FAILED', `${what} failed`, { httpStatus: Number.isInteger(value.http_status) ? value.http_status : undefined })
    value = value.result
  }
  if (isObject(value) && Object.hasOwn(value, 'code') && value.code !== 0) throw fail('MCP_FAILED', `${what} failed`)
  if (isObject(value) && Object.hasOwn(value, 'data')) value = value.data
  return value
}
// ai2e serves MCP statelessly (Streamable HTTP, no session state between requests), so the initialize handshake adds
// two round trips to every session without changing any reply. Per transport and server, the first session probes with
// `tools/list` (read-only) sent without a handshake: a reply marks the server stateless and later sessions skip the
// handshake; a refusal marks it stateful and the usual handshake runs. Tool lists are kept briefly per access token, so
// the write-permission checks reuse them. The caches hold no secret beyond the token already held in memory as a map key.
const MCP_PROTOCOL = '2025-03-26'
const TOOLS_TTL_MS = 5 * 60 * 1000
const TOOLS_MAX = 8
const transports = new WeakMap()
function transportState(fetcher) {
  let state = transports.get(fetcher)
  if (!state) transports.set(fetcher, state = { stateless: new Map(), tools: new Map() })
  return state
}
/** Forget what was learned about MCP servers (tests). */
export function resetMcpCache(fetcher = accountFetch) { transports.delete(fetcher) }

/** One MCP session against ai2e: initialize once (unless the server is known stateless), then list or call tools. */
export async function mcpClient(grant, fetcher = accountFetch, signal) {
  const url = `${grant.base}/api/v1/mcp`
  const state = transportState(fetcher)
  let sessionId, nextId = 1, handshake = state.stateless.get(grant.base) !== true
  const call = async (method, params, id) => {
    const headers = { Authorization: `Bearer ${grant.accessToken}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
    if (sessionId) headers['Mcp-Session-Id'] = sessionId
    if (method !== 'initialize') headers['MCP-Protocol-Version'] = MCP_PROTOCOL
    const response = await fetcher(url, { method: 'POST', headers, redirect: 'error', signal: AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(20000)]), body: JSON.stringify({ jsonrpc: '2.0', ...(id ? { id } : {}), method, params }) })
    if (response.status === 503) throw fail('MCP_DISABLED', 'MCP is unavailable (HTTP 503). The server administrator must enable MCP_PUBLIC_URL.')
    if (!response.ok) {
      // A server that stopped being stateless refuses requests without a session: probe it again next time.
      if (!handshake && (response.status === 400 || response.status === 404)) state.stateless.delete(grant.base)
      throw new AccountError(response.status === 401 ? 'UNAUTHORIZED' : 'MCP_FAILED', `MCP request failed (HTTP ${response.status})`, { httpStatus: response.status })
    }
    sessionId = response.headers.get('Mcp-Session-Id') || sessionId
    if (!id || response.status === 202) return
    const text = await response.text()
    if (text.length > 1024 * 1024) throw fail('INVALID_RESPONSE', 'MCP response is too large')
    let message
    try {
      if (response.headers.get('content-type')?.includes('text/event-stream')) {
        message = text.split(/\r?\n\r?\n/).flatMap(event => { const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n'); try { return [JSON.parse(data)] } catch { return [] } }).find(entry => entry.id === id)
      } else message = JSON.parse(text)
    } catch { throw fail('INVALID_RESPONSE', 'Invalid MCP response') }
    if (!message || message.id !== id || message.error) throw fail('MCP_FAILED', 'MCP operation failed')
    return message.result
  }
  const remember = (names, schemas) => {
    state.tools.delete(grant.accessToken)
    state.tools.set(grant.accessToken, { at: Date.now(), names, schemas })
    for (const key of state.tools.keys()) { if (state.tools.size <= TOOLS_MAX) break; state.tools.delete(key) }
    return names
  }
  // The probe needs a real tool list to call a server stateless; after a handshake a missing list reads as no tools.
  const listTools = async (probe = false) => {
    const result = await call('tools/list', {}, nextId++)
    if (probe && !Array.isArray(result?.tools)) throw fail('INVALID_RESPONSE', 'Invalid MCP tool list')
    const descriptors = (Array.isArray(result?.tools) ? result.tools : []).filter(tool => typeof tool?.name === 'string')
    // Keep schemas Host-only; never retain descriptions, examples or tool responses.
    const schemas = new Map(descriptors.filter(tool => isObject(tool.inputSchema)).map(tool => [tool.name, structuredClone(tool.inputSchema)]))
    return remember(new Set(descriptors.map(tool => tool.name)), schemas)
  }
  if (handshake && !state.stateless.has(grant.base)) {
    // Unknown server: probe without a handshake. Authorization and availability failures are real answers.
    handshake = false
    try { await listTools(true); state.stateless.set(grant.base, true) }
    catch (error) {
      if (!['MCP_FAILED', 'INVALID_RESPONSE'].includes(error?.code) || error?.httpStatus === 401 || signal?.aborted) throw error
      handshake = true
      state.stateless.set(grant.base, false)
    }
  }
  if (handshake) {
    sessionId = undefined
    const init = await call('initialize', { protocolVersion: MCP_PROTOCOL, capabilities: {}, clientInfo: { name: '@dsh-local/account', version: '0.0.3' } }, nextId++)
    if (!init?.protocolVersion) throw fail('INVALID_RESPONSE', 'Invalid MCP initialization')
    await call('notifications/initialized', {}, undefined)
  }
  return {
    /** Names of the tools this grant may call (read-only grants omit write tools). */
    async toolNames() {
      const cached = state.tools.get(grant.accessToken)
      if (cached && Date.now() - cached.at < TOOLS_TTL_MS) return cached.names
      return listTools()
    },
    /** Missing schema means unknown capability, not unsupported. Host-only. */
    async toolSchema(name) {
      const cached = state.tools.get(grant.accessToken)
      if (!cached || Date.now() - cached.at >= TOOLS_TTL_MS) await listTools()
      const schema = state.tools.get(grant.accessToken)?.schemas?.get(name)
      return schema ? structuredClone(schema) : undefined
    },
    async tool(name, args = {}, what) {
      return unwrapToolResult(await call('tools/call', { name, arguments: args }, nextId++), what || name)
    },
  }
}
export async function readProfile(grant, fetcher = accountFetch, signal) {
  const mcp = await mcpClient(grant, fetcher, signal)
  const profile = await mcp.tool('user_get_profile', {}, 'Account profile request')
  if (!isObject(profile)) throw fail('INVALID_RESPONSE', 'Invalid account profile')
  // Only account presentation fields cross into the Client or session log.
  const safe = {}
  for (const name of ['nickname', 'email', 'balance', 'username']) {
    const value = profile[name]
    if (typeof value === 'string' && value.trim()) safe[name] = value.slice(0, 256)
    else if (name === 'balance' && typeof value === 'number' && Number.isFinite(value)) safe[name] = value
  }
  if (!Object.keys(safe).length) throw fail('INVALID_RESPONSE', 'Account profile contains no supported fields')
  return safe
}
