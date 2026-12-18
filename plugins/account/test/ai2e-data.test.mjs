import test from 'node:test'
import assert from 'node:assert/strict'
import {
  offerSections,
  billed, currentPlans, dayOf, groupKeyOf, groupBilling, reportBilling, walletGroupsOf, DEFAULT_PLANS, exceeds, hasRemainder, listOf, mergeKeyReports, normalizeKeys, normalizePlans, paidSubscriptionOrders, plansFromAi2e, unlistedSubscriptions,
  normalizeSubscriptions, priceUnknown, rangeOf, remainderOf, statsTotals, usedSince, walletOf,
} from '../lib/ai2e-data.js'
import { createAccountHandler, pool, reasonOf } from '../lib/ai2e-route.js'

const TZ = 'Asia/Shanghai'
const SALE = [
  { id: 11, group_id: 11, group_platform: 'anthropic', group_name: 'Claude Pro Plan', name: 'Claude Pro Quarterly Plan', price: 189, original_price: 600, currency: 'USD', validity_days: 3, validity_unit: 'months', sort_order: 13, rate_multiplier: 0.2, for_sale: true },
  { id: 7, group_id: 11, group_platform: 'anthropic', group_name: 'Claude Pro Plan', name: 'Claude Pro Monthly Plan', price: 70, original_price: 200, validity_days: 1, validity_unit: 'months', sort_order: 5, rate_multiplier: 0.2,
    subscription_catalog: { title: 'Personal', agent: 'claude', agent_label: 'Claude Code', tier: 'pro', tier_label: 'Pro', duration: 'monthly', duration_label: 'Monthly' } },
  { id: 31, group_id: 11, group_platform: 'anthropic', group_name: 'Claude Pro Plan', name: 'Claude Pro Yearly Plan', price: 672, validity_days: 12, validity_unit: 'months', sort_order: 5 },
  { id: 14, group_id: 32, group_platform: 'anthropic', group_name: 'Claude Flash Plan', name: 'Claude Flash Weekly Plan', price: '4.40', validity_days: 1, validity_unit: 'weeks', sort_order: 1 },
  { id: 9, group_id: 12, name: 'Hidden', for_sale: false },
  { id: 'x', name: 'bad' },
]

const NOW = Date.parse('2026-11-24T02:00:00Z') // 10:00 in Shanghai

test('plans default to the purchase page plans and keep invalid prices or limits undefined, never zero', () => {
  const { plans } = normalizePlans({})
  assert.equal(DEFAULT_PLANS.length, 12)
  assert.deepEqual(plans.slice(0, 6).map((p) => [p.id, p.platform, p.price, p.originalPrice, p.months, p.limits.daily, p.limits.weekly, p.limits.monthly]), [
    ['claude-basic', 'anthropic', 10, 20, 1, 5, 10, 20],
    ['claude-standard', 'anthropic', 22.5, 50, 1, 12.5, 25, 50],
    ['claude-plus', 'anthropic', 40, 100, 1, 25, 50, 100],
    ['claude-pro', 'anthropic', 70, 200, 1, 50, 100, 200],
    ['claude-pro-quarterly', 'anthropic', 180, 600, 3, 50, 100, 200],
    ['claude-max', 'anthropic', 125, 500, 1, 100, 200, 500],
  ])
  assert.deepEqual(plans.slice(6).map((p) => [p.name, p.platform, p.price]), plans.slice(0, 6).map((p) => [p.name.replace('Claude', 'Codex'), 'openai', p.price]))
  assert.ok(plans.every((p) => p.currency === 'USD' && p.rate === 0.2))
  const custom = normalizePlans({ plans: [
    { id: 'a', name: 'A', platform: 'OpenAI', price: 'x', originalPrice: -1, months: 0, limits: { daily: 3, weekly: null }, groupIds: [3, 0, 'x'] },
    { id: 'a', name: 'dup' }, { name: 'no id' },
  ] }).plans
  assert.deepEqual(custom, [{ id: 'a', name: 'A', platform: 'openai', price: undefined, originalPrice: undefined, currency: 'USD', months: 1, rate: undefined, limits: { daily: 3, weekly: undefined, monthly: undefined }, groupIds: [3] }])
})

