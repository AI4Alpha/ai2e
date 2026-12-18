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

function mountClient(t, fetch, language = 'zh') {
  const { window } = new JSDOM('<div id="root"></div>', { url: 'https://architecture-map.test/' });
  const { document } = window;
  const previousWindow = globalThis.window;
  globalThis.window = window;
  const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const rootNode = document.querySelector('#root');
  const root = createRoot(rootNode);
  t.after(async () => {
    await React.act(() => root.unmount());
    window.close();
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousActEnvironment === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    else globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  });
  const timers = new Map();
  let lastTimer = 0;
  let entry, component, dictionary;
  const sandbox = {
    window, document, getComputedStyle: window.getComputedStyle.bind(window), MutationObserver: window.MutationObserver,
    ResizeObserver: class { observe() {} disconnect() {} },
    setTimeout(fn) { timers.set(++lastTimer, fn); return lastTimer; },
    clearTimeout(id) { timers.delete(id); },
    __DSH_TRANSPORT__: { fetch },
  };
  window.__ModuleLoader__ = { load: value => { entry = value; } };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), sandbox);
  entry.factory(name => name === 'react' ? React : null).apply({
    effect: fn => fn(),
    locale: { register: (_ns, values) => { dictionary = values[language]; }, bind: () => key => dictionary[key] },
    slots: { inject: (_name, fn) => fn(), register: (options, view) => { if (options.name === 'conversation.view') component = view; } },
  });
  return { window, rootNode, root, component, timers };
}

test('a failed rescan keeps its own graph and timestamps but never appears under another project', { skip }, async (t) => {
  const a = { key: 'a', title: 'Project A', current: true };
  const b = { key: 'b', title: 'Project B' };
  // Local clock values: the view formats timestamps in the reader's time zone.
  const success = new Date(2026, 2, 25, 1, 17).toISOString();
  const failure = new Date(2026, 2, 27, 12, 49).getTime();
  const blank = { running: false, schedule: { enabled: false, intervalMinutes: 60 } };
  const ready = { ...blank, generatedAt: success, lastSuccessAt: Date.parse(success) };
  const failed = { ...ready, lastError: { at: failure, code: 'capture/unreadable-root' } };
  const graph = { generatedAt: success, project: a, diagrams: [{ id: 'tree', nodes: [] }] };
  const view = { id: 'tree', kind: 'tree', title: 'Project A diagram', nodes: {}, html: '<p>Project A graph</p>' };
  let status = ready;
  let finishLoadingB;
  const loadingB = new Promise(resolve => { finishLoadingB = resolve; });
  let lateA;
  const lateUpdateA = new Promise(resolve => { lateA = resolve; });
  const { window, rootNode, root, component, timers } = mountClient(t, async (path, init) => {
    assert.equal(path, 'api/architecture-map');
    const { op, key } = JSON.parse(init.body);
    const reply = data => Response.json({ ok: true, ...data });
    if (op === 'projects') return reply({ projects: [a, b], currentKey: a.key });
    if (key === b.key) {
      assert.equal(op, 'graph');
      await loadingB;
      return reply({ graph: null, views: [], status: { ...blank, running: true } });
    }
    assert.equal(key, a.key);
    if (op === 'graph') return reply({ graph, views: [view], status });
    if (op === 'view') return reply({ view });
    if (op === 'refresh') {
      status = { ...ready, running: true };
      return reply({ status });
    }
    if (op === 'status') {
      if (status === failed) await lateUpdateA;
      status = failed;
      return reply({ status });
    }
    throw new Error('unexpected fixture operation: ' + op);
  });
  const commitsUnderB = [];
  const project = () => rootNode.querySelector('[role="combobox"][aria-label="项目"]');
  const failureText = () => [...rootNode.querySelectorAll('[role="status"]')].map(el => el.textContent).find(text => text.includes('生成失败'));
  const frame = () => rootNode.querySelector('iframe');
  const recordCommit = () => {
    if (project()?.textContent === b.title) commitsUnderB.push({ failure: failureText(), hasGraph: !!frame(), hasGraphTabs: !!rootNode.querySelector('[role="tab"]') });
  };
  await React.act(() => root.render(React.createElement(React.Profiler, { id: 'architecture-map', onRender: recordCommit }, React.createElement(component, { sessionId: 'fixture' }))));
  const previousFrame = frame();
  assert.equal(previousFrame?.getAttribute('title'), 'Project A diagram');
  await React.act(() => rootNode.querySelector('button[aria-label="刷新"]').click());
  const poll = () => {
    assert.equal(timers.size, 1);
    const [id, run] = timers.entries().next().value;
    timers.delete(id);
    return run();
  };
  await React.act(poll);
  assert.equal(frame(), previousFrame, 'failed rescan retains the same iframe in Project A');
  assert.match(failureText(), /2026-03-27 12:49 生成失败.*仍显示 2026-03-25 01:17 生成的图/);

  const stalePoll = poll();
  await React.act(() => project().click());
  assert.equal(project().getAttribute('aria-expanded'), 'true');
  assert.deepEqual([...rootNode.querySelectorAll('[role="option"]')].map(el => el.textContent), ['Project A（当前工作区）', 'Project B']);
  await React.act(() => [...rootNode.querySelectorAll('[role="option"]')].find(el => el.textContent === b.title).click());
  await React.act(async () => { lateA(); await stalePoll; finishLoadingB(); });
  assert.equal(project().textContent, b.title);
  assert.equal(rootNode.querySelector('[role="listbox"]'), null, 'choosing closes the menu');
  assert.ok(commitsUnderB.length, 'Project B commits were observed');
  // Empty projects now retain the three navigation tabs; never retain another project's graph/failure.
  for (const state of commitsUnderB) assert.deepEqual(state, { failure: undefined, hasGraph: false, hasGraphTabs: true });
});

