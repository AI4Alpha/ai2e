import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'
import { applyBalance, baseOf } from '../lib/balance.js'

const client = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const flatten = (node) => Array.isArray(node) ? node.flatMap(flatten) : node && typeof node === 'object' ? [node, ...flatten(node.children ?? [])] : [node]

function clientHarness() {
  let plugin
  let values = [], cursor = 0, effects = []
  const React = {
    createElement(type, props, ...children) { return typeof type === 'function' ? type(props ?? {}) : { type, props: props ?? {}, children } },
    useState(initial) { const i = cursor++; if (!(i in values)) values[i] = typeof initial === 'function' ? initial() : initial; return [values[i], (v) => { values[i] = typeof v === 'function' ? v(values[i]) : v }] },
    useRef(initial) { const i = cursor++; return values[i] ??= { current: initial } },
    useEffect(fn) { effects.push(fn) },
  }
  const context = { window: { __ModuleLoader__: { load(mod) { plugin = mod.factory((name) => name === 'react' ? React : {}) } } }, AbortController }
  const instrumented = client.replace("    return {\n      invalidateAccountViews,", "    globalThis.testViews = { Details, WalletSection };\n    return {\n      invalidateAccountViews,")
  vm.runInNewContext(instrumented, context)
  const registrations = new Map(), disposers = []
  const ctx = {
    effect(fn) { disposers.push(fn()) },
    locale: { register: () => () => {}, bind: () => (key) => key },
    slots: {
      inject(_name, fn) { disposers.push(fn()) },
      register(options, render) { registrations.set(options.key ?? (options.name === 'settings.section' ? options.id : options.name), { options, render }); return () => registrations.delete(options.key ?? (options.name === 'settings.section' ? options.id : options.name)) },
    },
    get() {},
  }
  plugin.parts.balance.apply(ctx)
  return { plugin, views: context.testViews, registrations, render(fn, props) { cursor = 0; effects = []; return fn(props) }, effects: () => effects, dispose() { disposers.reverse().forEach((fn) => fn?.()) } }
}

test('the plugin registers no settings page and no lookup-key form; disposing removes its slots', () => {
  const harness = clientHarness()
  assert.deepEqual(Array.from(harness.plugin.parts.balance.inject), ['slots', 'locale'])
  for (const name of ['workbench.component.settings', 'plugins.row.config', 'ai2e-balance']) assert.equal(harness.registrations.has(name), false, name)
  // The AI2E account page is the one settings section; it has no credential form (checked below).
  assert.ok(harness.registrations.has('@dsh-local/account:ai2e'))
  assert.ok(harness.registrations.get('conversation.composer.dock'))
  assert.equal('openSettings' in harness.registrations.get('conversation.composer.dock').options.inject('fixture'), false)
  for (const forbidden of ['walletKey', '?view=settings', "type: 'password'", 'lookup key']) assert.equal(client.includes(forbidden), false, forbidden)
  harness.dispose()
  assert.equal(harness.registrations.size, 0)
})

test('balance details show the wallet without credential forms or account diagnostics', () => {
  const harness = clientHarness()
  const section = client.slice(client.indexOf('    function WalletSection('), client.indexOf('    function Details('))
  for (const forbidden of ["h('input'", "h('form'", 'fetch(', 'walletKeyEnv', '.tail', '.email']) assert.equal(section.includes(forbidden), false)
  const privateText = 'sk-fixture-secret private@example.invalid PRIVATE_ENV cret'
  const t = (key) => key
  const details = harness.render(harness.views.Details, { t, now: 0, refresh() {}, openLink() {},
    state: { status: 'ready', data: { unit: 'USD', fetchedAt: 0, provider: privateText,
      email: privateText, tail: privateText, walletKeyEnv: privateText,
      subscription: { hasDetail: true, periods: [{ key: 'daily', used: 1, limit: 5 }] },
      wallet: { balance: 25, source: 'account' }, api: { limited: false }, multiplier: 1.5,
      links: { recharge: 'https://example.invalid/top-up', renew: 'https://example.invalid/renew' } } } })
  const nodes = flatten(details)
  assert.doesNotMatch(JSON.stringify(details), /sk-fixture-secret|private@example.invalid|PRIVATE_ENV|cret/)
  assert.equal(nodes.some((node) => node?.type === 'input' || node?.type === 'form'), false)
  for (const label of ['section.subscription', 'section.wallet', 'action.recharge', 'action.renew', '$25.00']) assert.ok(nodes.includes(label), label)
  // An unlimited key has no limits section, and the rate and update lines are gone (the update time sits under the title).
  for (const label of ['section.api', 'api.unlimited', 'info.multiplier']) assert.equal(nodes.includes(label), false, label)
  assert.ok(nodes.includes('info.updated 12:00:00') || nodes.some((n) => typeof n === 'string' && n.startsWith('info.updated ')), 'update time under the title')
  for (const label of ['settings.configured', 'settings.missing', 'settings.open']) assert.equal(nodes.includes(label), false, label)
  assert.ok(nodes.some((node) => node?.props?.['aria-label'] === 'action.refresh'))
  const error = harness.render(harness.views.Details, { t, state: { status: 'error', message: privateText }, refresh() {} })
  assert.doesNotMatch(JSON.stringify(error), /sk-fixture-secret|private@example.invalid|PRIVATE_ENV|cret/)
  // The plugin-local display cache (ui-kit/local-cache.js) is the only code allowed to touch browser storage, and it stores the route result only.
  const withoutCache = client.replace(/const LocalCache = \(function \(\) \{[\s\S]*?return \{ createLocalCache \};\n\}\)\(\);/g, '')
  assert.ok(withoutCache.length < client.length, 'the cache module is inlined once')
  assert.doesNotMatch(withoutCache, /localStorage|form.mutate|wallet.tail/)
  harness.dispose()
})