test('subscriptions mark expiry and match plans by group id, else by platform and group name', () => {
  const subs = normalizeSubscriptions({ items: [
    { id: 1, group_id: 7, status: 'active', expires_at: '2026-11-20T00:00:00Z', group: { name: 'Old', platform: 'anthropic', daily_limit_usd: 5, weekly_limit_usd: 10, monthly_limit_usd: 20 } },
    { id: 2, group_id: 9, status: 'active', expires_at: '2026-12-24T00:00:00Z', daily_usage_usd: 1.5, group: { name: 'Claude Pro Plan', platform: 'anthropic', daily_limit_usd: 50, weekly_limit_usd: 100, monthly_limit_usd: 200 } },
    { id: 3, group_id: 11, status: 'active', expires_at: '2026-12-24T00:00:00Z', group: { name: 'Codex Plus Plan', platform: 'openai', daily_limit_usd: 25, weekly_limit_usd: 50, monthly_limit_usd: 100 } },
    { id: 4, group_id: 12, status: 'active', expires_at: '2026-12-24T00:00:00Z', group: { name: 'Odd', platform: 'openai', daily_limit_usd: 1, weekly_limit_usd: null } },
    // Same limits as Codex Pro, but an internal group: not a purchasable plan.
    { id: 6, group_id: 25, status: 'active', expires_at: '2026-12-01T00:00:00Z', group: { name: 'Codex Cost Plan', platform: 'openai', daily_limit_usd: 50, weekly_limit_usd: 100, monthly_limit_usd: 200 } },
    { id: 'bad' },
  ] }, NOW)
  assert.deepEqual(subs.map((s) => [s.id, s.status, s.active]), [[2, 'active', true], [3, 'active', true], [4, 'active', true], [6, 'active', true], [1, 'expired', false]])
  assert.deepEqual(subs[0].daily, { used: 1.5, limit: 50 })
  assert.deepEqual(subs[2].weekly, { used: undefined, limit: undefined })
  // Pro monthly and quarterly share a group; the expired Basic subscription does not count; "Odd" and the cost plan match nothing.
  assert.deepEqual(currentPlans(normalizePlans({}), subs), ['claude-pro', 'claude-pro-quarterly', 'codex-plus'])
  assert.deepEqual(currentPlans(normalizePlans({}), subs.filter((s) => !s.active)), [])
  // A monthly and a quarterly plan of one group: the subscription's span decides; an even distance keeps both.
  const pro = (days) => normalizeSubscriptions([{ id: 5, group_id: 9, status: 'active', starts_at: '2026-11-20T00:00:00Z',
    expires_at: new Date(Date.parse('2026-11-20T00:00:00Z') + days * 86400000).toISOString(),
    group: { name: 'Claude Pro Plan', platform: 'anthropic', daily_limit_usd: 50, weekly_limit_usd: 100, monthly_limit_usd: 200 } }], NOW)
  assert.deepEqual(currentPlans(normalizePlans({}), pro(30)), ['claude-pro'])
  assert.deepEqual(currentPlans(normalizePlans({}), pro(90)), ['claude-pro-quarterly'])
  assert.deepEqual(currentPlans(normalizePlans({}), pro(60)), ['claude-pro', 'claude-pro-quarterly'])
  const byGroup = normalizePlans({ plans: [{ id: 'x', name: 'X', platform: 'openai', limits: { daily: 999 }, groupIds: [12] }] })
  assert.deepEqual(currentPlans(byGroup, subs), ['x'])
  // A configured group name stands in for the plan name.
  const byName = normalizePlans({ plans: [{ id: 'y', name: 'Internal', platform: 'openai', groupName: 'Codex Cost Plan' }] })
  assert.deepEqual(currentPlans(byName, subs), ['y'])
  assert.equal(groupKeyOf('Claude Pro Quarterly Plan'), 'claude pro plan')
  assert.equal(groupKeyOf(' Codex  Max Monthly Plan '), 'codex max plan')
})

test('keys become Agents with budgets; 0 limits mean unlimited', () => {
  const { keys, complete } = normalizeKeys({ items: [
    { id: 4, name: 'manual', status: 'inactive', quota: 0, quota_used: 2 },
    { id: 3, name: 'DSH · Claude', status: 'quota_exhausted', group_id: 9, group: { name: 'Claude', platform: 'Anthropic' }, quota: 5, quota_used: 5, rate_limit_1d: 1, usage_1d: 0.4 },
  ], total: 3 }, [3])
  assert.deepEqual(keys.map((k) => [k.id, k.dsh, k.status]), [[3, true, 'quota_exhausted'], [4, false, 'inactive']])
  assert.deepEqual(keys.map((k) => k.platform), ['anthropic', undefined])
  assert.deepEqual(keys[0].budget, { limit: 5, used: 5 })
  assert.deepEqual(keys[0].daily, { limit: 1, used: 0.4 })
  assert.deepEqual(keys[1].budget, { limit: undefined, used: 2 })
  assert.equal(complete, false)
})

test('gateway reports of several keys merge by model and day; unpriced models are flagged, never $0', () => {
  const m = (model, requests, cost, actual, tokens = 10) => ({ model, requests, total_tokens: tokens, cost, actual_cost: actual })
  const d = (date, requests, actual) => ({ date, requests, total_tokens: requests * 10, cost: actual, actual_cost: actual })
  const merged = mergeKeyReports([
    { model_stats: [m('claude', 2, 0.2, 0.2), m('new-model', 1, 0, 0)], daily_usage: [d('2026-11-23', 1, 0.1), d('2026-11-24', 2, 0.1), d('2026-11-22', 0, 0)] },
    { model_stats: [m('claude', 1, 0.1, 0.1), m('free', 3, 0.3, 0)], daily_usage: [d('2026-11-24', 4, 0.2)] },
    null,
    { model_stats: [{ model: '', requests: 1, actual_cost: 1 }, { model: 'x' }], daily_usage: [{ date: 'bad', requests: 1, actual_cost: 1 }] },
  ])
  assert.deepEqual(merged.models.map((r) => [r.model, r.requests, +r.cost.toFixed(6), r.unknownRequests]), [
    ['claude', 3, 0.3, 0], ['free', 3, 0, 0], ['new-model', 1, 0, 1],
  ])
  assert.deepEqual(merged.days.map((r) => [r.date, r.requests, +r.cost.toFixed(6)]), [['2026-11-24', 6, 0.3], ['2026-11-23', 1, 0.1]])
  assert.equal(priceUnknown(m('free', 3, 0.3, 0)), false)
  assert.equal(priceUnknown(m('none', 1, 0, 0, 0)), false)
})

