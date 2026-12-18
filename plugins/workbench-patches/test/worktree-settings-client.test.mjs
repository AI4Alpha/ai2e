import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Use the actual generated component, with a controlled Host transport. The
// optional browser-test dependencies already belong to the Review package.
const require = createRequire(new URL('../../review/package.json', import.meta.url));
let React, JSDOM, createRoot;
try {
  React = require('react');
  ({ JSDOM } = require('jsdom'));
  ({ createRoot } = require('react-dom/client'));
} catch {}
const options = { skip: !React || !JSDOM || !createRoot ? 'optional local React/jsdom fixture unavailable' : false };
const bundle = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
// Mount the complete generated bundle through its public settings registration,
// including the real shared controls and helpers rather than a substring.
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const reply = (data, status = 200) => Response.json(data, { status });
const settings = { provider: '', model: '', level: '', followGlobal: false };

async function mount(t, transport) {
  const dom = new JSDOM('<!doctype html><html lang="zh-CN"><div id="root"></div></html>', { url: 'http://dsh.invalid/' });
  const originals = new Map(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const calls = [];
  const statusPath = '/api/workbench-patches';
  const settingsPath = statusPath + '/worktree-naming';
  const entries = [];
  const { window } = dom;
  window.__ModuleLoader__ = { load(definition) {
    definition.factory(id => { assert.equal(id, 'react'); return React; }).apply({
      effect() {}, // Do not run unrelated sidebar effects.
      slots: { inject(_name, register) { register(); }, register(options, render) { entries.push({ options, render }); } },
    });
  } };
  vm.runInNewContext(bundle, { window, document: window.document, AbortController, URLSearchParams,
    __DSH_TRANSPORT__: { async fetch(url, init) {
      const pathname = new URL(url, window.location.href).pathname;
      if (pathname === statusPath) return reply({ supported: false });
      assert.equal(pathname, settingsPath);
      calls.push({ url, init });
      return transport(url, init);
    } },
    fetch() { assert.fail('must use the Host transport'); },
  }, { filename: 'workbench-patches/client.js' });
  const entry = entries.find(({ options }) => options.name === 'settings.section' && options.id === '@dsh-local/workbench-patches');
  assert.ok(entry, 'the generated plugin registers the Workbench patches settings section');
  const root = createRoot(dom.window.document.getElementById('root'));
  let mounted = true;
  const settle = async () => { await React.act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); }); };
  await React.act(async () => root.render(React.createElement(entry.render, { view: 'page' })));
  await settle();
  const unmount = async () => { if (mounted) { await React.act(async () => root.unmount()); mounted = false; } };
  t.after(async () => {
    await unmount(); dom.window.close();
    for (const [key, descriptor] of originals) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key];
  });
  const query = selector => window.document.querySelector(selector);
  const byText = (selector, name, parent = window.document) => [...parent.querySelectorAll(selector)].find(node => node.textContent === name);
  const click = async node => {
    assert.ok(node && !node.disabled, 'control is available');
    await React.act(async () => node.click());
    await settle();
  };
  const combo = label => query('[role="combobox"][aria-label="' + label + '"]');
  const select = async (label, value) => {
    const trigger = combo(label);
    await click(trigger);
    const listbox = window.document.getElementById(trigger.getAttribute('aria-controls'));
    assert.equal(listbox?.getAttribute('role'), 'listbox');
    await click(byText('[role="option"]', value, listbox));
  };
  return { calls, settle, select, unmount, query, combo,
    clickButton: label => click(byText('button:not([hidden])', label)),
    submit: () => click(query('button[type=submit]')),
    text: () => query('[data-worktree-naming-settings]')?.textContent ?? '',
  };
}

const initial = () => ({ settings, runtime: 'ready', catalog: 'ready', providers: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] });
const queryOf = url => new URL(url, 'http://dsh.invalid/').searchParams;

test('generated naming settings ignores late model lists, saves only current IDs and recovers from save failure', options, async t => {
  const oldModels = deferred(), posts = [];
  let failSave = true;
  const view = await mount(t, async (url, init) => {
    if (init?.method === 'POST') {
      posts.push(JSON.parse(init.body));
      if (failSave) return reply({ error: 'storage-failed' }, 500);
      return reply({ settings: posts.at(-1), runtime: 'ready' });
    }
    const q = queryOf(url);
    if (!q.has('provider')) return reply(initial());
    if (q.has('model')) return reply({ levels: [{ id: 'low', name: 'Low' }] });
    if (q.get('provider') === 'a') return oldModels.promise;
    return reply({ models: [{ id: 'b-model', name: 'B model' }] });
  });
  assert.equal(view.query('button[type=submit]').disabled, true);
  await view.select('提供方', 'A');
  const aRequest = view.calls.at(-1);
  await view.select('提供方', 'B');
  assert.equal(aRequest.init.signal.aborted, true);
  oldModels.resolve(reply({ models: [{ id: 'stale-a', name: 'Stale A' }] }));
  await view.settle();
  assert.equal(view.text().includes('Stale A'), false);
  await view.select('模型', 'B model');
  await view.select('推理强度', 'Low');
  assert.equal(view.query('button[type=submit]').disabled, false);
  await view.submit();
  assert.match(view.text(), /设置未写入/);
  assert.equal(view.query('button[type=submit]').disabled, false);
  failSave = false;
  await view.submit();
  assert.deepEqual(posts.map(value => ({ ...value })), [
    { provider: 'b', model: 'b-model', level: 'low', followGlobal: false },
    { provider: 'b', model: 'b-model', level: 'low', followGlobal: false },
  ]);
  assert.match(view.text(), /已保存/);
  assert.equal(view.query('button[type=submit]').disabled, true);
  await view.select('提供方', '跟随当前对话');
  assert.equal(view.combo('模型').disabled, true);
  assert.equal(view.combo('推理强度').disabled, true);
  await view.submit();
  assert.deepEqual(posts.at(-1), settings);
});

test('generated settings disables the form when the route is missing and retry restores it', options, async t => {
  let available = false;
  const view = await mount(t, async () => available ? reply(initial()) : new Response(null, { status: 404 }));
  assert.equal(view.combo('提供方').disabled, true);
  assert.equal(view.query('button[type=submit]').disabled, true);
  assert.match(view.text(), /命名设置尚未加载/);
  available = true;
  await view.clickButton('重试');
  assert.equal(view.combo('提供方').disabled, false);
  assert.doesNotMatch(view.text(), /命名设置尚未加载/);
});

test('unmount aborts in-flight settings save; a late response cannot resume the view', options, async t => {
  const pending = deferred();
  let saveSignal;
  const view = await mount(t, async (url, init) => {
    if (init?.method === 'POST') { saveSignal = init.signal; return pending.promise; }
    const query = queryOf(url);
    if (query.has('model')) return reply({ levels: [] });
    return query.has('provider') ? reply({ models: [{ id: 'm', name: 'M' }] }) : reply(initial());
  });
  await view.select('提供方', 'A');
  await view.select('模型', 'M');
  await view.submit();
  assert.equal(view.query('button[type=submit]').disabled, true);
  await view.unmount();
  assert.equal(saveSignal.aborted, true);
  pending.resolve(reply({ settings: { provider: 'a', model: 'm', level: '' }, runtime: 'ready' }));
  await view.settle();
  assert.equal(view.query('section'), null);
});