for (const [language, title, architectureTab, classTab, treeTab, fact, inferred, inheritance] of [
  ['zh', '连线说明', '架构', '类', '目录树', '代码事实', '推断关系', '继承'],
  ['en', 'Line styles', 'Architecture', 'Classes', 'Directory tree', 'Read from code', 'Inferred', 'Extends'],
]) {
  test(language + ': one persistent line-style legend on architecture and class pages, not on the directory tree', { skip }, async (t) => {
    const project = { key: 'fixture', title: 'Example', current: true };
    const ids = ['architecture', 'class', 'tree'];
    const html = '<svg xmlns="http://www.w3.org/2000/svg"><g data-legend><text>图例</text></g></svg>';
    const views = ids.map(kind => ({ id: kind, kind, title: kind, nodes: {}, html }));
    const generatedAt = '2026-03-25T01:17:00Z';
    const graph = { project, generatedAt, diagrams: ids.map(id => ({ id, nodes: [] })) };
    const status = { generatedAt, running: false, schedule: { enabled: false, intervalMinutes: 60 } };
    const { rootNode, root, component } = mountClient(t, async (path, init) => {
      assert.equal(path, 'api/architecture-map');
      const { op, viewId } = JSON.parse(init.body);
      const reply = data => Response.json({ ok: true, ...data });
      if (op === 'projects') return reply({ projects: [project], currentKey: project.key });
      if (op === 'graph') return reply({ graph, views, status });
      if (op === 'view') return reply({ view: views.find(v => v.id === viewId) });
      throw new Error('unexpected fixture operation: ' + op);
    }, language);
    const legends = () => [...rootNode.querySelectorAll('.amp-legend-panel')];
    const openTab = name => React.act(() => [...rootNode.querySelectorAll('[role="tab"]')].find(el => el.textContent.startsWith(name)).click());
    await React.act(() => root.render(React.createElement(component, { sessionId: 'fixture' })));
    for (const [tab, page, labels] of [[architectureTab, 'architecture', [fact, inferred]], [classTab, 'class', [inheritance]]]) {
      await openTab(tab);
      const entries = legends();
      assert.equal(entries.length, 1);
      const [panel] = entries;
      assert.equal(panel.getAttribute('aria-label'), title);
      assert.equal(panel.querySelector('.amp-legend-title').textContent, title);
      assert.equal(panel.tagName, 'DIV');
      assert.equal(panel.querySelector('summary, details, button'), null);
      const frame = rootNode.querySelector('iframe');
      assert.equal(frame.title, page);
      assert.equal(panel.hasAttribute('open'), false);
      panel.click();
      for (const label of labels) assert.ok(panel.textContent.includes(label), label);
      assert.equal(panel.hidden, false, 'legend stays visible after clicking');
      assert.equal(rootNode.querySelector('iframe'), frame, 'legend does not remount the canvas');
      assert.equal(frame.srcdoc, html, 'renderer markup is passed through as-is');
    }
    await openTab(treeTab);
    assert.equal(rootNode.querySelector('iframe')?.title, 'tree');
    assert.equal(legends().length, 0);
  });
}

