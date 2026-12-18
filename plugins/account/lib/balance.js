/**
 * Host half of the ai2e balance and account page, part of the Workbench account component (`applyBalance`).
 *
 * Registers the authenticated exact route `/api/ai2e.balance`:
 *
 * - `GET ?provider=<id>[&force=1]` looks up the provider route's `baseURL` and
 *   `apiKeyEnv` (from the `@deepseek-ai/dsh-llm-pi-ai` configuration, or this
 *   plugin's own `providers` override), resolves the key through the credentials
 *   service, and calls ai2e's `GET /v1/usage` and `GET /v1/sub2api/billing`.
 *   It answers the key's subscription, API-key limits, wallet balance, and rate
 *   multiplier. A subscription or limited key cannot see the wallet, so the wallet
 *   comes from this component's own ai2e port (the signed-in
 *   user's profile), else from another configured route on the same ai2e whose
 *   key is in wallet mode.
 *
 * API keys never leave the Host.
 */

import http from 'node:http'
import https from 'node:https'
import { ACCOUNT_ROUTE, createAccountHandler } from './ai2e-route.js'

const ROUTE = '/api/ai2e.balance'
const PI_AI = '@deepseek-ai/dsh-llm-pi-ai'
const TIMEOUT_MS = 10_000
const DAY = 24 * 60 * 60 * 1000

function num(value) {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

function time(value) {
  if (!value) return undefined
  const t = Date.parse(value)
  return Number.isNaN(t) ? undefined : t
}

function iso(t) {
  return t === undefined ? undefined : new Date(t).toISOString()
}

/** Next local midnight: ai2e aligns daily windows to calendar days. */
function nextMidnight(now) {
  const d = new Date(now)
  d.setHours(24, 0, 0, 0)
  return d.getTime()
}

/** Roll a rolling-window start forward to the first reset after now. */
function nextRolling(start, period, now) {
  if (start === undefined) return undefined
  let next = start + period
  if (next <= now) next += Math.ceil((now - next + 1) / period) * period
  return next
}

/**
 * ai2e's /v1/usage omits the monthly window start. Weekly and monthly
 * windows are activated together, so the monthly start sits a whole number of
 * weeks before the current weekly start. Subscription lengths are whole
 * 30-day periods, so expiry − k·30d locates which of those weeks it is; the
 * weekly start then supplies the exact time of day. When the two disagree by
 * more than a few hours the reset time is left unknown.
 */
function estimateMonthly(expiresAt, weeklyStart, now) {
  if (expiresAt === undefined || weeklyStart === undefined || expiresAt <= now) return undefined
  const period = 30 * DAY
  const week = 7 * DAY
  let guessNext = expiresAt - Math.floor((expiresAt - now) / period) * period
  if (guessNext <= now) guessNext += period
  const guessStart = guessNext - period
  const weeks = Math.round((weeklyStart - guessStart) / week)
  const start = weeklyStart - weeks * week
  if (Math.abs(start - guessStart) > 3 * 60 * 60 * 1000) return undefined
  let next = start + period
  while (next <= now) next += period
  return next
}

/**
 * Plain GET over node:http(s). Deliberately not the global `fetch`: other
 * plugins (e.g. dsh-model-think-level) wrap it and rewrite the API key on
 * requests to a configured model route, which would query the wrong key.
 */
function rawGet(url, headers) {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const lib = u.protocol === 'http:' ? http : https
    const req = lib.request(u, { method: 'GET', headers, timeout: TIMEOUT_MS }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const status = res.statusCode ?? 0
        resolve({ status, ok: status >= 200 && status < 300, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') })
      })
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
    req.end()
  })
}

// Compare parsed HTTP sites, preserving reverse-proxy mounts. Only the known
// terminal API version is removable; aliases and other paths are not trusted.
export function baseOf(baseURL) {
  try {
    const url = new URL(String(baseURL).trim())
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return undefined
    const path = url.pathname.replace(/\/+$/, '').replace(/\/v1$/, '')
    return url.origin + path
  } catch {
    return undefined
  }
}

