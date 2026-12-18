/**
 * Pure normalization and aggregation for the personal ai2e account page
 * (plan, usage and Agents). Every function takes explicit ai2e payloads and
 * returns plain JSON; nothing here does I/O, so the Host route and the tests
 * share one definition of each number.
 *
 * Money is USD as ai2e reports it, except plan prices, which carry their own
 * currency. Unknown values stay `undefined` (never 0) and are counted apart.
 */

const MICRO = 1e6

function num(value) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}
function text(value, max = 200) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined
}
function iso(value) {
  if (typeof value !== 'string' || !value) return undefined
  const t = Date.parse(value)
  return Number.isNaN(t) ? undefined : new Date(t).toISOString()
}
const isId = (value) => Number.isSafeInteger(value) && value > 0
/** Sum in micro-dollars so many small costs add up exactly. */
const toMicro = (value) => Math.round(value * MICRO)
const fromMicro = (value) => value / MICRO

/** List payload of a paginated ai2e tool: an array, or `{ items, total }`. */
export function listOf(data) {
  if (Array.isArray(data)) return { items: data, total: data.length }
  const items = Array.isArray(data?.items) ? data.items : Array.isArray(data?.list) ? data.list : []
  const total = num(data?.total)
  return { items, total: total !== undefined && total >= items.length ? total : undefined }
}

// ---------- plans ----------

/** One plan as the ai2e purchase page lists it (2026-11-24): USD, per period, with the group's limits. */
const plan = (id, name, platform, price, originalPrice, months, daily, weekly, monthly) =>
  ({ id, name, platform, price, originalPrice, currency: 'USD', months, rate: 0.2, limits: { daily, weekly, monthly }, groupIds: [] })
const TIERS = [
  ['basic', 'Basic Monthly Plan', 10, 20, 1, 5, 10, 20],
  ['standard', 'Standard Monthly Plan', 22.5, 50, 1, 12.5, 25, 50],
  ['plus', 'Plus Monthly Plan', 40, 100, 1, 25, 50, 100],
  ['pro', 'Pro Monthly Plan', 70, 200, 1, 50, 100, 200],
  ['pro-quarterly', 'Pro Quarterly Plan', 180, 600, 3, 50, 100, 200],
  ['max', 'Max Monthly Plan', 125, 500, 1, 100, 200, 500],
]

/**
 * Default plans: the ai2e purchase page (s2a.outself.top/purchase) on 2026-11-24, Claude (Anthropic) and
 * Codex (OpenAI) at the same prices. The purchase page stays authoritative; the account page says so.
 */
export const DEFAULT_PLANS = Object.freeze([
  ...TIERS.map(([id, name, ...rest]) => plan('claude-' + id, 'Claude ' + name, 'anthropic', ...rest)),
  ...TIERS.map(([id, name, ...rest]) => plan('codex-' + id, 'Codex ' + name, 'openai', ...rest)),
])

const money = (value) => {
  const n = num(value)
  return n !== undefined && n >= 0 ? n : undefined
}

/**
 * Plans from the plugin config, falling back to the defaults. A plan is dropped
 * when it has no id or name; a price or limit that is not a non-negative number
 * becomes `undefined` (shown as unpriced / unlimited, never as 0).
 */
export function normalizePlans(config) {
  const source = Array.isArray(config?.plans) && config.plans.length ? config.plans : DEFAULT_PLANS
  const plans = []
  const seen = new Set()
  for (const raw of source) {
    const id = text(raw?.id, 60)
    const name = text(raw?.name, 80)
    if (!id || !name || seen.has(id)) continue
    seen.add(id)
    const months = num(raw.months)
    const limits = raw.limits && typeof raw.limits === 'object' ? raw.limits : {}
    plans.push({
      id,
      name,
      platform: text(raw.platform, 40)?.toLowerCase(),
      price: money(raw.price),
      originalPrice: money(raw.originalPrice),
      currency: text(raw.currency, 8) ?? 'USD',
      months: Number.isInteger(months) && months > 0 ? months : 1,
      rate: money(raw.rate),
      limits: { daily: money(limits.daily), weekly: money(limits.weekly), monthly: money(limits.monthly) },
      groupIds: Array.isArray(raw.groupIds) ? raw.groupIds.filter(isId) : [],
      ...(text(raw.groupName, 100) ? { groupName: text(raw.groupName, 100) } : {}),
    })
  }
  return { plans }
}