for (const language of ['zh', 'en']) {
  for (const scenario of [
    { name: 'complete', truncated: [], omitted: 0, expected: '' },
    { name: 'scan limit', truncated: ['files'], omitted: 0, expected: language === 'zh' ? '已截断' : 'Truncated' },
    { name: 'render limit', truncated: [], omitted: 7, expected: language === 'zh' ? '7 条关系未显示' : '7 relations not shown' },
    { name: 'both limits', truncated: ['files'], omitted: 7, expected: language === 'zh' ? '已截断；7 条关系未显示' : 'Truncated; 7 relations not shown' },
  ]) {
    test(language + ' truncation is inline beside the current graph: ' + scenario.name, { skip }, async (t) => {
      const project = { key: 'truncation-' + language + scenario.name, title: 'Example', current: true };
      const generatedAt = '2026-03-25T01:17:00Z';
      const graph = { project, generatedAt, truncated: scenario.truncated, notes: [{ code: 'python/no-python' }], diagrams: [{ id: 'architecture', nodes: [] }, { id: 'tree', nodes: [] }] };
      const views = ['architecture', 'tree'].map(id => ({ id, kind: id, title: id, nodes: {}, omitted: id === 'architecture' ? scenario.omitted : 0, html: '<p>map</p>' }));
      const ai = [{ id: 'abcd1234abcd1234', type: 'erd', title: 'Orders ERD', createdAt: generatedAt }];
      const status = { generatedAt, running: false, schedule: { enabled: false, intervalMinutes: 60 } };
      const { rootNode, root, component } = mountClient(t, async (_path, init) => {
        const body = JSON.parse(init.body);
        const reply = data => Response.json({ ok: true, ...data });
        if (body.op === 'projects') return reply({ projects: [project], currentKey: project.key, aiTypes: [{ type: 'erd', name: 'ERD' }] });
        if (body.op === 'graph') return reply({ graph, views, status, ai });
        if (body.op === 'view') return reply({ view: views.find(v => v.id === body.viewId) });
        if (body.op === 'ai-view') return reply({ view: { id: 'ai-' + ai[0].id, html: '<p>AI map</p>', nodes: {}, omitted: 0 } });
        throw new Error('unexpected fixture operation: ' + body.op);
      }, language);
      await React.act(() => root.render(React.createElement(component, { sessionId: 'fixture' })));
      const selectTab = text => React.act(() => [...rootNode.querySelectorAll('[role="tab"]')].find(el => el.textContent.startsWith(text)).click());
      await selectTab(language === 'zh' ? '架构' : 'Architecture');
      assert.equal(rootNode.querySelector('.amp-bar .amp-truncation')?.textContent || '', scenario.expected);
      assert.equal(rootNode.querySelector('details.amp-notes'), null, 'no explanation disclosure');
      assert.ok(!rootNode.textContent.includes('详情可继续查看'));
      assert.ok(rootNode.querySelector('.amp-notes button'), 'Python settings recovery remains available');
      await selectTab(language === 'zh' ? '目录树' : 'Directory tree');
      assert.equal(rootNode.querySelector('.amp-truncation')?.textContent || '', scenario.truncated.length ? (language === 'zh' ? '已截断' : 'Truncated') : '', 'render omission belongs only to its current page');
      await selectTab('Orders ERD');
      assert.equal(rootNode.querySelector('.amp-truncation'), null, 'scan truncation does not leak into AI diagrams');
      assert.equal(rootNode.querySelector('.amp-legend-panel'), null, 'scan legend does not leak into AI diagrams');
    });
  }
}

test('regenerating an AI diagram uses the AI mark, not the scan refresh arrow, and opens a conversation instead of rescanning', { skip }, async (t) => {
  const project = { key: 'fixture', title: 'Example', current: true };
  const generatedAt = '2026-03-25T01:17:00Z';
  const graph = { project, generatedAt, diagrams: [{ id: 'architecture', nodes: [] }] };
  const view = { id: 'architecture', kind: 'architecture', title: 'architecture', nodes: {}, html: '<p>map</p>' };
  const status = { generatedAt, running: false, schedule: { enabled: false, intervalMinutes: 60 } };
  const ai = [{ id: 'abcd1234abcd1234', type: 'erd', title: 'Orders ERD', createdAt: generatedAt, head: null, dirty: false, stale: false }];
  const operations = [];
  const { rootNode, root, component } = mountClient(t, async (path, init) => {
    const body = JSON.parse(init.body);
    operations.push(body.op);
    const reply = data => Response.json({ ok: true, ...data });
    if (body.op === 'projects') return reply({ projects: [project], currentKey: project.key, aiTypes: [{ type: 'erd', name: 'ERD', purpose: '' }] });
    if (body.op === 'graph') return reply({ graph, views: [view], status, ai });
    if (body.op === 'view') return reply({ view });
    if (body.op === 'ai-request') return reply({ sessionId: 'c1' });
    throw new Error('unexpected fixture operation: ' + body.op);
  });
  await React.act(() => root.render(React.createElement(component, { sessionId: 'fixture' })));
  const scanPaths = [...rootNode.querySelector('button[aria-label="刷新"]').querySelectorAll('path')].map(p => p.getAttribute('d'));
  const regenerate = rootNode.querySelector('button[aria-label="重新生成"]');
  assert.ok(regenerate, 'AI card offers regeneration');
  const regeneratePaths = [...regenerate.querySelectorAll('path')].map(p => p.getAttribute('d'));
  assert.equal(scanPaths.length, 2);
  assert.ok(regeneratePaths.length > 0);
  for (const d of regeneratePaths) assert.ok(!scanPaths.includes(d), 'AI regeneration does not reuse the refresh glyph');
  assert.ok(!regeneratePaths.some(d => d.startsWith('M20 11a8')), 'old hand-drawn refresh arrow is gone');
  await React.act(() => regenerate.click());
  assert.ok(operations.includes('ai-request'));
  assert.ok(!operations.includes('refresh'), 'regenerating an AI diagram never starts a scan');
});