/** Split one /v1/usage body into subscription, API-key and wallet parts. */
function parseUsage(data, now) {
  const out = { unit: data.unit ?? 'USD', planName: data.planName, isValid: data.isValid }

  if (data.mode === 'quota_limited') {
    out.status = data.status
    out.api = {
      limited: true,
      expiresAt: data.expires_at,
      quota: data.quota && num(data.quota.limit) !== undefined
        ? { used: num(data.quota.used) ?? 0, limit: num(data.quota.limit), remaining: num(data.quota.remaining) }
        : undefined,
      windows: Array.isArray(data.rate_limits)
        ? data.rate_limits
            .filter((r) => num(r.limit) !== undefined)
            .map((r) => ({
              key: String(r.window),
              used: num(r.used) ?? 0,
              limit: num(r.limit),
              remaining: num(r.remaining),
              resetAt: r.reset_at,
            }))
        : [],
    }
    return out
  }

  out.api = { limited: false }
  if (data.balance !== undefined) {
    out.planName = undefined
    out.wallet = { balance: num(data.balance) }
    return out
  }

  const sub = data.subscription
  const expiresAt = time(sub?.expires_at)
  const weeklyStart = time(sub?.weekly_window_start)
  const periods = []
  if (sub) {
    const add = (key, used, limit, resetAt, estimated) => {
      const l = num(limit)
      if (l === undefined) return
      const u = num(used) ?? 0
      periods.push({ key, used: u, limit: l, remaining: Math.max(0, l - u), resetAt: iso(resetAt), estimated })
    }
    add('daily', sub.daily_usage_usd, sub.daily_limit_usd, nextMidnight(now), false)
    add('weekly', sub.weekly_usage_usd, sub.weekly_limit_usd, nextRolling(weeklyStart, 7 * DAY, now), false)
    add('monthly', sub.monthly_usage_usd, sub.monthly_limit_usd, estimateMonthly(expiresAt, weeklyStart, now), true)
  }
  out.subscription = {
    remaining: num(data.remaining),
    hasDetail: sub !== undefined,
    expiresAt: iso(expiresAt),
    periods,
  }
  return out
}

/**
 * @param {object} ctx - the account component's plugin context (needs `connection`).
 * @param {object} config - cacheSeconds, refreshSeconds, rechargeUrl, renewUrl, providers, plans.
 * @param {{ port: () => object | undefined }} options - the ai2e port of this same component (the signed-in user's grant).
 */
