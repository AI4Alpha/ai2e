import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
let React, createRoot, JSDOM;
try {
  React = require('react');
  ({ createRoot } = require('react-dom/client'));
  ({ JSDOM } = require('jsdom'));
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
}
const skip = !(React?.act && createRoot && JSDOM) && 'development React and jsdom not installed';

function mount(t, fetch, { navigation } = {}) {
  const { window } = new JSDOM('<div id="root"></div>', { url: 'https://architecture-map.test/' });
  const previousWindow = globalThis.window;
  const previousAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = window;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const rootNode = window.document.querySelector('#root');
  const root = createRoot(rootNode);
  t.after(async () => {
    await React.act(() => root.unmount());
    window.close();
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
    if (previousAct === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT; else globalThis.IS_REACT_ACT_ENVIRONMENT = previousAct;
  });
  let entry, dictionary;
  const slots = [];
  const sandbox = {
    window, document: window.document, getComputedStyle: window.getComputedStyle.bind(window), MutationObserver: window.MutationObserver,
    ResizeObserver: class { observe() {} disconnect() {} }, setTimeout() { return 1; }, clearTimeout() {}, AbortController,
    __DSH_TRANSPORT__: { fetch },
  };
  window.__ModuleLoader__ = { load: (value) => { entry = value; } };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), sandbox);
  const ctx = {
    effect: (fn) => fn(),
    get: (name) => (name === 'workbenchSettingsNavigation' ? navigation : undefined),
    connection: {},
    locale: { register: (_ns, values) => { dictionary = values.zh; }, bind: () => (key) => dictionary[key] },
    slots: { inject: (_name, fn) => fn(), register: (options, comp) => { slots.push({ options, comp }); } },
  };
  entry.factory((name) => (name === 'react' ? React : null)).apply(ctx);
  return { window, rootNode, root, slots, ctx };
}

const click = (el) => React.act(() => { el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true })); });
const flush = () => React.act(async () => { await new Promise((resolve) => setImmediate(resolve)); });