const PERIOD_UNITS = { day: ['day', 1], days: ['day', 1], week: ['week', 7], weeks: ['week', 7], month: ['month', 30], months: ['month', 30], year: ['year', 365], years: ['year', 365] }

/** A plan's validity as ai2e stores it (`validity_days` counted in `validity_unit`); 12 months reads as a year. */
function periodOf(count, unit) {
  const n = num(count)
  const known = PERIOD_UNITS[typeof unit === 'string' ? unit.trim().toLowerCase() : 'days']
  if (!known || !Number.isInteger(n) || n <= 0) return undefined
  const [name, days] = known
  if (name === 'month' && n % 12 === 0) return { count: n / 12, unit: 'year', days: (n / 12) * 365 }
  return { count: n, unit: name, days: n * days }
}

/**
 * Plans for sale as ai2e lists them (`user_list_subscription_plans`, `GET /payment/plans` through the
 * ai4e-mcp plugin), in ai2e's order. Each plan names its subscription group, so the current plan is found
 * by group id, never guessed. A group's limits are known only for groups the user can see
 * (`user_list_groups`: their own subscriptions and pay-as-you-go groups); elsewhere `limits` stays undefined.
 * Returns undefined when the payload is not a plan list, so the caller keeps its configured plans.
 */
export function plansFromAi2e(data, groups) {
  const { items } = listOf(data)
  if (!Array.isArray(data) && !Array.isArray(data?.items) && !Array.isArray(data?.list)) return undefined
  const limitsOf = new Map()
  for (const g of listOf(groups).items) {
    if (!isId(g?.id)) continue
    limitsOf.set(g.id, { daily: money(g.daily_limit_usd), weekly: money(g.weekly_limit_usd), monthly: money(g.monthly_limit_usd) })
  }
  const plans = []
  const seen = new Set()
  const ordered = items.filter((raw) => raw && typeof raw === 'object' && isId(raw.id) && raw.for_sale !== false)
    .map((raw, index) => ({ raw, index }))
    .sort((a, b) => (num(a.raw.sort_order) ?? 0) - (num(b.raw.sort_order) ?? 0) || a.index - b.index)
  for (const { raw } of ordered) {
    const id = String(raw.id)
    const name = text(raw.name, 80)
    const groupId = isId(raw.group_id) ? raw.group_id : undefined
    if (!name || seen.has(id)) continue
    seen.add(id)
    const period = periodOf(raw.validity_days, raw.validity_unit)
    const catalog = raw.subscription_catalog && typeof raw.subscription_catalog === 'object' ? raw.subscription_catalog : undefined
    const section = text(catalog?.agent, 40) ? { key: text(catalog.agent, 40).toLowerCase(), label: text(catalog.agent_label, 40) } : undefined
    const tier = section && text(catalog.tier, 40) ? { key: text(catalog.tier, 40).toLowerCase(), label: text(catalog.tier_label, 40) } : undefined
    const duration = tier && text(catalog.duration, 40)
      ? { key: text(catalog.duration, 40).toLowerCase(), label: text(catalog.duration_label, 40), ...(catalog.renewal === true ? { renewal: true } : {}) }
      : undefined
    plans.push({
      id,
      name,
      platform: text(raw.group_platform, 40)?.toLowerCase(),
      price: money(raw.price),
      originalPrice: money(raw.original_price),
      currency: text(raw.currency, 8) ?? 'USD',
      months: period?.unit === 'month' ? period.count : period?.unit === 'year' ? period.count * 12 : 1,
      ...(period ? { period: { count: period.count, unit: period.unit }, days: period.days } : {}),
      rate: money(raw.rate_multiplier),
      limits: groupId !== undefined ? limitsOf.get(groupId) : undefined,
      groupIds: groupId !== undefined ? [groupId] : [],
      ...(text(raw.group_name, 100) ? { groupName: text(raw.group_name, 100) } : {}),
      ...(section ? { section } : {}),
      ...(tier ? { tier } : {}),
      ...(duration ? { duration } : {}),
    })
  }
  return { plans, source: 'ai2e' }
}

