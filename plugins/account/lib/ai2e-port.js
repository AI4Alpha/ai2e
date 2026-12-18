// Host-only ai2e port for other Workbench components (Cordis service `workbenchAi2e`).
// It lets a component read the signed-in user's own ai2e data through this component's
// MCP grant, without ever handing out the token: callers get a restricted tool client whose
// calls are limited to the personal read tools below and to changing the status, budget and
// limits of the user's own API keys. Creating keys goes through ModelRoutes.add, which also
// stores the key and declares the model route; deleting a key goes through ModelRoutes.deleteKey,
// which also removes the route using it. Every admin tool stays unreachable. The port is registered with `ctx.provide` and has no @Remote methods, so it
// never reaches the Client.
import { AccountError } from './oauth.js'

export const AI2E_PORT = 'workbenchAi2e'
/** The site-relative path (path, query) of an ai2e page URL on `base`; undefined for anything else. */
export function sitePath(href, base) {
  let url
  try { url = new URL(href) } catch { return undefined }
  if (url.origin !== base || url.username || url.password || !url.pathname.startsWith('/') || url.pathname.startsWith('//')) return undefined
  return url.pathname + url.search
}

/** Personal read-only MCP tools a caller may use. */
export const READ_TOOLS = Object.freeze([
  'user_get_profile',
  'user_get_platform_quotas',
  'user_list_groups',
  'user_list_api_keys',
  'user_get_api_key',
  'user_list_usage',
  'user_get_usage_stats',
  'user_get_dashboard',
  'user_list_subscriptions',
  'user_get_subscription_summary',
  // Declared by ai2e's ai4e-mcp plugin (absent on sites without it; calls then fail like any missing tool).
  'user_list_subscription_plans',
  'user_list_payment_orders',
  // Per key and group usage in one query; declared by ai4e-mcp 0.2.0 and later.
  'user_get_usage_by_key',
])
/** Fields of `user_update_api_key` a caller may change. */
export const KEY_UPDATE_FIELDS = Object.freeze(['status', 'quota', 'rate_limit_5h', 'rate_limit_1d', 'rate_limit_7d'])

const isId = value => Number.isSafeInteger(value) && value > 0
const isLimit = value => typeof value === 'number' && Number.isFinite(value) && value >= 0

/** Validate one key update body; throws INVALID_REQUEST on anything outside the allowed fields. */
export function keyUpdateBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AccountError('INVALID_REQUEST', 'Invalid key update')
  const out = {}
  for (const [field, value] of Object.entries(body)) {
    if (!KEY_UPDATE_FIELDS.includes(field)) throw new AccountError('INVALID_REQUEST', 'Unsupported key field')
    if (field === 'status' ? value !== 'active' && value !== 'inactive' : !isLimit(value)) throw new AccountError('INVALID_REQUEST', 'Invalid key field value')
    out[field] = value
  }
  if (!Object.keys(out).length) throw new AccountError('INVALID_REQUEST', 'Nothing to update')
  return out
}

/**
 * @param {object} options
 * @param {() => Promise<unknown>} [options.ready] - resolves once legacy records are migrated.
 * @param {() => Promise<void>} options.requireAi2e - rejects with LOGIN_REQUIRED when ai2e is not authorized.
 * @param {{ base: string }} options.ai2e - the ai2e account controller (origin only is read).
 * @param {{ withMcp(fn: Function): Promise<any>, add(ids: number[], protocol?: string): Promise<any>, groups(): Promise<any>, rememberedKeys(): Promise<number[]> }} options.routes
 */
