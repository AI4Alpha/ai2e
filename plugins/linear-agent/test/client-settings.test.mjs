import assert from 'node:assert/strict'
import { test } from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { buildClient, expandedSource } from '../build.mjs'
import { itemCount } from '../lib/view-model.js'
import { wbIconParts } from '../../ui-kit/src/wb-icons.js'

// Tiny render adapter exercises our own composition, not a replacement UI engine.
function harness({ navigation, legacyNavigation, ads, featureTab = 'issues', page = 1, taskFilter = 'all', version, rejectIcons = false, locale, fetchImpl, diagOpen = false, confirmationState = false } = {}) {
  let loaded
  let seq = 0
  const timers = new Map(), intervals = new Map(), events = new Map(), registrations = new Map(), disposers = [], requests = [], stateChanges = []
  const eventTarget = (name) => ({
    addEventListener: (key, fn) => { events.set(name + key, fn) },
    removeEventListener: (key, fn) => { if (events.get(name + key) === fn) events.delete(name + key) },
  })
  // Opt-in hook persistence for confirmation flows; keep existing stateless fixtures unchanged.
  const componentStates = new Map()
  let hookFrame = null
  const React = {
    Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState: (initial) => {
      const value = initial === false && diagOpen ? true : initial === 1 ? page : typeof initial === 'function' ? initial() : initial
      if (!hookFrame) return [value, (next) => stateChanges.push(next)]
      const { values } = hookFrame, index = hookFrame.index++
      if (!(index in values)) values[index] = value
      return [values[index], (next) => { values[index] = typeof next === 'function' ? next(values[index]) : next; stateChanges.push(next) }]
    },
    useId: () => 'fixture-menu-' + (++seq), useRef: (current) => ({ current }), useEffect() {}, useLayoutEffect() {},
    useCallback: (fn) => fn, useSyncExternalStore: (_subscribe, get) => get(),
  }
  const sandbox = {
    console, Date, window: { ...eventTarget('window:'), __DSH_BOOT__: { release: { version } }, __ModuleLoader__: { load: (m) => { loaded = m } } },
    document: { ...eventTarget('document:'), visibilityState: 'visible' },
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { fn, ms }); return id }, clearTimeout: (id) => timers.delete(id),
    setInterval: (fn, ms) => { const id = ++seq; intervals.set(id, { fn, ms }); return id }, clearInterval: (id) => intervals.delete(id),
    fetch: async (url, options) => { requests.push({ url, ...options, body: JSON.parse(options.body) }); if (fetchImpl) return { json: async () => fetchImpl(JSON.parse(options.body)) }; return { json: async () => ({ ok: true, auth: { status: 'unconfigured' }, owner: { status: 'unconfigured' }, poll: {} }) } },
  }
  vm.runInNewContext(buildClient(), sandbox)
  const mod = loaded.factory((name) => { assert.equal(name, 'react'); return React })
  let dictionaries
  const t = (key) => locale ? dictionaries?.[locale]?.[key] || key : key
  const ctx = {
    locale: { register: (_ns, value) => { dictionaries = value; return () => {} }, bind: () => t },
    get: (name) => name === 'workbenchSettingsNavigation' ? navigation : name === 'pluginNavigation' ? legacyNavigation : name === 'workbenchAds' ? ads : undefined,
    layout: { panelInfo: { getSnapshot: () => ({}) }, selectPanel() {} },
    effect: (fn) => { const dispose = fn(); if (dispose) disposers.push(dispose) },
    slots: {
      inject: (_name, register) => { if (_name === 'settings.section.icon' && rejectIcons) throw new Error('unknown slot'); const dispose = register(); if (dispose) disposers.push(dispose) },
      register: (opts, component) => { const key = ['sidebar.panellist', 'settings.section.icon'].includes(opts.name) ? opts.name + ':' + opts.id : opts.key || opts.id; registrations.set(key, { opts, component }); return () => registrations.delete(key) },
    },
  }
  mod.apply(ctx)
  const main = registrations.get('@dsh-local/linear-agent:page')
  const props = main.opts.inject()
  props.store.set({ featureTab, issueFilter: taskFilter, issuePage: page })
  const render = (type, input = {}) => {
    if (typeof type === 'function') {
      const previous = hookFrame
      if (confirmationState && ['ProjectsSection', 'WeeklyRuns'].includes(type.name)) {
        if (!componentStates.has(type)) componentStates.set(type, [])
        hookFrame = { values: componentStates.get(type), index: 0 }
      } else hookFrame = null
      try { return renderElement(type(input)) } finally { hookFrame = previous }
    }
    return renderElement({ type, props: input })
  }
  const renderElement = (element) => {
    if (element == null || element === false) return null
    if (Array.isArray(element)) return element.map(renderElement)
    if (typeof element !== 'object') return element
    if (typeof element.type === 'function') return render(element.type, element.props)
    return { type: element.type, props: { ...element.props, children: (element.props.children || []).flat(Infinity).map(renderElement) } }
  }
  const nodes = (tree) => !tree || typeof tree !== 'object' ? [] : Array.isArray(tree) ? tree.flatMap(nodes) : [tree, ...nodes(tree.props.children)]
  const dispose = () => disposers.reverse().forEach((fn) => fn())
  return { mod, registrations, props, main, render, nodes, dispose, timers, intervals, events, requests, stateChanges }
}

const snapshot = () => ({
  ok: true, enabled: true, auth: { status: 'authorized', clientIdTail: 'private-client-tail', expiresAt: '2026-12-18T00:00:00Z' },
  owner: { status: 'configured', user: { displayName: 'Owner', email: 'private-owner@example.test' } }, poll: {},
  projects: [{ key: 'p1', name: 'Workbench', projectId: 'p1', cwd: '/private/workspace/path' }],
  workspaces: [{ title: 'Workbench', path: '/private/workspace/path' }],
  issues: [{ issueId: 'i1', identifier: 'A4A-1', title: 'Task', phase: 'waiting-project', projectId: 'p2', projectName: 'Other' }],
  weekly: { settings: { enabled: true, weekday: 5, time: '18:00' }, projects: [{ key: 'p1', name: 'Workbench', cwd: '/private/workspace/path', status: 'failed', reason: '/private/weekly/error', gitReason: '/private/git/error' }] },
})

test('DSH Settings renders the same form and uses the same state and actions as plugin configuration', () => {
  const h = harness()
  const native = h.registrations.get('@dsh-local/linear-agent')
  const plugin = h.registrations.get('@dsh-local/workbench#linear-agent')
  assert.equal(native.opts.name, 'settings.section')
  const icon = h.registrations.get('settings.section.icon:@dsh-local/linear-agent')
  assert.equal(icon.opts.id, native.opts.id)
  assert.equal(h.render(icon.component, { size: 18 }).props.width, 18)
  assert.equal(h.requests.length, 0, 'settings icon does not fetch business data')
  assert.equal(native.opts.label(), 'panel')
  assert.equal(native.opts.inject().store, plugin.opts.inject().store)
  assert.equal(native.opts.inject().actions, plugin.opts.inject().actions)
  h.props.store.set({ data: snapshot() })
  assert.equal(JSON.stringify(h.render(native.component, native.opts.inject())), JSON.stringify(h.render(plugin.component, { ...plugin.opts.inject(), view: 'page' })))
  h.dispose()
  assert.equal(h.registrations.size, 0)
})

// FDE-8: the delegation page ends with the optional Workbench ad slot; settings pages never show it.
const fakeAds = { AdSlot: ({ placement }) => ({ type: 'aside', props: { 'data-ad': placement, children: [] } }) }
const adNodes = (h, tree) => h.nodes(tree).filter((n) => n.props['data-ad'] || n.props.className === 'lna-ad')

test('the delegation page ends with the Workbench ad slot', () => {
  for (const featureTab of ['issues', 'weekly']) {
    const h = harness({ ads: fakeAds, featureTab })
    h.props.store.set({ data: snapshot() })
    const tree = h.render(h.main.component, h.props)
    const content = h.nodes(tree).find((n) => n.props.className === 'lna-content')
    const last = content.props.children.filter((c) => c != null).at(-1)
    assert.equal(last.props.className, 'lna-ad', featureTab)
    assert.deepEqual(h.nodes(last).filter((n) => n.props['data-ad']).map((n) => n.props['data-ad']), ['linear-page'])
    assert.equal(h.nodes(tree).filter((n) => n.props['data-ad']).length, 1)
    h.dispose()
  }
  assert.ok(!harness().mod.inject.includes('workbenchAds'), 'ads stay an optional service')
})

test('no ad without the Workbench ads service, and none on any settings page', () => {
  const missing = harness()
  missing.props.store.set({ data: snapshot() })
  assert.equal(adNodes(missing, missing.render(missing.main.component, missing.props)).length, 0)
  missing.dispose()
  const failing = harness({ ads: { AdSlot: 'not-a-component' } })
  failing.props.store.set({ data: snapshot() })
  assert.equal(adNodes(failing, failing.render(failing.main.component, failing.props)).length, 0)
  failing.dispose()
  const h = harness({ ads: fakeAds })
  h.props.store.set({ data: snapshot(), workflow: { teams: [], merge: { autoMerge: true, method: 'squash', baseBranches: ['develop'] } } })
  for (const key of ['@dsh-local/linear-agent', '@dsh-local/linear-agent#linear-agent', '@dsh-local/workbench#linear-agent']) {
    const slot = h.registrations.get(key)
    assert.ok(slot, key)
    assert.equal('ads' in slot.opts.inject(), false, key)
    const tree = h.render(slot.component, { ...slot.opts.inject(), view: 'page', form: { mutate() {} } })
    assert.ok(JSON.stringify(tree).includes('auth.row'), key + ' renders the settings form')
    assert.equal(adNodes(h, tree).length, 0, key)
  }
  h.dispose()
})

test('legacy hosts retain settings without an icon seam', () => {
  for (const options of [{ version: '0.2.1-rc.4' }, { rejectIcons: true }]) {
    const h = harness(options)
    assert.ok(h.registrations.get('@dsh-local/linear-agent'))
    assert.ok(h.registrations.get('@dsh-local/workbench#linear-agent'))
    assert.equal(h.registrations.has('settings.section.icon:@dsh-local/linear-agent'), false)
    h.dispose()
  }
})

