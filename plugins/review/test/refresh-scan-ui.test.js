import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const React = require('react');
const { JSDOM } = require('jsdom');
const { ListView } = require('../client/src/page-list.js');
const { zh, en } = require('../client/src/i18n.js');
const { fill } = require('../client/src/ui.js');
const { scanCompletion, matchingTerminal, SCAN_TIMEOUT_MS } = require('../client/src/refresh-scan.js');
const { createScopedApi } = require('../client/src/scoped-api.js');
const ok = value => ({ ok: true, value });
const failed = { ok: false, error: { code: 'TRANSPORT', message: 'temporarily unavailable' } };
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const oldTime = '2026-11-23T01:00:00Z', newTime = '2026-11-23T01:01:00Z';
const row = id => ({ id, type: 'commit', status: 'pending', title: id, content: id, workspace: { id: 'ws-alpha', title: 'Alpha' }, risk: { level: 'low' }, updatedAt: oldTime });
const list = (ids = ['old']) => ({ reviews: ids.map(row), counts: { pending: ids.length }, workspaces: [{ id: 'ws-alpha', title: 'Alpha' }] });
const completed = id => ({ enabled: true, scannedAt: newTime, requestedAt: null, scanning: false, progress: { requestId: id, phase: 'completed', finishedAt: newTime } });

async function mount(t, { scan = { enabled: true, scannedAt: oldTime }, scanNow, scoped = false, listReviews, getScan, locale = zh } = {}) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  const originals = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client');
  const root = createRoot(document.getElementById('root'));
  let snapshot = scan, data = list(), changes = 0, settings = 0, view = { status: 'pending', type: 'commit', workspaceId: 'ws-alpha' };
  const calls = { list: [], get: [], scan: [] };
  const raw = {
    listReviews: input => { calls.list.push(input); return listReviews ? listReviews(input) : Promise.resolve(ok(data)); },
    getScan: input => { calls.get.push(input); return getScan ? getScan(input) : Promise.resolve(ok(snapshot)); },
    scanNow: input => { calls.scan.push(input); return scanNow ? scanNow(input) : Promise.resolve(ok({ mode: 'started', requestId: 'r1' })); },
  };
  let api = scoped ? createScopedApi(raw, 's-alpha') : raw;
  const render = async () => React.act(async () => root.render(React.createElement(ListView, { api, t: (key, params) => fill(locale[key] || key, params), scoped, view, setView: next => { view = { ...view, ...next }; }, nav: { open() {} }, openSettings: () => { settings++; return true; }, onChanged: () => { changes++; } })));
  const $ = selector => dom.window.document.querySelector(selector);
  const flush = () => React.act(async () => { await Promise.resolve(); });
  const click = () => React.act(async () => $('[data-rvw-refresh]').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })));
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await React.act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of Object.entries(originals)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
  };
  t.after(close);
  await render();
  await flush();
  return { $, calls, click, close, flush, render, raw, changes: () => changes, settings: () => settings, setScan: next => { snapshot = next; }, setRows: ids => { data = list(ids); }, replaceApi: next => { api = next; }, setView: next => { view = { ...view, ...next }; } };
}
const tick = (t, ms) => React.act(async () => { t.mock.timers.tick(ms); await Promise.resolve(); });
const timers = t => t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });

