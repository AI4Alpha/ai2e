import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), React = require('react'), { JSDOM } = require('jsdom');
const { ReviewPage, createStore, INITIAL_ROUTE } = require('../client/src/app.js');
const { createScopedApi } = require('../client/src/scoped-api.js');
const { clearPageCache } = require('../client/src/ui.js');
const { zh } = require('../client/src/i18n.js');
const ok = value => ({ ok: true, value });
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const workspace = { id: 'a', title: 'Alpha' }, otherWorkspace = { id: 'b', title: 'Beta' };
const row = (id, patch = {}) => ({ id, title: 'Deploy API ' + id, content: '## 总结\nVisible preview\n## 详细\nsecret-file.js：Hidden raw excerpt', type: 'commit', status: 'pending', risk: { level: 'low' }, source: { kind: 'ai' }, workspace, round: 1, updatedAt: '2026-11-23T01:00:00Z', ...patch });
const labels = { ...zh, 'filter.keyword': 'Search reviews', 'filter.source': 'Source', 'filter.allSources': 'All sources', 'filter.risk': 'Risk', 'filter.allRisks': 'All risks', 'filter.clear': 'Clear filters', 'empty.filtered': 'No matching reviews' };
async function fixture(t, { rows = [row('one')], route = {}, scoped = false, listReviews } = {}) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://fixture.invalid/', pretendToBeVisual: true });
  const saved = new Map(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(document.getElementById('root'));
  const store = createStore({ route: { ...INITIAL_ROUTE, ...route } });
  const calls = [], scans = []; let data = rows;
  const raw = {
    listReviews: input => { calls.push(input); return listReviews ? listReviews(input) : Promise.resolve(ok({ reviews: data.filter(item => (!input.type || item.type === input.type) && (!input.workspaceId || item.workspace.id === input.workspaceId) && (!input.scopeSessionId || item.workspace.id === 'a')), workspaces: [workspace, otherWorkspace], counts: { pending: 900, approved: 800 } })); },
    getScan: async () => ok({ enabled: false }), getModels: async () => ok({ ready: true }),
    scanNow: async input => { scans.push(input); return ok({ mode: 'disabled' }); },
    getReview: async ({ reviewId }) => { const item = data.find(item => item.id === reviewId); return ok({ workspace: item.workspace, review: { ...item, rounds: [{ n: 1, submittedAt: item.updatedAt, content: item.content, summary: item.summary || '', risk: item.risk, decisions: [], executions: [], action: { description: 'Review deployment' } }] }, sessions: {} }); },
  };
  const api = scoped ? createScopedApi(raw, 'session-a') : raw;
  const render = () => React.act(async () => root.render(React.createElement(ReviewPage, { api, tBound: key => labels[key] || key, routeStore: store, scoped })));
  const $ = selector => dom.window.document.querySelector(selector);
  const click = element => React.act(async () => element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })));
  const open = async () => { if (!$('[data-rvw-filter-panel]')) await click($('[data-rvw-filter]')); };
  const pickDim = async key => { await open(); await click($('[data-filter-dim="' + key + '"]')); };
  const option = label => [...dom.window.document.querySelectorAll('[role="option"]')].find(node => node.querySelector('.rvw-fopt-label').textContent === label);
  const select = async (key, label) => { await pickDim(key); const target = option(label); assert.ok(target, label); await click(target); };
  const toggle = async (key, label) => { await pickDim(key); const target = option(label); assert.ok(target, label); await click(target.querySelector('input')); };
  const patch = next => React.act(async () => store.set({ route: { ...store.get().route, ...next } }));
  const search = async text => { await open(); await React.act(async () => { const input = $('input[type="search"]'); Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, text); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })); }); };
  t.after(async () => { await React.act(async () => root.unmount()); if (scoped) api.close(); dom.window.close(); for (const [k, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, k, descriptor); else delete globalThis[k]; } });
  await render();
  return { $, calls, scans, store, render, patch, click, open, select, toggle, pickDim, option, search, setRows: next => { data = next; }, ids: () => [...dom.window.document.querySelectorAll('[data-review]')].map(node => node.dataset.review), count: status => $('[data-tab="' + status + '"] .rvw-tab-count').textContent };
}

test('real WB selectors combine with keyword, counts ignore status, clear resets every query dimension', async t => {
  const page = await fixture(t, { rows: [row('normal', { risk: { level: 'normal' } }), row('approved', { status: 'approved' }), row('scan', { source: { kind: 'scan' } }), row('high', { risk: { level: 'high' } }), row('beta', { workspace: otherWorkspace })] });
  await page.search('API preview');
  assert.equal(page.store.get().route.keyword, 'API preview');
  await page.select('source', labels['source.ai']); await page.select('risk', labels['risk.low']);
  await page.select('workspaceId', 'Alpha'); await page.select('type', labels['type.commit']);
  assert.deepEqual(page.ids(), ['normal']); assert.equal(page.count('all'), '2'); assert.equal(page.count('approved'), '1');
  await page.click(page.$('[data-tab="approved"]')); assert.deepEqual(page.ids(), ['approved']); assert.equal(page.count('pending'), '1');
  await page.click(page.$('[data-rvw-clear-filters]'));
  assert.equal(page.store.get().route.status, 'approved');
  for (const key of ['keyword', 'type', 'workspaceId', 'source', 'risk']) assert.equal(page.store.get().route[key], '');
  assert.equal(page.count('all'), '5'); assert.equal(page.$('[data-rvw-clear-filters]'), null);
});