test('native settings slots use aggregate and legacy keys with the unchanged patch row id', () => {
  const h = harness()
  const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(patch, /id: linear-agent/)
  for (const key of ['@dsh-local/workbench#linear-agent', '@dsh-local/linear-agent#linear-agent']) {
    const slot = h.registrations.get(key)
    assert.equal(slot.opts.name, 'plugins.row.config')
    assert.equal(slot.opts.locale, 'dshLocal.linearAgent')
    assert.equal(slot.opts.inject().store, h.props.store)
    assert.equal(slot.opts.inject().actions, h.props.actions)
    h.props.store.set({ data: snapshot(), workflow: { teams: [], merge: { autoMerge: true, method: 'squash', baseBranches: ['develop'] } } })
    const summary = h.render(slot.component, { ...slot.opts.inject(), view: 'summary', form: { state: { secret: 'not-for-summary' } } })
    assert.equal(summary, 'settings.summary')
    assert.ok(!JSON.stringify(h.render(slot.component, { ...slot.opts.inject(), view: 'page', form: { mutate() { throw Error('x') } } })).includes('section.weekly'), 'no weekly settings section')
    assert.doesNotMatch(JSON.stringify(summary), /private|Owner|@example|not-for-summary/)
    const tree = h.render(slot.component, { ...slot.opts.inject(), view: 'page', form: { mutate() { throw Error('must use authenticated actions') } } })
    const text = JSON.stringify(tree)
    for (const label of ['auth.row', 'owner.row', 'section.projects', 'section.merge', 'merge.auto', 'wf.refresh']) assert.ok(text.includes(label), label)
    assert.equal(h.nodes(tree).filter((n) => n.type === 'h1').length, 0, 'host owns page heading')
  }
  assert.ok(!h.mod.inject.includes('pluginNavigation'))
  h.dispose()
  assert.equal(h.registrations.size, 0)
})

test('both business tables paginate at twenty rows and clamp the current page', () => {
  for (const featureTab of ['issues', 'weekly']) {
    for (const [count, page, expected] of [[0, 1, 0], [20, 1, 20], [21, 1, 20], [21, 2, 1], [41, 2, 20], [41, 3, 1], [21, 9, 1]]) {
      const h = harness({ featureTab, page }), data = snapshot()
      data.issues = Array.from({ length: count }, (_, i) => ({ issueId: 'i' + i, identifier: 'A4A-' + i, phase: 'active' }))
      data.weekly.projects = Array.from({ length: count }, (_, i) => ({ key: 'p' + i, name: 'Project ' + i, status: 'pending' }))
      h.props.store.set({ data })
      const tree = h.render(h.main.component, h.props)
      const body = h.nodes(tree).find((n) => n.type === 'tbody')
      assert.equal(body ? h.nodes(body).filter((n) => n.type === 'tr').length : 0, expected, featureTab + ':' + count + ':' + page)
      assert.equal(h.nodes(tree).filter((n) => n.props.className === 'lna-pager').length, count > 20 ? 1 : 0)
      assert.equal(h.requests.length, 0)
      h.dispose()
    }
  }
})

test('task pages keep open blockers first and preserve order and original session across the page boundary', () => {
  const now = Date.now(), recent = new Date(now - 60_000).toISOString(), earlier = new Date(now - 120_000).toISOString()
  const issue = (n, fields) => ({ issueId: 'i' + n, identifier: 'A4A-' + n, title: 'Task ' + n, ...fields })
  const blockers = Array.from({ length: 19 }, (_, i) => issue(i + 2, { phase: 'blocked', activityAt: earlier }))
  const issues = [
    issue(1, { phase: 'active', session: 'needs-human', activityAt: earlier }),
    ...blockers,
    issue(21, { phase: 'waiting-project', projectId: 'p-missing', sessionId: 'original-session' }),
    issue(22, { phase: 'active', activityAt: recent }),
    issue(23, { phase: 'waiting-project', projectId: 'p1', activityAt: recent }),
    issue(24, { phase: 'human', stateType: 'completed', activityAt: new Date(now - 180_000).toISOString() }),
    issue(25, { phase: 'blocked', stateType: 'canceled', activityAt: new Date(now - 240_000).toISOString() }),
    issue(26, { phase: 'not-mine', activityAt: recent }),
    issue(27, { phase: 'human', stateType: 'completed', activityAt: new Date(now - 8 * 86_400_000).toISOString() }),
  ]
  for (const [page, expected] of [[1, Array.from({ length: 20 }, (_, i) => i + 1)], [2, [21, 22, 23, 24, 25, 26]]]) {
    for (const input of [issues, [...issues].reverse()]) {
      const h = harness({ page }), opened = []
      h.props.store.set({ data: { ...snapshot(), issues: input } })
      const tree = h.render(h.main.component, { ...h.props, openSession: id => opened.push(id) })
      const body = h.nodes(tree).find(n => n.type === 'tbody')
      const rows = h.nodes(body).filter(n => n.type === 'tr')
      assert.deepEqual(rows.map(n => n.props.children[0].props.children[0]), expected.map(n => 'A4A-' + n))
      if (page === 2) {
        assert.match(JSON.stringify(rows[2]), /work.next-round/)
        const conversation = h.nodes(rows[0]).find(n => n.type === 'button' && n.props.title === 'issue.openSession')
        conversation.props.onClick()
        assert.deepEqual(opened, ['original-session'])
      }
      assert.equal(h.requests.length, 0, 'switching pages does not fetch data')
      h.dispose()
    }
  }
})

test('task filter uses the same attention projection and resets pagination without fetching', () => {
  const h = harness({ page: 2, taskFilter: 'attention' }), data = snapshot()
  const activityAt = new Date().toISOString()
  data.issues = [
    { ...data.issues[0], activityAt },
    { issueId: 'done', identifier: 'A4A-2', phase: 'human', stateType: 'completed', activityAt },
    { issueId: 'ready', identifier: 'A4A-3', phase: 'waiting-project', projectId: 'p1', activityAt },
    { issueId: 'running', identifier: 'A4A-4', phase: 'active', session: 'running', activityAt },
  ]
  h.props.store.set({ data })
  const render = () => h.nodes(h.render(h.main.component, {
    ...h.props, tBound: key => key === 'issue.filter.count' ? '{n}/{total}' : key,
  }))
  const tree = render()
  const group = tree.find(n => n.props.role === 'radiogroup' && n.props['aria-label'] === 'issue.filter.label')
  assert.deepEqual(h.nodes(group).filter(n => n.props.role === 'radio').map(n => [n.props.children[0], n.props['aria-checked']]), [
    ['issue.filter.all', false], ['issue.filter.attention', true],
  ])
  assert.equal(tree.find(n => n.type === 'h2').props.children[0], '1/4')
  const rows = h.nodes(tree.find(n => n.type === 'tbody')).filter(n => n.type === 'tr')
  assert.deepEqual(rows.map(n => n.props.children[0].props.children[0]), ['A4A-1'])
  h.nodes(group).find(n => n.props.role === 'radio' && !n.props['aria-checked']).props.onClick()
  assert.deepEqual(h.stateChanges, [])
  assert.equal(h.props.store.get().issueFilter, 'all')
  assert.equal(h.props.store.get().issuePage, 1)
  h.props.store.set({ issueFilter: 'attention', data: { ...data, issues: data.issues.slice(1) } })
  assert.equal(render().find(n => n.type === 'h2').props.children[0], '0/3')
  assert.equal(render().some(n => n.type === 'tbody'), false)
  assert.equal(h.requests.length, 0)
  h.dispose()
})