test('remainders make every split add up to the server total', () => {
  const total = statsTotals({ total_requests: 10, total_tokens: 100, total_actual_cost: 1 })
  assert.deepEqual(total, { requests: 10, tokens: 100, cost: 1 })
  assert.equal(statsTotals({}), undefined)
  const rest = remainderOf(total, [{ requests: 3, tokens: 30, cost: 0.1 }, { requests: 2, tokens: 20, cost: 0.2 }])
  assert.deepEqual(rest, { requests: 5, tokens: 50, cost: 0.7, plan: undefined, wallet: undefined })
  assert.equal(hasRemainder(rest), true)
  assert.equal(hasRemainder(remainderOf(total, [total])), false)
  assert.equal(exceeds(remainderOf(total, [{ requests: 11, tokens: 0, cost: 1 }])), true)
  assert.equal(exceeds(rest), false)
  // With the billing split known, each part has its own remainder.
  const split = { ...total, plan: 0.6, wallet: 0.4 }
  const rows = [billed({ requests: 3, tokens: 30, cost: 0.5 }, 'plan'), billed({ requests: 1, tokens: 10, cost: 0.1 }, 'wallet'), billed({ requests: 1, tokens: 1, cost: 0.05 }, undefined)]
  assert.deepEqual(remainderOf(split, rows), { requests: 5, tokens: 59, cost: 0.35, plan: 0.1, wallet: 0.3 })
  assert.equal(exceeds(remainderOf(split, [billed({ requests: 1, tokens: 1, cost: 0.7 }, 'plan')])), true)
})

test('billing source: standard groups bill the wallet, every other group the plan; the gateway mode wins', () => {
  const wallet = walletGroupsOf({ items: [{ id: 9, subscription_type: 'subscription' }, { id: 20, subscription_type: 'standard' }, { id: 21 }, { id: 'x' }] })
  assert.deepEqual([...wallet], [20, 21])
  assert.equal(groupBilling(20, wallet), 'wallet')
  assert.equal(groupBilling(9, wallet), 'plan')
  assert.equal(groupBilling(77, wallet), 'plan') // a subscription group gone from the list
  assert.equal(groupBilling(undefined, wallet), undefined)
  assert.equal(reportBilling({ mode: 'subscription', groupId: 20 }, wallet), 'plan')
  assert.equal(reportBilling({ mode: 'wallet', groupId: 9 }, wallet), 'wallet')
  assert.equal(reportBilling({ groupId: 20 }, wallet), 'wallet')
  assert.equal(reportBilling({}, wallet), undefined)
  const merged = mergeKeyReports([
    { mode: 'subscription', model_stats: [{ model: 'claude', requests: 2, total_tokens: 20, cost: 1, actual_cost: 0.2 }], daily_usage: [{ date: '2026-11-24', requests: 2, total_tokens: 20, cost: 1, actual_cost: 0.2 }] },
    { mode: 'wallet', model_stats: [{ model: 'claude', requests: 1, total_tokens: 10, cost: 0.5, actual_cost: 0.1 }] },
    { model_stats: [{ model: 'claude', requests: 1, total_tokens: 10, cost: 0.5, actual_cost: 0.05 }] },
  ], wallet)
  assert.deepEqual(merged.models.map((m) => [m.cost, m.plan, m.wallet]), [[0.35, 0.2, 0.1]])
  assert.deepEqual(merged.days.map((d) => [d.cost, d.plan, d.wallet]), [[0.2, 0.2, 0]])
})

test('only keys used since the range began get per-key totals', () => {
  const keys = [{ id: 1, lastUsedAt: '2026-11-17T23:00:00.000Z' }, { id: 2, lastUsedAt: '2026-11-10T00:00:00.000Z' }, { id: 3 }]
  assert.deepEqual(usedSince(keys, '2026-11-18').map((k) => k.id), [1])
})

test('ranges are calendar days ending today in the given zone', () => {
  assert.equal(dayOf(NOW, TZ), '2026-11-24')
  assert.equal(dayOf(Date.parse('2026-11-23T16:30:00Z'), TZ), '2026-11-24')
  assert.deepEqual(rangeOf('today', NOW, TZ), { preset: 'today', days: 1, start: '2026-11-24', end: '2026-11-24', timeZone: TZ })
  assert.equal(rangeOf('7d', NOW, TZ).start, '2026-11-18')
  assert.equal(rangeOf('30d', Date.parse('2026-03-05T02:00:00Z'), TZ).start, '2026-02-04')
  assert.equal(rangeOf('1y', NOW, TZ), undefined)
})

test('list and wallet helpers tolerate missing data', () => {
  assert.deepEqual(listOf(null), { items: [], total: undefined })
  assert.deepEqual(listOf([1, 2]), { items: [1, 2], total: 2 })
  assert.deepEqual(listOf({ items: [1], total: 0 }), { items: [1], total: undefined })
  assert.deepEqual(walletOf({ balance: '0' }), { balance: 0 })
  assert.equal(walletOf({}), undefined)
})

// ---------- route ----------

