/**
 * Host handler of `/api/ai2e.account`: the signed-in user's own ai2e plan,
 * usage and Agents (API keys).
 *
 * All ai2e access goes through the Workbench account component's Host-only
 * port `workbenchAi2e`, which holds the MCP grant and restricts tools to the
 * user's own data; no token or key reaches this module or the browser. Payment
 * happens on the ai2e purchase page; this route never creates orders, reads
 * only the plan and group of the user's paid subscription orders, and reports
 * plan and balance only as ai2e returns them.
 *
 * - `GET ?view=overview` — plans, the plans the user is on, subscriptions, wallet, payment state, links.
 * - `GET ?view=usage&range=today|7d|30d` — ai2e's totals for the range, split by Agent (per-key totals),
 *   by model and by day (gateway reports of the keys DSH holds); what no report covers is one "unsplit" remainder,
 *   so every split adds up to the total. Every `/usage` panel call counts against ai2e's per-user heavy-query
 *   limit (60 a minute by default), so records are never paged.
 * - `GET ?view=agents` — the user's keys (as on the ai2e site) with budgets and usage, and the groups a key can be
 *   added for. Reading the list also syncs DSH's model routes with it: a route whose key is gone from ai2e is removed,
 *   and a group without a route gets one for an active key made on the site.
 * - `POST { action: 'agent.update', id, status?, quota?, rate_limit_1d?, rate_limit_7d? }`
 * - `POST { action: 'agent.open', groupIds, protocol? }` — `protocol` is one of the group's `protocols` (its default when omitted).
 * - `POST { action: 'agent.delete', id }` — deletes the key on ai2e and the DSH model route using it.
 * - `POST { action: 'web.login', href }` — a one-time link that signs the in-app browser in to ai2e and opens `href`.
 */

import {
  billed, currentPlans, exceeds, groupBilling, keyGroupUsage, listOf, mergeKeyReports, walletGroupsOf, normalizeKeys, normalizePlans, normalizeSubscriptions, offerSections, paidSubscriptionOrders,
  plansFromAi2e, rangeOf, remainderOf, statsTotals, unlistedSubscriptions, usedSince, walletOf,
} from './ai2e-data.js'

/** Recent paid subscription orders read to tell which plan an active subscription was bought with. */
const ORDER_PAGE = 20

export const ACCOUNT_ROUTE = '/api/ai2e.account'
const PORT = 'workbenchAi2e'
const PAGE_SIZE = 100
const KEY_PAGES = 5
const UPDATE_FIELDS = ['status', 'quota', 'rate_limit_5h', 'rate_limit_1d', 'rate_limit_7d']
/** Wire protocols a model route may speak (pi-ai `api`); a key is created for one of its group's protocols. */
const ROUTE_PROTOCOLS = ['anthropic-messages', 'openai-responses', 'openai-completions', 'google-generative-ai']

/** Fixed public reasons; upstream messages are never echoed (they can carry account details). */
export function reasonOf(error) {
  switch (error?.code) {
    case 'LOGIN_REQUIRED': case 'UNAUTHORIZED': return 'login'
    case 'WRITE_PERMISSION_REQUIRED': return 'readonly'
    case 'INVALID_REQUEST': case 'PROTOCOL_UNAVAILABLE': return 'invalid'
    case 'MCP_DISABLED': return 'mcp-disabled'
    case 'ALREADY_IN_FLIGHT': return 'busy'
    default: return 'error'
  }
}

/** Concurrent per-key totals; ai2e rate-limits heavy queries per user, so stay modest. */
const USAGE_CONCURRENCY = 4
/** Keys whose totals are read per range; usage of further keys stays in the remainder. */
const MAX_KEY_STATS = 20
/** Standard groups whose totals are read per range; beyond this the plan / wallet split stays unknown. */
const MAX_GROUP_STATS = 20

/** Run thunks with at most `limit` in flight; results keep the input order. */
export async function pool(tasks, limit) {
  const out = new Array(tasks.length)
  let next = 0
  const worker = async () => {
    while (next < tasks.length) {
      const index = next++
      out[index] = await tasks[index]()
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker))
  return out
}

function hostTimeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' }
}