export function applyBalance(ctx, config = {}, { port } = {}) {
  const cacheMs = Math.max(0, Number(config.cacheSeconds ?? 20)) * 1000
  const refreshSeconds = Math.max(10, Number(config.refreshSeconds ?? 60) || 60)
  /** @type {Map<string, { at: number, value: Promise<object> }>} */
  const cache = new Map()

  function providerProfiles() {
    let discovered = {}
    try {
      const editor = ctx.get('configEditor')
      const entry = editor?.entries().find((e) => e?.options?.name === PI_AI)
      discovered = entry?.options?.config?.providers ?? {}
    } catch {
      discovered = {}
    }
    return { ...discovered, ...(config.providers ?? {}) }
  }

  function defaultProvider() {
    try {
      return ctx.get('agentDefaultModel')?.currentSelection()?.provider
    } catch {
      return undefined
    }
  }

  async function resolveKey(ref) {
    if (typeof ref !== 'string' || ref === '') return undefined
    try {
      const hit = await ctx.credentials?.resolve(ref)
      if (hit?.value) return hit.value
    } catch {
      // fall through to the process environment
    }
    return process.env[ref] || undefined
  }

  /** GET one ai2e endpoint with an API key. */
  async function call(base, path, key) {
    let response
    try {
      response = await rawGet(`${base}${path}`, { authorization: `Bearer ${key}`, accept: 'application/json' })
    } catch (error) {
      return { ok: false, reason: 'error', message: 'ai2e request failed' }
    }
    const text = response.text
    let data
    try {
      data = JSON.parse(text)
    } catch {
      data = undefined
    }
    if (response.status === 404 || (response.ok && (data === undefined || typeof data !== 'object'))) {
      return { ok: false, reason: 'unsupported' }
    }
    if (!response.ok) {
      // Upstream errors can echo request keys or account details.
      return { ok: false, reason: 'error', message: `HTTP ${response.status}` }
    }
    return { ok: true, data }
  }

  /**
   * The signed-in account's wallet balance through the Workbench account component, when it serves `base`.
   * Without a balance it says why (fixed public reasons only): `account-unavailable` (no usable account component),
   * `site-mismatch` (the account component serves a different or invalid site),
   * `login` (ai2e is not authorized or the grant was rejected), `error` (the read failed).
   */
  async function accountWallet(base) {
    let account
    let accountBase
    try {
      account = port?.()
      if (!account || typeof account.session !== 'function' || typeof account.base !== 'function') return { reason: 'account-unavailable' }
      accountBase = baseOf(account.base())
    } catch {
      return { reason: 'account-unavailable' }
    }
    if (!accountBase || accountBase !== base) return { reason: 'site-mismatch' }
    try {
      const profile = await account.session((c) => c.read('user_get_profile'))
      const balance = num(profile?.balance)
      return balance === undefined ? { reason: 'error' } : { balance, source: 'account' }
    } catch (error) {
      return { reason: error?.code === 'LOGIN_REQUIRED' || error?.code === 'UNAUTHORIZED' ? 'login' : 'error' }
    }
  }

  /** Wallet balance from the account component, else from another wallet-mode route on the same ai2e. */
  async function findWallet(base, currentKey, now) {
    const fromAccount = await accountWallet(base)
    if (fromAccount.balance !== undefined) return fromAccount
    const tried = new Set([currentKey])
    for (const [id, profile] of Object.entries(providerProfiles())) {
      if (!profile?.baseURL || baseOf(profile.baseURL) !== base) continue
      const key = await resolveKey(profile.apiKeyEnv)
      if (!key || tried.has(key)) continue
      tried.add(key)
      const usage = await call(base, '/v1/usage', key)
      if (!usage.ok) continue
      const parsed = parseUsage(usage.data, now)
      if (parsed.wallet) return { ...parsed.wallet, source: id }
    }
    return { unavailable: true, reason: fromAccount.reason }
  }

  /** @type {Map<string, { at: number, value: Promise<object> }>} */
  const linkCache = new Map()

  /** Recharge / renew page URLs: plugin config, then the site's public settings, then {base}/purchase. */
  async function embeddable(url) {
    try {
      const r = await rawGet(url, { accept: 'text/html' })
      const xfo = String(r.headers?.['x-frame-options'] ?? '').trim()
      if (xfo) return false
      const csp = String(r.headers?.['content-security-policy'] ?? '')
      const m = /frame-ancestors([^;]*)/i.exec(csp)
      if (m && !/(^|\s)\*(\s|$)/.test(m[1])) return false
      return true
    } catch {
      return true
    }
  }

  function siteLinks(base) {
    const hit = linkCache.get(base)
    if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.value
    const value = (async () => {
      const fallback = `${base}/purchase`
      let settings = {}
      let read = false
      try {
        const r = await rawGet(`${base}/api/v1/settings/public`, { accept: 'application/json' })
        if (r.ok) { settings = JSON.parse(r.text)?.data ?? {}; read = true }
      } catch {
        settings = {}
      }
      // Payment is available only when the site says so; an unreadable site counts as unavailable.
      const payment = read && settings.payment_enabled === true ? 'enabled' : read && settings.payment_enabled === false ? 'disabled' : 'unknown'
      const http = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : undefined)
      const links = {
        recharge: http(config.rechargeUrl) ?? http(settings.balance_low_notify_recharge_url) ?? fallback,
        renew:
          http(config.renewUrl) ??
          (settings.purchase_subscription_enabled ? http(settings.purchase_subscription_url) : undefined) ??
          fallback,
      }
      // A page that forbids framing (X-Frame-Options / CSP frame-ancestors) cannot
      // load in the Web sidebar browser's iframe; the client then opens a new window.
      const blocked = []
      for (const url of new Set([links.recharge, links.renew])) {
        if (!(await embeddable(url))) blocked.push(url)
      }
      return { ...links, noFrame: blocked, payment }
    })()
    linkCache.set(base, { at: Date.now(), value })
    return value
  }

  async function build(provider) {
    const profile = providerProfiles()[provider]
    if (!profile || !profile.baseURL) return { ok: false, reason: 'not-configured', provider }
    const key = await resolveKey(profile.apiKeyEnv)
    if (!key) return { ok: false, reason: 'no-key', provider }
    const base = baseOf(profile.baseURL)
    if (!base) return { ok: false, reason: 'not-configured', provider }

    const linksPromise = siteLinks(base)
    const [usage, billing] = await Promise.all([call(base, '/v1/usage', key), call(base, '/v1/sub2api/billing', key)])
    if (!usage.ok) return { ...usage, provider }
    const now = Date.now()
    const parsed = parseUsage(usage.data, now)
    const wallet = parsed.wallet ? { ...parsed.wallet, source: provider } : await findWallet(base, key, now)
    const multiplier = billing.ok ? num(billing.data?.effective_rate_multiplier) : undefined
    const links = await linksPromise
    return { ok: true, provider, ...parsed, wallet, multiplier, links, refreshSeconds, fetchedAt: now }
  }

  function cached(provider, force) {
    const hit = cache.get(provider)
    if (!force && hit && Date.now() - hit.at < cacheMs) return hit.value
    const value = build(provider).catch((error) => ({
      ok: false,
      reason: 'error',
      provider,
      message: 'ai2e request failed',
    }))
    cache.set(provider, { at: Date.now(), value })
    return value
  }

  const json = (body) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    })

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: ROUTE,
        methods: ['GET'],
        // DSH routes without a request-body mode answer 400 before the handler runs.
        requestBody: 'buffered',
        fetch: async (request) => {
          const url = new URL(request.url)
          const provider = url.searchParams.get('provider') || defaultProvider()
          return json(provider ? await cached(provider, url.searchParams.get('force') === '1') : { ok: false, reason: 'not-configured' })
        },
      }),
    'ai2e-balance: route',
  )

  // Personal plan, usage and Agents through the Workbench account component (A4A-2137).
  /**
   * Gateway `/v1/usage` reports (per-day and per-model aggregates) of every distinct API key DSH holds for
   * `base`, i.e. the model routes' keys. These are API-key calls, not panel calls, so they do
   * not count against ai2e's heavy-query limit. Keys stay on the Host.
   */
  async function keyReports(base, range) {
    // secret -> ai2e group of the DSH route holding it (routes the account component adds are named by group, `-k<key>` for a group's further keys).
    const secrets = new Map()
    for (const [id, profile] of Object.entries(providerProfiles())) {
      if (!profile?.baseURL || baseOf(profile.baseURL) !== base) continue
      const key = await resolveKey(profile.apiKeyEnv)
      if (!key) continue
      const group = /^(?:account|ai4a)-s2a-([1-9][0-9]*)(?:-k[1-9][0-9]*)?$/.exec(id)
      if (!secrets.has(key) || secrets.get(key) === undefined) secrets.set(key, group ? Number(group[1]) : undefined)
    }
    // include_totals=false: the reports need only the range's daily and model aggregates; the today / all-time totals
    // ai2e computes otherwise scan the key's whole history (older sites ignore the parameter).
    const query = new URLSearchParams({ days: String(range.days), timezone: range.timeZone, start_date: range.start, end_date: range.end, include_totals: 'false' })
    const entries = [...secrets]
    const replies = await Promise.all(entries.map(([key]) => call(base, '/v1/usage?' + query, key)))
    return replies.flatMap((r, i) => r.ok ? [{
      // Unrestricted keys report where they bill (as parseUsage reads them): a wallet balance, else a subscription.
      // Keys with their own limits do not say; the route's group decides.
      mode: r.data.mode === 'quota_limited' ? undefined : r.data.balance !== undefined ? 'wallet' : 'subscription',
      groupId: entries[i][1],
      daily_usage: r.data.daily_usage,
      model_stats: r.data.model_stats,
    }] : [])
  }
  const account = createAccountHandler({ port, config, siteLinks, keyReports })
  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: ACCOUNT_ROUTE,
        methods: ['GET', 'POST'],
        requestBody: 'buffered',
        fetch: async (request) => {
          let body
          if (request.method === 'POST') {
            try { body = await request.json() } catch { return json({ ok: false, reason: 'invalid' }) }
          }
          return json(await account(request.method, new URL(request.url), body))
        },
      }),
    'ai2e-balance: account route',
  )
}