function fakePort({ payment = 'enabled', writable = true, fail } = {}) {
  const calls = []
  const client = {
    writable: async () => writable,
    read: async (name, args) => {
      calls.push([name, args?.query?.api_key_id ?? (args?.query?.group_id ? 'g' + args.query.group_id : args?.query?.page)])
      if (fail) throw fail
      switch (name) {
        case 'user_list_subscriptions': return [{ id: 1, group_id: 9, status: 'active', expires_at: '2026-12-24T00:00:00Z', group: { name: '专业' } }]
        case 'user_get_profile': return { balance: 12.34, email: 'secret@example.com' }
        case 'user_get_usage_stats': return args.query.api_key_id === 3 ? { total_requests: 6, total_tokens: 60, total_actual_cost: 0.6 } : args.query.api_key_id ? { total_requests: 0, total_actual_cost: 0 } : args.query.group_id === 20 ? { total_requests: 1500, total_tokens: 15000, total_actual_cost: 15 } : { total_requests: 2500, total_tokens: 25000, total_actual_cost: 25 }
        case 'user_list_groups': return [{ id: 9, name: 'Claude', subscription_type: 'subscription' }, { id: 20, name: 'Pay', subscription_type: 'standard' }]
        case 'user_list_api_keys': return { items: [{ id: 3, name: 'DSH · Claude', status: 'active', group_id: 9, last_used_at: '2026-11-24T01:00:00Z' }, { id: 4, name: 'old', status: 'active', last_used_at: '2026-10-01T00:00:00Z' }, { id: 5, name: 'cli', status: 'active', last_used_at: '2026-11-20T00:00:00Z' }], total: 3 }
        default: throw new Error('unexpected ' + name)
      }
    },
    updateKey: async (id, body) => { calls.push(['update', id, body]); return {} },
  }
  return {
    calls,
    port: {
      base: () => 'https://s2a.example/',
      session: (fn) => fn(client),
      ownedKeyIds: async () => [3],
      groups: async () => ({ writable, groups: [{ id: 9, name: 'Claude', platform: 'anthropic', configured: true }, { id: 10, name: 'GPT', platform: 'openai', configured: false, protocols: ['openai-completions', 'openai-responses', 'azure-openai-responses'] }] }),
      createKey: async (body) => { calls.push(['createKey', body]); return { ok: true, created: true, name: body.name, groupId: body.groupId, limits: 'saved' } },
      open: async (ids, ...rest) => (calls.push(['open', ids, ...rest]), { results: ids.map((groupId) => groupId === 11
        ? { groupId, name: 'Pay', status: 'failed', code: 'INSUFFICIENT_BALANCE', httpStatus: 403 }
        : { groupId, name: 'GPT', status: 'added', route: 'account-s2a-10', models: 4 }) }),
    },
    links: async (base) => { calls.push(['links', base]); return { recharge: 'https://s2a.example/purchase', renew: 'https://s2a.example/purchase', noFrame: [], payment } },
  }
}
const REPORTS = [{ mode: 'subscription', model_stats: [{ model: 'claude', requests: 6, total_tokens: 60, cost: 0.6, actual_cost: 0.6 }], daily_usage: [{ date: '2026-11-24', requests: 6, total_tokens: 60, cost: 0.6, actual_cost: 0.6 }] }]
const handlerFor = (f, config = {}, reports = REPORTS) => createAccountHandler({ port: () => f.port, keyReports: async (base, range) => { f.calls.push(['reports', base, range.days]); return reports }, config: { plans: [{ id: 'pro', name: '专业', platform: 'anthropic', price: 70, groupIds: [9] }], ...config }, siteLinks: f.links, now: () => NOW, timeZone: () => TZ })
const url = (q) => new URL('http://h/api/ai2e.account?' + q)

test('overview returns plan, subscription and wallet only when payment is available', async () => {
  const f = fakePort()
  const res = await handlerFor(f)('GET', url('view=overview'))
  assert.equal(res.ok, true)
  assert.deepEqual(res.current, ['pro'])
  assert.deepEqual(res.wallet, { balance: 12.34 })
  assert.equal(res.subscriptions[0].groupName, '专业')
  assert.equal(res.payment.available, true)
  assert.doesNotMatch(JSON.stringify(res), /secret@example/)
  assert.deepEqual(f.calls.find((c) => c[0] === 'links'), ['links', 'https://s2a.example'])
  for (const payment of ['disabled', 'unknown']) {
    const off = await handlerFor(fakePort({ payment }))('GET', url('view=overview'))
    assert.equal(off.payment.available, false)
    assert.equal(off.wallet, undefined)
    assert.equal(off.subscriptions, undefined)
    assert.equal(off.current, undefined)
    assert.ok(off.plans.plans.length)
  }
})