const PLATFORM_SECTIONS = new Set(['anthropic', 'openai'])

/**
 * The plans for sale merged into offer cards: one card per Agent and tier, holding that tier's durations (monthly,
 * quarterly, …) as options, in the catalog's order. ai2e's plan card (`subscription_catalog`) names the Agent, tier
 * and duration; a plan outside it is merged with the other plans of its subscription group (one group is one tier
 * sold for several periods), or else with plans of the same name without the period. Cards are grouped into
 * sections by Agent, else by platform. Subscriptions play no part: what the user has is shown elsewhere.
 */
export function offerSections(catalog) {
  const sections = []
  const cards = new Map()
  for (const plan of catalog?.plans ?? []) {
    const platform = PLATFORM_SECTIONS.has(plan.platform) ? plan.platform : 'other'
    const sectionKey = plan.section?.key ?? platform
    let section = sections.find((s) => s.key === sectionKey)
    if (!section) sections.push(section = { key: sectionKey, ...(plan.section?.label ? { label: plan.section.label } : {}), ...(plan.section ? {} : { platform }), cards: [] })
    const cardKey = sectionKey + '|' + (plan.tier ? 'tier:' + plan.tier.key
      : plan.groupIds.length === 1 ? 'group:' + plan.groupIds[0]
        : 'name:' + (groupKeyOf(plan.groupName ?? plan.name) ?? plan.id))
    let card = cards.get(cardKey)
    if (!card) {
      card = {
        key: cardKey,
        name: plan.tier?.label ?? plan.groupName ?? plan.name,
        platform: plan.platform,
        rate: plan.rate,
        limits: plan.limits,
        options: [],
      }
      cards.set(cardKey, card)
      section.cards.push(card)
    }
    // Plans of one card share a group, so its rate and limits; fill them from whichever plan reports them.
    if (card.rate === undefined) card.rate = plan.rate
    if (card.limits === undefined) card.limits = plan.limits
    card.options.push({
      planId: plan.id,
      name: plan.name,
      ...(plan.duration?.label ? { label: plan.duration.label } : {}),
      ...(plan.duration?.renewal ? { renewal: true } : {}),
      price: plan.price,
      originalPrice: plan.originalPrice,
      currency: plan.currency,
      months: plan.months,
      ...(plan.period ? { period: plan.period } : {}),
      groupIds: plan.groupIds,
    })
  }
  return sections
}

const REFUNDED = new Set(['REFUNDED'])

/**
 * Paid subscription orders (`user_list_payment_orders`, newest first): plan, group and paid time of each order
 * that was paid and not refunded. Nothing else of an order (amounts, trade numbers) is kept.
 */
export function paidSubscriptionOrders(data) {
  const out = []
  for (const raw of listOf(data).items) {
    if (!raw || typeof raw !== 'object' || !iso(raw.paid_at)) continue
    if (raw.order_type !== undefined && raw.order_type !== 'subscription') continue
    if (REFUNDED.has(String(raw.status ?? '').toUpperCase())) continue
    const groupId = isId(raw.subscription_group_id) ? raw.subscription_group_id : undefined
    if (!isId(raw.plan_id) && groupId === undefined) continue
    out.push({ planId: isId(raw.plan_id) ? String(raw.plan_id) : undefined, groupId, days: num(raw.subscription_days), paidAt: iso(raw.paid_at) })
  }
  return out.sort((a, b) => Date.parse(b.paidAt) - Date.parse(a.paidAt))
}