const catalog = {
  ok: true,
  providers: [{ id: 'p1', name: 'Provider One', models: [
    { id: 'm-think', name: 'Thinker', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' } },
    { id: 'm-plain', name: 'Plain', reasoning: null },
  ] }],
};

test('settings page: provider / model / level selects, no default, picking a model saves its default level, level list is the model\'s own', { skip }, async (t) => {
  const calls = [];
  let slotsState = { diagram: null };
  const { rootNode, root, slots } = mount(t, async (path, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const reply = (data) => Response.json({ ok: true, ...data });
    if (body.op === 'read') return reply({ current: { root: '/r', python: null }, saved: {}, readOnly: ['root'], applied: true, reloadRequired: false });
    if (body.op === 'model-read') return reply({ slots: slotsState, missing: ['diagram'], catalog });
    if (body.op === 'model-save') { slotsState = body.slots; return reply({ slots: slotsState, missing: [], catalog }); }
    throw new Error('unexpected ' + body.op);
  });
  const rows = slots.filter((s) => s.options.name === 'plugins.row.config');
  assert.deepEqual(rows.map((r) => r.options.key), ['@dsh-local/workbench#@dsh-local/architecture-map:main', '@dsh-local/architecture-map#@dsh-local/architecture-map:main']);
  const row = rows[0];
  await React.act(() => root.render(React.createElement(row.comp, { ...row.options.inject(), view: 'page' })));
  await flush();
  const selects = () => [...rootNode.querySelectorAll('[role="combobox"]')];
  assert.equal(rootNode.querySelector('output[aria-label="当前数据目录"]').textContent, '/r');
  assert.equal(rootNode.querySelector('input[aria-label="root"]'), null, 'storage is a read-only display, never an editable input');
  assert.equal(rootNode.querySelector('input[aria-label="Python 解释器"]').className, 'wb-input');
  assert.equal(rootNode.querySelector('button[type=submit]').disabled, true, 'unchanged settings are not saved');
  assert.deepEqual(selects().map((s) => s.getAttribute('aria-label')), ['生成架构图的对话 · 提供商', '生成架构图的对话 · 模型', '生成架构图的对话 · 思考等级']);
  assert.match(rootNode.querySelector('.amp-model-status').textContent, /尚未选择模型，生成架构图不可用/, 'unset is said, nothing is preselected');
  assert.ok(selects()[0].textContent.includes('提供商') && !selects()[0].textContent.includes('Provider One'));
  assert.ok(selects()[1].disabled || selects()[1].getAttribute('aria-disabled') === 'true', 'model waits for a provider');
  const choose = async (index, label) => {
    await click(selects()[index]);
    const option = [...rootNode.ownerDocument.querySelectorAll('[role="option"]')].find((o) => o.textContent.startsWith(label));
    assert.ok(option, 'option ' + label);
    await click(option);
    await flush();
  };
  await choose(0, 'Provider One');
  assert.ok(!calls.some((c) => c.op === 'model-save'), 'a provider alone saves nothing');
  await choose(1, 'Thinker');
  const saves = () => calls.filter((c) => c.op === 'model-save');
  assert.deepEqual(saves().map((c) => c.slots), [{ diagram: { provider: 'p1', model: 'm-think', reasoningEffort: 'low' } }], 'the model default level is saved explicitly');
  assert.ok(selects()[2].textContent.includes('Low'));
  assert.equal(rootNode.querySelector('.amp-model-status').textContent, '');
  await click(selects()[2]);
  assert.deepEqual([...rootNode.ownerDocument.querySelectorAll('[role="option"]')].map((o) => o.textContent.replace(/\s+/g, '')), ['Low', 'High'], 'only this model\'s own levels');
  await click([...rootNode.ownerDocument.querySelectorAll('[role="option"]')].find((o) => o.textContent.startsWith('High')));
  await flush();
  assert.deepEqual(saves().at(-1).slots, { diagram: { provider: 'p1', model: 'm-think', reasoningEffort: 'high' } });
  await choose(1, 'Plain');
  assert.deepEqual(saves().at(-1).slots, { diagram: { provider: 'p1', model: 'm-plain' } }, 'a model without levels saves no level');
  assert.ok(selects()[2].disabled || selects()[2].getAttribute('aria-disabled') === 'true', 'level select is disabled for a model without levels');
  assert.ok(selects()[2].textContent.includes('无等级'));
});

test('settings page: a saved route that left the catalog stays visible and marked; a refused save shows the reason', { skip }, async (t) => {
  let fail = true;
  const { rootNode, root, slots } = mount(t, async (path, init) => {
    const body = JSON.parse(init.body);
    const reply = (data) => Response.json({ ok: true, ...data });
    if (body.op === 'read') return reply({ current: { root: '/r', python: null }, saved: {}, readOnly: ['root'], applied: true, reloadRequired: false });
    if (body.op === 'model-read') return reply({ slots: { diagram: { provider: 'p1', model: 'old', reasoningEffort: 'low' } }, missing: [], catalog });
    if (fail) return Response.json({ ok: false, error: { code: 'model/model-unavailable', message: '所选模型已不可用' } }, { status: 400 });
    return reply({ slots: body.slots, missing: [], catalog });
  });
  const row = slots.find((s) => s.options.name === 'workbench.component.settings');
  await React.act(() => root.render(React.createElement(row.comp, { ...row.options.inject(), view: 'page' })));
  await flush();
  const selects = [...rootNode.querySelectorAll('[role="combobox"]')];
  assert.ok(selects[1].textContent.includes('old（已不可用）'));
  assert.equal(rootNode.querySelector('.amp-model-status').textContent, '', 'a saved route is not reported as unset');
  await click(selects[1]);
  await click([...rootNode.ownerDocument.querySelectorAll('[role="option"]')].find((o) => o.textContent.startsWith('Thinker')));
  await flush();
  assert.equal(rootNode.querySelector('.amp-model-status').textContent, '所选模型已不可用');
});

async function openView(t, aiModel, extra = {}) {
  const project = { key: 'fixture', title: 'Example', current: true };
  const generatedAt = '2026-03-25T01:17:00Z';
  const graph = { project, generatedAt, diagrams: [{ id: 'architecture', nodes: [] }] };
  const view = { id: 'architecture', kind: 'architecture', title: 'architecture', nodes: {}, html: '<p>map</p>' };
  const status = { generatedAt, running: false, schedule: { enabled: false, intervalMinutes: 60 } };
  const ai = [{ id: 'abcd1234abcd1234', type: 'erd', title: 'Orders ERD', createdAt: generatedAt, head: null, dirty: false, stale: false }];
  const operations = [];
  const opened = [];
  const mounted = mount(t, async (path, init) => {
    const body = JSON.parse(init.body);
    operations.push(body.op);
    const reply = (data) => Response.json({ ok: true, ...data });
    if (body.op === 'projects') return reply({ projects: [project], currentKey: project.key, aiTypes: [{ type: 'erd', name: 'ERD', purpose: '' }] });
    if (body.op === 'graph') return reply({ graph, views: [view], status, ai });
    if (body.op === 'view') return reply({ view });
    if (body.op === 'ai-model') return reply({ model: aiModel });
    if (body.op === 'ai-request') return reply({ sessionId: 'c1' });
    throw new Error('unexpected ' + body.op);
  }, { navigation: { openComponent: (id) => { opened.push(id); return true; } }, ...extra });
  const row = mounted.slots.find((s) => s.options.name === 'conversation.view');
  await React.act(() => mounted.root.render(React.createElement(row.comp, { sessionId: 'fixture' })));
  await flush();
  return { ...mounted, operations, opened };
}

test('「让 AI 生成…」 without a usable model says what is missing, opens the settings and cannot submit', { skip }, async (t) => {
  const message = '尚未选择生成架构图的模型：请在 DSH 插件 → 架构图 → 配置中选择提供商、模型和思考等级。';
  const { rootNode, operations, opened } = await openView(t, { ready: false, code: 'no-route', message, route: null });
  await click(rootNode.querySelector('.amp-ask-toggle'));
  await flush();
  const blocked = rootNode.querySelector('.amp-ask-blocked');
  assert.ok(blocked, 'the panel names the blocker');
  assert.ok(blocked.textContent.includes(message));
  assert.equal(rootNode.querySelector('.amp-ask button[type="submit"]').disabled, true);
  await click(blocked.querySelector('button'));
  assert.deepEqual(opened, ['@dsh-local/architecture-map:main']);
  const form = rootNode.querySelector('.amp-ask');
  await React.act(() => { form.dispatchEvent(new rootNode.ownerDocument.defaultView.Event('submit', { bubbles: true, cancelable: true })); });
  assert.ok(!operations.includes('ai-request'), 'nothing is requested while the model is unset');
  const regenerate = rootNode.querySelector('button[aria-label="重新生成"]');
  await click(regenerate);
  await flush();
  assert.ok(!operations.includes('ai-request'), 'regeneration is blocked too');
  assert.ok(rootNode.textContent.includes(message), 'the reason is shown instead');
});

test('「让 AI 生成…」 with a usable model submits', { skip }, async (t) => {
  const { rootNode, operations } = await openView(t, { ready: true, route: 'p1/m-think', level: 'low' });
  await click(rootNode.querySelector('.amp-ask-toggle'));
  await flush();
  assert.equal(rootNode.querySelector('.amp-ask-blocked'), null);
  const submit = rootNode.querySelector('.amp-ask button[type="submit"]');
  assert.equal(submit.disabled, false);
  await click(submit);
  await flush();
  assert.ok(operations.includes('ai-request'));
});
