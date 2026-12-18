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

// FDE-8：会话标签与右侧栏的架构图视图末尾（画布下方）放 Workbench 广告位；Workbench 没提供服务时不显示。
function fixtureFetch() {
  const project = { key: 'p', title: 'Project P', current: true };
  const generatedAt = '2026-03-25T01:17:00Z';
  const status = { generatedAt, running: false, schedule: { enabled: false, intervalMinutes: 60 } };
  const view = { id: 'architecture', kind: 'architecture', title: 'architecture', nodes: {}, html: '<p>diagram</p>' };
  const graph = { generatedAt, project, diagrams: [{ id: 'architecture', nodes: [] }] };
  return async (_path, init) => {
    const body = JSON.parse(init.body);
    const reply = data => Response.json({ ok: true, ...data });
    if (body.op === 'projects') return reply({ projects: [project], currentKey: project.key });
    if (body.op === 'ai-model') return reply({ model: null });
    if (body.op === 'graph') return reply({ graph, views: [view], status, ai: [] });
    if (body.op === 'view') return reply({ view });
    if (body.op === 'status') return reply({ status });
    throw new Error('unexpected fixture operation: ' + body.op);
  };
}

async function render(t, { seat, service }) {
  const { window } = new JSDOM('<div id="root"></div>', { url: 'https://architecture-map.test/' });
  let entry;
  let dictionary;
  const sandbox = {
    window, document: window.document, getComputedStyle: window.getComputedStyle.bind(window), MutationObserver: window.MutationObserver,
    ResizeObserver: class { observe() {} disconnect() {} },
    setTimeout: () => 0, clearTimeout() {},
    __DSH_TRANSPORT__: { fetch: fixtureFetch() },
  };
  window.__ModuleLoader__ = { load: value => { entry = value; } };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), sandbox);
  const views = {};
  const effect = fn => fn();
  const slots = {
    inject: (_name, fn) => fn(),
    register: (options, view) => { views[options.name] = view; return () => {}; },
  };
  const services = { slots, sidebarRightTabs: { register: () => () => {} } };
  const ctx = {
    effect,
    get: name => (name === 'workbenchAds' ? service : undefined),
    inject: (names, fn) => { fn({ get: name => services[name], effect }); return {}; },
    locale: { register: (_ns, values) => { dictionary = values.zh; }, bind: () => key => dictionary[key] },
    slots,
  };
  entry.factory(name => name === 'react' ? React : null).apply(ctx);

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
  const view = views[seat];
  const props = seat === 'conversation.view' ? { sessionId: 'session-a' } : { sessionId: 'session-a', useTabInfo: () => ({ tab: { visible: true } }) };
  await React.act(() => root.render(React.createElement(view, props)));
  await React.act(async () => {});
  return rootNode;
}

const service = { AdSlot: ({ placement }) => React.createElement('aside', { 'data-ad': placement }) };

test('the conversation tab ends with the ad slot below the canvas', { skip }, async t => {
  const rootNode = await render(t, { seat: 'conversation.view', service });
  const page = rootNode.querySelector('.amp-page');
  assert.ok(page.querySelector('iframe'), 'the diagram is rendered');
  const last = page.lastElementChild;
  assert.equal(last.className, 'amp-ad');
  assert.equal(last.querySelector('[data-ad]').getAttribute('data-ad'), 'architecture-map');
  assert.equal(page.querySelector('.amp-stage [data-ad]'), null, 'the slot is not inside the canvas');
});

test('the right sidebar tab ends with its own placement', { skip }, async t => {
  const rootNode = await render(t, { seat: 'sidebar.right.pane.tab', service });
  const page = rootNode.querySelector('.amp-page');
  assert.equal(page.lastElementChild.querySelector('[data-ad]').getAttribute('data-ad'), 'architecture-map-side');
});

for (const seat of ['conversation.view', 'sidebar.right.pane.tab']) {
  test('without the workbenchAds service no slot is rendered in ' + seat, { skip }, async t => {
    const rootNode = await render(t, { seat, service: undefined });
    assert.ok(rootNode.querySelector('.amp-page iframe'), 'the diagram is rendered');
    assert.equal(rootNode.querySelector('[data-ad]'), null);
    assert.equal(rootNode.querySelector('.amp-ad'), null);
  });
}
