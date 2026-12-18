import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { TAB_ORDER } from '../../ui-kit/src/tab-order.js';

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

const SEAT_ID = '@dsh-local/architecture-map/right';
const BOTH = ['sidebarRightTabs', 'slots'];

/**
 * Loads client.js and applies it to a fake host. `available` lists the services `ctx.inject` can resolve (a host without
 * ui-sidebar-right never provides sidebarRightTabs); the fake records every registration and every disposal.
 */
function boot({ available = BOTH, fetch = async () => { throw new Error('unexpected request'); }, withInject = true } = {}) {
  const { window } = new JSDOM('<div id="root"></div>', { url: 'https://architecture-map.test/' });
  const timers = new Map();
  let lastTimer = 0;
  let entry;
  let dictionary;
  const sandbox = {
    window, document: window.document, getComputedStyle: window.getComputedStyle.bind(window), MutationObserver: window.MutationObserver,
    ResizeObserver: class { observe() {} disconnect() {} },
    setTimeout(fn) { timers.set(++lastTimer, fn); return lastTimer; },
    clearTimeout(id) { timers.delete(id); },
    __DSH_TRANSPORT__: { fetch },
  };
  window.__ModuleLoader__ = { load: value => { entry = value; } };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), sandbox);

  const log = { views: [], types: [], bodies: [], injected: [] };
  const disposers = [];
  const effect = fn => { const dispose = fn(); disposers.push(dispose); return dispose; };
  const slots = {
    inject: (name, fn) => { log.injected.push(name); return fn(); },
    register: (options, view) => {
      if (options.name === 'conversation.view') { log.views.push({ options, view }); return () => {}; }
      if (options.name !== 'sidebar.right.pane.tab') return () => {};
      const record = { options, view, removed: false };
      log.bodies.push(record);
      return () => { record.removed = true; };
    },
  };
  const ctx = {
    effect,
    locale: { register: (_ns, values) => { dictionary = values.zh; }, bind: () => key => dictionary[key] },
    slots,
  };
  const services = {
    slots,
    sidebarRightTabs: {
      register: definition => {
        const record = { definition, removed: false };
        log.types.push(record);
        return () => { record.removed = true; };
      },
    },
  };
  if (withInject) {
    ctx.inject = (names, fn) => {
      if (!names.every(name => available.includes(name))) return undefined;
      fn({ get: name => services[name], effect });
      return {};
    };
  }
  entry.factory(name => name === 'react' ? React : null).apply(ctx);
  return { window, log, timers, dispose: () => { for (const dispose of disposers.splice(0).reverse()) if (typeof dispose === 'function') dispose(); } };
}

test('with both sidebar services the right-sidebar type, guide card and body are registered', () => {
  const host = boot();
  assert.equal(host.log.types.length, 1);
  assert.equal(host.log.bodies.length, 1);
  const { definition } = host.log.types[0];
  assert.equal(definition.id, SEAT_ID);
  assert.equal(definition.kind, 'workbench-architecture-map');
  assert.equal(definition.keepMounted, true);
  assert.equal(definition.title(), '架构图');
  assert.equal(definition.guide.length, 1);
  const [card] = definition.guide;
  assert.equal(card.id, 'architecture-map');
  assert.equal(card.order, TAB_ORDER.sidebarRight['architecture-map']);
  assert.equal(card.title(), '架构图');
  assert.equal(card.description(), '');
  assert.equal(typeof card.icon, 'function');
  assert.equal(card.icon({ size: 20 }).props.width, 20);
  assert.equal(card.icon({}).props.width, 16);
  assert.ok(host.log.injected.includes('sidebar.right.pane.tab'));
  assert.ok(host.log.injected.includes('conversation.view'));
  assert.equal(host.log.bodies[0].options.name, 'sidebar.right.pane.tab');
  assert.equal(host.log.bodies[0].options.key, SEAT_ID, 'the body key is the type id');
  assert.equal(host.log.views.length, 1, 'the conversation header tab is registered as before');
  assert.equal(host.log.views[0].options.id, 'architecture-map');
});

test('missing sidebar services register nothing in the sidebar and leave the header tab alone', () => {
  for (const available of [[], ['slots'], ['sidebarRightTabs']]) {
    const host = boot({ available });
    assert.equal(host.log.types.length, 0, JSON.stringify(available));
    assert.equal(host.log.bodies.length, 0, JSON.stringify(available));
    assert.equal(host.log.views.length, 1, JSON.stringify(available));
  }
  const bare = boot({ withInject: false });
  assert.equal(bare.log.types.length, 0, 'a ctx without inject does not throw');
  assert.equal(bare.log.views.length, 1);
});

