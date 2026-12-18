// Runs the real client.js against a minimal fake React and a scripted RPC, to
// check what the open account menu shows when replies arrive out of order.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

// CLIENT_JS lets the same scenarios run against an older build for comparison.
const source = await readFile(process.env.CLIENT_JS || new URL('../client.js', import.meta.url), 'utf8')
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))

async function mount(rpc, services, language) {
  let dictionaries;
  let clock = 1_000_000
  const FakeDate = class extends Date { static now() { return clock } }
  const windowListeners = {}
  const Fragment = Symbol('Fragment')
  // `open` is the only boolean useState in the Launcher. Renders show the open
  // menu; clicking the trigger renders it closed first, as a real click would.
  let menuOpen = true
  const React = {
    Fragment,
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat() }),
    useSyncExternalStore: (_subscribe, get) => get(),
    useState: init => [init === false ? menuOpen : (typeof init === 'function' ? init() : init), () => {}],
    useRef: () => ({ current: null }), useId: () => 'id', useCallback: f => f, useEffect: () => {},
  }
  let module, Launcher
  const registrations = []
  const context = {
    Date: FakeDate, setTimeout, clearTimeout, AbortController, URL, Object, Array, Number, JSON, String, Boolean, Symbol, Promise, Error, Set,
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    document: { createElement: () => ({ dataset: {}, remove() {} }), head: { appendChild() {} }, addEventListener() {}, removeEventListener() {} },
    window: {
      __ModuleLoader__: { load: m => { module = m } },
      addEventListener: (name, f) => { windowListeners[name] = f }, removeEventListener() {},
      innerWidth: 1200, innerHeight: 800,
    },
  }
  vm.runInNewContext(source, context)
  const plugin = module.factory(name => { assert.ok(name === 'react' || name === 'react-dom'); return name === 'react' ? React : {} })
  const ctx = {
    effect: fn => fn(),
    locale: { register: (ns, value) => { if (ns === 'dshLocal.account') dictionaries = value }, bind: () => key => language ? dictionaries[language][key] || key : key, subscribe: () => () => {}, getSnapshot: () => 0 },
    slots: { inject: (_name, fn) => fn(), register: (options, component) => { registrations.push(options); if (options.name === 'settings.launcher') Launcher = component } },
    connection: { rpc: { call: async (_path, method) => { assert.equal(method.split('/')[0], 'workbenchAccount'); return { ok: true, value: await rpc(method.split('/')[1]) } } } },
    ...(services ? { get: name => services[name] } : {}),
  }
  plugin.apply(ctx)
  const opened = []
  const render = () => Launcher({ wide: true, settingsOpen: false, openSettings: (id) => { opened.push(id) } })
  const find = (node, test, out = []) => {
    if (!node || typeof node !== 'object') return out
    if (test(node)) out.push(node)
    for (const child of node.children || []) find(child, test, out)
    return out
  }
  const text = node => typeof node === 'string' || typeof node === 'number' ? String(node) : (node?.children || []).map(text).join('')
  return {
    advance: ms => { clock += ms },
    focusWindow: () => windowListeners.focus?.(),
    open: () => {
      menuOpen = false
      const trigger = find(render(), n => n.props.className === 'dsh-account-trigger')[0]
      menuOpen = true
      trigger.props.onClick()
    },
    balance: () => text(find(render(), n => n.type === 'dd')[1]),
    // A signed-in menu renders the profile details block.
    connected: () => find(render(), n => n.props.className === 'dsh-account-details').length > 0,
    click: label => find(render(), n => n.type === 'button' && text(n) === label)[0].props.onClick(),
    groups: () => find(render(), n => n.props.className === 'dsh-account-group').length,
    check: index => find(render(), n => n.props.className === 'dsh-account-group')[index].children.find(c => c.type === 'input').props.onChange(),
    results: () => find(render(), n => n.props.className === 'dsh-account-result').map(text),
    content: () => text(render()),
    buttonHandler: label => find(render(), n => n.type === 'button' && text(n) === label)[0].props.onClick,
    dictionary: lang => dictionaries[lang],
    registrations,
    opened,
    calls: [],
    hasButton: label => find(render(), n => n.type === 'button' && text(n) === label).length > 0,
  }
}

// Host state: what ai2eAccount/status would report right now.
function host() {
  const state = { balance: '10', at: 1 }
  const reply = () => ({ connected: true, inFlight: false, profile: { nickname: 'n', balance: state.balance }, ai2e: { connected: true, profileUpdatedAt: state.at } })
  return { state, reply }
}

test('opening the menu shows the refreshed balance while it is still open', async () => {
  const h = host()
  let profileDelay = 0
  const ui = await mount(async action => {
    if (action === 'profile') {
      await tick(profileDelay)
      h.state.balance = h.state.next ?? h.state.balance; h.state.at++
    }
    return h.reply()
  })
  await tick(20)
  assert.equal(ui.balance(), '10')
  // The balance changes on the server; the next refresh is slow, and a
  // window-focus status check returns (with the old cached value) first.
  h.state.next = '25'
  profileDelay = 80
  ui.advance(20_000)
  ui.open()
  await tick(5)
  assert.match(ui.balance(), /10.*refreshing/)
  ui.focusWindow()
  await tick(20)
  assert.match(ui.balance(), /refreshing/, 'a stale status reply must not end the refresh')
  await tick(120)
  assert.equal(ui.balance(), '25', 'the slow refresh result must be shown without reopening')
})