/**
 * @param {object} options
 * @param {() => any} options.port - returns the `workbenchAi2e` service, or undefined.
 * @param {object} options.config - plugin config (`plans`).
 * @param {(base: string, range: object) => Promise<object[]>} [options.keyReports] - gateway `/v1/usage` reports
 *   (`daily_usage`, `model_stats`) of the distinct API keys DSH holds for this ai2e.
 * @param {(base: string) => Promise<{ recharge: string, renew: string, noFrame: string[], payment: string }>} options.siteLinks
 * @param {() => number} [options.now]
 * @param {() => string} [options.timeZone]
 */
export function createAccountHandler({ port: getPort, config = {}, siteLinks, keyReports = async () => [], now = Date.now, timeZone = hostTimeZone }) {
  const plans = normalizePlans(config)
  const configured = Array.isArray(config?.plans) && config.plans.length > 0

  function port() {
    try { return getPort() } catch { return undefined }
  }
  const base = (p) => String(p.base()).replace(/\/+$/, '')

  async function overview(p) {
    const at = now()
    const [links, data] = await Promise.all([
      siteLinks(base(p)),
      p.session(async (c) => {
        // Plans and orders come from the ai4e-mcp plugin's tools; without them (plugin off, older account
        // component) the configured plans stay and the current plan is matched by group.
        const optional = (name, args) => c.read(name, args).catch(() => undefined)
        const [subs, profile, writable, forSale, groups, orders] = await Promise.all([
          c.read('user_list_subscriptions'), c.read('user_get_profile'), c.writable(),
          optional('user_list_subscription_plans'), optional('user_list_groups'),
          optional('user_list_payment_orders', { query: { page: 1, page_size: ORDER_PAGE } }),
        ])
        return { subs, profile, writable, forSale, groups, orders }
      }),
    ])
    const payment = links?.payment === 'enabled'
    const subscriptions = normalizeSubscriptions(data.subs, at)
    // Configured plans override ai2e's (an explicit choice); otherwise ai2e's plans for sale.
    const catalog = configured ? plans : plansFromAi2e(data.forSale, data.groups) ?? plans
    const result = {
      ok: true,
      plans: catalog,
      offers: offerSections(catalog),
      payment: { available: payment, state: links?.payment ?? 'unknown' },
      links: links ? { recharge: links.recharge, renew: links.renew, noFrame: links.noFrame } : undefined,
      writable: data.writable,
      fetchedAt: at,
    }
    // Without payment, purchased state and balance are not shown (A4A-2137).
    if (payment) {
      result.subscriptions = subscriptions
      const orders = paidSubscriptionOrders(data.orders)
      result.current = currentPlans(catalog, subscriptions, orders)
      result.unlisted = unlistedSubscriptions(catalog, subscriptions, orders)
      result.wallet = walletOf(data.profile)
    }
    return result
  }

  async function keyList(c) {
    const items = []
    let total
    for (let page = 1; page <= KEY_PAGES; page++) {
      const raw = await c.read('user_list_api_keys', { query: { page, page_size: PAGE_SIZE } })
      const list = listOf(raw)
      if ((!Array.isArray(raw) && !Array.isArray(raw?.items)) || list.items.some(k => !Number.isSafeInteger(k?.id) || k.id <= 0)
        || new Set([...items, ...list.items].map(k => k.id)).size !== items.length + list.items.length) return { items, total: items.length + 1 }
      items.push(...list.items)
      total = list.total
      if (total !== undefined ? items.length === total : list.items.length < PAGE_SIZE) return { items, total: items.length }
      if (list.items.length < PAGE_SIZE || (total !== undefined && items.length > total)) return { items, total: items.length + 1 }
    }
    return { items, total: Math.max(total ?? 0, items.length + 1) }
  }

  async function usage(p, preset) {
    const range = rangeOf(preset, now(), timeZone())
    if (!range) return { ok: false, reason: 'invalid' }
    const query = { start_date: range.start, end_date: range.end, timezone: range.timeZone }
    const [data, owned, reports] = await Promise.all([
      p.session(async (c) => {
        // One query for every key and group (ai4e-mcp 0.2.0+); older sites answer with an error and the per-key path runs.
        const [stats, keys, groups, byKey] = await Promise.all([
          c.read('user_get_usage_stats', { query }), keyList(c), c.read('user_list_groups'),
          c.read('user_get_usage_by_key', { query }).catch(() => undefined),
        ])
        const walletGroups = walletGroupsOf(groups)
        const groupNames = new Map(listOf(groups).items.filter((g) => g && g.id !== undefined).map((g) => [g.id, typeof g.name === 'string' ? g.name.slice(0, 100) : undefined]))
        const split = byKey === undefined ? undefined : keyGroupUsage(byKey, walletGroups)
        if (split) {
          const zero = { requests: 0, tokens: 0, cost: 0, plan: 0, wallet: 0 }
          const walletRows = [...walletGroups].map((id) => ({ id, name: groupNames.get(id), totals: split.groups.get(id) ?? zero, billed: true }))
          return { stats, keys, perKey: [...split.keys].map(([id, totals]) => ({ id, totals, billed: true })), perWallet: walletRows.map((g) => g.totals), walletGroups, walletRows }
        }
        // Per-key totals only for keys used since the range began, and per standard group the part
        // billed to the wallet; each is one heavy query. Too many groups leave the split unknown.
        const used = usedSince(normalizeKeys(keys).keys, range.start).slice(0, MAX_KEY_STATS)
        const walletIds = walletGroups.size <= MAX_GROUP_STATS ? [...walletGroups] : undefined
        const statsOf = (extra) => () => c.read('user_get_usage_stats', { query: { ...query, ...extra } }).then(statsTotals, () => undefined)
        const results = await pool([
          ...used.map((k) => statsOf({ api_key_id: k.id })),
          ...(walletIds ?? []).map((id) => statsOf({ group_id: id })),
        ], USAGE_CONCURRENCY)
        const perKey = used.map((k, i) => ({ id: k.id, groupId: k.groupId, totals: results[i] }))
        const perWallet = walletIds ? results.slice(used.length) : [undefined]
        const walletRows = (walletIds ?? []).map((id, i) => ({ id, name: groupNames.get(id), totals: perWallet[i] }))
        return { stats, keys, perKey, perWallet, walletGroups, walletRows }
      }),
      p.ownedKeyIds().catch(() => []),
      keyReports(base(p), range).catch(() => []),
    ])
    const stats = statsTotals(data.stats)
    if (!stats) return { ok: false, reason: 'error' }
    // Billed to the wallet: usage in the standard groups; the rest went to the plan. A group total that
    // failed to load leaves the split unknown.
    const walletKnown = data.perWallet.every(Boolean)
    const walletCost = data.perWallet.reduce((sum, t) => sum + Math.round((t?.cost ?? 0) * 1e6), 0) / 1e6
    const total = walletKnown
      ? { ...stats, wallet: walletCost, plan: Math.round((stats.cost - walletCost) * 1e6) / 1e6 }
      : { ...stats, plan: undefined, wallet: undefined }
    const named = new Map(normalizeKeys(data.keys, owned).keys.map((k) => [k.id, k]))
    const keys = data.perKey
      .filter((r) => r.totals && r.totals.requests > 0)
      .map((r) => ({ id: r.id, name: named.get(r.id)?.name, dsh: named.get(r.id)?.dsh ?? false,
        ...(r.billed ? r.totals : billed(r.totals, groupBilling(r.groupId, data.walletGroups))) }))
      .sort((a, b) => b.cost - a.cost || b.requests - a.requests)
    const { models, days } = mergeKeyReports(reports, data.walletGroups)
    // Which pay-as-you-go groups the wallet paid for; everything else went to plan groups.
    const groupRows = walletKnown
      ? data.walletRows.filter((g) => g.totals && g.totals.requests > 0)
        .map((g) => ({ id: g.id, name: g.name, ...(g.billed ? g.totals : billed(g.totals, 'wallet')) }))
        .sort((a, b) => b.cost - a.cost || b.requests - a.requests)
      : []
    const rest = { models: remainderOf(total, models), days: remainderOf(total, days), keys: remainderOf(total, keys), groups: remainderOf(total, groupRows) }
    return {
      ok: true,
      range,
      total,
      unknownRequests: models.reduce((sum, m) => sum + m.unknownRequests, 0),
      models,
      days,
      keys,
      groups: walletKnown ? groupRows : undefined,
      rest,
      check: { state: Object.values(rest).some(exceeds) ? 'mismatch' : 'match' },
      fetchedAt: now(),
    }
  }

  async function agents(p) {
    const [data, owned, groups, links] = await Promise.all([
      p.session(async (c) => {
        const [keys, writable, profile] = await Promise.all([keyList(c), c.writable(), c.read('user_get_profile').catch(() => undefined)])
        return { keys, writable, profile }
      }),
      p.ownedKeyIds().catch(() => []),
      p.groups().catch(() => undefined),
      siteLinks(base(p)).catch(() => undefined),
    ])
    const { keys: listed, complete } = normalizeKeys(data.keys, owned)
    // Keys deleted on the ai2e site take their DSH model routes with them, and keys made there get one (a group
    // without a route). Only a complete list can tell a key is gone; an older account component without
    // `syncRoutes` leaves routes as they are.
    let removed = [], added = [], sync = { status: complete ? 'unsupported' : 'incomplete' }
    if (complete && typeof p.syncRoutes === 'function') {
      try {
        const synced = await p.syncRoutes(listed.map((k) => ({ id: k.id, groupId: k.groupId, name: k.name, status: k.status })))
        sync = { status: synced?.status ?? 'synced', ...synced }
        removed = Array.isArray(synced?.removed) ? synced.removed : []
        added = Array.isArray(synced?.added) ? synced.added : []
      } catch { removed = []; added = []; sync = { status: 'failed' } }
    }
    // The group list was read alongside: groups whose route the sync just removed can be added again, and groups
    // that just got a route cannot.
    const freed = new Set(removed.map((r) => r?.groupId).filter((id) => Number.isSafeInteger(id)))
    const taken = new Set(added.map((r) => r?.groupId).filter((id) => Number.isSafeInteger(id)))
    const held = new Set(added.map((r) => r?.keyId))
    let routeStates = []
    try { routeStates = await p.routeStates?.(listed) ?? [] } catch {}
    const keys = listed.map(k => {
      const states = routeStates.filter(route => route.keyId === k.id).map(route => route.state)
      const routeState = states.includes('enabled') ? 'enabled' : states.includes('disabled') ? 'disabled' : states.includes('missing') ? 'missing' : undefined
      const allowedReasons = ['missing', 'unsupported-protocol', 'missing-group', 'inactive', 'unknown-binding', 'readonly', 'group-unavailable', 'no-models', 'network', 'models-unavailable', 'invalid-response', 'balance', 'subscription', 'usage-limit', 'login', 'settings-conflict', 'import-failed']
      const reason = routeStates.find(route => route.keyId === k.id && route.state === 'missing')?.reason
      // The protocol the key's model route speaks; a key without a route has none.
      const protocol = routeStates.find(route => route.keyId === k.id && ROUTE_PROTOCOLS.includes(route.protocol))?.protocol
      return { ...k, ...(held.has(k.id) ? { dsh: true } : {}), ...(routeState ? { routeState } : {}), ...(protocol ? { protocol } : {}), ...(routeState === 'missing' && allowedReasons.includes(reason) ? { routeReason: reason } : {}) }
    })
    const payment = links?.payment === 'enabled'
    return {
      ok: true,
      agents: keys,
      complete,
      sync,
      ...(removed.filter((r) => !r?.disabled).length ? { removedRoutes: removed.filter((r) => !r?.disabled).length } : {}),
      ...(added.length ? { addedRoutes: added.length } : {}),
      deletable: typeof p.deleteKey === 'function',
      writable: data.writable,
      creatable: Boolean(groups?.writable && typeof p.createKey === 'function'),
      // Personal key eligibility does not depend on existing model routes.
      groups: Array.isArray(groups?.groups) ? groups.groups.map((g) => ({ id: g.id, name: g.name, platform: g.platform, subscription: g.subscription, protocols: (Array.isArray(g.protocols) ? g.protocols : []).filter((p) => ROUTE_PROTOCOLS.includes(p)), ...(typeof g.routeSupported === 'boolean' ? { routeSupported: g.routeSupported } : {}), ...(g.routeProtocol ? { routeProtocol: g.routeProtocol } : {}), ...(g.routeReason ? { routeReason: g.routeReason } : {}) })) : undefined,
      // A pay-as-you-go group refuses every call while the balance is not positive (ai2e's key gate),
      // so the page offers a top-up for those groups instead of a key that cannot work.
      wallet: payment ? walletOf(data.profile) : undefined,
      // The public AI2E key-management page; no unverified REST fields are exposed locally.
      links: { recharge: links?.recharge, settings: base(p) + '/keys', noFrame: [...(links?.noFrame ?? []), base(p) + '/keys'] },
      fetchedAt: now(),
    }
  }

  const retryable = new Set(['missing', 'network', 'models-unavailable', 'invalid-response', 'settings-conflict', 'import-failed'])
  async function recover(p, id, attempts = 1) {
    if (!Number.isSafeInteger(id) || id <= 0 || typeof p.syncKey !== 'function') return { status: 'unsupported' }
    let result = { status: 'failed' }
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const data = await p.session(c => keyList(c))
        const { keys, complete } = normalizeKeys(data, [])
        if (!complete) return { status: 'incomplete' }
        if (!keys.some(key => key.id === id)) return { status: 'failed', reason: 'missing' }
        result = await p.syncKey(keys, id)
        const state = (await p.routeStates(keys)).find(row => row.keyId === id)
        if (state?.state === 'missing') result = { ...result, reason: retryable.has(state.reason) ? state.reason : 'unavailable' }
        if (result.status !== 'failed' || !retryable.has(state?.reason)) break
      } catch { result = { status: 'failed', reason: 'error' } }
    }
    return result
  }
  async function update(p, body) {
    const id = body?.id
    const fields = {}
    for (const field of UPDATE_FIELDS) if (Object.hasOwn(body ?? {}, field)) fields[field] = body[field]
    await p.session((c) => c.updateKey(id, fields))
    // A successful write is not proof of the local projection: read a fresh, complete
    // authoritative list and reconcile before replying. Never replay the write on read failure.
    try {
      const readback = await agents(p)
      const row = readback.agents?.find(key => key.id === id)
      if (row?.routeState === 'missing' && retryable.has(row.routeReason)) readback.sync = await recover(p, id, 2)
      return { ...readback, updated: true }
    } catch {
      return { ok: true, updated: true, sync: { status: 'failed' } }
    }
  }

  async function remove(p, body) {
    if (!Number.isSafeInteger(body?.id) || body.id <= 0 || typeof p.deleteKey !== 'function') return { ok: false, reason: 'invalid' }
    await p.deleteKey(body.id)
    return { ok: true }
  }

  /** A one-time link signing the in-app browser in to ai2e, then opening `href`; `{ ok: false }` means open `href`. */
  async function webLogin(p, body) {
    if (typeof body?.href !== 'string' || body.href.length > 2048 || typeof p.webLogin !== 'function') return { ok: false, reason: 'invalid' }
    return { ok: true, url: await p.webLogin(body.href) }
  }

  async function open(p, body) {
    const ids = body?.groupIds
    if (!Array.isArray(ids) || !ids.length) return { ok: false, reason: 'invalid' }
    const protocol = body?.protocol
    if (protocol !== undefined && !ROUTE_PROTOCOLS.includes(protocol)) return { ok: false, reason: 'invalid' }
    const reply = protocol === undefined ? await p.open(ids) : await p.open(ids, protocol)
    const results = Array.isArray(reply?.results)
      ? reply.results.map((r) => ({ groupId: r.groupId, name: r.name, status: r.status, ...(r.code ? { code: String(r.code) } : {}) }))
      : []
    return { ok: true, results }
  }

  /** @returns {Promise<object>} JSON reply body. */
  return async function handle(method, url, body) {
    const p = port()
    if (!p || typeof p.session !== 'function') return { ok: false, reason: 'unavailable' }
    try {
      if (method === 'POST') {
        if (body?.action === 'key.sync') {
          if (!Number.isSafeInteger(body.id) || body.id <= 0) return { ok: false, reason: 'invalid' }
          return { ok: true, id: body.id, sync: await recover(p, body.id) }
        }
        if (body?.action === 'agent.update') return await update(p, body)
        if (body?.action === 'key.create') {
          const fields = Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'action'))
          if (fields.protocol !== undefined && !ROUTE_PROTOCOLS.includes(fields.protocol)) return { ok: false, reason: 'invalid' }
          const made = await p.createKey(fields)
          // Never retry creation because a read/import failed after the business write succeeded.
          let sync = { status: 'failed' }
          if (Number.isSafeInteger(made.id)) sync = await recover(p, made.id, 3)
          return { ok: true, created: true, id: made.id, name: made.name, groupId: made.groupId, limits: made.limits, sync }
        }
        if (body?.action === 'agent.open') return await open(p, body)
        if (body?.action === 'agent.delete') return await remove(p, body)
        if (body?.action === 'web.login') return await webLogin(p, body)
        return { ok: false, reason: 'invalid' }
      }
      const view = url.searchParams.get('view')
      if (view === 'overview') return await overview(p)
      if (view === 'usage') return await usage(p, url.searchParams.get('range') || '7d')
      if (view === 'agents') return await agents(p)
      return { ok: false, reason: 'invalid' }
    } catch (error) {
      return { ok: false, reason: reasonOf(error) }
    }
  }
}