test('usage takes totals from ai2e, splits by key and by the DSH keys\' reports, and never pages records', async () => {
  const f = fakePort()
  const res = await handlerFor(f)('GET', url('view=usage&range=7d'))
  assert.equal(res.ok, true)
  assert.deepEqual(res.total, { requests: 2500, tokens: 25000, cost: 25, plan: 10, wallet: 15 })
  assert.deepEqual(res.range, { preset: '7d', days: 7, start: '2026-11-18', end: '2026-11-24', timeZone: TZ })
  // Key 4 was last used before the range: no per-key query. Key 5 had no usage: no row.
  assert.deepEqual(f.calls.filter((c) => c[0] === 'user_get_usage_stats').map((c) => String(c[1])).sort(), ['3', '5', 'g20', 'undefined'])
  assert.ok(!f.calls.some((c) => c[0] === 'user_list_usage'))
  assert.deepEqual(res.keys.map((k) => [k.id, k.name, k.dsh, k.requests, k.plan, k.wallet]), [[3, 'DSH · Claude', true, 6, 0.6, 0]])
  assert.deepEqual(res.rest.keys, { requests: 2494, tokens: 24940, cost: 24.4, plan: 9.4, wallet: 15 })
  assert.deepEqual(res.models.map((m) => m.model), ['claude'])
  assert.deepEqual(res.rest.models, { requests: 2494, tokens: 24940, cost: 24.4, plan: 9.4, wallet: 15 })
  assert.deepEqual(res.models.map((m) => [m.plan, m.wallet]), [[0.6, 0]])
  assert.deepEqual(res.groups.map((g) => [g.id, g.name, g.requests, g.wallet]), [[20, 'Pay', 1500, 15]])
  assert.deepEqual(res.rest.groups, { requests: 1000, tokens: 10000, cost: 10, plan: 10, wallet: 0 })
  assert.deepEqual(res.days.map((d) => d.date), ['2026-11-24'])
  assert.equal(res.check.state, 'match')
  assert.deepEqual(f.calls.find((c) => c[0] === 'reports'), ['reports', 'https://s2a.example', 7])
  const over = await handlerFor(fakePort(), {}, [{ model_stats: [{ model: 'x', requests: 9999, total_tokens: 1, cost: 1, actual_cost: 1 }] }])('GET', url('view=usage&range=7d'))
  assert.equal(over.check.state, 'mismatch')
  const noReports = await createAccountHandler({ port: () => fakePort().port, siteLinks: async () => ({}), keyReports: async () => { throw new Error('x') }, now: () => NOW, timeZone: () => TZ })('GET', url('view=usage&range=today'))
  assert.equal(noReports.ok, true)
  assert.deepEqual(noReports.models, [])
  assert.equal((await handlerFor(f)('GET', url('view=usage&range=forever'))).reason, 'invalid')
})

test('usage reads every key and group in one query when ai2e offers it', async () => {
  const f = fakePort()
  const read = f.port.session
  f.port.session = (fn) => read((c) => fn({ ...c, read: async (name, args) => {
    if (name !== 'user_get_usage_by_key') return c.read(name, args)
    f.calls.push([name])
    return { items: [
      { api_key_id: 3, group_id: 9, requests: 6, total_tokens: 60, actual_cost: 0.6 },
      { api_key_id: 5, group_id: 20, requests: 1500, total_tokens: 15000, actual_cost: 15 },
      { api_key_id: 5, group_id: 0, requests: 4, total_tokens: 40, actual_cost: 0 },
      { api_key_id: 4, group_id: 9, requests: 990, total_tokens: 9900, actual_cost: 9.4 },
    ] }
  } }))
  const res = await handlerFor(f)('GET', url('view=usage&range=30d'))
  assert.equal(res.ok, true)
  // Only the range total stays a separate stats query; no per-key or per-group queries.
  assert.deepEqual(f.calls.filter((c) => c[0] === 'user_get_usage_stats').map((c) => String(c[1])), ['undefined'])
  assert.deepEqual(res.total, { requests: 2500, tokens: 25000, cost: 25, plan: 10, wallet: 15 })
  assert.deepEqual(res.keys.map((k) => [k.id, k.requests, k.plan, k.wallet]), [[5, 1504, 0, 15], [4, 990, 9.4, 0], [3, 6, 0.6, 0]])
  assert.deepEqual(res.groups.map((g) => [g.id, g.name, g.requests, g.wallet]), [[20, 'Pay', 1500, 15]])
  assert.deepEqual(res.rest.keys, { requests: 0, tokens: 0, cost: 0, plan: 0, wallet: 0 })
})

test('agents add routes for keys made on the ai2e site and sign the in-app browser in on request', async () => {
  const f = fakePort()
  const synced = []
  f.port.syncRoutes = async (keys) => { synced.push(keys); return { removed: [], added: [{ route: 'account-s2a-10', groupId: 10, keyId: 5 }] } }
  const handle = handlerFor(f)
  const res = await handle('GET', url('view=agents'))
  assert.deepEqual(synced[0].map((k) => [k.id, k.status]), [[3, 'active'], [4, 'active'], [5, 'active']])
  assert.equal(res.addedRoutes, 1)
  assert.equal(res.agents.find((a) => a.id === 5).dsh, true)
  // The group that just got a route is no longer offered.
  assert.equal(res.groups.length, 2)
  const asked = []
  f.port.webLogin = async (href) => { asked.push(href); return 'https://s2a.example/api/v1/auth/mcp/web-login?ticket=t' }
  assert.deepEqual(await handle('POST', url(''), { action: 'web.login', href: 'https://s2a.example/purchase?tab=subscription' }), { ok: true, url: 'https://s2a.example/api/v1/auth/mcp/web-login?ticket=t' })
  assert.deepEqual(asked, ['https://s2a.example/purchase?tab=subscription'])
  f.port.webLogin = async () => { throw Object.assign(new Error('x'), { code: 'UNSUPPORTED' }) }
  assert.deepEqual(await handle('POST', url(''), { action: 'web.login', href: 'https://s2a.example/purchase' }), { ok: false, reason: 'error' })
  assert.deepEqual(await handle('POST', url(''), { action: 'web.login', href: 7 }), { ok: false, reason: 'invalid' })
  assert.deepEqual(await handlerFor(fakePort())('POST', url(''), { action: 'web.login', href: 'https://s2a.example/purchase' }), { ok: false, reason: 'invalid' })
})

