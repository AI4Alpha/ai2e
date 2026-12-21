// Create ai2e API keys for the groups a user picks and declare each one as
// a DeepSeek Harness model route. The key itself only ever lives in the
// harness credential store; the route in the `llm-pi-ai` settings section
// references it by name (`apiKeyEnv`), so cordis.patch.yml never holds it.
// Keys follow the ai2e site: deleting a key here deletes it on ai2e, and a key
// deleted on ai2e takes its route with it (`sync`). Signing out keeps both.
import { randomUUID } from 'node:crypto'
import { AccountError, accountFetch, fail, mcpClient } from './oauth.js'
import { enrichModels, fetchCodexWindows, loadCodexWindows, replaceLegacyWindows } from './model-catalog.js'

export const SETTINGS_NS = 'llm-pi-ai'
const MAX_GROUPS = 10
const MAX_MODELS = 500
// The wire protocols a DSH model route may speak (pi-ai `api`), with the API root under the ai2e origin.
// sub2api gateway.go /v1/messages dispatches by group platform (Antigravity included: Gateway.Messages ->
// AntigravityGateway.Forward), so Messages always uses the origin. Gemini on Antigravity has its own prefix.
export const PROTOCOLS = {
  'anthropic-messages': { path: '' },
  'openai-responses': { path: '/v1' },
  'openai-completions': { path: '/v1' },
  'google-generative-ai': { path: '/v1beta', antigravity: '/antigravity/v1beta' },
}
// ai2e platforms whose text endpoints are served by its OpenAI-compatible gateway.
const OPENAI_GATEWAY = new Set(['openai', 'grok', 'kimi', 'zhipu', 'deepseek', 'minimax', 'opencode_go', 'command_code', 'cline', 'ollama_cloud'])
/**
 * The protocols an ai2e group accepts, most native first (the first is the default for keys whose protocol was not
 * chosen). Mirrors the clients the ai2e "use key" dialog offers per group: Claude Code (Anthropic Messages), Codex
 * (Responses), Gemini CLI (Gemini), and Chat Completions on the OpenAI-compatible gateway. An OpenAI group accepts
 * Anthropic Messages only when its administrator allows Messages dispatch; a Claude Code only group only Anthropic
 * Messages; TypeSafe only its own System One endpoint, which no route can speak; a platform ai2e does not register
 * (sub2api domain/platforms.go) none.
 */
export function groupProtocols(platform, { messagesDispatch = false, claudeCodeOnly = false } = {}) {
  if (!platform || platform === 'typesafe') return []
  if (claudeCodeOnly && (platform === 'anthropic' || platform === 'antigravity')) return ['anthropic-messages']
  switch (platform) {
    case 'anthropic': return ['anthropic-messages', 'openai-responses']
    case 'openai': return ['openai-completions', 'openai-responses', ...(messagesDispatch ? ['anthropic-messages'] : [])]
    case 'gemini': return ['google-generative-ai', 'openai-responses']
    case 'antigravity': return ['anthropic-messages', 'google-generative-ai', 'openai-responses']
    case 'composite': return ['anthropic-messages', 'openai-responses', 'openai-completions']
    // Other platforms ai2e registers are served by its OpenAI-compatible gateway; an unknown platform has no route.
    default: return OPENAI_GATEWAY.has(platform) ? ['openai-completions', 'anthropic-messages', 'openai-responses'] : []
  }
}
/** The route baseURL of `protocol` for a group on `platform` under the ai2e origin `base`. */
export function protocolBaseURL(base, platform, protocol) {
  const spec = PROTOCOLS[protocol]
  return base + (platform === 'antigravity' && spec.antigravity !== undefined ? spec.antigravity : spec.path)
}
// A group's first key has the group route; every further key in the group gets its own route named by key id.
export const routeKey = (groupId, keyId) => keyId === undefined ? `account-s2a-${groupId}` : `account-s2a-${groupId}-k${keyId}`
export const credentialName = (groupId, keyId) => keyId === undefined ? `ACCOUNT_S2A_${groupId}_API_KEY` : `ACCOUNT_S2A_${groupId}_K${keyId}_API_KEY`
// Routes added by the earlier standalone package (ai4a-dsh-account) are still
// recognised, so they count as added and follow their key like ours.
const LEGACY_ROUTE = groupId => `ai4a-s2a-${groupId}`
const OWNED_ROUTE = /^(?:account|ai4a)-s2a-([1-9][0-9]*)(?:-k([1-9][0-9]*))?$/
const OWNED_REF = /^(?:ACCOUNT|AI4A)_S2A_[1-9][0-9]*(?:_K[1-9][0-9]*)?_API_KEY$/
const groupOfRoute = key => Number(OWNED_ROUTE.exec(key)[1])
/** The key id a per-key route is named after; undefined for a group route. */
const keyOfRoute = key => { const m = OWNED_ROUTE.exec(key); return m?.[2] ? Number(m[2]) : undefined }
/** The credential names a route may have stored its key under. */
const refsOfRoute = key => keyOfRoute(key) === undefined
  ? [credentialName(groupOfRoute(key)), `AI4A_S2A_${groupOfRoute(key)}_API_KEY`]
  : [credentialName(groupOfRoute(key), keyOfRoute(key))]
/** A key name without the prefix this plugin gives the keys it creates. */
const plainKeyName = name => { const t = text(name, 100); if (!t) return undefined; const prefix = KEY_PREFIXES.find(p => t.startsWith(p)); return (prefix ? t.slice(prefix.length).trim() : t) || undefined }
/**
 * Model routes are listed by display name, so two routes never share one: a name already used by another route gets the
 * key id appended (a key named like its group, or several keys with the same name).
 */