test('reopening within the throttle window does not re-fetch the balance', async () => {
  const h = host()
  const calls = []
  const ui = await mount(async action => { calls.push(action); return h.reply() })
  await tick(20)
  calls.length = 0
  ui.advance(5_000)
  ui.open()
  await tick(20)
  assert.deepEqual(calls, ['status'])
})

test('a refresh reply that lands after sign-out is discarded', async () => {
  const h = host()
  let signedIn = true, hold = false, release
  const ui = await mount(async action => {
    if (action === 'logout') { signedIn = false }
    if (action === 'profile' && hold) {
      // The Host produced this reply before the sign-out; it arrives afterwards.
      const reply = { ...h.reply(), profile: { nickname: 'n', balance: '99' }, ai2e: { connected: true, profileUpdatedAt: 50 } }
      await new Promise(resolve => { release = resolve })
      return reply
    }
    return signedIn ? h.reply() : { connected: false, inFlight: false, ai2e: { connected: false } }
  })
  await tick(20)
  hold = true
  ui.advance(20_000)
  ui.open()
  await tick(5)
  ui.click('signOut')
  ui.click('signOutConfirm')
  await tick(20)
  release()
  await tick(20)
  assert.equal(ui.connected(), false, 'the late reply must not sign the menu back in')
  assert.equal(ui.balance(), '', 'no balance is shown after sign-out')
})

test('the account menu has API management instead of model routes: it opens the AI2E page', async () => {
  const selected = []
  const ui = await mount(async () => host().reply(), { layout: { selectPanel: (id) => selected.push(id) } })
  await tick(20)
  assert.ok(!ui.hasButton('routes'))
  assert.ok(!ui.hasButton('routesAdd'))
  ui.click('apiManage')
  assert.deepEqual(selected, ['@dsh-local/account:ai2e'])
})

test('without an AI2E authorization the menu offers no API management', async () => {
  const ui = await mount(async () => ({ connected: true, inFlight: false, profile: { nickname: 'n', balance: '1' }, ai2e: { connected: false } }))
  await tick(20)
  assert.ok(!ui.hasButton('apiManage'))
})

test('the account menu shadows the official launcher by priority and registers the component config page', async () => {
  const ui = await mount(async () => host().reply())
  const launcher = ui.registrations.find(r => r.name === 'settings.launcher')
  assert.equal(launcher.priority, -100, 'smaller priority wins the single settings.launcher slot')
  assert.equal(launcher.id, '@dsh-local/account:launcher')
  assert.deepEqual(ui.registrations.filter(r => r.name === 'workbench.component.settings').map(r => r.key), ['account'])
  assert.deepEqual(ui.registrations.filter(r => r.name === 'plugins.row.config').map(r => r.key), ['@dsh-local/workbench#account', '@dsh-local/account#account'])
})

for (const language of ['en', 'zh']) {
  test('logout confirmation is local, cancellable and submits once (' + language + ')', async () => {
    const calls = [];
    let finish;
    const ui = await mount(async action => {
      calls.push(action);
      if (action === 'logout') return new Promise(resolve => { finish = resolve });
      return host().reply();
    }, undefined, language);
    await tick(20);
    const d = ui.dictionary(language);
    const before = calls.length;
    ui.click(d.signOut);
    for (const key of ['signOutConsequences', 'signOutRetained', 'signOutWebsite']) assert.ok(ui.content().includes(d[key]));
    assert.equal(calls.length, before, 'opening confirmation makes no RPC');
    ui.click(d.signOutCancel);
    assert.equal(calls.length, before, 'cancel makes no RPC');
    assert.ok(ui.connected());
    assert.ok(!ui.hasButton(d.signOutConfirm));
    ui.click(d.signOut);
    const confirm = ui.buttonHandler(d.signOutConfirm);
    confirm(); confirm();
    assert.equal(calls.filter(x => x === 'logout').length, 1);
    finish({ connected: false, ai2e: { connected: false } });
    await tick(10);
    assert.equal(ui.connected(), false);
    assert.ok(!ui.hasButton(d.signOutConfirm));
  });
}

test('both dictionaries distinguish logout from key and route cleanup', async () => {
  const ui = await mount(async () => host().reply());
  for (const language of ['en', 'zh']) {
    const d = ui.dictionary(language);
    for (const key of ['error.ROUTES_CLEANUP_FAILED', 'error.KEYS_CLEANUP_FAILED']) {
      assert.match(d[key], language === 'en' ? /Signing out keeps API keys and model routes/ : /退出登录会保留 API Key 和模型线路/);
      assert.doesNotMatch(d[key], /Signed out and removed|已退出登录，本地线路和 Key 已删除|自动重试/);
    }
    assert.match(d.signOutRetained, /Linear/);
    assert.match(d.signOutConsequences, language === 'en' ? /attempts server revocation/ : /尝试服务端撤销/);
    assert.match(d.signOutWebsite, language === 'en' ? /separate action/ : /独立操作/);
  }
});