test('agents list keys and only not-yet-opened groups; updates pass only budget and status fields', async () => {
  const f = fakePort()
  const handle = handlerFor(f)
  const res = await handle('GET', url('view=agents'))
  assert.deepEqual(res.agents.map((a) => a.id), [3, 4, 5])
  assert.deepEqual(res.groups.map(g => g.id), [9, 10])
  // Only protocols a route can speak are passed on.
  assert.deepEqual(res.groups.map(g => g.protocols), [[], ['openai-completions', 'openai-responses']])
  assert.equal(res.writable, true)
  // Balance and top-up link decide whether pay-as-you-go groups can be opened; no other profile data leaves.
  assert.deepEqual(res.wallet, { balance: 12.34 })
  assert.deepEqual(res.links, { recharge: 'https://s2a.example/purchase', settings: 'https://s2a.example/keys', noFrame: ['https://s2a.example/keys'] })
  assert.doesNotMatch(JSON.stringify(res), /secret@example/)
  assert.equal((await handlerFor(fakePort({ payment: 'disabled' }))('GET', url('view=agents'))).wallet, undefined)
  const updated = await handle('POST', url(''), { action: 'agent.update', id: 3, status: 'inactive', name: 'evil', group_id: 1 })
  assert.equal(updated.ok, true)
  assert.equal(updated.updated, true)
  assert.deepEqual(f.calls.find(c => c[0] === 'update'), ['update', 3, { status: 'inactive' }])
  const opened = await handle('POST', url(''), { action: 'agent.open', groupIds: [10] })
  assert.deepEqual(opened, { ok: true, results: [{ groupId: 10, name: 'GPT', status: 'added' }] })
  assert.deepEqual(await handle('POST', url(''), { action: 'agent.open', groupIds: [11] }), { ok: true, results: [{ groupId: 11, name: 'Pay', status: 'failed', code: 'INSUFFICIENT_BALANCE' }] })
  assert.deepEqual(await handle('POST', url(''), { action: 'agent.open', groupIds: [] }), { ok: false, reason: 'invalid' })
  // The chosen Agent protocol is passed on; without one each group's default applies; an unknown one is refused.
  assert.deepEqual(f.calls.filter((c) => c[0] === 'open'), [['open', [10]], ['open', [11]]])
  assert.equal((await handle('POST', url(''), { action: 'agent.open', groupIds: [10], protocol: 'openai-responses' })).ok, true)
  assert.deepEqual(f.calls.filter((c) => c[0] === 'open').at(-1), ['open', [10], 'openai-responses'])
  assert.deepEqual(await handle('POST', url(''), { action: 'agent.open', groupIds: [10], protocol: 'azure-openai-responses' }), { ok: false, reason: 'invalid' })
  assert.equal((await handle('POST', url(''), { action: 'key.create', groupId: 10, name: 'k', protocol: 'openai-responses' })).created, true)
  assert.deepEqual(f.calls.find((c) => c[0] === 'createKey'), ['createKey', { groupId: 10, name: 'k', protocol: 'openai-responses' }])
  assert.deepEqual(await handle('POST', url(''), { action: 'key.create', groupId: 10, name: 'k', protocol: 'azure-openai-responses' }), { ok: false, reason: 'invalid' })
  assert.deepEqual(await handle('POST', url(''), { action: 'nope' }), { ok: false, reason: 'invalid' })
})

test('agents sync DSH routes with the complete key list and delete keys through the account component', async () => {
  const f = fakePort()
  const synced = []
  const deleted = []
  f.port.syncRoutes = async (keys) => { synced.push(keys); return { removed: [{ route: 'account-s2a-9', groupId: 9 }] } }
  f.port.deleteKey = async (id) => { deleted.push(id); return { removed: ['account-s2a-9'] } }
  const handle = handlerFor(f)
  const res = await handle('GET', url('view=agents'))
  assert.deepEqual(synced[0].map((k) => k.id), [3, 4, 5])
  assert.equal(res.removedRoutes, 1)
  assert.equal(res.deletable, true)
  // The group whose route was just removed can take a key again.
  assert.deepEqual(res.groups.map((g) => g.id), [9, 10])
  assert.deepEqual(await handle('POST', url(''), { action: 'agent.delete', id: 4 }), { ok: true })
  assert.deepEqual(deleted, [4])
  for (const id of [0, -1, '4', 1.5, undefined]) assert.deepEqual(await handle('POST', url(''), { action: 'agent.delete', id }), { ok: false, reason: 'invalid' })
  f.port.deleteKey = async () => { throw Object.assign(new Error('x'), { code: 'WRITE_PERMISSION_REQUIRED' }) }
  assert.deepEqual(await handle('POST', url(''), { action: 'agent.delete', id: 4 }), { ok: false, reason: 'readonly' })
  // A failed sync still lists the keys; an older account component cannot delete.
  f.port.syncRoutes = async () => { throw new Error('x') }
  assert.equal((await handle('GET', url('view=agents'))).removedRoutes, undefined)
  const old = fakePort()
  const plain = await handlerFor(old)('GET', url('view=agents'))
  assert.equal(plain.deletable, false)
  assert.deepEqual(await handlerFor(old)('POST', url(''), { action: 'agent.delete', id: 4 }), { ok: false, reason: 'invalid' })
})