test('count headings use singular through one and plural above one', () => {
  for (const kind of ['issue', 'project']) {
    for (const n of [0, 1, 2, 3, 20, 21]) assert.equal(itemCount(n, kind), n + ' ' + kind + (n > 1 ? 's' : ''))
  }
  for (const featureTab of ['issues', 'weekly']) {
    for (const count of [0, 1, 3]) {
      const h = harness({ featureTab }), data = snapshot()
      data.issues = Array.from({ length: count }, (_, i) => ({ issueId: 'i' + i, identifier: 'A4A-' + i, phase: 'active' }))
      data.weekly.projects = Array.from({ length: count }, (_, i) => ({ key: 'p' + i, name: 'Project ' + i, status: 'pending' }))
      h.props.store.set({ data })
      const tree = h.render(h.main.component, h.props)
      const heading = h.nodes(tree).find((n) => n.type === 'h2')
      assert.ok(heading.props.children.includes(itemCount(count, featureTab === 'issues' ? 'issue' : 'project')))
      assert.equal(heading.props.className, 'lna-h2 lna-count-summary')
      const style = h.nodes(tree).find((n) => n.type === 'style').props.children.join('')
      assert.match(style, /\.lna-h2\.lna-count-summary\{font-weight:400;color:var\(--dsw-alias-label-tertiary\)/)
      h.dispose()
    }
  }
})

test('header refresh immediately requests a poll and has no countdown text', async () => {
  const h = harness()
  h.props.store.set({ data: snapshot() })
  const tree = h.render(h.main.component, h.props)
  const button = h.nodes(tree).find((n) => n.type === 'button' && n.props['aria-label'] === 'poll.refresh')
  assert.ok(button)
  assert.equal(button.props.title, 'poll.refresh')
  assert.ok(h.nodes(button).some((n) => n.type === 'svg' && n.props['data-icon'] === 'refresh'))
  assert.ok(!button.props.children.includes('poll.refresh'))
  assert.ok(!JSON.stringify(tree).includes('poll.next'))
  const pending = button.props.onClick()
  assert.equal(h.props.store.get().refreshing, true)
  assert.deepEqual(h.requests.map(({ url, method, body }) => [url, method, body]), [['api/linear-agent', 'POST', { op: 'refresh' }]])
  await pending
  assert.equal(h.props.store.get().refreshing, false)
  h.dispose()
})

test('both business tables share the column names in both languages', () => {
  const source = expandedSource()
  for (const [key, zh, en] of [['col.issue', '编号', 'Issue'], ['col.title', '标题', 'Title'], ['col.stage', '阶段', 'Stage'], ['col.project', '项目', 'Project'], ['col.changed', '最近变化', 'Changed'], ['col.session', '对话', 'Conversation']]) {
    assert.ok(source.includes("'" + key + "': '" + zh + "'"), key + ' zh')
    assert.ok(source.includes("'" + key + "': '" + en + "'"), key + ' en')
  }
})

test('settings button uses a closed gear silhouette instead of sun rays', () => {
  const h = harness()
  h.props.store.set({ data: snapshot() })
  const tree = h.render(h.main.component, h.props)
  const button = h.nodes(tree).find((n) => n.type === 'button' && n.props['aria-label'] === 'settings.open')
  assert.ok(button)
  const icon = h.nodes(button).find((n) => n.type === 'svg' && n.props['data-icon'] === 'settings-gear')
  assert.ok(icon)
  assert.equal(icon.props.width, 16)
  assert.equal(icon.props.height, 16)
  const outline = h.nodes(icon).find((n) => n.type === 'path')
  assert.match(outline.props.d, /[Zz]$/)
  assert.equal((outline.props.d.match(/M/g) || []).length, 1, 'continuous cog, not disconnected rays')
  assert.equal(h.nodes(icon).filter((n) => n.type === 'circle').length, 1)
  h.dispose()
})

test('task page never mounts credential/path/policy forms or privacy-bearing details', () => {
  const h = harness()
  const data = snapshot()
  data.issues[0].error = { message: '/private/task/error' }
  h.props.store.set({ data, loadError: '/private/load/error' })
  const tree = h.render(h.main.component, h.props), text = JSON.stringify(tree)
  for (const label of ['form.secret', 'form.apiKey', 'form.clientId', 'section.projects', 'weekly.enabled', 'weekly.weekday', 'weekly.time', 'merge.auto', 'wf.refresh', 'private-client-tail', 'private-owner@example.test', '/private/']) assert.ok(!text.includes(label), label)
  assert.equal(h.nodes(tree).filter((n) => n.type === 'input' || n.props.role === 'combobox').length, 0)
  assert.equal(h.nodes(tree).filter((n) => n.props.role === 'tab').length, 2)
  assert.ok(!text.includes('weekly.run'))
  for (const label of ['A4A-1', 'poll.refresh', 'missing.choose', 'settings.open']) assert.ok(text.includes(label), label)
  h.dispose()
})

test('issue delegation and project reports are separate accessible feature tabs', () => {
  for (const featureTab of ['issues', 'weekly']) {
    const h = harness({ featureTab })
    h.props.store.set({ data: snapshot() })
    const tree = h.render(h.main.component, h.props), text = JSON.stringify(tree)
    const tabs = h.nodes(tree).filter((n) => n.props.role === 'tab')
    assert.equal(tabs.length, 2)
    const selected = tabs.find((n) => n.props['aria-selected'])
    assert.equal(selected.props.id, 'lna-feature-' + featureTab)
    const panel = h.nodes(tree).find((n) => n.props.role === 'tabpanel')
    assert.equal(panel.props['aria-labelledby'], selected.props.id)
    assert.equal(text.includes('weekly.run'), featureTab === 'weekly')
    assert.equal(text.includes('A4A-1'), featureTab === 'issues')
    assert.doesNotMatch(text, /form.secret|form.apiKey|weekly.enabled|section.projects|merge.auto/)
    const other = tabs.find((n) => !n.props['aria-selected'])
    other.props.onClick()
    assert.equal(h.props.store.get().featureTab, featureTab === 'issues' ? 'weekly' : 'issues')
    let focused = false, prevented = false
    selected.props.onKeyDown({ key: 'ArrowRight', preventDefault() { prevented = true }, currentTarget: { parentElement: { querySelector: () => ({ focus() { focused = true } }) } } })
    assert.ok(prevented && focused)
    assert.equal(h.requests.length, 0, 'switching features does not fetch data')
    h.dispose()
  }
})

test('unconfigured task page opens the exact shared component settings without asking for secrets', () => {
  const opened = []
  const h = harness({ navigation: { openComponent: (...args) => opened.push(args) }, legacyNavigation: { openBundle() { throw Error('must not open a bundle') } } })
  h.props.store.set({ data: { ...snapshot(), auth: { status: 'unconfigured' } } })
  const tree = h.render(h.main.component, h.props)
  const go = h.nodes(tree).find((n) => n.type === 'button' && n.props.children.includes('block.go'))
  assert.ok(go)
  go.props.onClick()
  assert.deepEqual(opened, [['linear-agent']])
  assert.equal(h.stateChanges.at(-1), null)
  assert.doesNotMatch(JSON.stringify(tree), /form.secret|form.apiKey/)
  h.dispose()
  for (const navigation of [undefined, {}, { openComponent() { return false } }, { openComponent() { throw Error('not authorized') } }]) {
    const restricted = harness({ navigation, legacyNavigation: { openBundle() { throw Error('must not fall back') } } })
    assert.equal(restricted.props.openSettings(), false)
    restricted.dispose()
  }
})

test('native credential inputs are empty password fields and actions use the authenticated endpoint', async () => {
  const h = harness()
  h.props.store.set({ data: { ...snapshot(), auth: { status: 'unconfigured', clientSecret: 'must-not-echo' }, owner: { status: 'unconfigured', apiKey: 'must-not-echo' } } })
  const slot = h.registrations.get('@dsh-local/workbench#linear-agent')
  const tree = h.render(slot.component, { ...slot.opts.inject(), view: 'page' })
  const passwords = h.nodes(tree).filter((n) => n.type === 'input' && n.props.type === 'password')
  assert.equal(passwords.length, 2)
  assert.ok(passwords.every((n) => n.props.value === '' && n.props.autoComplete === 'new-password'))
  assert.ok(!JSON.stringify(tree).includes('must-not-echo'))
  await h.props.actions.configure('test-id', 'test-secret')
  await h.props.actions.setOwner('test-key')
  assert.deepEqual(h.requests.map((r) => [r.url, r.credentials, r.body.op]), [['api/linear-agent', 'same-origin', 'configure'], ['api/linear-agent', 'same-origin', 'setOwner']])
  assert.ok(!JSON.stringify(h.props.store.get()).includes('test-secret'))
  assert.ok(!JSON.stringify(h.props.store.get()).includes('test-key'))
  h.dispose()
})

test('task and settings watchers share polling; releases and plugin unload clean timers/listeners', async () => {
  const h = harness()
  const offTask = h.props.actions.watch(), offSettings = h.props.actions.watch()
  assert.equal(h.intervals.size, 1)
  assert.equal(h.events.size, 2)
  await new Promise((r) => setImmediate(r))
  assert.equal(h.requests.filter((r) => r.body.op === 'state').length, 1)
  offTask(); offTask()
  assert.equal(h.intervals.size, 1)
  offSettings()
  assert.equal(h.intervals.size, 0)
  assert.equal(h.events.size, 0)
  const offAgain = h.props.actions.watch()
  assert.equal(h.intervals.size, 1)
  h.dispose()
  assert.equal(h.intervals.size, 0)
  assert.equal(h.events.size, 0)
  offAgain()
  h.props.actions.watch()
  await new Promise((r) => setImmediate(r))
  assert.equal(h.timers.size, 0)
  assert.equal(h.intervals.size, 0)
  assert.equal(h.registrations.size, 0)
})

const GEAR_PATH = wbIconParts('settings')[0] // shared header icon (plugins/ui-kit/src/wb-icons.js)
const REFRESH_PATHS = ['M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8', 'M21 3v5h-5']
test('header actions share a right-hand container, exact geometry and icon-only accessible buttons', () => {
  const h = harness()
  h.props.store.set({ data: snapshot() })
  const tree = h.render(h.main.component, h.props)
  const group = h.nodes(tree).find(n => n.props.className === 'lna-header-actions')
  const [add, ...buttons] = group.props.children
  assert.equal(add.props.className, 'wb-drop', 'the + menu sits left of settings')
  const addButton = h.nodes(add).find(n => n.type === 'button')
  assert.equal(addButton.props['aria-label'], 'add.open')
  assert.equal(addButton.props['aria-haspopup'], 'menu')
  assert.equal(addButton.props['aria-expanded'], false)
  assert.deepEqual(h.nodes(addButton).find(n => n.type === 'svg').props['data-icon'], 'plus')
  assert.deepEqual(buttons.map(n => n.props['aria-label']), ['settings.open', 'poll.refresh'])
  for (const [i, button] of buttons.entries()) {
    assert.equal(button.props.title, button.props['aria-label'])
    assert.ok(button.props.children.every(n => typeof n === 'object'), 'no visible button text')
    const icon = h.nodes(button).find(n => n.type === 'svg')
    for (const [key, value] of Object.entries({ width:16, height:16, fill:'none', stroke:'currentColor', strokeLinecap:'round', strokeLinejoin:'round', 'aria-hidden':true })) assert.equal(icon.props[key], value)
    assert.equal(icon.props.viewBox, '0 0 24 24')
    assert.equal(icon.props.strokeWidth, 2)
    assert.deepEqual(h.nodes(icon).filter(n => n.type === 'path').map(n => n.props.d), i === 0 ? [GEAR_PATH] : REFRESH_PATHS)
  }
  const hub = h.nodes(buttons[0]).find(n => n.type === 'circle')
  assert.deepEqual([hub.props.cx, hub.props.cy, hub.props.r], [12, 12, 3])
  const left = h.nodes(tree).find(n => n.props.className === 'lna-head-left')
  assert.equal(h.nodes(left).filter(n => n.type === 'button').length, 0)
  const style = h.nodes(tree).find(n => n.type === 'style').props.children.join('')
  assert.match(style, /.lna-header-actions{[^}]*gap:8px/)
  assert.ok(buttons.every(n => n.props.className === 'wb-icon-btn wb-btn-lg'), 'header icon buttons use the shared 32px page-header tier')
  assert.doesNotMatch(style, /lna-header-icon/)
  assert.doesNotMatch(JSON.stringify(tree), /poll.next/)
  const shared = h.registrations.get('linear-agent')
  assert.equal(shared.opts.name, 'workbench.component.settings')
  for (const key of ['@dsh-local/workbench#linear-agent', '@dsh-local/linear-agent#linear-agent']) {
    assert.equal(h.registrations.get(key).component, shared.component, 'same Settings UI')
    assert.equal(shared.opts.inject().store, h.props.store)
  }
  h.dispose()
})

test('header refresh keeps authorization, busy, backoff and error behavior', () => {
  for (const [patch, disabled, title, mode] of [
    [{ auth:{status:'unconfigured'} }, true, 'poll.refreshDisabled', 'unauthorized'],
    [{ enabled:false }, true, 'poll.refreshDisabled', 'disabled'],
    [{poll:{backoff:{reason:'rate-limited',until:'2099-01-01T00:00:00Z'}}}, true, 'poll.refresh', 'backoff'],
    [{}, false, 'poll.refresh', null],
  ]) {
    const h = harness(); h.props.store.set({data:{...snapshot(),...patch}})
    const tree = h.render(h.main.component, h.props)
    const button = h.nodes(tree).find(n=>n.type==='button' && n.props['aria-label']==='poll.refresh')
    assert.equal(button.props.disabled, disabled); assert.equal(button.props.title, title)
    if(mode) assert.ok(h.nodes(tree).some(n=>n.props['data-mode']===mode))
    h.props.store.set({refreshing:true, errors:{refresh:'private-error'}})
    const busyTree = h.render(h.main.component,h.props)
    assert.equal(h.nodes(busyTree).find(n=>n.type==='button' && n.props['aria-label']==='poll.refresh').props.disabled,true)
    assert.ok(JSON.stringify(busyTree).includes('error.task'))
    h.dispose()
  }
})

test('task filter, page and feature tab survive leaving and returning to the panel', () => {
  const data = snapshot(), activityAt = new Date().toISOString()
  data.issues = Array.from({ length: 45 }, (_, i) => ({ issueId: 'i' + i, identifier: 'A4A-' + (i + 1), title: 'T' + i, phase: 'blocked', activityAt }))
  const first = harness()
  first.props.store.set({ data })
  const radios = first.nodes(first.render(first.main.component, first.props)).filter((n) => n.props.role === 'radio')
  radios.find((n) => !n.props['aria-checked']).props.onClick()
  first.props.store.set({ issuePage: 2 })
  // 同一个插件级 store 上重新挂载面板：回到刚才的筛选与页码，不请求数据
  const tree = first.nodes(first.render(first.main.component, first.props))
  assert.equal(first.props.store.get().issueFilter, 'attention')
  assert.deepEqual(tree.filter((n) => n.props.role === 'radio').map((n) => n.props['aria-checked']), [false, true])
  const rows = first.nodes(tree.find((n) => n.type === 'tbody')).filter((n) => n.type === 'tr')
  assert.equal(rows.length, 20)
  assert.equal(rows[0].props.children[0].props.children[0], 'A4A-21')
  assert.equal(first.requests.length, 0)
  first.dispose()
})

test('task page shows at most one actionable alert', () => {
  const alerts = (patch) => {
    const h = harness()
    h.props.store.set({ data: { ...snapshot(), ...patch } })
    const tree = h.nodes(h.render(h.main.component, h.props))
    const found = tree.filter((n) => n.props.className === 'lna-alert').length
    h.dispose()
    return found
  }
  const waiting = [{ issueId: 'w', identifier: 'A4A-9', phase: 'waiting-project', projectId: 'p-missing', activityAt: new Date().toISOString() }]
  // 没有任何项目目录且有等待工作区的 issue：只显示逐项可处理的那一条
  assert.equal(alerts({ projects: [], issues: waiting }), 1)
  // 授权失效且有缺项目 issue：授权告警优先
  assert.equal(alerts({ auth: { status: 'unauthorized' }, projects: [], issues: waiting }), 1)
  assert.equal(alerts({ projects: [], issues: [] }), 1)
})

const headers = (h, tree) => h.nodes(h.nodes(tree).find((n) => n.type === 'thead')).filter((n) => n.type === 'th')
const cells = (h, row) => row.props.children.filter((n) => n && n.type === 'td')

test('issue table: one frame, columns 编号 标题 阶段 项目 最近变化 对话, attention rows marked with text, real conversation action', () => {
  const now = Date.now(), at = new Date(now - 5 * 60_000).toISOString(), delivered = new Date(now - 30 * 60_000).toISOString()
  const h = harness(), opened = []
  const data = snapshot()
  data.issues = [
    { issueId: 'a', identifier: 'A4A-1', title: 'Calm', phase: 'active', session: 'running', sessionId: 's-a', stateName: 'In Progress', projectName: 'Workbench', activityAt: at, lastDeliveredAt: delivered, url: 'https://linear.example/a' },
    { issueId: 'b', identifier: 'A4A-2', title: 'Needs a person', phase: 'active', session: 'needs-human', sessionId: 's-b', stateName: 'In Progress', projectName: 'Workbench', activityAt: delivered },
    { issueId: 'c', identifier: 'A4A-3', title: 'No conversation', phase: 'blocked', blockedBy: ['A4A-9'], stateName: 'Todo', activityAt: delivered },
  ]
  h.props.store.set({ data })
  const tree = h.render(h.main.component, { ...h.props, openSession: (id) => opened.push(id) })
  assert.deepEqual(headers(h, tree).map((n) => n.props.children[0]), ['col.issue', 'col.title', 'col.stage', 'col.project', 'col.changed', 'col.session'])
  const table = h.nodes(tree).find((n) => n.type === 'table')
  assert.equal(table.props.className, 'wb-table lna-tbl lna-data')
  assert.ok(h.nodes(tree).some((n) => n.props.className === 'wb-table-wrap lna-tbl-wrap'))
  const rows = h.nodes(tree).filter((n) => n.type === 'tr' && n.props.children.some((c) => c && c.type === 'td'))
  // attention rows first (needs-human, blocked), then the calm one
  const ident = (r) => { const first = cells(h, r)[0].props.children[0]; return typeof first === 'string' ? first : first.props.children[0] }
  assert.deepEqual(rows.map(ident), ['A4A-2', 'A4A-3', 'A4A-1'])
  assert.deepEqual(rows.map((r) => r.props['data-attention']), ['true', 'true', undefined])
  assert.deepEqual(rows.map((r) => r.props['data-tone']), ['error', 'warn', undefined])
  // the mark is text (tag with the stage name), not only colour
  const badge = h.nodes(rows[0]).find((n) => String(n.props.className).includes('lna-badge'))
  assert.match(badge.props.className, /wb-tag-error/)
  assert.ok(badge.props.children.includes('work.needs-human'))
  assert.match(h.nodes(rows[1]).find((n) => String(n.props.className).includes('lna-badge')).props.className, /wb-tag-warn/)
  assert.equal(h.nodes(rows[2]).some((n) => String(n.props.className).includes('lna-badge')), false)
  // stage cell carries the Linear state next to the detail
  assert.ok(cells(h, rows[1])[2].props.title.startsWith('Todo · '))
  // changed column: activityAt, with the last delivery in the tooltip
  const changed = cells(h, rows[2])[4]
  assert.equal(changed.props.children[0], 'time.minutesAgo')
  assert.match(changed.props.title, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\nissue\.delivered$/)
  // conversation action lives in its own column; rows without a conversation have none
  const action = (row) => h.nodes(cells(h, row)[5]).find((n) => n.type === 'button')
  assert.equal(action(rows[2]).props['aria-label'], 'issue.openSessionFor')
  action(rows[2]).props.onClick()
  action(rows[0]).props.onClick()
  assert.deepEqual(opened, ['s-a', 's-b'])
  assert.equal(action(rows[1]), undefined)
  // the title stays a mouse shortcut but is not a second tab stop
  const title = h.nodes(cells(h, rows[2])[1]).find((n) => n.type === 'button')
  assert.equal(title.props.tabIndex, -1)
  h.dispose()
})

for (const locale of ['zh', 'en']) {
  for (const entry of ['settings', 'weekly']) {
    test('workspace unbinding from ' + entry + ' in ' + locale + ' cancels safely and confirms only the empty project mapping', async () => {
      const h = harness({ locale, featureTab: 'weekly', confirmationState: true, fetchImpl: () => snapshot() })
      h.props.store.set({ data: snapshot() })
      const slot = entry === 'settings' ? h.registrations.get('@dsh-local/workbench#linear-agent') : h.main
      const render = () => h.render(slot.component, { ...slot.opts.inject(), view: 'page' })
      const label = locale === 'zh' ? '解除工作区绑定' : 'Unbind workspace'
      const submit = locale === 'zh' ? '解除绑定' : 'Unbind'
      const cancel = locale === 'zh' ? '取消' : 'Cancel'
      const button = (tree, text) => h.nodes(tree).find((n) => n.type === 'button' && n.props.children.join('') === text)
      const trigger = (tree) => h.nodes(tree).find((n) => n.type === 'button' && n.props['aria-label'] === label + ' · Workbench')
      assert.ok(trigger(render()), 'entry has the localized unbinding accessible name')
      assert.equal(trigger(render()).props['aria-haspopup'], 'dialog')
      trigger(render()).props.onClick()
      assert.equal(h.requests.length, 0, 'opening confirmation does not mutate')
      const opened = render()
      assert.ok(h.nodes(opened).some((n) => n.props.role === 'dialog'))
      assert.ok(h.nodes(opened).some((n) => /^h[1-6]$/.test(n.type) && n.props.children.includes(label)))
      const text = JSON.stringify(opened)
      assert.match(text, locale === 'zh' ? /目录里的文件不会被删除/ : /files in the directory are not deleted/)
      assert.match(text, locale === 'zh' ? /不再生成周报.*不再处理它的 Issue/ : /no longer get weekly reports and its issues will not be handled/)
      assert.doesNotMatch(text, /删除工作区|Remove workspace|Delete workspace/)
      assert.ok(button(opened, submit))
      button(opened, cancel).props.onClick()
      assert.equal(h.requests.length, 0, 'cancelling makes no API call')
      assert.equal(h.nodes(render()).some((n) => n.props.role === 'dialog'), false)
      trigger(render()).props.onClick()
      button(render(), submit).props.onClick()
      await new Promise((resolve) => setImmediate(resolve))
      assert.deepEqual(h.requests.map(({ url, method, body }) => [url, method, body]), [
        ['api/linear-agent', 'POST', { op: 'setProject', key: 'p1', cwd: '' }],
      ])
      assert.equal(h.nodes(render()).some((n) => n.props.role === 'dialog'), false)
      h.dispose()
    })
  }
}

test('project report table uses the same frame, paginates and keeps open-conversation and generate actions', () => {
  const h = harness({ featureTab: 'weekly' }), opened = [], data = snapshot()
  data.weekly.projects = [
    { key: 'p1', name: 'Workbench', cwd: '/Users/x/Project/wb', cwdLabel: '~/Project/wb', status: 'drafting', sessionId: 'weekly-session', lastPublishedAt: '2026-11-13T10:00:00Z', lastUpdateUrl: 'https://linear.example/update' },
    { key: 'p2', name: 'Other', status: 'off', enabled: false },
  ]
  h.props.store.set({ data })
  const tree = h.render(h.main.component, { ...h.props, openSession: (id) => opened.push(id) })
  assert.deepEqual(headers(h, tree).map((n) => n.props.children[0]), ['weekly.col.project', 'weekly.col.workspace', 'col.stage', 'col.changed', 'weekly.col.actions'])
  assert.equal(h.nodes(tree).find((n) => n.type === 'table').props.className, 'wb-table lna-tbl lna-data')
  const rows = h.nodes(tree).filter((n) => n.type === 'tr' && n.props.children.some((c) => c && c.type === 'td'))
  const buttons = (row) => h.nodes(row).filter((n) => n.type === 'button')
  assert.ok(h.nodes(rows[0]).some((n) => n.props && n.props.className === 'lna-path' && [].concat(n.props.children).includes('~/Project/wb')), 'workspace path column')
  assert.deepEqual(buttons(rows[0]).map((b) => b.props['aria-label']), ['weekly.open', 'weekly.switch', 'weekly.run · Workbench', 'weekly.removeWorkspace · Workbench'])
  assert.deepEqual(buttons(rows[1]).map((b) => b.props['aria-label']), ['weekly.switch', 'weekly.run · Other', 'weekly.removeWorkspace · Other'])
  buttons(rows[0])[0].props.onClick()
  assert.deepEqual(opened, ['weekly-session'])
  assert.ok(h.nodes(rows[0]).some((n) => n.type === 'a' && n.props.href === 'https://linear.example/update'))
  buttons(rows[1])[1].props.onClick()
  h.dispose()
})

test('project report rows tell a week that already has a remote report apart from an unchanged week', () => {
  const h = harness({ featureTab: 'weekly' }), data = snapshot()
  data.weekly.projects = [
    { key: 'p1', name: 'Workbench', status: 'skipped', skip: 'existing', existingUpdateUrl: 'https://linear.example/existing' },
    { key: 'p2', name: 'Quiet', status: 'skipped', skip: 'unchanged' },
  ]
  h.props.store.set({ data })
  const tree = h.render(h.main.component, h.props)
  const rows = h.nodes(tree).filter((n) => n.type === 'tr' && n.props.children.some((c) => c && c.type === 'td'))
  const texts = (row) => h.nodes(row).flatMap((n) => [].concat(n.props?.children ?? []).filter((c) => typeof c === 'string'))
  const links = (row) => h.nodes(row).filter((n) => n.type === 'a').map((n) => [n.props.href, [].concat(n.props.children).join('')])
  assert.ok(texts(rows[0]).includes('weekly.status.existing'), 'not reported as an unchanged week')
  assert.ok(!texts(rows[0]).includes('weekly.status.skipped'))
  assert.deepEqual(links(rows[0]), [['https://linear.example/existing', 'weekly.viewUpdate']], 'opens the report that is already there')
  assert.ok(texts(rows[1]).includes('weekly.status.skipped'))
  assert.deepEqual(links(rows[1]), [])
  h.dispose()
})

test('project report rows carry a per-project automatic-report action that defaults to on and posts the opposite value', async () => {
  const h = harness({ featureTab: 'weekly' }), data = snapshot()
  data.weekly.projects = [
    { key: 'p1', name: 'Workbench', status: 'pending' },
    { key: 'p2', name: 'Other', status: 'off', enabled: false },
  ]
  h.props.store.set({ data })
  const tree = h.render(h.main.component, h.props)
  const switches = h.nodes(tree).filter((n) => n.type === 'button' && n.props['aria-pressed'] !== undefined)
  assert.deepEqual(switches.map((b) => b.props['aria-pressed']), [true, false], 'missing enabled means on')
  assert.deepEqual(switches.map((b) => b.props['aria-label']), ['weekly.switch', 'weekly.switch'])
  switches[0].props.onClick()
  switches[1].props.onClick()
  await new Promise((resolve) => setImmediate(resolve))
  const posts = h.requests.map((r) => r.body).filter((b) => b.op === 'setWeeklyProject')
  assert.deepEqual(posts, [{ op: 'setWeeklyProject', project: 'p1', enabled: false }, { op: 'setWeeklyProject', project: 'p2', enabled: true }])
  h.dispose()
})

test('create actions post the exact payload to the authenticated endpoint', async () => {
  const h = harness({ featureTab: 'weekly' })
  await h.props.actions.createIssue({ teamId: 't', projectId: 'p', title: 'T', description: 'D', labelIds: ['l'] })
  await h.props.actions.addWorkspace({ projectId: 'p2', path: '~/Project/x' })
  await h.props.actions.addWorkspace({ newProject: { name: 'Fresh', teamId: 't' }, path: '~/Project/Fresh' })
  const posts = h.requests.map((r) => r.body).filter((b) => ['createIssue', 'addWorkspace'].includes(b.op))
  assert.deepEqual(posts, [
    { op: 'createIssue', teamId: 't', projectId: 'p', title: 'T', description: 'D', labelIds: ['l'] },
    { op: 'addWorkspace', projectId: 'p2', path: '~/Project/x' },
    { op: 'addWorkspace', newProject: { name: 'Fresh', teamId: 't' }, path: '~/Project/Fresh' },
  ])
  h.dispose()
})

test('one compact alert with one exact repair action; the list is never displaced', () => {
  const h = harness(), data = snapshot(), opened = []
  const waiting = (n, project, name) => ({ issueId: 'w' + n, identifier: 'A4A-' + n, title: 'T' + n, phase: 'waiting-project', projectId: project, projectName: name, activityAt: new Date().toISOString() })
  data.issues = [waiting(1, 'pa', 'Alpha'), waiting(2, 'pa', 'Alpha'), waiting(3, 'pb', 'Beta'), { issueId: 'np', identifier: 'A4A-4', title: 'T4', phase: 'no-project' }, { issueId: 'ok', identifier: 'A4A-5', title: 'Fine', phase: 'active' }]
  h.props.store.set({ data })
  const tree = h.render(h.main.component, { ...h.props, openSettings: () => { opened.push('settings'); return true } })
  const nodes = h.nodes(tree)
  assert.equal(nodes.filter((n) => n.props.className === 'lna-alert').length, 1)
  assert.equal(nodes.filter((n) => n.props.role === 'region').length, 1)
  const rowsOf = () => nodes.filter((n) => n.type === 'tr' && n.props.children.some((c) => c && c.type === 'td'))
  assert.equal(rowsOf().length, 5, 'all issues stay listed under the alert')
  const alertButtons = h.nodes(nodes.find((n) => n.props.className === 'lna-alert')).filter((n) => n.type === 'button')
  assert.equal(alertButtons.length, 1)
  assert.equal(alertButtons[0].props['aria-label'], 'missing.chooseFor')
  assert.equal(alertButtons[0].props.children[0], 'missing.choose')
  // the action opens the exact component settings focused on the first project that still lacks a workspace
  alertButtons[0].props.onClick()
  assert.equal(h.props.store.get().focusProject, 'pa')
  h.dispose()
})

test('status slot keeps old rows on failure, marks them stale with the time, and shows the recovery time without a countdown', () => {
  const h = harness(), data = snapshot()
  data.poll = { lastSuccessAt: '2026-11-20T09:59:00Z' }
  data.issues = [{ issueId: 'i1', identifier: 'A4A-1', title: 'Task', phase: 'active', session: 'running' }]
  h.props.store.set({ data })
  const statusOf = (tree) => h.nodes(tree).find((n) => n.props.className === 'lna-status')
  let status = statusOf(h.render(h.main.component, h.props))
  assert.ok(status, 'fixed status slot')
  const updated = (st) => h.nodes(st).find((n) => String(n.props.className).includes('lna-updated'))
  assert.equal(updated(status).props['data-stale'], undefined)
  assert.equal(updated(status).props.children[0], 'poll.last')
  // refresh failure: rows stay, freshness turns into the stale wording, the error is in the live region
  h.props.store.set({ errors: { refresh: 'Linear timeout' } })
  let tree = h.render(h.main.component, h.props)
  status = statusOf(tree)
  assert.equal(updated(status).props['data-stale'], 'true')
  assert.equal(updated(status).props.children[0], 'poll.stale')
  const live = h.nodes(status).filter((n) => n.props.role === 'status')
  assert.equal(live.length, 1, 'only the notice is a live region')
  assert.ok(JSON.stringify(live[0]).includes('error.task'))
  assert.equal(h.nodes(tree).filter((n) => n.type === 'tr' && n.props.children.some((c) => c && c.type === 'td')).length, 1)
  // rate limited: recovery clock time in the status, refresh stays disabled, rows stay
  h.props.store.set({ errors: {}, data: { ...data, poll: { ...data.poll, backoff: { reason: 'rate-limited', until: '2099-01-01T00:30:00Z' } } } })
  tree = h.render(h.main.component, h.props)
  const tail = h.nodes(statusOf(tree)).find((n) => n.props['data-mode'] === 'backoff')
  assert.equal(tail.props.children[0], 'poll.rateLimited')
  assert.equal(h.nodes(tree).find((n) => n.props['aria-label'] === 'poll.refresh').props.disabled, true)
  assert.equal(updated(statusOf(tree)).props['data-stale'], 'true')
  assert.doesNotMatch(JSON.stringify(tree), /poll\.next|time\.remain/)
  h.dispose()
})

test('boolean settings use the shared wb-switch and keep role, state and toggling', () => {
  const h = harness(), data = snapshot()
  h.props.store.set({ data, workflow: { teams: [], merge: { autoMerge: false, method: 'squash', baseBranches: ['develop'] } } })
  const slot = h.registrations.get('@dsh-local/workbench#linear-agent')
  const tree = h.render(slot.component, { ...slot.opts.inject(), view: 'page' })
  const switches = h.nodes(tree).filter((n) => n.props.role === 'switch')
  assert.equal(switches.length, 1, 'auto merge')
  for (const sw of switches) {
    assert.equal(sw.type, 'button')
    assert.equal(sw.props.className, 'wb-switch')
    assert.equal(sw.props.type, 'button')
    assert.equal(typeof sw.props['aria-checked'], 'boolean')
  }
  assert.deepEqual(switches.map((n) => n.props['aria-checked']), [false])
  // the label lives in the field row; the bare switch carries the accessible name
  assert.equal(h.nodes(tree).filter((n) => n.props.className === 'wb-switch-row').length, 0)
  assert.equal(switches[0].props['aria-label'], 'merge.auto')
  const row = h.nodes(tree).find((n) => n.props.className === 'wb-setting-row' && n.props['data-field'] === 'autoMerge')
  assert.ok(JSON.stringify(h.nodes(row).find((n) => n.props.className === 'wb-setting-label')).includes('merge.auto'))
  assert.equal(h.nodes(tree).filter((n) => n.type === 'input' && n.props.type === 'checkbox').length, 0)
  const before = h.stateChanges.length
  switches[0].props.onClick()
  assert.equal(h.stateChanges.length, before + 1)
  assert.equal(h.stateChanges.at(-1).value.autoMerge, true)
  assert.doesNotMatch(expandedSource(), /lna-switch/)
  h.dispose()
})

test('page frame contract: full-width data page, 56px title row, 32px header buttons, fixed 20px status slot, 32/44 table rows', () => {
  const h = harness()
  h.props.store.set({ data: snapshot() })
  const tree = h.render(h.main.component, h.props)
  const style = h.nodes(tree).find((n) => n.type === 'style').props.children.join('')
  assert.doesNotMatch(style, /max-width:1[12]\d\d/)
  assert.match(style, /\.lna-content\{padding:12px 24px 48px/)
  assert.match(style, /@container lnapage \(max-width:640px\)\{\.lna-content\{padding-left:16px/)
  assert.match(style, /\.wb-page-head\{[^}]*min-height:44px/)
  assert.match(style, /\.wb-page-head h1\{[^}]*font-size:20px;line-height:28px;font-weight:600/)
  assert.match(style, /\.wb-btn-lg\{height:32px\}/)
  assert.match(style, /\.wb-icon-btn\.wb-btn-lg\{width:32px/)
  assert.doesNotMatch(style, /\.lna-header-actions \.wb-icon-btn\{[^}]*width:32px/, 'no local 32px override: the size comes from ui-kit')
  assert.match(style, /@media \(pointer:coarse\)\{\.lna-header-actions \.wb-icon-btn::after\{[^}]*inset:-6px/)
  assert.match(style, /\.lna-status\{[^}]*height:20px/)
  assert.match(style, /\.wb-table th\{/)
  assert.match(style, /\.lna-tbl td\{height:44px/)
  assert.match(style, /\.wb-tab\{[^}]*height:40px/)
  assert.match(style, /\.lna-seg-lg\{height:32px\}/)
  assert.match(style, /\.lna-prefs\{[^}]*max-width:760px/)
  assert.doesNotMatch(style, /\.lna-(settings|setting-[a-z]+|tip|check|disclosure)[{:[ .>]/, 'no private copy of the shared settings parts')
  assert.match(style, /prefers-reduced-motion:reduce/)
  // no gear next to the title, no second text refresh, no explanatory subtitle
  const left = h.nodes(tree).find((n) => n.props.className === 'lna-head-left')
  assert.deepEqual(left.props.children.map((n) => n.type), ['h1'])
  assert.equal(h.nodes(tree).filter((n) => n.props['aria-label'] === 'poll.refresh').length, 1)
  h.dispose()
})

// ---- 模型设置（A4A-2201）：不展开函数组件，逐层调用以拿到共享选择器的真实属性 ----
const named = (h, tree, name) => h.nodes(tree).filter((n) => typeof n.type === 'function' && n.type.name === name)
const call = (node) => node.type(node.props)
const CATALOG = {
  ok: true,
  providers: [{ id: 'p1', name: 'P1', models: [
    { id: 'm-think', name: 'Thinker', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' } },
    { id: 'm-plain', name: 'Plain', reasoning: null },
  ] }],
}
function modelsPage(models, view = CATALOG) {
  const h = harness()
  h.props.store.set({ data: { ...snapshot(), models }, workflow: { teams: [], merge: { autoMerge: true, method: 'squash', baseBranches: ['develop'] } }, modelsView: view ? { ...models, catalog: view } : null })
  const slot = h.registrations.get('@dsh-local/workbench#linear-agent')
  const form = call(slot.component({ ...slot.opts.inject(), view: 'page' }))
  const [section] = named(h, form, 'ModelsSection')
  const sectionTree = call(section)
  const fields = named(h, sectionTree, 'ModelRouteField').map((field) => ({ field, tree: call(field) }))
  const selects = (entry) => h.nodes(entry.tree).filter((n) => typeof n.type === 'function' && n.props['aria-label'])
  return { h, form, sectionTree, fields, selects, slot }
}

test('settings: a Models section after the projects section has two rows, each with provider, model and level selects', () => {
  const { h, form, sectionTree, fields, selects } = modelsPage({ issue: null, weekly: null, missing: ['issue'], catalog: { ok: true } })
  const order = h.nodes(form).filter((n) => typeof n.type === 'function' && ['ProjectsSection', 'ModelsSection', 'WeeklySection'].includes(n.type.name)).map((n) => n.type.name)
  assert.deepEqual(order, ['ProjectsSection', 'ModelsSection'])
  assert.equal(fields.length, 2)
  assert.deepEqual(h.nodes(sectionTree).filter((n) => n.props['data-slot']).map((n) => n.props['data-slot']), ['issue', 'weekly'])
  assert.deepEqual(selects(fields[0]).map((n) => n.props['aria-label']), ['models.issue · models.provider', 'models.issue · models.model', 'models.issue · models.level'])
  assert.deepEqual(selects(fields[1]).map((n) => n.props['aria-label'].split(' · ')[0]), ['models.weekly', 'models.weekly', 'models.weekly'])
  assert.match(JSON.stringify(sectionTree), /models\.unset/, 'required issue slot is marked unset')
  assert.doesNotMatch(JSON.stringify(sectionTree), /models\.sameAsIssue/, 'weekly shows the issue label only when the issue slot is chosen')
  h.dispose()
})

test('settings: picking a model saves provider, model and that model\'s default level through setModels; the level select lists only its own levels', async () => {
  const { h, fields, selects } = modelsPage({ issue: null, weekly: null, missing: ['issue'], catalog: { ok: true } })
  const [provider, model, level] = selects(fields[0])
  assert.deepEqual(provider.props.options.map((o) => o.value), ['p1'])
  assert.equal(model.props.disabled, true, 'no provider chosen yet')
  assert.equal(level.props.disabled, true)
  assert.equal(h.requests.length, 0, 'nothing is saved before provider and model are both chosen')
  // a saved model with levels
  const thinking = modelsPage({ issue: { provider: 'p1', model: 'm-think', reasoningEffort: 'high' }, weekly: null, missing: [], catalog: { ok: true } })
  const [, thinkModel, thinkLevel] = thinking.selects(thinking.fields[0])
  assert.deepEqual(thinkModel.props.options.map((o) => o.value), ['m-think', 'm-plain'])
  assert.deepEqual(thinkLevel.props.options.map((o) => o.value), ['low', 'high'], 'only this model\'s own levels')
  assert.equal(thinkLevel.props.value, 'high')
  assert.equal(thinkLevel.props.disabled, false)
  thinkModel.props.onChange('m-plain')
  thinkLevel.props.onChange('low')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(thinking.h.requests.map((r) => [r.url, r.credentials, r.body]), [
    ['api/linear-agent', 'same-origin', { op: 'setModels', models: { issue: { provider: 'p1', model: 'm-plain' } } }],
    ['api/linear-agent', 'same-origin', { op: 'setModels', models: { issue: { provider: 'p1', model: 'm-think', reasoningEffort: 'low' } } }],
  ])
  // picking a model preselects its own default level (m-think -> low); a model without levels saves no level and its level select is disabled
  const plain = modelsPage({ issue: { provider: 'p1', model: 'm-plain' }, weekly: null, missing: [], catalog: { ok: true } })
  const [, , plainLevel] = plain.selects(plain.fields[0])
  assert.equal(plainLevel.props.disabled, true)
  assert.equal(plainLevel.props.options.length, 0)
  assert.equal(plainLevel.props.placeholder, 'models.levelNone')
  plain.selects(plain.fields[0])[1].props.onChange('m-think')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(plain.h.requests.at(-1).body, { op: 'setModels', models: { issue: { provider: 'p1', model: 'm-think', reasoningEffort: 'low' } } })
  assert.ok(!JSON.stringify([...h.requests, ...plain.h.requests]).match(/apiKey|secret|password/i), 'only provider, model and level are sent')
  for (const page of [h, thinking.h, plain.h]) page.dispose()
})

test('settings: a legacy route without a level shows the model default; weekly can be cleared and shows the issue label when unset', async () => {
  const legacy = modelsPage({ issue: { provider: 'p1', model: 'm-think' }, weekly: null, missing: [], catalog: { ok: true } })
  const [, , level] = legacy.selects(legacy.fields[0])
  assert.equal(level.props.value, '')
  assert.equal(level.props.placeholder, 'models.levelDefault')
  assert.match(JSON.stringify(legacy.sectionTree), /models\.sameAsIssue/)
  assert.doesNotMatch(JSON.stringify(legacy.sectionTree), /models\.unset/)
  const withWeekly = modelsPage({ issue: { provider: 'p1', model: 'm-think' }, weekly: { provider: 'p1', model: 'm-plain' }, missing: [], catalog: { ok: true } })
  assert.ok(!withWeekly.h.nodes(withWeekly.sectionTree).some((n) => n.type === 'button' && n.props.children.includes('models.clear')), 'no clear button')
  assert.doesNotMatch(JSON.stringify(withWeekly.sectionTree), /models\.sameAsIssue/)
  // a saved route that left the catalog stays visible, marked as gone
  const gone = modelsPage({ issue: { provider: 'p1', model: 'removed', reasoningEffort: 'high' }, weekly: null, missing: [], catalog: { ok: true } })
  const [, goneModel, goneLevel] = gone.selects(gone.fields[0])
  assert.ok(goneModel.props.options.some((o) => o.value === 'removed' && o.label.includes('models.gone')))
  assert.ok(goneLevel.props.options.some((o) => o.value === 'high' && o.label.includes('models.gone')))
  for (const page of [legacy.h, withWeekly.h, gone.h]) page.dispose()
})

test('settings: source switches only change their slot; catalog checks the followed route and never suppresses the recovery control', async () => {
  const issue = { provider: 'p1', model: 'm-plain' }
  const marker = { followGlobal: true }
  const makePage = (globalRoute, catalog = CATALOG) => modelsPage({ issue, weekly: marker, globalRoute, missing: [], catalog: { ok: Boolean(catalog?.ok) } }, catalog)
  const success = makePage({ provider: 'p1', model: 'm-think', reasoningEffort: 'high' })
  const toggle = (page, i) => page.h.nodes(page.fields[i].tree).find(n => n.props.role === 'switch')
  assert.equal(toggle(success, 0).props['aria-checked'], false)
  assert.equal(toggle(success, 1).props['aria-checked'], true)
  assert.equal(success.fields[1].tree.props['data-wb-model-source'], 'global')
  assert.deepEqual(success.selects(success.fields[1]).map(n => [n.props.value, n.props.disabled]), [['p1', true], ['m-think', true], ['high', true]])
  toggle(success, 0).props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(success.h.requests.at(-1).body, { op: 'setModels', models: { issue: marker } })
  for (const [route, catalog] of [[null, null], [{ ...issue, model: 'gone' }, CATALOG], [{ ...issue, reasoningEffort: 'high' }, CATALOG]]) {
    const blocked = makePage(route, catalog)
    assert.ok(blocked.h.nodes(blocked.fields[1].tree).some(n => n.props.role === 'status' && n.props.children.includes('models.globalUnavailable')))
    assert.doesNotMatch(JSON.stringify(blocked.sectionTree), /models[.]sameAsIssue/)
    assert.equal(toggle(blocked, 1).props.disabled, false)
    toggle(blocked, 1).props.onClick()
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.deepEqual(blocked.h.requests.at(-1).body, { op: 'setModels', models: { weekly: null } })
    blocked.h.dispose()
  }
  success.h.dispose()
})

test('settings: selects stay locked until the catalog arrives and while the host has none; no Models section without the summary', () => {
  const loading = modelsPage({ issue: null, weekly: null, missing: ['issue'], catalog: { ok: true } }, null)
  assert.ok(loading.selects(loading.fields[0]).every((n) => n.props.disabled === true))
  const none = modelsPage({ issue: null, weekly: null, missing: ['issue'], catalog: { ok: false } }, { ok: false, providers: [] })
  assert.ok(none.selects(none.fields[0]).every((n) => n.props.disabled === true))
  assert.match(JSON.stringify(none.sectionTree), /models\.noCatalog/)
  const h = harness()
  h.props.store.set({ data: snapshot(), workflow: { teams: [], merge: { autoMerge: true, method: 'squash', baseBranches: ['develop'] } } })
  const slot = h.registrations.get('@dsh-local/workbench#linear-agent')
  const form = call(slot.component({ ...slot.opts.inject(), view: 'page' }))
  assert.equal(call(named(h, form, 'ModelsSection')[0]), null)
  for (const page of [loading.h, none.h, h]) page.dispose()
})

test('settings: models page loads the catalog through the authenticated endpoint when the page opens', async () => {
  const h = harness()
  h.props.actions.loadModels()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(h.requests.map((r) => [r.url, r.credentials, r.body]), [['api/linear-agent', 'same-origin', { op: 'getModels' }]])
  h.dispose()
})

test('task page: no model for issues gives the single blocker alert with an open-settings button; the native slots are registered under both keys', () => {
  const opened = []
  const h = harness({ navigation: { openComponent: (...args) => opened.push(args) } })
  h.props.store.set({ data: { ...snapshot(), models: { issue: null, weekly: null, missing: ['issue'], catalog: { ok: true } } } })
  const tree = h.render(h.main.component, h.props)
  const alerts = h.nodes(tree).filter((n) => n.props.className === 'lna-alert')
  assert.equal(alerts.length, 1)
  assert.match(JSON.stringify(alerts[0]), /block\.models/)
  const go = h.nodes(alerts[0]).find((n) => n.type === 'button' && n.props.children.includes('block.go'))
  go.props.onClick()
  assert.deepEqual(opened, [['linear-agent']])
  for (const key of ['@dsh-local/workbench#linear-agent', '@dsh-local/linear-agent#linear-agent']) assert.equal(h.registrations.get(key).opts.name, 'plugins.row.config')
  assert.equal(h.registrations.get('linear-agent').opts.name, 'workbench.component.settings')
  h.props.store.set({ data: { ...snapshot(), models: { issue: { provider: 'p1', model: 'm-plain' }, weekly: null, missing: [], catalog: { ok: true } } } })
  assert.equal(h.nodes(h.render(h.main.component, h.props)).filter((n) => n.props.className === 'lna-alert' && /block\.models/.test(JSON.stringify(n))).length, 0)
  h.dispose()
})

test('credential settings group and rows use API Keys Application Personal in both locales', () => {
  for (const locale of ['zh', 'en']) {
    const h = harness({ locale })
    h.props.store.set({ data: snapshot(), workflow: { teams: [], merge: { autoMerge: true, method: 'squash', baseBranches: ['develop'] } } })
    const slot = h.registrations.get('@dsh-local/workbench#linear-agent')
    const nodes = h.nodes(h.render(slot.component, { ...slot.opts.inject(), view: 'page' }))
    const group = nodes.find(n => n.type === 'section' && n.props['aria-label'] === 'API Keys')
    assert.ok(group)
    assert.equal(group.props.className, 'wb-setting-group')
    assert.ok(JSON.stringify(h.nodes(group).find(n => n.type === 'h3' && n.props.className === 'wb-setting-title')).includes('API Keys'))
    assert.deepEqual(h.nodes(group).filter(n => n.props.className === 'wb-setting-label').map(n => n.props.children[0]), ['Application', 'Personal'])
    assert.equal(h.nodes(group).filter(n => n.props.className === 'wb-tip' && n.props['data-tip'] && n.props.tabIndex === 0).length, 2, 'hints moved into hover tips')
    assert.equal(h.nodes(group).filter(n => n.type === 'button').length, 2, 'both credential action menus remain; the connection check lives in the Application menu')
    assert.ok(JSON.stringify(group).includes('private-owner@example.test'))
    h.dispose()
  }
})

test('authorized Application shows the actual app name while missing or revoked identity preserves status', () => {
  for (const [status, appUser, expected] of [
    ['authorized', { displayName: 'Team Automation', name: 'fallback-name' }, 'Team Automation'],
    ['authorized', { name: 'Actual app' }, 'Actual app'],
    ['authorized', null, '已授权'],
    ['unauthorized', { displayName: 'Old app' }, '授权失效'],
    ['unconfigured', null, '未授权'],
  ]) {
    const h = harness({ locale: 'zh' }), data = snapshot()
    data.auth = { ...data.auth, status, appUser }
    h.props.store.set({ data, workflow: { teams: [], merge: { autoMerge: true, method: 'squash', baseBranches: ['develop'] } } })
    const slot = h.registrations.get('@dsh-local/workbench#linear-agent')
    const tree = h.render(slot.component, { ...slot.opts.inject(), view: 'page' })
    const app = h.nodes(tree).find(n => n.props.className === 'wb-setting-row' && n.props['data-row'] === 'app')
    const state = h.nodes(app).find(n => n.props.className === 'lna-state')
    assert.ok(JSON.stringify(state).includes(expected), expected)
    if (status === 'authorized' && appUser) {
      assert.equal(state.props.title, '已授权')
      assert.ok(!JSON.stringify(state.props.children).includes('已授权'))
    }
    h.dispose()
  }
})

test('connection check has no stand-alone button in the Application row (it lives in the row menu; diagnostic-dom.test opens it)', () => {
  for (const [status, ownerStatus] of [['authorized', 'configured'], ['authorized', 'unconfigured'], ['unconfigured', 'configured']]) {
    const h = harness({ locale: 'zh' }), data = snapshot()
    data.auth = { ...data.auth, status }
    data.owner = { ...data.owner, status: ownerStatus }
    h.props.store.set({ data, workflow: { teams: [], merge: { autoMerge: true, method: 'squash', baseBranches: ['develop'] } } })
    const slot = h.registrations.get('@dsh-local/workbench#linear-agent')
    const tree = h.render(slot.component, { ...slot.opts.inject(), view: 'page' })
    const app = h.nodes(tree).find(n => n.props.className === 'wb-setting-row' && n.props['data-row'] === 'app')
    assert.equal(h.nodes(app).some(n => n.type === 'button' && JSON.stringify(n.props.children).includes('连接诊断')), false, status + '/' + ownerStatus)
    h.dispose()
  }
})

test('connection check posts only the diagnose op with the chosen team and stores the report', async () => {
  const h = harness({ featureTab: 'weekly' })
  await h.props.actions.diagnose('t-a4a')
  const posts = h.requests.map((r) => r.body).filter((b) => b.op === 'diagnose')
  assert.deepEqual(posts, [{ op: 'diagnose', teamId: 't-a4a' }], 'no credentials or extra fields are sent')
  assert.equal(h.props.store.get().busy, null, 'busy is released when the request finishes')
  h.props.store.set({ diagnostic: { steps: {} }, errors: { diagnose: 'x' } })
  h.props.actions.clearDiagnostic()
  assert.equal(h.props.store.get().diagnostic, null)
  assert.equal(h.props.store.get().errors.diagnose, null)
  h.dispose()
})

test('connection check strings exist in both dictionaries', () => {
  const source = expandedSource()
  const zh = source.slice(source.indexOf('const zh = {'), source.indexOf('const en = {')), en = source.slice(source.indexOf('const en = {'), source.indexOf('function fill('))
  const keys = ['diag.run', 'diag.title', 'diag.needOwner', 'diag.assign', 'diag.start', 'diag.running', 'diag.rerun', 'diag.residual']
  for (const step of ['create', 'cleanup']) keys.push('diag.plan.' + step, 'diag.step.' + step)
  for (const status of ['passed', 'failed', 'running', 'untested']) keys.push('diag.status.' + status)
  for (const key of keys) {
    assert.ok(zh.includes("'" + key + "':"), key + ' zh')
    assert.ok(en.includes("'" + key + "':"), key + ' en')
  }
})

test('models strings exist in both dictionaries', () => {
  const source = expandedSource()
  const zh = source.slice(source.indexOf('const zh = {'), source.indexOf('const en = {')), en = source.slice(source.indexOf('const en = {'), source.indexOf('function fill('))
  for (const key of ['section.models', 'models.issue', 'models.weekly', 'models.provider', 'models.model', 'models.level', 'models.levelDefault', 'models.levelNone', 'models.gone', 'models.unset', 'models.sameAsIssue', 'models.clear', 'models.noCatalog', 'block.models']) {
    assert.ok(zh.includes("'" + key + "':"), key + ' zh')
    assert.ok(en.includes("'" + key + "':"), key + ' en')
  }
})

test('diagnostic renders Host running stages and stops polling on finish or unmount', async () => {
  let finish
  const pending = new Promise((resolve) => { finish = resolve })
  let report = { steps: { create: { status: 'running' }, cleanup: { status: 'untested' } } }
  const h = harness({ diagOpen: true, fetchImpl: (body) => body.op === 'diagnose' ? pending : { ok: true, running: true, report } })
  h.props.store.set({ data: snapshot(), createMeta: { teams: [{ id: 't-a4a', name: 'Team' }] } })
  const run = h.props.actions.diagnose('t-a4a')
  await h.props.actions.diagnose('t-a4a')
  assert.equal(h.requests.filter((r) => r.body.op === 'diagnose').length, 1)
  const tick = async () => {
    const entry = [...h.timers].find(([, t]) => t.ms === 0 || t.ms === 250)
    assert.ok(entry, 'progress read scheduled')
    h.timers.delete(entry[0])
    await entry[1].fn()
  }
  const dialog = () => {
    const native = h.registrations.get('@dsh-local/linear-agent')
    return h.nodes(h.render(native.component, native.opts.inject()))
  }
  await tick()
  let nodes = dialog()
  assert.equal(nodes.filter((n) => n.props.className === 'lna-diag-spinner').length, 1)
  assert.ok(nodes.some((n) => n.props.className === 'lna-diag-row' && JSON.stringify(n).includes('diag.step.create') && JSON.stringify(n).includes('lna-diag-spinner')))
  assert.ok(nodes.filter((n) => n.type === 'button' && JSON.stringify(n.props.children).includes('dialog.close')).every((n) => n.props.disabled))
  report = { steps: { create: { status: 'passed' }, cleanup: { status: 'running' } } }
  await tick()
  nodes = dialog()
  assert.ok(nodes.some((n) => n.props.className === 'lna-diag-row' && JSON.stringify(n).includes('diag.step.cleanup') && JSON.stringify(n).includes('lna-diag-spinner')))
  report = { steps: { create: { status: 'passed' }, cleanup: { status: 'passed' } } }
  finish({ ok: true, report })
  await run
  assert.equal(dialog().filter((n) => n.props.className === 'lna-diag-spinner').length, 0)
  assert.equal([...h.timers.values()].filter((t) => t.ms === 250 || t.ms === 0).length, 0)
  h.dispose()

  let release
  const blocked = new Promise((r) => { release = r })
  const other = harness({ fetchImpl: (body) => body.op === 'diagnose' ? blocked : { ok: true, running: true, report } })
  const next = other.props.actions.diagnose('t-a4a')
  await Promise.resolve()
  other.props.actions.stopDiagnosticPolling()
  assert.equal([...other.timers.values()].filter((t) => t.ms === 250 || t.ms === 0).length, 0)
  other.dispose()
  const before = other.props.store.get()
  release({ ok: true, report })
  await next
  assert.equal(other.props.store.get(), before, 'disposed write completion never mutates the store')
})

test('native settings frame: fixed tab head, one scrolling body with all four panels mounted, constant save bar', () => {
  const h = harness()
  h.props.store.set({ data: { ...snapshot(), projects: [], issues: [] }, workflow: { teams: [], merge: { autoMerge: true, method: 'squash', baseBranches: ['develop'] } } })
  const slot = h.registrations.get('@dsh-local/workbench#linear-agent')
  const tree = h.render(slot.component, { ...slot.opts.inject(), view: 'page' })
  const all = h.nodes(tree)
  const frame = all.find((n) => n.props.className === 'wb-settings')
  assert.deepEqual(frame.props.children.map((n) => n.props.className), ['wb-settings-head', 'wb-settings-body', 'wb-settings-foot'])
  const tabs = all.filter((n) => n.props.role === 'tab')
  assert.deepEqual(tabs.map((n) => n.props.children[0]), ['prefs.tab.connections', 'prefs.tab.projects', 'prefs.tab.models', 'prefs.tab.flow'])
  assert.deepEqual(tabs.map((n) => n.props['aria-selected']), [true, false, false, false])
  const panels = all.filter((n) => n.props.className === 'lna-prefs-panel')
  assert.deepEqual(panels.map((n) => [n.props['data-tab'], n.props.hidden]), [['connections', false], ['projects', true], ['models', true], ['flow', true]])
  assert.equal(all.filter((n) => n.props.role === 'tabpanel').length, 1)
  // no browser-default controls, no always-on help paragraphs, empty project list stays empty
  assert.equal(all.filter((n) => ['select', 'details'].includes(n.type) || (n.type === 'input' && ['checkbox', 'radio', 'number'].includes(n.props.type))).length, 0)
  const text = JSON.stringify(tree)
  assert.equal(all.filter((n) => n.type === 'table').length, 0, 'empty project list renders no table and no sentence')
  assert.equal(all.filter((n) => n.props.className === 'wb-tip' && n.props['data-tip'] === 'projects.empty' && n.props['data-tone'] === 'warn').length, 1)
  assert.equal(text.split('"projects.empty"').length - 1, 2, 'only as tip text and its accessible name')
  // save bar: always rendered, both buttons disabled while nothing changed
  const foot = all.find((n) => n.props.className === 'wb-settings-foot')
  assert.equal(foot.props['data-dirty'], 'false')
  const buttons = h.nodes(foot).filter((n) => n.type === 'button')
  assert.deepEqual(buttons.map((n) => [n.props.children.join(''), n.props.disabled]), [['common.discard', true], ['wf.save', true]])
  assert.equal(h.nodes(foot).find((n) => n.props.className === 'wb-settings-foot-msg').props.children.join(''), '')
  // before the first state arrives the frame is already there
  h.props.store.set({ data: null })
  const empty = h.nodes(h.render(slot.component, { ...slot.opts.inject(), view: 'page' }))
  assert.equal(empty.filter((n) => ['wb-settings-head', 'wb-settings-body', 'wb-settings-foot'].includes(n.props.className)).length, 3)
  assert.equal(empty.filter((n) => n.props.role === 'tab').length, 4)
  h.dispose()
})

test('merge validation sits in the field rows and reserves its line', () => {
  const h = harness({ locale: 'zh' })
  h.props.store.set({ data: snapshot(), workflow: { teams: [], merge: { autoMerge: true, method: 'fast-forward', baseBranches: [] } } })
  const slot = h.registrations.get('@dsh-local/workbench#linear-agent')
  const all = h.nodes(h.render(slot.component, { ...slot.opts.inject(), view: 'page' }))
  const row = (field) => all.find((n) => n.props.className === 'wb-setting-row' && n.props['data-field'] === field)
  const err = (field) => h.nodes(row(field)).find((n) => n.props.className === 'wb-setting-err').props.children.join('')
  assert.equal(row('method').props['data-invalid'], 'true')
  assert.equal(err('method'), '不在可选值内')
  assert.equal(row('branches').props['data-invalid'], 'true')
  assert.ok(err('branches').length > 0)
  h.props.store.set({ workflow: { teams: [], merge: { autoMerge: true, method: 'squash', baseBranches: ['develop'] } } })
  const ok = h.nodes(h.render(slot.component, { ...slot.opts.inject(), view: 'page' }))
  const errs = ok.filter((n) => n.props.className === 'wb-setting-err')
  assert.ok(errs.length >= 4, 'error slots stay rendered when empty')
  assert.ok(errs.every((n) => n.props.children.join('') === ''))
  h.dispose()
})