test('zero matches offers clear while genuinely empty pending keeps existing empty state', async t => {
  const page = await fixture(t);
  await page.search('secret-file');
  assert.deepEqual(page.ids(), []); assert.match(page.$('.rvw-empty').textContent, /No matching reviews/); assert.doesNotMatch(page.$('.rvw-empty').textContent, new RegExp(labels['empty.pending']));
  await page.click(page.$('.rvw-empty button')); assert.deepEqual(page.ids(), ['one']);
  page.setRows([]); await page.click(page.$('[data-rvw-refresh]'));
  assert.equal(page.$('.rvw-empty').textContent, labels['empty.pending']); assert.equal(page.$('.rvw-empty button'), null);
});

test('polling and manual refresh retain filters and recompute matching counts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const page = await fixture(t, { route: { keyword: 'API', source: 'scan', risk: 'medium' }, rows: [row('scan', { source: { kind: 'scan' }, risk: { level: 'medium' } }), row('ai')] });
  const before = { ...page.store.get().route };
  page.setRows([row('scan', { source: { kind: 'scan' }, risk: { level: 'medium' } }), row('new', { source: { kind: 'scan' }, risk: { level: 'medium' }, status: 'answered', type: 'question' })]);
  await React.act(async () => { t.mock.timers.tick(10000); await Promise.resolve(); });
  assert.deepEqual(page.ids(), ['scan']); assert.equal(page.count('all'), '2'); assert.equal(page.count('answered'), '1');
  await page.click(page.$('[data-rvw-refresh]')); assert.deepEqual(page.store.get().route, before);
  assert.ok(page.calls.length >= 3); assert.deepEqual(page.calls.at(-1), { type: undefined, workspaceId: undefined });
});

test('detail and back retain route filters including the query-driven status', async t => {
  const page = await fixture(t, { route: { type: 'commit', status: 'approved', keyword: 'API', source: 'ai', risk: 'low', workspaceId: 'a' }, rows: [row('approved', { status: 'approved' })] });
  const before = { ...page.store.get().route };
  await page.click(page.$('[data-review="approved"]')); assert.equal(page.store.get().route.name, 'detail');
  await page.click(page.$('.rvw-crumb')); assert.equal(page.store.get().route.name, 'list');
  for (const key of ['type', 'status', 'keyword', 'source', 'risk', 'workspaceId']) assert.equal(page.store.get().route[key], before[key]);
  assert.deepEqual(page.ids(), ['approved']);
});

test('scoped clear cannot unlock workspace and question/permission selectors are explicit', async t => {
  const page = await fixture(t, { scoped: true, route: { keyword: 'API', source: 'native' }, rows: [row('question', { type: 'question', nativeQuestion: { state: 'answered' }, status: 'answered' }), row('permission', { type: 'permission', nativePermission: { state: 'pending' } }), row('beta', { workspace: otherWorkspace, type: 'question', nativeQuestion: { state: 'answered' }, status: 'answered' })] });
  await page.open(); assert.equal(page.$('[data-filter-dim="workspaceId"]'), null);
  await page.select('type', labels['type.question']); await page.click(page.$('[data-tab="answered"]'));
  assert.deepEqual(page.ids(), ['question']); assert.equal(page.count('all'), '1'); assert.equal(page.count('approved'), '0');
  await page.click(page.$('[data-rvw-clear-filters]')); assert.equal(page.store.get().route.status, 'answered'); assert.deepEqual(page.ids(), ['question']);
  assert.ok(page.calls.every(input => input.scopeSessionId === 'session-a'));
  await page.select('type', labels['type.permission']); await page.click(page.$('[data-tab="pending"]')); assert.deepEqual(page.ids(), ['permission']);
});

test('late old backend-filter responses cannot replace the current type and workspace result', async t => {
  const old = defer(), current = defer();
  const page = await fixture(t, { route: { type: 'commit', workspaceId: 'a' }, listReviews: input => input.type === 'commit' ? old.promise : current.promise });
  await page.patch({ type: 'question', workspaceId: 'b', source: 'native' });
  const response = reviews => ok({ reviews, counts: { pending: 900 }, workspaces: [workspace, otherWorkspace] });
  await React.act(async () => current.resolve(response([row('current', { type: 'question', workspace: otherWorkspace, nativeQuestion: { state: 'pending' } })])));
  assert.deepEqual(page.ids(), ['current']);
  await React.act(async () => old.resolve(response([row('stale')])));
  assert.deepEqual(page.ids(), ['current']); assert.equal(page.count('all'), '1');
});