test('single refresh reads immediately while scan is pending, retains rows and counts, settings stays right', async t => {
  timers(t);
  const ack = defer();
  const page = await mount(t, { scanNow: () => ack.promise });
  assert.deepEqual([...page.$('.wb-page-actions').querySelectorAll('button')].map(b => b.getAttribute('aria-label')), ['筛选', '插件设置', '刷新']);
  assert.equal(page.$('button[data-rvw-scan]'), null);
  assert.equal(page.$('[data-rvw-scanned]').textContent.startsWith('上次扫描 '), true);
  assert.equal(page.$('.wb-page-actions').querySelectorAll('[data-rvw-scanned]').length, 1);
  page.setRows(['old', 'local-before-scan']);
  await page.click();
  assert.equal(page.calls.scan.length, 1);
  assert.equal(page.calls.list.length, 2, 'list read does not wait for scan acknowledgement');
  assert.ok(page.$('[data-review="local-before-scan"]'));
  assert.equal(page.$('[data-tab="pending"] .rvw-tab-count').textContent, '2');
  assert.equal(page.$('[data-rvw-refresh]').getAttribute('aria-busy'), 'true');
  assert.equal(page.$('[data-rvw-refresh]').disabled, true);
  assert.equal(page.$('.rvw-skeleton'), null);
  assert.equal(page.$('.wb-notice[data-tone=error]'), null);
  assert.ok(page.changes() > 0);
  assert.deepEqual(page.calls.list[1], { type: 'commit', workspaceId: 'ws-alpha' });
  assert.equal(page.$('[data-tab="pending"]').getAttribute('aria-selected'), 'true');
  await React.act(async () => ack.resolve(ok({ mode: 'started', requestId: 'r1' })));
  assert.equal(page.$('[data-rvw-scan-status]').textContent, '扫描中…');
  page.setScan(completed('r1'));
  page.setRows(['old', 'local-before-scan', 'new-scan']);
  await tick(t, 1000);
  assert.ok(page.$('[data-review="new-scan"]'));
  assert.equal(page.$('[data-rvw-refresh]').disabled, false);
  const reads = page.calls.get.length;
  await tick(t, 3000);
  assert.equal(page.calls.get.length, reads, 'short polling stops at completion');
});