export function createAi2ePort({ ready = async () => {}, requireAi2e, ai2e, routes }) {
  return Object.freeze({
    /** The ai2e origin this account is authorized against. */
    base() { return ai2e.base },
    /**
     * Run `fn` with a restricted tool client on one MCP session. The session is retried once
     * after the grant was refreshed, so `fn` must be safe to run again after an UNAUTHORIZED.
     * Rejects with LOGIN_REQUIRED when nobody is signed in to ai2e.
     */
    async session(fn) {
      await ready()
      await requireAi2e()
      return routes.withMcp(async mcp => {
        let names
        const toolNames = async () => (names ??= await mcp.toolNames())
        return fn(Object.freeze({
          /** Whether the grant may change keys (read-write authorization). */
          async writable() { return (await toolNames()).has('user_update_api_key') },
          async read(name, args = {}) {
            if (!READ_TOOLS.includes(name)) throw new AccountError('INVALID_REQUEST', 'Tool not allowed')
            return mcp.tool(name, args, name)
          },
          async updateKey(id, body) {
            if (!isId(id)) throw new AccountError('INVALID_REQUEST', 'Invalid key id')
            const fields = keyUpdateBody(body)
            if (!(await toolNames()).has('user_update_api_key')) throw new AccountError('WRITE_PERMISSION_REQUIRED', 'Re-authorize ai2e with read-write permission')
            return mcp.tool('user_update_api_key', { id, body: fields }, 'API key update')
          },
        }))
      })
    },
    /** Groups the user can open an Agent (key + model route) for. */
    async groups() {
      await ready()
      await requireAi2e()
      return routes.groups()
    },
    /** Create a key and a model route for each group (the account menu's "add model routes"). */
    async createKey(body) {
      await ready()
      await requireAi2e()
      return routes.createKey(body)
    },
    /**
     * Create a key and a model route for each group, speaking `protocol` (one of the group's `protocols`; each group's
     * default when omitted).
     */
    async open(groupIds, protocol) {
      await ready()
      await requireAi2e()
      return protocol === undefined ? routes.add(groupIds) : routes.add(groupIds, protocol)
    },
    /** Ids of the ai2e keys DSH holds: created by this component or used by one of its model routes. */
    async ownedKeyIds() {
      await ready()
      return typeof routes.heldKeys === 'function' ? routes.heldKeys() : routes.rememberedKeys()
    },
    /**
     * Delete one of the user's own keys on ai2e and the DSH model route using it (read-write grant only;
     * WRITE_PERMISSION_REQUIRED otherwise).
     */
    async deleteKey(id) {
      await ready()
      await requireAi2e()
      return routes.deleteKey(id)
    },
    /**
     * Bring DSH's model routes in line with the user's complete ai2e key list `[{ id, groupId, name, status }]`: routes
     * whose key is gone are removed, and a group without a route gets one for an active key made on the ai2e site
     * (read-write grant). Returns `{ removed: [{ route, groupId }], added: [{ route, groupId, keyId }] }`.
     */
    async syncKey(keys, id) {
      await ready()
      await requireAi2e()
      return routes.syncKey(keys, id)
    },
    async syncRoutes(keys) {
      await ready()
      await requireAi2e()
      return routes.sync(keys)
    },
    /** Local model route flags only; never credentials or provider configuration. */
    async routeStates(keys) {
      await ready()
      await requireAi2e()
      return typeof routes.routeStates === 'function' ? routes.routeStates(keys) : []
    },
    /**
     * A one-time link that signs the in-app browser in to the ai2e site as this account and then opens `href` (an
     * ai2e page). Rejects with UNSUPPORTED when ai2e does not offer it (older site, read-only grant), so callers open
     * `href` itself. The link is a bearer credential for about a minute: hand it only to the browser.
     */
    async webLogin(href) {
      await ready()
      await requireAi2e()
      const redirect = sitePath(href, ai2e.base)
      if (!redirect) throw new AccountError('INVALID_REQUEST', 'Not an ai2e page')
      if (typeof ai2e.loginTicket !== 'function') throw new AccountError('UNSUPPORTED', 'Web sign-in is not available')
      const url = await ai2e.loginTicket(redirect)
      // The link must stay on the ai2e site: it signs the browser in there and nowhere else.
      if (!sitePath(url, ai2e.base)) throw new AccountError('INVALID_RESPONSE', 'Invalid web sign-in link')
      return url
    },
  })
}
