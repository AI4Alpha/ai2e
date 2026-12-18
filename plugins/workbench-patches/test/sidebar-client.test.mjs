import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activateSidebar, matchesSidebarSources } from '../src/sidebar-client.js';
import { SOURCE_HASHES } from '../src/sidebar-dom.js';

const ids = ['@deepseek-ai/dsh-client-ui-sidebar', '@deepseek-ai/dsh-client-ui-settings-account'];
const version = '0.2.1-rc.4';
const sources = { version, sourceHashes: SOURCE_HASHES, revisions: Object.fromEntries(ids.map((id, i) => [id, 'rev-' + i])) };
const manifest = { release: { version }, modules: ids.map(id => ({ id, rev: sources.revisions[id] })) };

test('adapter only accepts matching host and page revisions with exact source fingerprints', () => {
  assert.equal(matchesSidebarSources(sources, manifest), true);
  assert.equal(matchesSidebarSources(null, manifest), false);
  assert.equal(matchesSidebarSources(sources, { ...manifest, release: { version: '0.2.1-rc.5' } }), false);
  assert.equal(matchesSidebarSources(sources, { ...manifest, modules: [manifest.modules[0]] }), false);
  assert.equal(matchesSidebarSources(sources, { ...manifest, modules: [...manifest.modules, manifest.modules[0]] }), false);
  assert.equal(matchesSidebarSources(sources, { ...manifest, modules: [{ ...manifest.modules[0], rev: 'changed' }, manifest.modules[1]] }), false);
  assert.equal(matchesSidebarSources({ ...sources, sourceHashes: { ...SOURCE_HASHES, account: 'changed' } }, manifest), false);
});

test('only the reviewed owner artifact is accepted alongside the stock sidebar', () => {
  const owner = { ...sources, sourceHashes: { ...SOURCE_HASHES, sidebar: '318f2442d7cceb9a66cb426f09f310b57495304a025313b14c0144d833cea13c' } };
  assert.equal(matchesSidebarSources(owner, manifest), true);
  assert.equal(matchesSidebarSources({ ...owner, sourceHashes: { ...owner.sourceHashes, sidebar: 'f'.repeat(64) } }, manifest), false);
});

test('missing or incompatible shell services cannot mount or write the DOM', () => {
  const forbidden = new Proxy({}, { get() { throw Error('DOM must not be read'); } });
  assert.equal(activateSidebar({}, sources, forbidden), undefined);
  assert.equal(activateSidebar({ get: name => name === 'modules' ? { manifest } : undefined }, sources, forbidden), undefined);
});

test('sidebar waits while modules sync and asks once per new manifest for a fresh status', async () => {
  const listeners = new Set();
  let snapshot = { syncing: true, failures: [] };
  const synchronization = { getSnapshot: () => snapshot, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } };
  const modules = { manifest, entries: { state: synchronization } };
  const services = { modules, locale: { bind: () => () => '' }, layout: { selectPanel() { assert.fail('must not navigate'); } } };
  const ctx = { get: name => services[name] };
  const document = new Proxy({}, { get(target, key) {
    if (typeof key === 'symbol') return target[key];
    assert.fail('must not read or mutate the DOM: ' + key);
  }, set(target, key, value) { target[key] = value; return true; } });
  let stale = 0;
  const stop = activateSidebar(ctx, sources, document, () => stale++);
  assert.equal(listeners.size, 1);
  // A hot graph change published new revisions; the old status no longer matches.
  modules.manifest = { ...manifest, modules: manifest.modules.map(row => ({ ...row, rev: row.rev + '-next' })) };
  snapshot = { syncing: false, failures: [] };
  for (const listener of listeners) listener();
  for (const listener of listeners) listener();
  await new Promise(resolve => queueMicrotask(resolve));
  assert.equal(stale, 1);
  stop();
  assert.equal(listeners.size, 0);
});

test('release observable permits initial mount but revokes this page even after dismissal', () => {
  let release;
  const listeners = new Set();
  const snapshot = { syncing: false, failures: [] };
  const state = { getSnapshot: () => snapshot, subscribe: () => () => {} };
  const releaseChange = { getSnapshot: () => release, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  const services = { modules: { manifest, entries: { state, releaseChange } }, locale: { bind: () => key => key }, layout: { selectPanel() {} } };
  let mounts = 0, stops = 0;
  const document = {
    defaultView: { MutationObserver: class { observe() {} disconnect() { stops++; } } },
    addEventListener() { mounts++; }, removeEventListener() {},
    querySelectorAll: () => [],
    createElement: () => ({ remove() {} }), head: { append() {} },
  };
  const ctx = { get: name => services[name], slots: { subscribe: () => () => {} } };
  const first = activateSidebar(ctx, sources, document);
  assert.equal(mounts, 1);
  assert.equal(stops, 0);
  release = { host: { version: '0.2.1-rc.5' } };
  for (const fn of listeners) fn();
  assert.equal(stops, 1);
  release = undefined;
  for (const fn of listeners) fn();
  first();
  assert.equal(listeners.size, 0);
  const second = activateSidebar(ctx, sources, document);
  assert.equal(mounts, 1);
  second();
  assert.equal(listeners.size, 0);
});

test('failed sidebar setup releases completed subscriptions even if one cleanup throws', () => {
  const subscriptions = new Set();
  const subscribe = name => {
    subscriptions.add(name);
    return () => {
      subscriptions.delete(name);
      if (name === 'main') throw new Error('cleanup failed');
    };
  };
  const snapshot = { syncing: false, failures: [] };
  const services = {
    modules: { manifest, entries: { state: { getSnapshot: () => snapshot, subscribe: () => subscribe('sync') } } },
    locale: { bind: () => () => '', subscribe: () => subscribe('locale') },
    layout: { selectPanel() {}, panelInfo: { subscribe() { throw new Error('subscription failed'); } } },
  };
  const document = {
    defaultView: { MutationObserver: class { observe() {} disconnect() {} } },
    addEventListener() {}, removeEventListener() {},
    createElement() { assert.fail('must not create projection after setup failed'); },
  };
  const stop = activateSidebar({ get: name => services[name], slots: { subscribe } }, sources, document);
  stop();
  assert.deepEqual([...subscriptions], []);
});

test('partial capability watch setup disposes the live dependency fiber', async () => {
  const snapshot = { syncing: false, failures: [] };
  const services = {
    modules: { manifest, entries: { state: { getSnapshot: () => snapshot, subscribe: () => () => {} } } },
    locale: { bind: () => () => '' },
    layout: { selectPanel() {} },
  };
  const watches = new Set();
  const attempted = [];
  const document = {
    defaultView: { MutationObserver: class { observe() {} disconnect() {} } },
    addEventListener() {}, removeEventListener() {},
    createElement() { assert.fail('must not create projection after setup failed'); },
  };
  const stop = activateSidebar({
    get: name => services[name], slots: { subscribe: () => () => {} },
    inject([name], apply) {
      attempted.push(name);
      if (name === 'pluginNavigation') throw Error('second subscription failed');
      watches.add(name);
      let release;
      apply({ effect(fn) { release = fn(); } });
      return { async dispose() { watches.delete(name); release(); throw Error('async cleanup failed'); } };
    },
  }, sources, document);
  stop();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(attempted, ['toolboxNavigation', 'pluginNavigation']);
  assert.equal(watches.size, 0);
});