test('same-turn repeated refresh events coalesce before React disables button', async t => {
  timers(t);
  const ack = defer();
  const page = await mount(t, { scanNow: () => ack.promise });
  await React.act(async () => { for (let i = 0; i < 3; i++) page.$('[data-rvw-refresh]').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
  assert.equal(page.calls.scan.length, 1);
  assert.equal(page.calls.list.length, 2);
  await React.act(async () => ack.resolve(ok({ mode: 'queued', requestId: 'r1', requestedAt: oldTime })));
  await tick(t, 1000);
  assert.equal(page.$('[data-rvw-refresh]').disabled, true, 'queued acknowledgement is not completion');
});

test('queued request waits for matching completed progress and ignores earlier scan progress', async t => {
  timers(t);
  const page = await mount(t, { scanNow: async () => ok({ mode: 'queued', requestId: 'queued' }) });
  await page.click();
  page.setScan({ ...completed('different'), requestedAt: null });
  await tick(t, 1000);
  assert.equal(page.$('[data-rvw-refresh]').disabled, true);
  page.setScan(completed('queued'));
  await tick(t, 1000);
  assert.equal(page.$('[data-rvw-refresh]').disabled, false);
});

test('scan disabled keeps refresh useful without a write, focus and 10s polling stay read-only', async t => {
  timers(t);
  const page = await mount(t, { scan: { enabled: false, scannedAt: oldTime } });
  await page.click();
  assert.equal(page.calls.scan.length, 0);
  assert.equal(page.calls.list.length, 2);
  assert.equal(page.$('[data-rvw-refresh]').disabled, false);
  await React.act(async () => window.dispatchEvent(new window.Event('focus')));
  await tick(t, 10000);
  assert.ok(page.calls.list.length >= 4);
  assert.equal(page.calls.scan.length, 0);
});

test('focus/automatic refresh never initiate a scan when enabled', async t => {
  timers(t);
  const page = await mount(t);
  await React.act(async () => window.dispatchEvent(new window.Event('focus')));
  await tick(t, 10000);
  assert.equal(page.calls.scan.length, 0);
  assert.ok(page.calls.get.length >= 3);
});

test('transport and scan failures preserve rows and allow another refresh', async t => {
  timers(t);
  let attempt = 0;
  const page = await mount(t, { scanNow: async () => ++attempt === 1 ? failed : ok({ mode: 'running', requestId: 'retry' }) });
  await page.click();
  assert.ok(page.$('[data-review="old"]'));
  assert.equal(page.$('[data-rvw-refresh]').disabled, false);
  assert.equal(page.$('[data-rvw-scan-status]').textContent, '扫描未完成，可重试');
  await page.click();
  page.setScan({ ...completed('retry'), progress: { requestId: 'retry', phase: 'failed', finishedAt: newTime }, lastError: failed.error });
  await tick(t, 1000);
  assert.equal(page.$('[data-rvw-refresh]').disabled, false);
  assert.equal(page.$('[data-rvw-scan-status]').getAttribute('data-rvw-scan-status'), 'failed');
  assert.equal(page.calls.scan.length, 2);
});

test('failed silent list read retains previous rows, then refresh recovers', async t => {
  timers(t);
  let attempt = 0;
  const page = await mount(t, { scan: { enabled: false }, listReviews: async () => ++attempt === 2 ? failed : ok(list(attempt > 2 ? ['recovered'] : ['old'])) });
  await page.click();
  assert.ok(page.$('[data-review="old"]'));
  await page.click();
  assert.ok(page.$('[data-review="recovered"]'));
  assert.equal(page.$('.rvw-skeleton'), null);
});

test('timeout bounds a hung scan call and ignores its late acknowledgement', async t => {
  timers(t);
  const ack = defer();
  const page = await mount(t, { scanNow: () => ack.promise, locale: en });
  await page.click();
  await tick(t, SCAN_TIMEOUT_MS);
  assert.equal(page.$('[data-rvw-refresh]').disabled, false);
  assert.equal(page.$('[data-rvw-scan-status]').textContent, 'Scan still pending; refresh to check again');
  const reads = page.calls.get.length;
  await React.act(async () => ack.resolve(ok({ mode: 'started', requestId: 'late' })));
  await tick(t, 2000);
  assert.equal(page.calls.get.length, reads);
  assert.equal(page.$('[data-rvw-refresh]').disabled, false);
});

test('unmount stops polling and ignores in-flight scan completion callbacks', async t => {
  timers(t);
  const ack = defer();
  const page = await mount(t, { scanNow: () => ack.promise });
  await page.click();
  const changes = page.changes(), reads = page.calls.get.length;
  await page.close();
  await React.act(async () => ack.resolve(ok({ mode: 'started', requestId: 'late' })));
  await tick(t, 2000);
  assert.equal(page.calls.get.length, reads);
  assert.equal(page.changes(), changes);
});

test('scoped refresh keeps scope on every read/write; old mode ran refreshes without polling', async t => {
  timers(t);
  const page = await mount(t, { scoped: true, scanNow: async () => ok({ mode: 'ran', scannedAt: newTime }) });
  await page.click();
  assert.equal(page.$('[data-rvw-refresh]').disabled, false);
  assert.ok(page.calls.list.length >= 3);
  assert.ok([...page.calls.list, ...page.calls.get, ...page.calls.scan].every(input => input.scopeSessionId === 's-alpha'));
  const reads = page.calls.get.length;
  await tick(t, 2000);
  assert.equal(page.calls.get.length, reads);
});

test('joining a scheduled scan without a request ID completes on a fresh idle scan timestamp', async t => {
  timers(t);
  const page = await mount(t, { scanNow: async () => ok({ mode: 'running', requestId: null }) });
  await page.click();
  page.setScan(completed('scheduled'));
  await tick(t, 1000);
  assert.equal(page.$('[data-rvw-refresh]').disabled, false);
  const reads = page.calls.get.length;
  await tick(t, 2000);
  assert.equal(page.calls.get.length, reads);
});

test('queued operation times out without permanently disabling refresh or treating ack as completion', async t => {
  timers(t);
  const page = await mount(t, { scanNow: async () => ok({ mode: 'queued', requestId: 'r1' }) });
  await page.click();
  await tick(t, SCAN_TIMEOUT_MS);
  assert.equal(page.$('[data-rvw-refresh]').disabled, false);
  assert.equal(page.$('[data-rvw-scan-status]').getAttribute('data-rvw-scan-status'), 'timeout');
  await page.click();
  assert.equal(page.calls.scan.length, 2);
});

test('request A terminal receipt survives B completion or ongoing progress before A polls', () => {
  const a = { requestIds: ['a', 'a-batched'], phase: 'completed', finishedAt: newTime };
  const b = { requestIds: ['b'], phase: 'completed', finishedAt: newTime };
  const operation = { scannedAt: oldTime, requestId: 'a' };
  for (const progress of [b, { ...b, phase: 'scanning', finishedAt: null }]) {
    const snapshot = { ...completed('b'), progress, recentRequests: [a, b] };
    assert.equal(scanCompletion(snapshot, operation), 'complete');
    assert.equal(scanCompletion(snapshot, { ...operation, requestId: 'a-batched' }), 'complete');
    assert.equal(matchingTerminal(snapshot, operation), a);
  }
  const failedA = { ...a, phase: 'failed', lastError: { code: 'TRANSPORT', message: 'failure A' } };
  const failedB = { ...b, phase: 'failed', lastError: { code: 'TRANSPORT', message: 'failure B' } };
  const snapshot = { ...completed('b'), progress: failedB, recentRequests: [failedA, failedB], lastError: failedB.lastError };
  assert.equal(scanCompletion(snapshot, operation), 'failed');
  assert.equal(matchingTerminal(snapshot, operation).lastError.message, 'failure A');
});

test('failed request uses its own retained receipt error after a newer request overwrites progress', async t => {
  timers(t);
  const page = await mount(t, { scanNow: async () => ok({ mode: 'started', requestId: 'a' }) });
  await page.click();
  page.setScan({
    ...completed('b'),
    lastError: { code: 'TRANSPORT', message: 'failure B' },
    recentRequests: [{ requestIds: ['a'], phase: 'failed', finishedAt: newTime, lastError: { code: 'TRANSPORT', message: 'failure A' } }],
  });
  await tick(t, 1000);
  assert.equal(page.$('[data-rvw-refresh]').disabled, false);
  assert.match(page.$('[data-rvw-scan-status]').title, /failure A/);
  assert.doesNotMatch(page.$('[data-rvw-scan-status]').title, /failure B/);
  const reads = page.calls.get.length;
  await tick(t, 2000);
  assert.equal(page.calls.get.length, reads);
});

test('completion contract needs actual completion, not queued ack or changed timestamp during scanning', () => {
  const operation = { scannedAt: oldTime, requestId: 'r1' };
  assert.equal(scanCompletion({ mode: 'queued', requestedAt: newTime }, operation), null);
  assert.equal(scanCompletion({ scannedAt: newTime, scanning: true }, operation), null);
  assert.equal(scanCompletion({ scannedAt: newTime, requestedAt: oldTime }, operation), null);
  assert.equal(scanCompletion({ scannedAt: newTime, scanning: false, requestedAt: null }, operation), 'complete');
  assert.equal(scanCompletion({ ...completed('r1'), progress: { requestId: 'r1', phase: 'completed' } }, operation), null);
  assert.equal(scanCompletion(completed('r1'), operation), 'complete');
  assert.equal(scanCompletion({ ...completed('first'), progress: { requestId: 'first', requestIds: ['first', 'r1'], phase: 'completed', finishedAt: newTime } }, operation), 'complete');
  assert.equal(scanCompletion({ ...completed('first'), progress: { requestId: 'first', requestIds: ['first', 'r1'], phase: 'failed', finishedAt: newTime } }, operation), 'failed');
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
});