function hostHarness({ credentials, providers, port, getPort = () => port }) {
  let route
  const cleanups = []
  applyBalance({ credentials, get: (name) => name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fixture' }) } : undefined,
    // Only the balance route; the account route (A4A-2137) has its own tests.
    connection: { fetch: { register(value) { if (value.path !== '/api/ai2e.balance') return () => {}; route = value; return () => { route = null } } } },
    effect(fn) { cleanups.push(fn()) },
  }, { providers }, { port: getPort })
  return { route: () => route, request: async (method, query = '') => {
    const response = await route.fetch(new Request('http://fixture/api/ai2e.balance' + query, { method }))
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return response.json()
  }, dispose() { cleanups.forEach((fn) => fn()); return route } }
}

async function usageServer(t, byKey) {
  const server = http.createServer((request, response) => {
    const key = String(request.headers.authorization).replace('Bearer ', '')
    const body = request.url.startsWith('/v1/usage') ? byKey[key] ?? { error: 'nope' } : request.url.startsWith('/v1/sub2api/billing') ? { effective_rate_multiplier: 1 } : { data: {} }
    response.writeHead(byKey[key] || !request.url.startsWith('/v1/usage') ? 200 : 401, { 'content-type': 'application/json' })
    response.end(JSON.stringify(body))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  return 'http://127.0.0.1:' + server.address().port
}

test('without a wallet source the route says why: login, read failure, or unavailable account, or site mismatch', async (t) => {
  const base = await usageServer(t, { 'sk-sub': { subscription: { daily_limit_usd: 5, daily_usage_usd: 1 }, remaining: 4 } })
  const credentials = { resolve: async () => ({ value: 'sk-sub' }) }
  const providers = { fixture: { baseURL: base + '/v1', apiKeyEnv: 'SUB' } }
  const port = { base: () => base, session: async (fn) => fn({ read: async () => ({ balance: 1 }) }) }
  const cases = [
    [undefined, 'account-unavailable'],
    [{ ...port, base: undefined }, 'account-unavailable'],
    [{ ...port, base: () => { throw new Error('boom private@example.invalid') } }, 'account-unavailable'],
    [{ ...port, get base() { throw new Error('boom private@example.invalid') } }, 'account-unavailable'],
    [{ ...port, base: () => 'not a URL' }, 'site-mismatch'],
    [{ ...port, base: () => 'https://elsewhere.example' }, 'site-mismatch'],
    [{ ...port, session: async () => { throw Object.assign(new Error('x'), { code: 'LOGIN_REQUIRED' }) } }, 'login'],
    [{ ...port, session: async () => { throw Object.assign(new Error('x'), { code: 'UNAUTHORIZED' }) } }, 'login'],
    [{ ...port, session: async () => { throw new Error('boom private@example.invalid') } }, 'error'],
    [{ ...port, session: async (fn) => fn({ read: async () => ({}) }) }, 'error'],
  ]
  for (const [fallback, reason] of cases) {
    const host = hostHarness({ credentials, providers, port: fallback })
    const data = await host.request('GET', '?provider=fixture&force=1')
    assert.deepEqual(data.wallet, { unavailable: true, reason })
    assert.doesNotMatch(JSON.stringify(data), /private@example.invalid|boom/)
    host.dispose()
  }
})

test('the route only reads balances: no lookup-key settings view and no POST', async () => {
  const host = hostHarness({ credentials: { resolve() { throw new Error('must not resolve') }, set() { throw new Error('must not store') } }, providers: {} })
  assert.deepEqual(host.route().methods, ['GET'])
  assert.equal(host.route().requestBody, 'buffered', 'DSH rejects a route without a request-body mode with 400')
  assert.equal((await host.request('GET', '?view=settings')).ok, false)
  assert.equal(host.dispose(), null)
})

test('a subscription key reads the wallet from the account component, else from another wallet-mode route', async (t) => {
  const base = await usageServer(t, {
    'sk-sub': { subscription: { daily_limit_usd: 5, daily_usage_usd: 1 }, remaining: 4 },
    'sk-wallet': { balance: 12.5 },
  })
  const credentials = { resolve: async (ref) => ({ value: { SUB: 'sk-sub', WALLET: 'sk-wallet' }[ref] }) }
  const providers = { fixture: { baseURL: base + '/v1', apiKeyEnv: 'SUB' }, other: { baseURL: base, apiKeyEnv: 'WALLET' } }
  const reads = []
  const port = { base: () => base, session: async (fn) => fn({ read: async (name) => { reads.push(name); return { balance: 393.33, email: 'private@example.invalid' } } }) }
  let host = hostHarness({ credentials, providers, port })
  let data = await host.request('GET', '?provider=fixture')
  assert.equal(data.ok, true)
  assert.deepEqual(data.wallet, { balance: 393.33, source: 'account' })
  assert.deepEqual(reads, ['user_get_profile'])
  assert.doesNotMatch(JSON.stringify(data), /private@example.invalid|sk-/)
  host.dispose()
  // Not signed in to ai2e (or another site): the other configured route still answers.
  for (const fallback of [undefined, { ...port, session: async () => { throw Object.assign(new Error('x'), { code: 'LOGIN_REQUIRED' }) } }, { ...port, base: () => 'https://elsewhere.example' }]) {
    host = hostHarness({ credentials, providers, port: fallback })
    data = await host.request('GET', '?provider=fixture&force=1')
    assert.deepEqual(data.wallet, { balance: 12.5, source: 'other' })
    host.dispose()
  }
})

test('canonical sites normalize URL spelling without trusting aliases or stripping proxy mounts', () => {
  for (const input of ['https://EXAMPLE.invalid:443/proxy/v1/', 'https://example.invalid/proxy/', ' https://example.invalid/proxy ']) {
    assert.equal(baseOf(input), 'https://example.invalid/proxy')
  }
  assert.equal(baseOf('http://EXAMPLE.invalid:80/v1'), 'http://example.invalid')
  for (const input of ['https://alias.invalid/proxy', 'http://example.invalid/proxy', 'https://example.invalid:444/proxy', 'https://example.invalid/other', 'https://example.invalid/proxy/v2', 'https://example.invalid/proxy/V1', 'https://example.invalid/proxy/v1/usage']) {
    assert.notEqual(baseOf(input), 'https://example.invalid/proxy', input)
  }
  for (const input of ['', 'not a URL', 'file:///proxy', 'https://user:pass@example.invalid', 'https://example.invalid?x=1', 'https://example.invalid#x']) assert.equal(baseOf(input), undefined)
})

test('same canonical proxy site reads the account; distinct sites never read account or fallback keys', async (t) => {
  const server = http.createServer((request, response) => {
    assert.ok(request.url.startsWith('/proxy/'), 'reverse-proxy mount retained')
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify(request.url === '/proxy/v1/usage' ? { subscription: { daily_limit_usd: 5 }, remaining: 4 } : { data: {} }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const base = 'http://127.0.0.1:' + server.address().port + '/proxy'
  let sessions = 0
  const resolved = []
  const providers = { fixture: { baseURL: base + '/v1/', apiKeyEnv: 'SUB' }, foreign: { baseURL: base + '/other/v1', apiKeyEnv: 'FOREIGN' } }
  const credentials = { resolve: async (ref) => { resolved.push(ref); assert.equal(ref, 'SUB'); return { value: 'sk-fixture' } } }
  for (const accountBase of [base + '/', base + '/v1/', base.replace('127.0.0.1', 'localhost'), base + '/other', base.replace('http:', 'https:')]) {
    const before = sessions
    const host = hostHarness({ credentials, providers, port: { base: () => accountBase, session: async (fn) => { sessions++; return fn({ read: async () => ({ balance: 9 }) }) } } })
    const data = await host.request('GET', '?provider=fixture&force=1')
    assert.equal(data.ok, true)
    if (baseOf(accountBase) === base) {
      assert.deepEqual(data.wallet, { balance: 9, source: 'account' })
      assert.equal(sessions, before + 1)
    } else {
      assert.deepEqual(data.wallet, { unavailable: true, reason: 'site-mismatch' })
      assert.equal(sessions, before)
    }
    host.dispose()
  }
  const host = hostHarness({ credentials, providers, getPort: () => { throw new Error('private port failure') } })
  const data = await host.request('GET', '?provider=fixture')
  assert.equal(data.ok, true)
  assert.deepEqual(data.wallet, { unavailable: true, reason: 'account-unavailable' })
  assert.doesNotMatch(JSON.stringify(data), /private port failure/)
  host.dispose()
})