// ---------- subscriptions ----------

/** One subscription period limit: `limit` undefined means unlimited. */
function period(used, limit) {
  const l = num(limit)
  return { used: num(used), limit: l !== undefined && l >= 0 ? l : undefined }
}

/**
 * Normalize `user_list_subscriptions`. Active means status "active" and not yet
 * expired at `now`. Sorted: active first, then by expiry, latest first.
 */
export function normalizeSubscriptions(data, now) {
  const { items } = listOf(data)
  const out = []
  for (const raw of items) {
    if (!raw || typeof raw !== 'object' || !isId(raw.id)) continue
    const expiresAt = iso(raw.expires_at)
    const status = text(raw.status, 40) ?? 'unknown'
    const expired = expiresAt !== undefined && Date.parse(expiresAt) <= now
    const groupId = isId(raw.group_id) ? raw.group_id : isId(raw.group?.id) ? raw.group.id : undefined
    out.push({
      id: raw.id,
      groupId,
      groupName: text(raw.group?.name, 100) ?? (groupId ? `#${groupId}` : undefined),
      platform: text(raw.group?.platform, 40),
      status: status === 'active' && expired ? 'expired' : status,
      active: status === 'active' && !expired,
      startsAt: iso(raw.starts_at),
      expiresAt,
      daily: period(raw.daily_usage_usd, raw.group?.daily_limit_usd),
      weekly: period(raw.weekly_usage_usd, raw.group?.weekly_limit_usd),
      monthly: period(raw.monthly_usage_usd, raw.group?.monthly_limit_usd),
    })
  }
  out.sort((a, b) => Number(b.active) - Number(a.active) || (Date.parse(b.expiresAt ?? '') || 0) - (Date.parse(a.expiresAt ?? '') || 0))
  return out
}

/** A plan or group name without its billing period, folded for comparison ("Claude Pro Monthly Plan" → "claude pro plan"). */
export function groupKeyOf(name) {
  if (typeof name !== 'string') return undefined
  const key = name.toLowerCase().replace(/\b(weekly|monthly|quarterly|yearly|annual)\b/g, ' ').replace(/\s+/g, ' ').trim()
  return key || undefined
}

/**
 * Whether a plan describes an active subscription. ai2e records the subscribed group, not the plan bought:
 * the plan's `groupIds` name that group, or — when the plan lists none — the plan's group name (its name without
 * the period, as the purchase page names plans after their group) equals the subscription group's name on the
 * same platform. Equal limits are not enough: another group (an internal cost plan, a trial) can carry the same
 * limits without being that plan.
 */