test('disposing the plugin removes both the sidebar body and the type', () => {
  const host = boot();
  const [type] = host.log.types;
  const [body] = host.log.bodies;
  assert.equal(type.removed, false);
  assert.equal(body.removed, false);
  host.dispose();
  assert.equal(type.removed, true);
  assert.equal(body.removed, true);
});

function mountBody(t, host, props) {
  const { window } = host;
  const previousWindow = globalThis.window;
  globalThis.window = window;
  const previousAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const rootNode = window.document.querySelector('#root');
  const root = createRoot(rootNode);
  t.after(async () => {
    await React.act(() => root.unmount());
    window.close();
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
    if (previousAct === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT; else globalThis.IS_REACT_ACT_ENVIRONMENT = previousAct;
  });
  const body = host.log.bodies[0].view;
  return { rootNode, render: next => React.act(() => root.render(React.createElement(body, next ?? props))) };
}

function fixtureFetch(requests) {
  const project = { key: 'p', title: 'Project P', current: true };
  const generatedAt = '2026-03-25T01:17:00Z';
  const status = { generatedAt, running: false, schedule: { enabled: false, intervalMinutes: 60 } };
  const view = { id: 'architecture', kind: 'architecture', title: 'architecture', nodes: {}, html: '<p>diagram</p>' };
  const graph = { generatedAt, project, diagrams: [{ id: 'architecture', nodes: [] }] };
  return async (path, init) => {
    assert.equal(path, 'api/architecture-map');
    const body = JSON.parse(init.body);
    requests.push(body);
    const reply = data => Response.json({ ok: true, ...data });
    if (body.op === 'projects') return reply({ projects: [project], currentKey: project.key });
    if (body.op === 'ai-model') return reply({ model: null });
    if (body.op === 'graph') return reply({ graph, views: [view], status, ai: [] });
    if (body.op === 'view') return reply({ view });
    if (body.op === 'status') return reply({ status });
    throw new Error('unexpected fixture operation: ' + body.op);
  };
}

test('the sidebar body renders the same view for the session id of the seat', { skip }, async t => {
  const requests = [];
  const host = boot({ fetch: fixtureFetch(requests) });
  const { rootNode, render } = mountBody(t, host, { sessionId: 'session-a', useTabInfo: () => ({ tab: { visible: true } }) });
  await render();
  assert.ok(requests.length > 0);
  assert.ok(requests.every(body => body.sessionId === 'session-a'), 'every request carries the seat session id');
  assert.equal(rootNode.querySelector('.amp-page') !== null, true);
  assert.equal(rootNode.querySelector('iframe')?.title, 'architecture');
  // The same session id the header tab would pass: both seats reach the same server state through the session id.
  const header = host.log.views[0].view;
  assert.equal(typeof header, 'function');
  requests.length = 0;
  await render({ sessionId: 'session-b', useTabInfo: () => ({ tab: { visible: true } }) });
  assert.ok(requests.length > 0);
  assert.ok(requests.every(body => body.sessionId === 'session-b'), 'a new session remounts the view for that session');
});

test('a hidden sidebar tab does not poll; showing it again resumes polling', { skip }, async t => {
  const requests = [];
  const host = boot({ fetch: fixtureFetch(requests) });
  let visible = false;
  const props = () => ({ sessionId: 'session-a', useTabInfo: () => ({ tab: { visible } }) });
  const { render } = mountBody(t, host, props());
  await render(props());
  assert.equal(host.timers.size, 0, 'no poll timer while the tab is not visible');
  visible = true;
  await render(props());
  assert.equal(host.timers.size, 1, 'one poll timer once visible');
  const [id, run] = host.timers.entries().next().value;
  host.timers.delete(id);
  const before = requests.filter(body => body.op === 'status').length;
  await React.act(run);
  assert.equal(requests.filter(body => body.op === 'status').length, before + 1);
  visible = false;
  await render(props());
  assert.equal(host.timers.size, 0, 'hiding clears the pending poll');
});

test('a seat without useTabInfo renders as visible', { skip }, async t => {
  const requests = [];
  const host = boot({ fetch: fixtureFetch(requests) });
  const { render } = mountBody(t, host, { sessionId: 'session-a' });
  await render();
  assert.equal(host.timers.size, 1);
});