export function uniqueRouteName(name, route, keyId, names) {
  const used = new Set([...names].filter(([key]) => key !== route).map(([, value]) => value))
  if (!used.has(name)) return name
  const withId = keyId === undefined ? name : `${name} #${keyId}`
  if (!used.has(withId)) return withId
  for (let n = 2; ; n++) if (!used.has(`${withId} (${n})`)) return `${withId} (${n})`
}
/** Display-name prefix of the routes this component adds (earlier versions used `AI4A · `). */
export const ROUTE_PREFIX = 'AI2E · '
const LEGACY_ROUTE_PREFIX = 'AI4A · '
// ai2e key names this plugin creates; the older prefix is still recognised on cleanup.
export const KEY_PREFIX = 'DSH · '
const KEY_PREFIXES = [KEY_PREFIX, 'DeepSeek Harness · ']
// Credential record of the ai2e keys this plugin created (`keys`, their ids) and
// of the key each model route uses (`routes`, route -> key id), so a route can
// follow its key when that key is deleted here or on the ai2e site.
export const KEYS_RECORD = 'account/keys'
const text = (value, max) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined
const isGroupId = value => Number.isSafeInteger(value) && value > 0

/**
 * Preserve server categories independently of route support; `protocols` lists the Agent protocols a route for the
 * group may speak (`routeProtocol` is the default), and a group none of them reaches keeps `unsupported-protocol`.
 */
export function publicGroup(raw) {
  if (!raw || typeof raw !== 'object' || !isGroupId(raw.id)) return undefined
  const platform = typeof raw.platform === 'string' ? raw.platform.toLowerCase() : ''
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(platform)) return undefined
  const protocols = groupProtocols(platform, { messagesDispatch: raw.allow_messages_dispatch === true, claudeCodeOnly: raw.claude_code_only === true })
  const rate = Number(raw.rate_multiplier)
  return {
    id: raw.id,
    name: text(raw.name, 100) || `#${raw.id}`,
    platform,
    protocols,
    routeSupported: protocols.length > 0,
    ...(protocols.length ? { routeProtocol: protocols[0] } : { routeReason: 'unsupported-protocol' }),
    subscription: raw.subscription_type === 'subscription',
    ...(Number.isFinite(rate) ? { rateMultiplier: rate } : {}),
  }
}

/** Union personal billing groups with explicitly active, unexpired subscription groups. */
export function eligibleGroups(groups, subscriptions, now = Date.now()) {
  const out = new Map(groups.map(publicGroup).filter(Boolean).map(group => [group.id, group]))
  const rows = Array.isArray(subscriptions) ? subscriptions : subscriptions?.items
  const complete = Array.isArray(rows) && (subscriptions?.total === undefined || subscriptions.total <= rows.length)
  if (complete) for (const sub of rows) {
    const expiry = Date.parse(sub?.expires_at)
    const starts = sub?.starts_at === undefined ? -Infinity : Date.parse(sub.starts_at)
    if (sub?.status !== 'active' || !Number.isFinite(expiry) || expiry <= now || !(starts <= now)) continue
    const id = sub.group_id ?? sub.group?.id
    if (!isGroupId(id) || (sub.group?.id !== undefined && sub.group.id !== id)) continue
    const group = publicGroup({ ...sub.group, id, subscription_type: 'subscription' })
    if (group && !out.has(id)) out.set(id, group)
  }
  return [...out.values()]
}

// ai2e API-key gate refusals that mean "this key cannot be used yet", reported as such.
const GATE_REASONS = {
  INSUFFICIENT_BALANCE: 'INSUFFICIENT_BALANCE',
  insufficient_quota: 'INSUFFICIENT_BALANCE',
  SUBSCRIPTION_NOT_FOUND: 'SUBSCRIPTION_REQUIRED',
  SUBSCRIPTION_INVALID: 'SUBSCRIPTION_REQUIRED',
  USAGE_LIMIT_EXCEEDED: 'USAGE_LIMIT_EXCEEDED',
  GROUP_NOT_ALLOWED: 'GROUP_UNAVAILABLE',
}
/** The gate code of a refused ai2e reply (`{ code }` or OpenAI-style `{ error: { code } }`), mapped; undefined otherwise. */
export async function gateReason(response) {
  if (response.status !== 403 && response.status !== 429) return undefined
  try {
    const raw = await response.text()
    if (raw.length > 64 * 1024) return undefined
    const body = JSON.parse(raw)
    const code = typeof body?.code === 'string' ? body.code : body?.error?.code
    return typeof code === 'string' && Object.hasOwn(GATE_REASONS, code) ? GATE_REASONS[code] : undefined
  } catch { return undefined }
}

/** Parse an OpenAI-style `/v1/models` list into unique `{ id, name }` entries. */
export function parseModels(body) {
  const list = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : []
  const seen = new Set(), models = []
  for (const entry of list) {
    const id = text(entry?.id, 200)
    if (!id || seen.has(id)) continue
    seen.add(id)
    const model = { id, name: text(entry.display_name, 200) || text(entry.name, 200) || id }
    // Classification is used during enrichment, never persisted as unsupported settings fields.
    for (const field of ['type', 'purpose', 'output']) if (entry[field] !== undefined) Object.defineProperty(model, field, { value: entry[field], enumerable: false })
    models.push(model)
    if (models.length >= MAX_MODELS) break
  }
  return models
}