test('offer cards merge the durations of one Agent tier, then of one group; subscriptions play no part', () => {
  const plan = (id, extra) => ({ id, name: 'P' + id, platform: 'openai', price: 1, currency: 'USD', months: 1, rate: 0.2, groupIds: [1], ...extra })
  const codex = { key: 'codex', label: 'Codex' }
  const sections = offerSections({ plans: [
    plan('1', { section: codex, tier: { key: 'pro', label: 'Pro' }, duration: { key: 'monthly', label: 'Monthly', renewal: true }, groupIds: [12] }),
    plan('2', { section: codex, tier: { key: 'plus', label: 'Plus' }, duration: { key: 'monthly', label: 'Monthly' }, groupIds: [13] }),
    plan('3', { section: codex, tier: { key: 'pro', label: 'Pro' }, duration: { key: 'yearly', label: 'Yearly' }, groupIds: [12], limits: { daily: 5 } }),
    plan('4', { name: 'Claude Max Monthly Plan', groupName: 'Claude Max', platform: 'anthropic', groupIds: [20] }),
    plan('5', { name: 'Claude Max Quarterly Plan', groupName: 'Claude Max', platform: 'anthropic', groupIds: [20], months: 3 }),
    plan('6', { name: 'Gemini', platform: 'gemini', groupIds: [] }),
  ] })
  assert.deepEqual(sections.map((s) => [s.key, s.label, s.platform, s.cards.map((c) => [c.name, c.options.map((o) => o.planId)])]), [
    ['codex', 'Codex', undefined, [['Pro', ['1', '3']], ['Plus', ['2']]]],
    ['anthropic', undefined, 'anthropic', [['Claude Max', ['4', '5']]]],
    ['other', undefined, 'other', [['Gemini', ['6']]]],
  ])
  assert.deepEqual(sections[0].cards[0].options.map((o) => [o.label, o.renewal]), [['Monthly', true], ['Yearly', undefined]])
  assert.deepEqual(offerSections(undefined), [])
})

test('errors map to fixed reasons and a missing account component is reported', async () => {
  const login = Object.assign(new Error('x'), { code: 'LOGIN_REQUIRED' })
  assert.deepEqual(await handlerFor(fakePort({ fail: login }))('GET', url('view=overview')), { ok: false, reason: 'login' })
  const upstream = Object.assign(new Error('HTTP 500 user@example.com'), { code: 'MCP_FAILED' })
  assert.deepEqual(await handlerFor(fakePort({ fail: upstream }))('GET', url('view=agents')), { ok: false, reason: 'error' })
  assert.equal(reasonOf({ code: 'WRITE_PERMISSION_REQUIRED' }), 'readonly')
  const none = createAccountHandler({ port: () => undefined, siteLinks: async () => ({}) })
  assert.deepEqual(await none('GET', url('view=overview')), { ok: false, reason: 'unavailable' })
  const throws = createAccountHandler({ port: () => { throw new Error('no service') }, siteLinks: async () => ({}) })
  assert.deepEqual(await throws('GET', url('view=overview')), { ok: false, reason: 'unavailable' })
})

test('pool keeps order and caps concurrency', async () => {
  let running = 0
  let peak = 0
  const tasks = Array.from({ length: 9 }, (_, i) => async () => {
    running++; peak = Math.max(peak, running)
    await new Promise((r) => setTimeout(r, 5))
    running--
    return i
  })
  assert.deepEqual(await pool(tasks, 4), [0, 1, 2, 3, 4, 5, 6, 7, 8])
  assert.equal(peak, 4)
  assert.deepEqual(await pool([], 4), [])
})

test('the plan / wallet split stays unknown when a standard group total is missing or there are too many groups', async () => {
  const run = async (groups, failGroup) => {
    const port = {
      base: () => 'https://s2a.example', ownedKeyIds: async () => [],
      session: (fn) => fn({
        writable: async () => true,
        read: async (name, args) => {
          if (name === 'user_list_groups') return groups
          if (name === 'user_list_api_keys') return { items: [], total: 0 }
          if (failGroup && args?.query?.group_id === failGroup) throw new Error('rate limited')
          return { total_requests: 10, total_tokens: 100, total_actual_cost: args?.query?.group_id ? 0 : 1 }
        },
      }),
    }
    return createAccountHandler({ port: () => port, siteLinks: async () => ({}), now: () => NOW, timeZone: () => TZ })('GET', url('view=usage&range=7d'))
  }
  const failed = await run([{ id: 20, subscription_type: 'standard' }], 20)
  assert.deepEqual([failed.total.plan, failed.total.wallet], [undefined, undefined])
  const many = await run(Array.from({ length: 21 }, (_, i) => ({ id: i + 1, subscription_type: 'standard' })))
  assert.deepEqual([many.total.plan, many.total.wallet], [undefined, undefined])
  const none = await run([{ id: 9, subscription_type: 'subscription' }])
  assert.deepEqual([none.total.plan, none.total.wallet], [1, 0])
})

test('ai2e plans keep its order, periods and groups; limits only where the group is visible', () => {
  const { plans, source } = plansFromAi2e({ items: SALE }, [{ id: 11, daily_limit_usd: 50, weekly_limit_usd: 100, monthly_limit_usd: '200' }])
  assert.equal(source, 'ai2e')
  assert.deepEqual(plans.map((p) => [p.id, p.period, p.days, p.months, p.groupIds, p.price]), [
    ['14', { count: 1, unit: 'week' }, 7, 1, [32], 4.4],
    ['7', { count: 1, unit: 'month' }, 30, 1, [11], 70],
    ['31', { count: 1, unit: 'year' }, 365, 12, [11], 672],
    ['11', { count: 3, unit: 'month' }, 90, 3, [11], 189],
  ])
  assert.deepEqual(plans[1].limits, { daily: 50, weekly: 100, monthly: 200 })
  assert.equal(plans[0].limits, undefined)
  assert.deepEqual(plans[1].section, { key: 'claude', label: 'Claude Code' })
  assert.equal(plans[3].originalPrice, 600)
  assert.equal(plansFromAi2e(undefined), undefined)
  assert.equal(plansFromAi2e({ code: 1 }), undefined)
})