export function planMatches(plan, subscription) {
  if (plan.groupIds.length) return subscription.groupId !== undefined && plan.groupIds.includes(subscription.groupId)
  if (!plan.platform || plan.platform !== subscription.platform?.toLowerCase()) return false
  const key = groupKeyOf(plan.groupName ?? plan.name)
  return key !== undefined && key === groupKeyOf(subscription.groupName)
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Among plans that match one subscription (a monthly and a quarterly plan of
 * the same group), keep those whose period is closest to the subscription's
 * span from start to expiry. ai2e records the group and the dates, not the
 * plan bought; a renewal extends the expiry, so an even distance keeps all.
 */
function closestPeriod(plans, subscription) {
  if (plans.length < 2) return plans
  const start = Date.parse(subscription.startsAt ?? '')
  const end = Date.parse(subscription.expiresAt ?? '')
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return plans
  const span = (end - start) / DAY_MS
  const distance = (plan) => Math.abs((plan.days ?? plan.months * 30) - span)
  const best = Math.min(...plans.map(distance))
  return plans.filter((plan) => distance(plan) - best < 1)
}

/** The listed plans one active subscription stands for (see `currentPlans`). */
function plansOf(catalog, s, orders) {
  const bought = s.groupId !== undefined ? orders.find((o) => o.groupId === s.groupId && o.planId !== undefined) : undefined
  const plan = bought && catalog.plans.find((p) => p.id === bought.planId && (!p.groupIds.length || p.groupIds.includes(s.groupId)))
  return plan ? [plan] : closestPeriod(catalog.plans.filter((p) => planMatches(p, s)), s)
}

/**
 * Ids of the active subscriptions no listed plan stands for: a group an administrator assigned (an internal cost
 * plan, a trial) or a plan no longer for sale. The page shows them as plans of their own, so what the user has is
 * never missing from the plan list.
 */
export function unlistedSubscriptions(catalog, subscriptions, orders = []) {
  return subscriptions.filter((s) => s.active && !plansOf(catalog, s, orders).length).map((s) => s.id)
}

/**
 * The plans the user is on: for every active subscription, the plan of the latest paid order for its group when
 * that plan is listed (ai2e's own record of what was bought, `paidSubscriptionOrders`); otherwise the plans
 * matching the subscription (one per platform when subscribed to Claude and Codex), narrowed by period when
 * several share the group. Empty without an active subscription or when no plan matches (the page then shows the
 * subscription's group name).
 */
export function currentPlans(catalog, subscriptions, orders = []) {
  const ids = new Set()
  for (const s of subscriptions.filter((x) => x.active)) {
    for (const plan of plansOf(catalog, s, orders)) ids.add(plan.id)
  }
  return catalog.plans.filter((plan) => ids.has(plan.id)).map((plan) => plan.id)
}

// ---------- API keys (Agents) ----------

const KEY_STATUSES = new Set(['active', 'inactive', 'quota_exhausted', 'expired'])

/** One optional spending limit: 0 means unlimited in ai2e. */
function limit(value, used) {
  const l = num(value)
  return { limit: l !== undefined && l > 0 ? l : undefined, used: num(used) }
}

/** Normalize `user_list_api_keys`; `owned` are ids created by the DSH account component. */
export function normalizeKeys(data, owned = []) {
  const ownedSet = new Set(owned)
  const { items, total } = listOf(data)
  const keys = []
  for (const raw of items) {
    if (!raw || typeof raw !== 'object' || !isId(raw.id)) continue
    const status = text(raw.status, 40)
    const groupId = isId(raw.group_id) ? raw.group_id : undefined
    keys.push({
      id: raw.id,
      name: text(raw.name, 100) ?? `#${raw.id}`,
      groupId,
      groupName: text(raw.group?.name, 100),
      platform: text(raw.group?.platform, 40)?.toLowerCase(),
      status: status && KEY_STATUSES.has(status) ? status : 'unknown',
      dsh: ownedSet.has(raw.id),
      budget: limit(raw.quota, raw.quota_used),
      fiveHour: limit(raw.rate_limit_5h, raw.usage_5h),
      daily: limit(raw.rate_limit_1d, raw.usage_1d),
      weekly: limit(raw.rate_limit_7d, raw.usage_7d),
      lastUsedAt: iso(raw.last_used_at),
      expiresAt: iso(raw.expires_at),
    })
  }
  keys.sort((a, b) => Number(b.dsh) - Number(a.dsh) || Number(b.status === 'active') - Number(a.status === 'active') || a.id - b.id)
  return { keys, complete: total === undefined || keys.length >= total }
}

// ---------- usage ----------

/** `YYYY-MM-DD` of an instant in a time zone. */
export function dayOf(instant, timeZone) {
  const t = typeof instant === 'number' ? instant : Date.parse(instant)
  if (!Number.isFinite(t)) return undefined
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(t))
  const get = (type) => parts.find((p) => p.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** Inclusive date range for a preset ending today in `timeZone`. */
export function rangeOf(preset, now, timeZone) {
  const days = { today: 1, '7d': 7, '30d': 30 }[preset]
  if (!days) return undefined
  const end = dayOf(now, timeZone)
  // Step back whole calendar days from today's date (DST-safe: work on the date itself).
  const [y, m, d] = end.split('-').map(Number)
  const start = new Date(Date.UTC(y, m - 1, d - (days - 1)))
  return { preset, days, start: start.toISOString().slice(0, 10), end, timeZone }
}

/** Tolerance for comparing deductions (USD). */
export const COST_TOLERANCE = 0.0001

/** One usage aggregate `{ requests, tokens, cost }`; undefined when ai2e did not report it. */
export function totalsOf(raw, { requests = 'requests', tokens = 'total_tokens', cost = 'actual_cost' } = {}) {
  const r = num(raw?.[requests])
  const c = num(raw?.[cost])
  if (r === undefined || c === undefined) return undefined
  return { requests: r, tokens: num(raw?.[tokens]) ?? 0, cost: c }
}

/** Server totals for a range (`user_get_usage_stats`). */
export function statsTotals(stats) {
  return totalsOf(stats, { requests: 'total_requests', tokens: 'total_tokens', cost: 'total_actual_cost' })
}

/**
 * Usage aggregates carry `cost` (all deductions) and, where known, the part
 * billed to a plan subscription (`plan`) and to the wallet balance (`wallet`).
 * A part of `cost` in neither is of unknown billing source.
 */
const zero = () => ({ requests: 0, tokens: 0, cost: 0, plan: 0, wallet: 0 })
const addMoney = (a, b) => fromMicro(toMicro(a ?? 0) + toMicro(b ?? 0))
function addTo(target, part) {
  target.requests += part.requests
  target.tokens += part.tokens
  target.cost = addMoney(target.cost, part.cost)
  target.plan = addMoney(target.plan, part.plan)
  target.wallet = addMoney(target.wallet, part.wallet)
  return target
}

/** Attribute a whole aggregate to one billing source ('plan', 'wallet' or unknown). */
export function billed(part, billing) {
  return { ...part, plan: billing === 'plan' ? part.cost : 0, wallet: billing === 'wallet' ? part.cost : 0 }
}

/**
 * Billing source of a call in a group. ai2e bills the plan for calls in a
 * subscription-type group (and refuses them without an active subscription),
 * and the wallet for calls in a standard group. The wallet side is the one
 * known for sure: standard groups the user can use are all listed, while a
 * subscription group can drop out of the lists once its subscription is gone.
 */
export function groupBilling(groupId, walletGroups) {
  if (!isId(groupId)) return undefined
  return walletGroups.has(groupId) ? 'wallet' : 'plan'
}

/**
 * Billing source of one key's gateway report: `/v1/usage` says it for
 * unrestricted keys (`subscription` vs `balance`); for keys with their own
 * limits it does not, and the group of the DSH route holding the key decides.
 */
export function reportBilling(report, walletGroups) {
  if (report?.mode === 'subscription') return 'plan'
  if (report?.mode === 'wallet') return 'wallet'
  return groupBilling(report?.groupId, walletGroups)
}

/** Ids of the standard (pay-as-you-go) groups in `user_list_groups`: calls there are billed to the wallet. */
export function walletGroupsOf(groups) {
  return new Set(listOf(groups).items
    .filter((g) => g && isId(g.id) && g.subscription_type !== 'subscription')
    .map((g) => g.id))
}

/**
 * Whether a model aggregate has no price: tokens were used, yet both the
 * standard and the charged cost are 0. Counted apart, never shown as $0.
 */
export function priceUnknown(raw) {
  return (num(raw?.total_tokens) ?? 0) > 0 && num(raw?.cost) === 0 && num(raw?.actual_cost) === 0
}

/**
 * Sum per-key gateway reports (`/v1/usage` `model_stats` / `daily_usage`) of
 * distinct keys into model and day rows, highest deduction / newest first.
 */
export function mergeKeyReports(reports, walletGroups = new Set()) {
  const models = new Map()
  const days = new Map()
  for (const report of reports) {
    const billing = reportBilling(report, walletGroups)
    for (const raw of Array.isArray(report?.model_stats) ? report.model_stats : []) {
      const model = text(raw?.model, 200)
      const totals = totalsOf(raw)
      if (!model || !totals) continue
      const part = billed(totals, billing)
      const row = models.get(model) ?? { model, ...zero(), unknownRequests: 0 }
      addTo(row, part)
      if (priceUnknown(raw)) row.unknownRequests += part.requests
      models.set(model, row)
    }
    for (const raw of Array.isArray(report?.daily_usage) ? report.daily_usage : []) {
      const date = typeof raw?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : undefined
      const totals = totalsOf(raw)
      if (!date || !totals || totals.requests === 0) continue
      const part = billed(totals, billing)
      days.set(date, addTo(days.get(date) ?? { date, ...zero() }, part))
    }
  }
  return {
    models: [...models.values()].sort((a, b) => b.cost - a.cost || b.requests - a.requests),
    days: [...days.values()].sort((a, b) => (a.date < b.date ? 1 : -1)),
  }
}

/** `total` minus the sum of `rows`; negative parts mean the rows exceed the total. */
export function remainderOf(total, rows) {
  const sum = rows.reduce((acc, row) => addTo(acc, row), zero())
  const minus = (a, b) => (a === undefined ? undefined : fromMicro(toMicro(a) - toMicro(b)))
  return {
    requests: total.requests - sum.requests,
    tokens: total.tokens - sum.tokens,
    cost: minus(total.cost, sum.cost),
    plan: minus(total.plan, sum.plan),
    wallet: minus(total.wallet, sum.wallet),
  }
}

/** A remainder worth showing: anything left beyond rounding. */
export function hasRemainder(rest) {
  return rest.requests > 0 || rest.cost > COST_TOLERANCE
}

/** Rows exceed the total (time-zone edges, records written between reads). */
export function exceeds(rest) {
  const below = (value) => value !== undefined && value < -COST_TOLERANCE
  return rest.requests < 0 || below(rest.cost) || below(rest.plan) || below(rest.wallet)
}

/** Keys that may have usage in a range: last used on or after its first day. */
/**
 * Per key and per wallet group totals from `user_get_usage_by_key` rows (`api_key_id`, `group_id` with 0 for requests
 * without a group, `requests`, `total_tokens`, `actual_cost`). A key's `plan` / `wallet` parts follow the group of each
 * row; rows without a group bill neither known side. Undefined when the reply is not a row list.
 * @returns {{ keys: Map<number, object>, groups: Map<number, object> } | undefined}
 */
export function keyGroupUsage(data, walletGroups = new Set()) {
  const rows = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : undefined
  if (!rows) return undefined
  const keys = new Map(), groups = new Map()
  for (const row of rows) {
    const part = totalsOf(row)
    if (!part || !isId(row?.api_key_id)) continue
    const groupId = isId(row.group_id) ? row.group_id : undefined
    const add = (map, id, billing) => {
      const target = map.get(id) ?? zero()
      addTo(target, billing ? billed(part, billing) : { ...part, plan: 0, wallet: 0 })
      map.set(id, target)
    }
    add(keys, row.api_key_id, groupBilling(groupId, walletGroups))
    if (groupId !== undefined && walletGroups.has(groupId)) add(groups, groupId, 'wallet')
  }
  return { keys, groups }
}

export function usedSince(keys, start) {
  const from = Date.parse(start + 'T00:00:00Z') - 14 * 60 * 60 * 1000 // earliest zone offset
  return keys.filter((k) => k.lastUsedAt && Date.parse(k.lastUsedAt) >= from)
}

// ---------- profile ----------

/** Wallet balance from `user_get_profile`; undefined when absent. */
export function walletOf(profile) {
  const balance = num(profile?.balance)
  return balance === undefined ? undefined : { balance }
}