test('filters live behind one funnel icon placed left of settings; closed panel renders no controls', async t => {
  const page = await fixture(t);
  const actions = [...page.$('.wb-page-actions').children].map(node => node.querySelector('[data-rvw-filter]') ? 'filter' : node.hasAttribute('data-rvw-settings') ? 'settings' : node.hasAttribute('data-rvw-refresh') ? 'refresh' : 'other');
  assert.deepEqual(actions.filter(name => name !== 'other'), ['filter', 'settings', 'refresh']);
  assert.equal(page.$('.rvw-toolbar input[type="search"]'), null); assert.equal(page.$('.rvw-toolbar [role="option"]'), null);
  assert.equal(page.$('[data-rvw-filter]').getAttribute('aria-expanded'), 'false'); assert.equal(page.$('.rvw-filter-dot'), null);
  await page.click(page.$('[data-rvw-filter]'));
  assert.equal(page.$('[data-rvw-filter]').getAttribute('aria-expanded'), 'true'); assert.ok(page.$('[data-rvw-filter-panel] input[type="search"]'));
  await page.search('API'); assert.ok(page.$('.rvw-filter-dot'));
  await React.act(async () => page.$('.rvw-page, body').ownerDocument.dispatchEvent(new (page.$('body').ownerDocument.defaultView.KeyboardEvent)('keydown', { key: 'Escape', bubbles: true })));
  assert.equal(page.$('[data-rvw-filter-panel]'), null); assert.ok(page.$('.rvw-filter-dot'), 'active filters stay visible after the panel closes');
});

test('a list response slower than the polling interval is still applied', async t => {
  clearPageCache(); // cold start: no cached snapshot hides the skeleton
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const pending = [];
  const page = await fixture(t, { listReviews: () => new Promise(resolve => { pending.push(resolve); }) });
  assert.ok(page.$('.rvw-skeleton'));
  await React.act(async () => { t.mock.timers.tick(10000); await Promise.resolve(); });
  assert.equal(pending.length, 1, 'background polling reuses the in-flight request');
  await React.act(async () => { pending[0](ok({ reviews: [row('slow')], counts: { pending: 1 }, workspaces: [workspace] })); for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
  await React.act(async () => { t.mock.timers.tick(500); await Promise.resolve(); });
  assert.deepEqual(page.ids(), ['slow']);
});

test('a request that never answers ends in a timeout error with retry instead of an endless skeleton', async t => {
  clearPageCache();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const page = await fixture(t, { listReviews: () => new Promise(() => {}) });
  await React.act(async () => { t.mock.timers.tick(30000); await Promise.resolve(); });
  assert.match(page.$('[role="alert"]').textContent, new RegExp(labels['err.TIMEOUT'] || '超时'));
  assert.ok(page.$('[role="alert"] button'));
});

test('Linear-style multi-select: hover opens a dimension, every click toggles and keeps the menu open, chips clear per dimension', async t => {
  const page = await fixture(t, { rows: [row('c', { type: 'commit' }), row('p', { type: 'push' }), row('m', { type: 'confirmation' })] })
  assert.deepEqual(page.ids().sort(), ['c', 'm', 'p'])
  await page.click(page.$('[data-rvw-filter]'))
  assert.equal(page.$('[data-filter-fly]'), null, 'nothing listed until a dimension is hovered')
  await React.act(async () => page.$('[data-filter-dim="type"]').dispatchEvent(new (page.$('body').ownerDocument.defaultView.MouseEvent)('mouseover', { bubbles: true })))
  await React.act(async () => page.$('[data-filter-dim="type"]').dispatchEvent(new (page.$('body').ownerDocument.defaultView.MouseEvent)('mouseenter', { bubbles: false })))
  if (!page.$('[data-filter-fly="type"]')) await page.click(page.$('[data-filter-dim="type"]'))
  assert.ok(page.$('[data-filter-fly="type"]'), 'options listed beside the dimension')
  await page.click(page.option(labels['type.commit']))
  assert.ok(page.$('[data-rvw-filter-panel]'), 'menu stays open after a click')
  await page.click(page.option(labels['type.push']))
  assert.deepEqual(page.store.get().route.type, ['commit', 'push']); assert.deepEqual(page.ids().sort(), ['c', 'p'])
  assert.equal(page.option(labels['type.commit']).getAttribute('aria-selected'), 'true')
  await page.click(page.option(labels['type.push']).querySelector('input'))
  assert.deepEqual(page.store.get().route.type, ['commit'])
  await page.click(page.option(labels['type.commit']))
  assert.equal(page.store.get().route.type.length, 0); assert.deepEqual(page.ids().sort(), ['c', 'm', 'p'])
  await page.click(page.option(labels['type.confirmation']))
  const chip = page.$('[data-chip="type"]'); assert.ok(chip); assert.match(chip.textContent, /确认/)
  await page.click(chip.querySelector('button'))
  assert.equal(page.store.get().route.type, ''); assert.deepEqual(page.ids().sort(), ['c', 'm', 'p'])
})