test('the current plan is the one of the latest paid, unrefunded order for the subscribed group', () => {
  const catalog = plansFromAi2e(SALE)
  const subs = normalizeSubscriptions([
    { id: 1, group_id: 11, status: 'active', starts_at: '2026-11-01T00:00:00Z', expires_at: '2027-02-01T00:00:00Z', group: { name: 'Claude Pro Plan', platform: 'anthropic' } },
    { id: 2, group_id: 24, status: 'active', expires_at: '2026-12-31T00:00:00Z', group: { name: 'Claude Cost Plan', platform: 'anthropic' } },
  ], NOW)
  const orders = paidSubscriptionOrders({ items: [
    { plan_id: 7, subscription_group_id: 11, paid_at: '2026-10-01T00:00:00Z', status: 'COMPLETED', order_type: 'subscription', pay_amount: 70, out_trade_no: 'secret' },
    { plan_id: 31, subscription_group_id: 11, paid_at: '2026-11-20T00:00:00Z', status: 'REFUNDED', order_type: 'subscription' },
    { plan_id: 11, subscription_group_id: 11, paid_at: '2026-11-01T00:00:00Z', status: 'COMPLETED', order_type: 'subscription' },
    { plan_id: 99, subscription_group_id: 11, status: 'PENDING', order_type: 'subscription' },
    { amount: 10, paid_at: '2026-11-02T00:00:00Z', order_type: 'balance' },
  ] })
  assert.deepEqual(orders, [
    { planId: '11', groupId: 11, days: undefined, paidAt: '2026-11-01T00:00:00.000Z' },
    { planId: '7', groupId: 11, days: undefined, paidAt: '2026-10-01T00:00:00.000Z' },
  ])
  // Quarterly bought: only it is current; the cost-plan group matches no plan for sale.
  assert.deepEqual(currentPlans(catalog, subs, orders), ['11'])
  // The assigned cost plan is listed apart, as the user's own plan.
  assert.deepEqual(unlistedSubscriptions(catalog, subs, orders), [2])
  // Without orders the group decides, narrowed by the subscription's span (92 days: quarterly).
  assert.deepEqual(currentPlans(catalog, subs), ['11'])
  // An order for a plan no longer listed falls back to the group.
  assert.deepEqual(currentPlans(catalog, subs, [{ planId: '500', groupId: 11, paidAt: '2026-11-01T00:00:00.000Z' }]), ['11'])
})

test('overview lists ai2e plans and marks the bought one; configured plans and missing tools keep the old path', async () => {
  const tools = {
    user_list_subscription_plans: () => SALE,
    user_list_groups: () => [{ id: 9, daily_limit_usd: 1 }],
    user_list_payment_orders: (args) => { assert.deepEqual(args, { query: { page: 1, page_size: 20 } }); return { items: [{ plan_id: 7, subscription_group_id: 11, paid_at: '2026-11-01T00:00:00Z', status: 'COMPLETED' }], total: 1 } },
  }
  const port = (extra) => ({
    base: () => 'https://s2a.example',
    session: (fn) => fn({
      writable: async () => false,
      read: async (name, args) => {
        if (name === 'user_list_subscriptions') return [{ id: 1, group_id: 11, status: 'active', expires_at: '2026-12-24T00:00:00Z', group: { name: 'Claude Pro Plan', platform: 'anthropic' } }]
        if (name === 'user_get_profile') return { balance: 1 }
        if (extra[name]) return extra[name](args)
        throw Object.assign(new Error('unknown tool'), { code: 'MCP_FAILED' })
      },
    }),
  })
  const links = async () => ({ recharge: 'r', renew: 'r', noFrame: [], payment: 'enabled' })
  const live = await createAccountHandler({ port: () => port(tools), siteLinks: links, now: () => NOW, timeZone: () => TZ })('GET', url('view=overview'))
  assert.equal(live.plans.source, 'ai2e')
  assert.deepEqual(live.current, ['7'])
  assert.deepEqual(live.unlisted, [])
  assert.doesNotMatch(JSON.stringify(live), /orders|paid_at/)
  const old = await createAccountHandler({ port: () => port({}), siteLinks: links, now: () => NOW, timeZone: () => TZ })('GET', url('view=overview'))
  assert.equal(old.plans.source, undefined)
  assert.equal(old.plans.plans.length, DEFAULT_PLANS.length)
  // Built-in plans match by group name (monthly and quarterly: no start date to narrow by).
  assert.deepEqual(old.current, ['claude-pro', 'claude-pro-quarterly'])
  const configured = await createAccountHandler({ port: () => port(tools), config: { plans: [{ id: 'mine', name: 'Mine', groupIds: [11] }] }, siteLinks: links, now: () => NOW, timeZone: () => TZ })('GET', url('view=overview'))
  assert.deepEqual(configured.plans.plans.map((p) => p.id), ['mine'])
  assert.deepEqual(configured.current, ['mine'])
})