/** `{ ids, routes }` of the keys record (see KEYS_RECORD); invalid entries are dropped. */
export function readKeysRecord(record) {
  const payload = record?.kind === 'grant' && record.payload && typeof record.payload === 'object' ? record.payload : {}
  const ids = Array.isArray(payload.keys) ? payload.keys.filter(isGroupId) : []
  const routes = {}
  if (payload.routes && typeof payload.routes === 'object' && !Array.isArray(payload.routes)) {
    for (const [route, id] of Object.entries(payload.routes)) if (OWNED_ROUTE.test(route) && isGroupId(id)) routes[route] = id
  }
  return { ids, routes }
}

export class ModelRoutes {
  /**
   * @param {object} options
   * @param {import('./account.js').AccountController} options.ai2e - holds the ai2e MCP grant.
   * @param {object} options.credentials - harness credential service (`set` / `unset`).
   * @param {() => object | undefined} options.settings - returns the harness settings service when mounted.
   */
  constructor({ ai2e, credentials, settings, fetcher = accountFetch, catalog, codexWindows }) {
    this.ai2e = ai2e
    this.credentials = credentials
    this.getSettings = settings
    this.fetcher = fetcher
    // Optional catalog loader (tests); defaults to the installed pi-ai catalog.
    this.catalog = catalog
    this.adding = undefined
    this.lifecycle = new AbortController()
    // Optional Codex window loader (tests); defaults to the official Codex manifest, cached.
    this.codexWindows = codexWindows ?? (() => loadCodexWindows(() => fetchCodexWindows(this.fetcher, this.lifecycle.signal)))
  }
  /** Run with a live MCP session, refreshing the grant once if the server rejects it. */
  async withMcp(fn) {
    let grant = await this.ai2e.validGrant()
    try { return await fn(await mcpClient(grant, this.fetcher, this.lifecycle.signal)) }
    catch (error) {
      if (error?.code !== 'UNAUTHORIZED') throw error
      grant = await this.ai2e.validGrant(true)
      return fn(await mcpClient(grant, this.fetcher, this.lifecycle.signal))
    }
  }
  /** The `llm-pi-ai` settings view: current routes and the revision a write must quote. */
  view() {
    const settings = this.getSettings()
    if (!settings || typeof settings.describe !== 'function' || typeof settings.mutate !== 'function') throw fail('SETTINGS_UNAVAILABLE', 'Model settings are not available in this profile')
    const view = settings.describe().find(entry => entry?.ns === SETTINGS_NS)
    if (!view) throw fail('LLM_UNAVAILABLE', 'The pi-ai model adapter is not mounted')
    const providers = view.value?.providers && typeof view.value.providers === 'object' ? view.value.providers : {}
    const names = new Map(Object.entries(providers).map(([route, p]) => [route, typeof p?.displayName === 'string' ? p.displayName : '']))
    return { settings, revision: view.revision, routes: new Set(Object.keys(providers)), names }
  }
  async listGroups(mcp) {
    const data = await mcp.tool('user_list_groups', {}, 'Group list request')
    const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : []
    // Personal subscriptions supplement billing groups, never the public plan catalog.
    let subscriptions
    try {
      if ((await mcp.toolNames()).has('user_list_subscriptions')) subscriptions = await mcp.tool('user_list_subscriptions', {}, 'Personal subscriptions')
    } catch {}
    return eligibleGroups(list, subscriptions)
  }
  /** Groups the user may create keys for, and whether the grant allows creating them. */
  async groups() {
    return this.withMcp(async mcp => {
      const [tools, groups] = await Promise.all([mcp.toolNames(), this.listGroups(mcp)])
      let routes = new Set()
      try { routes = this.view().routes } catch {}
      return {
        writable: tools.has('user_create_api_key'),
        groups: groups.map(group => ({ ...group, configured: routes.has(routeKey(group.id)) || routes.has(LEGACY_ROUTE(group.id)) })),
      }
    })
  }
  async discoverModels(baseURL, key) {
    let response
    try {
      response = await this.fetcher(`${baseURL.replace(/\/v1$/, '')}/v1/models`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.any([this.lifecycle.signal, AbortSignal.timeout(20000)]) })
    } catch { throw fail('NETWORK', 'Model list could not be fetched') }
    if (!response.ok) {
      // ai2e's key gate names why the new key cannot be used yet (no balance, no subscription).
      const reason = await gateReason(response)
      throw new AccountError(reason ?? 'MODELS_UNAVAILABLE', 'Model list request failed', { httpStatus: response.status })
    }
    const raw = await response.text()
    if (raw.length > 4 * 1024 * 1024) throw fail('INVALID_RESPONSE', 'Model list is too large')
    let body
    try { body = JSON.parse(raw) } catch { throw fail('INVALID_RESPONSE', 'Model list is not JSON') }
    const models = parseModels(body)
    if (!models.length) throw fail('NO_MODELS', 'The group offers no models')
    return models
  }
  /**
   * Create a personal key independently of model adapters and local settings. Never replay after success.
   * `protocol`, one of the group's `protocols`, is the Agent protocol its model route will speak once synchronized.
   */
  async createKey({ groupId, name, protocol, ...limits }) {
    if (!isGroupId(groupId) || typeof name !== 'string' || !name.trim() || name.trim().length > 100) throw fail('INVALID_REQUEST', 'Invalid key request')
    if (protocol !== undefined && !Object.hasOwn(PROTOCOLS, protocol)) throw fail('INVALID_REQUEST', 'Unsupported protocol')
    const fields = ['quota', 'rate_limit_5h', 'rate_limit_1d', 'rate_limit_7d']
    for (const [field, value] of Object.entries(limits)) if (!fields.includes(field) || typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw fail('INVALID_REQUEST', 'Invalid limit')
    const idempotency = randomUUID()
    return this.withMcp(async mcp => {
      const tools = await mcp.toolNames()
      if (!tools.has('user_create_api_key')) throw fail('WRITE_PERMISSION_REQUIRED', 'Read-write permission required')
      const group = (await this.listGroups(mcp)).find(g => g.id === groupId)
      if (!group) throw fail('INVALID_REQUEST', 'Unavailable personal group')
      // A protocol the group does not accept is refused before anything is created.
      if (protocol !== undefined && !group.protocols.includes(protocol)) throw fail('PROTOCOL_UNAVAILABLE', 'The group does not accept this protocol')
      // Inspect the advertised schema without inferring additional editable fields from tool presence.
      if (typeof mcp.toolSchema === 'function') await mcp.toolSchema('user_create_api_key')
      // Name/group are the established create contract. Limits use the existing verified update contract only.
      const created = await mcp.tool('user_create_api_key', { idempotency_key: idempotency, body: { name: name.trim(), group_id: groupId } }, 'API key creation')
      const result = { ok: true, created: true, id: isGroupId(created?.id) ? created.id : undefined, name: name.trim(), groupId, limits: 'saved' }
      // The route is declared by the following sync, which reads the chosen protocol from here.
      if (result.id && protocol !== undefined) (this.keyProtocols ??= new Map()).set(result.id, protocol)
      if (Object.keys(limits).length) {
        try {
          if (!result.id || !tools.has('user_update_api_key')) throw fail('INVALID_RESPONSE', 'Cannot update created key')
          await mcp.tool('user_update_api_key', { id: result.id, body: limits }, 'API key limits')
        } catch { result.limits = 'failed' }
      }
      // Secret material stays in this Host call. Existing list/import synchronization is a separate flow.
      return result
    })
  }
  /**
   * Create one key per selected group and declare it as a model route speaking `protocol` (each group's default
   * when omitted). A group that does not accept the protocol is reported as PROTOCOL_UNAVAILABLE.
   */
  async add(groupIds, protocol) {
    if (!Array.isArray(groupIds) || !groupIds.length || groupIds.length > MAX_GROUPS || !groupIds.every(isGroupId) || new Set(groupIds).size !== groupIds.length) throw fail('INVALID_REQUEST', 'Select between one and ten groups')
    if (protocol !== undefined && !Object.hasOwn(PROTOCOLS, protocol)) throw fail('INVALID_REQUEST', 'Unsupported protocol')
    if (this.adding) throw fail('ALREADY_IN_FLIGHT', 'Model routes are already being added')
    const task = this.addInner(groupIds, protocol)
    this.adding = task
    try { return await task } finally { if (this.adding === task) this.adding = undefined }
  }
  async addInner(groupIds, protocol) {
    // A sync may be declaring routes for keys made on the ai2e site; let it finish first.
    if (this.syncing) await this.syncing.catch(() => {})
    return await this.withMcp(async mcp => {
      if (!(await mcp.toolNames()).has('user_create_api_key')) throw fail('WRITE_PERMISSION_REQUIRED', 'Re-authorize ai2e with read-write permission')
      const available = new Map((await this.listGroups(mcp)).map(group => [group.id, group]))
      const results = []
      for (const groupId of groupIds) {
        const group = available.get(groupId)
        if (!group) { results.push({ groupId, status: 'failed', code: 'GROUP_UNAVAILABLE' }); continue }
        if (!group.protocols.length) { results.push({ groupId, status: 'failed', code: 'UNSUPPORTED_PROTOCOL' }); continue }
        if (protocol !== undefined && !group.protocols.includes(protocol)) { results.push({ groupId, name: group.name, status: 'failed', code: 'PROTOCOL_UNAVAILABLE' }); continue }
        const route = routeKey(groupId), ref = credentialName(groupId)
        const existing = [route, LEGACY_ROUTE(groupId)].find(key => this.view().routes.has(key))
        if (existing) { results.push({ groupId, name: group.name, status: 'exists', route: existing }); continue }
        let created
        try {
          created = await mcp.tool('user_create_api_key', { idempotency_key: randomUUID(), body: { name: `${KEY_PREFIX}${group.name}`.slice(0, 100), group_id: groupId } }, 'API key creation')
          const models = await this.declareRoute(group, created, true, false, protocol)
          results.push({ groupId, name: group.name, status: 'added', route, protocol: protocol ?? group.protocols[0], models: models.length })
        } catch (error) {
          // Roll back: forget the stored key and delete the server-side key we just made.
          try { await this.credentials.unset(ref) } catch {}
          if (isGroupId(created?.id)) {
            try { await mcp.tool('user_delete_api_key', { id: created.id }, 'API key cleanup'); await this.rememberKeys([], [created.id]) } catch {}
          }
          results.push({ groupId, name: group.name, status: 'failed', code: error instanceof AccountError ? error.code : error?.code === 'settings/conflict' ? 'SETTINGS_CONFLICT' : 'ROUTE_FAILED', ...(error?.httpStatus ? { httpStatus: error.httpStatus } : {}) })
        }
      }
      return { results }
    })
  }
  /**
   * Declare the model route of `group` for an ai2e key `{ id, key }` (just created, or revealed for a key made on
   * the ai2e site): discover its models, store the key in the credential store, record the route -> key binding
   * (and, for a key this plugin `created`, its id), then write the route speaking `protocol` (the group's default
   * when omitted). Returns the route's models.
   */
  async declareRoute(group, apiKey, created = false, keyRoute = false, protocol = group.protocols?.[0]) {
    const key = typeof apiKey?.key === 'string' ? apiKey.key.trim() : ''
    if (!key || !/^[\x21-\x7E]+$/.test(key)) throw fail('INVALID_RESPONSE', 'The server did not return a usable API key')
    if (keyRoute && !isGroupId(apiKey?.id)) throw fail('INVALID_RESPONSE', 'The server did not return the API key id')
    const keyId = keyRoute ? apiKey.id : undefined
    const route = routeKey(group.id, keyId), ref = credentialName(group.id, keyId)
    // The key's name is the route's identity in the model list: `AI2E · <key name>`.
    const keyName = plainKeyName(apiKey.name)
    if (!group.protocols?.length) throw fail('UNSUPPORTED_PROTOCOL', 'No route protocol for this group')
    if (!group.protocols.includes(protocol)) throw fail('PROTOCOL_UNAVAILABLE', 'The group does not accept this protocol')
    const baseURL = protocolBaseURL(this.ai2e.base, group.platform, protocol)
    // Reasoning levels, input types and compat come from the installed catalog;
    // OpenAI (Codex) context windows come from the official Codex manifest when reachable.
    // ai2e lists a group's models at `/v1/models` whatever protocol the route speaks.
    const discovered = await this.discoverModels(this.ai2e.base, key)
    const codexWindows = group.platform === 'openai' ? await this.codexWindows() : undefined
    const models = await enrichModels(discovered, group.platform, protocol, this.catalog, codexWindows)
    await this.credentials.set(ref, key)
    // Remember the server-side key and the route it serves before the route exists.
    if (isGroupId(apiKey?.id)) await this.rememberKeys(created ? [apiKey.id] : [], [], { [route]: apiKey.id })
    // Re-read the revision right before writing so concurrent edits are refused, not overwritten.
    const { settings, revision, names } = this.view()
    const displayName = uniqueRouteName(`${ROUTE_PREFIX}${keyName ?? (keyRoute ? `#${apiKey.id}` : group.name)}`, route, keyId, names)
    await settings.mutate(SETTINGS_NS, [{ op: 'set', path: ['providers', route], value: { displayName, api: protocol, baseURL, apiKeyEnv: ref, models } }], revision)
    return models
  }
  /** The keys record: `ids` this plugin created and `routes` (route -> key id). */
  async record() {
    const record = typeof this.credentials.readRecord === 'function' ? await this.credentials.readRecord(KEYS_RECORD) : undefined
    return readKeysRecord(record)
  }
  /** Ids of ai2e keys this plugin created and has not yet deleted. */
  async rememberedKeys() {
    return (await this.record()).ids
  }
  /** Ids of ai2e keys DSH holds: the ones this plugin created and the ones a model route uses. */
  async heldKeys() {
    const { ids, routes } = await this.record()
    return [...new Set([...ids, ...Object.values(routes)])].sort((x, y) => x - y)
  }
  /**
   * Add and remove key ids in the record under the credential lock; `bind` maps routes to key ids, and a route
   * mapped to `null` (or to a removed id) is forgotten.
   */
  async rememberKeys(add, remove, bind = {}) {
    if (typeof this.credentials.modifyRecord !== 'function') return
    await this.credentials.modifyRecord(KEYS_RECORD, async current => {
      const { ids: list, routes } = readKeysRecord(current)
      const ids = new Set(list)
      for (const id of add) ids.add(id)
      for (const id of remove) ids.delete(id)
      for (const [route, id] of Object.entries(bind)) { if (isGroupId(id)) routes[route] = id; else delete routes[route] }
      for (const [route, id] of Object.entries(routes)) if (remove.includes(id)) delete routes[route]
      return { kind: 'grant', payload: { keys: [...ids].sort((x, y) => x - y), routes } }
    })
  }
  /** Owned routes in the settings view: route key -> its provider entry. */
  ownedRoutes() {
    const settings = this.getSettings()
    if (!settings || typeof settings.describe !== 'function' || typeof settings.mutate !== 'function') return undefined
    const view = settings.describe().find(entry => entry?.ns === SETTINGS_NS)
    const providers = view?.value?.providers && typeof view.value.providers === 'object' ? view.value.providers : {}
    return { settings, revision: view?.revision, routes: Object.fromEntries(Object.entries(providers).filter(([key]) => OWNED_ROUTE.test(key))) }
  }
  /** Remove routes (and the keys they stored in the credential store) in one settings write. */
  async removeRoutes(keys) {
    const owned = this.ownedRoutes()
    const present = owned ? keys.filter(key => Object.hasOwn(owned.routes, key)) : []
    if (!present.length) return []
    await owned.settings.mutate(SETTINGS_NS, present.map(key => ({ op: 'unset', path: ['providers', key] })), owned.revision)
    // Unset the derived reference and the one the route actually named, when it is ours.
    const refs = new Set(present.flatMap(refsOfRoute))
    for (const key of present) { const ref = owned.routes[key]?.apiKeyEnv; if (typeof ref === 'string' && OWNED_REF.test(ref)) refs.add(ref) }
    for (const ref of refs) { try { await this.credentials.unset(ref) } catch {} }
    return present
  }
  /**
   * The routes using each listed key: the recorded route -> key binding, else (routes added before bindings were
   * recorded) the key in the route's group that this plugin created or named (`DSH · …`). Newly found bindings are
   * recorded. `keys` is the complete list of the user's ai2e keys `{ id, groupId, name }`.
   * @returns {{ routes: Map<string, number | null | undefined>, record: object }} route -> key id (undefined: no such
   *   key; null: unknown, kept).
   */
  async bindRoutes(keys) {
    const owned = this.ownedRoutes()
    const record = await this.record()
    const live = new Map(keys.filter(k => isGroupId(k?.id)).map(k => [k.id, k]))
    const created = new Set(record.ids)
    const routes = new Map(), found = {}
    const taken = new Set([...Object.values(record.routes), ...Object.keys(owned?.routes ?? {}).map(keyOfRoute).filter(isGroupId)])
    for (const route of Object.keys(owned?.routes ?? {})) {
      const bound = record.routes[route] ?? keyOfRoute(route)
      if (isGroupId(bound)) { routes.set(route, live.has(bound) ? bound : undefined); continue }
      const group = groupOfRoute(route)
      const candidate = keys.find(k => isGroupId(k?.id) && !taken.has(k.id) && k.groupId === group
        && (created.has(k.id) || KEY_PREFIXES.some(prefix => typeof k.name === 'string' && k.name.startsWith(prefix))))
      // No recognisable key: keep the route (null) while its group still has keys, since the key may be renamed.
      routes.set(route, candidate ? candidate.id : keys.some(k => k?.groupId === group) ? null : undefined)
      if (candidate) { found[route] = candidate.id; taken.add(candidate.id) }
    }
    if (Object.keys(found).length) await this.rememberKeys([], [], found)
    return { routes, record }
  }
  /** Routes named with the earlier `AI4A · ` prefix take the `AI2E · ` prefix (a name another route uses gets the route's key id). */
  async renameLegacyRoutes() {
    const owned = this.ownedRoutes()
    if (!owned) return
    const { names } = this.view()
    const ops = []
    for (const [route, provider] of Object.entries(owned.routes)) {
      const current = provider?.displayName
      if (typeof current !== 'string' || !current.startsWith(LEGACY_ROUTE_PREFIX)) continue
      const next = uniqueRouteName(ROUTE_PREFIX + current.slice(LEGACY_ROUTE_PREFIX.length), route, keyOfRoute(route), names)
      names.set(route, next)
      ops.push({ op: 'set', path: ['providers', route, 'displayName'], value: next })
    }
    if (ops.length) await owned.settings.mutate(SETTINGS_NS, ops, owned.revision)
  }
  /** Safe local route state, distinct from a key's remote active/inactive status. */
  async routeStates(keys) {
    const owned = this.ownedRoutes()
    if (!owned) return []
    const record = await this.record()
    const states = Object.entries(owned.routes).flatMap(([route, provider]) => {
      const keyId = record.routes[route] ?? keyOfRoute(route)
      return isGroupId(keyId) && keys.some(key => key.id === keyId)
        ? [{ keyId, state: provider?.disabled === true ? 'disabled' : 'enabled', ...(Object.hasOwn(PROTOCOLS, provider?.api) ? { protocol: provider.api } : {}) }] : []
    })
    for (const key of keys) {
      if (!isGroupId(key?.id) || states.some(state => state.keyId === key.id)) continue
      states.push({ keyId: key.id, state: 'missing', reason: this.importReasons?.get(key.id) ?? 'missing' })
    }
    return states
  }
  /** Project website names by immutable key binding; never derive an upstream edit from a display name. */
  async projectKeyNames(keys, bindings) {
    const owned = this.ownedRoutes()
    if (!owned) return []
    const { names } = this.view()
    const live = new Map(keys.map(key => [key.id, key]))
    const renamed = [], ops = []
    for (const [route, id] of bindings) {
      const key = live.get(id)
      const name = plainKeyName(key?.name)
      if (!name || key?.status === 'inactive') continue
      const next = uniqueRouteName(ROUTE_PREFIX + name, route, id, names)
      if (owned.routes[route]?.displayName === next) continue
      names.set(route, next)
      ops.push({ op: 'set', path: ['providers', route, 'displayName'], value: next })
      renamed.push({ route, keyId: id })
    }
    if (ops.length) await owned.settings.mutate(SETTINGS_NS, ops, owned.revision)
    return renamed
  }
  /**
   * Refresh bound routes without revealing keys or replacing local transport/auth settings. A route the refresh
   * cannot classify (key binding unknown, or its group no longer listed) still drops an older version's window override.
   */
  async refreshModelMetadata(keys, bindings) {
    const owned = this.ownedRoutes()
    if (!owned) return
    const live = new Map(keys.filter(key => key.status === 'active').map(key => [key.id, key]))
    const inactive = new Set(keys.filter(key => key?.status === 'inactive').map(key => key.id))
    // Routes about to be removed (key gone or switched off on the site) are left alone.
    const kept = [...bindings].filter(([route, id]) => id !== undefined && !inactive.has(id) && Array.isArray(owned.routes[route]?.models))
    if (!kept.length) return
    let platforms
    if (kept.some(([, id]) => live.has(id))) {
      const groups = await this.withMcp(mcp => this.listGroups(mcp))
      platforms = new Map(groups.map(group => [group.id, group.platform]))
    }
    const ops = []
    for (const [route, id] of kept) {
      const provider = owned.routes[route]
      const platform = live.has(id) ? platforms.get(live.get(id).groupId ?? groupOfRoute(route)) : undefined
      const models = platform
        ? await enrichModels(provider.models, platform, provider.api, this.catalog, platform === 'openai' ? await this.codexWindows() : undefined)
        : replaceLegacyWindows(provider.models)
      if (JSON.stringify(models) !== JSON.stringify(provider.models)) ops.push({ op: 'set', path: ['providers', route, 'models'], value: models })
    }
    if (ops.length) await owned.settings.mutate(SETTINGS_NS, ops, owned.revision)
  }
  /**
   * Follow the ai2e site, both ways. Remove every route whose key no longer exists there (deleted on the site, or
   * from another account), with its stored key, and forget ids of keys that are gone. Then give every active key
   * without a route its own route (`importKeys`). `keys` must be the complete key list
   * `{ id, groupId, name, status }`. Skipped while keys are being added, so a key created a moment ago cannot lose
   * its route.
   * @returns {{ removed: { route: string, groupId: number }[], added: { route: string, groupId: number, keyId: number }[] }}
   */
  async sync(keys) {
    if (!Array.isArray(keys)) return { removed: [], added: [], status: 'incomplete' }
    if (this.adding || this.syncing) return { removed: [], added: [], status: 'busy' }
    const task = (async () => {
      try { await this.renameLegacyRoutes() } catch {}
      const { routes, record } = await this.bindRoutes(keys)
      const renamed = await this.projectKeyNames(keys, routes)
      await this.refreshModelMetadata(keys, routes)
      const stale = [...routes].filter(([, id]) => id === undefined).map(([route]) => route)
      // A key switched off on the site is not offered as a model route; switching it on brings the route back.
      const off = new Set(keys.filter(k => k?.status === 'inactive').map(k => k.id))
      const paused = [...routes].filter(([, id]) => isGroupId(id) && off.has(id)).map(([route]) => route)
      const removed = await this.removeRoutes([...stale, ...paused])
      const live = new Set(keys.map(k => k?.id))
      for (const id of this.importFailed?.keys() ?? []) if (!live.has(id)) { this.importFailed.delete(id); this.importReasons?.delete(id) }
      for (const id of this.keyProtocols?.keys() ?? []) if (!live.has(id)) this.keyProtocols.delete(id)
      const gone = record.ids.filter(id => !live.has(id))
      const unbind = Object.fromEntries(removed.map(route => [route, null]))
      if (gone.length || removed.length) await this.rememberKeys([], gone, unbind)
      let added = []
      try { added = await this.importKeys(keys) } catch {
        this.importReasons ??= new Map()
        for (const key of keys) if (isGroupId(key?.id) && !this.importReasons.has(key.id)) this.importReasons.set(key.id, 'import-failed')
      }
      return { removed: removed.map(route => ({ route, groupId: groupOfRoute(route), ...(paused.includes(route) ? { disabled: true } : {}) })), added, ...(renamed.length ? { renamed } : {}) }
    })()
    this.syncing = task
    try { return await task } finally { if (this.syncing === task) this.syncing = undefined }
  }
  /**
   * Every active ai2e key gets its own model route, like the keys added here: a group without a DSH route gets its
   * group route for the key with the lowest id, and each further active key not yet used by a route gets a route
   * named by its key id (`account-s2a-<group>-k<key>`); a group whose route has no known key is left alone. The key is revealed (`user_reveal_api_key`, read-write grants
   * only) and declared. A key whose route could not be declared (no balance, no subscription, no models) is not
   * cooled down for 30 seconds; explicit per-key recovery clears that cooldown.
   */
  async syncKey(keys, id) {
    if (!isGroupId(id) || !Array.isArray(keys) || !keys.some(key => key.id === id)) throw fail('INVALID_REQUEST', 'Unknown key')
    if (this.adding || this.syncing) return { status: 'busy' }
    const task = (async () => {
      this.importFailed?.delete(id)
      this.importReasons?.delete(id)
      // Import only: never delete a key or an unrelated provider during recovery.
      await this.importKeys(keys.filter(key => key.id === id))
      const state = (await this.routeStates(keys.filter(key => key.id === id)))[0]
      return { status: state?.state !== 'missing' && state ? 'synced' : state?.reason === 'unsupported-protocol' ? 'unsupported' : 'failed' }
    })()
    this.syncing = task
    try { return await task } finally { if (this.syncing === task) this.syncing = undefined }
  }
  async importKeys(keys) {
    const owned = this.ownedRoutes()
    if (!owned) return []
    const record = await this.record()
    const groupRoutes = Object.keys(owned.routes).filter(route => keyOfRoute(route) === undefined)
    const routed = new Set(groupRoutes.map(groupOfRoute))
    // A group route whose key is unknown (added before bindings were recorded, key renamed) may use any of the
    // group's keys, so that group gets no further routes rather than a second route for the same key.
    const unknown = new Set(groupRoutes.filter(route => !isGroupId(record.routes[route])).map(groupOfRoute))
    // A remembered binding without a provider is not a live route (for example after a Settings removal).
    const used = new Set(Object.keys(owned.routes).map(route => record.routes[route] ?? keyOfRoute(route)).filter(isGroupId))
    this.importFailed ??= new Map()
    for (const [id, failure] of this.importFailed) if (failure.until <= Date.now()) { this.importFailed.delete(id); this.importReasons?.delete(id) }
    this.importReasons ??= new Map()
    const wanted = []
    for (const k of [...keys].sort((x, y) => x.id - y.id)) {
      if (!isGroupId(k?.id) || used.has(k.id)) continue
      if (!isGroupId(k.groupId)) { this.importReasons.set(k.id, 'missing-group'); continue }
      if (k.status !== 'active') { this.importReasons.set(k.id, 'inactive'); continue }
      if (unknown.has(k.groupId)) { this.importReasons.set(k.id, 'unknown-binding'); continue }
      const failed = this.importFailed.get(k.id)
      if (failed && failed.until > Date.now() && failed.signature === JSON.stringify([k.groupId, k.status])) continue
      this.importFailed.delete(k.id)
      const keyRoute = routed.has(k.groupId)
      routed.add(k.groupId)
      wanted.push({ key: k, keyRoute })
    }
    if (!wanted.length) return []
    return this.withMcp(async mcp => {
      if (!(await mcp.toolNames()).has('user_reveal_api_key')) {
        for (const { key } of wanted) this.importReasons.set(key.id, 'readonly')
        return []
      }
      const groups = new Map((await this.listGroups(mcp)).map(group => [group.id, group]))
      const added = []
      for (const { key: k, keyRoute } of wanted) {
        const group = groups.get(k.groupId)
        const route = routeKey(k.groupId, keyRoute ? k.id : undefined)
        // Re-check: an earlier pass of a retried session, or an add, may have declared it meanwhile.
        const taken = keyRoute ? [route] : [route, LEGACY_ROUTE(k.groupId)]
        if (!group) { this.importReasons.set(k.id, 'group-unavailable'); continue }
        if (!group.protocols.length) { this.importReasons.set(k.id, 'unsupported-protocol'); continue }
        // The protocol chosen when the key was created here, while the group still accepts it; else the group's default.
        const chosen = this.keyProtocols?.get(k.id)
        const protocol = group.protocols.includes(chosen) ? chosen : group.protocols[0]
        if (taken.some(key => this.view().routes.has(key))) continue
        try {
          const revealed = await mcp.tool('user_reveal_api_key', { id: k.id }, 'API key request')
          if (revealed?.id !== undefined && revealed.id !== k.id) throw fail('INVALID_RESPONSE', 'Unexpected API key')
          await this.declareRoute(group, { id: k.id, name: k.name, key: revealed?.key }, false, keyRoute, protocol)
          this.keyProtocols?.delete(k.id)
          this.importFailed.delete(k.id)
          this.importReasons.delete(k.id)
          added.push({ route, groupId: k.groupId, keyId: k.id })
        } catch (error) {
          this.importFailed.set(k.id, { until: Date.now() + 30_000, signature: JSON.stringify([k.groupId, k.status]) })
          // Fixed public vocabulary only: never cache or expose upstream messages or keys.
          const reasons = { NO_MODELS: 'no-models', NETWORK: 'network', MODELS_UNAVAILABLE: 'models-unavailable', INVALID_RESPONSE: 'invalid-response', INSUFFICIENT_BALANCE: 'balance', SUBSCRIPTION_REQUIRED: 'subscription', USAGE_LIMIT_EXCEEDED: 'usage-limit', GROUP_UNAVAILABLE: 'group-unavailable', UNAUTHORIZED: 'login', 'settings/conflict': 'settings-conflict' }
          this.importReasons.set(k.id, Object.hasOwn(reasons, error?.code) ? reasons[error.code] : 'import-failed')
          try { await this.credentials.unset(credentialName(k.groupId, keyRoute ? k.id : undefined)) } catch {}
          try { await this.rememberKeys([], [], { [route]: null }) } catch {}
          if (error?.code === 'UNAUTHORIZED') throw error
        }
      }
      return added
    })
  }
  /** Read the user's complete key list from ai2e and `sync` with it; an incomplete list syncs nothing. */
  async syncFromServer() {
    if (this.adding || this.syncing) return { removed: [], added: [] }
    const keys = await this.withMcp(async mcp => {
      const items = []
      for (let page = 1; page <= 5; page++) {
        const data = await mcp.tool('user_list_api_keys', { query: { page, page_size: 100 } }, 'API key list')
        const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : undefined
        if (!list) return undefined
        if (list.some(k => !isGroupId(k?.id)) || new Set([...items, ...list].map(k => k.id)).size !== items.length + list.length) return undefined
        items.push(...list)
        const total = Number.isSafeInteger(data?.total) ? data.total : undefined
        if (total !== undefined && (total < 0 || items.length > total)) return undefined
        if (total !== undefined ? items.length === total : list.length < 100) return items
        if (list.length < 100) return undefined
      }
      return undefined
    })
    if (!keys) return { removed: [], added: [] }
    return this.sync(keys.filter(k => isGroupId(k?.id)).map(k => ({ id: k.id, groupId: isGroupId(k.group_id) ? k.group_id : undefined, name: k.name, status: typeof k.status === 'string' ? k.status : undefined })))
  }
  /**
   * Delete one of the user's ai2e keys, as the key list on the ai2e site would, and the DSH route using it.
   * A key already gone (404) counts as deleted. Needs a read-write grant.
   * @returns {{ removed: string[] }} routes removed.
   */
  async deleteKey(id) {
    if (!isGroupId(id)) throw fail('INVALID_REQUEST', 'Invalid key id')
    if (this.adding) throw fail('ALREADY_IN_FLIGHT', 'Model routes are being added')
    return this.withMcp(async mcp => {
      if (!(await mcp.toolNames()).has('user_delete_api_key')) throw fail('WRITE_PERMISSION_REQUIRED', 'Re-authorize ai2e with read-write permission')
      let meta
      try { meta = await mcp.tool('user_get_api_key', { id }, 'API key request') }
      catch (error) { if (error?.httpStatus !== 404) throw error }
      // The route bound to this key, found before the key is gone.
      const keys = meta && isGroupId(meta.id) ? [{ id: meta.id, groupId: isGroupId(meta.group_id) ? meta.group_id : undefined, name: meta.name }] : []
      const { routes, record } = await this.bindRoutes(keys)
      // A key already gone on ai2e is no longer live, so its recorded binding decides.
      const using = [...routes].filter(([route, keyId]) => keyId === id || record.routes[route] === id).map(([route]) => route)
      try { await mcp.tool('user_delete_api_key', { id }, 'API key deletion') }
      catch (error) { if (error?.httpStatus !== 404) throw error }
      const removed = await this.removeRoutes(using)
      await this.rememberKeys([], [id], Object.fromEntries(using.map(route => [route, null])))
      return { removed }
    })
  }
  dispose() { this.lifecycle.abort() }
}
