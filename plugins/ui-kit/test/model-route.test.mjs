// Shared model route helpers: normalization, catalog with levels, route checks, slot store; plugin copies stay byte-identical.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyRoute, checkRoute, createSlotStore, defaultEffortOf, normalizeRoute, parseRouteKey, readModelCatalog, routeKey, selectionOf } from '../src/model-route.js';

const here = dirname(fileURLToPath(import.meta.url));

const llm = {
  listProviders: () => [{ id: 'p1', name: 'Provider One' }, { id: 'bad id' }, { id: 'p2' }, { id: 'broken' }],
  async listModels(id) {
    if (id === 'broken') throw new Error('no catalog');
    if (id === 'p1') return [
      { id: 'm-think', name: 'Thinker', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High', description: 'slow' }], defaultEffort: 'low' } },
      { id: 'm-plain', name: 'Plain' },
      { id: 'org/m-slash' },
    ];
    return [{ id: 'm2', reasoning: { efforts: [{ id: 'on', name: 'On' }], defaultEffort: 'ghost' } }];
  },
};

test('normalizeRoute accepts provider/model with an optional level and rejects bad shapes', () => {
  assert.deepEqual(normalizeRoute({ provider: ' p1 ', model: 'm', reasoningEffort: ' high ' }), { provider: 'p1', model: 'm', reasoningEffort: 'high' });
  assert.deepEqual(normalizeRoute({ provider: 'p1', model: 'm', reasoningEffort: '' }), { provider: 'p1', model: 'm' });
  for (const bad of [null, [], 'p/m', {}, { provider: 'a/b', model: 'm' }, { provider: 'p', model: 'has space' }, { provider: 'p', model: 'm', reasoningEffort: 'a b' }]) assert.equal(normalizeRoute(bad), null);
});

test('routeKey / parseRouteKey keep slashes inside the model id', () => {
  assert.equal(routeKey({ provider: 'p', model: 'org/m' }), 'p/org/m');
  assert.deepEqual(parseRouteKey('p/org/m'), { provider: 'p', model: 'org/m' });
  assert.equal(parseRouteKey('nomodel'), null);
  assert.equal(routeKey(null), null);
  assert.deepEqual(selectionOf({ provider: 'p', model: 'm', reasoningEffort: 'low', extra: 1 }), { provider: 'p', model: 'm', reasoningEffort: 'low' });
  assert.equal(selectionOf({ provider: 'p' }), null);
});

test('readModelCatalog lists providers with each model\'s levels and drops unusable entries', async () => {
  const catalog = await readModelCatalog(() => llm);
  assert.equal(catalog.ok, true);
  assert.deepEqual(catalog.providers.map((p) => p.id), ['p1', 'p2']);
  const think = catalog.providers[0].models[0];
  assert.deepEqual(think.reasoning, { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High', description: 'slow' }], defaultEffort: 'low' });
  assert.equal(catalog.providers[0].models[1].reasoning, null);
  assert.equal(catalog.providers[0].models[2].name, 'org/m-slash');
  assert.equal(catalog.providers[1].models[0].reasoning.defaultEffort, undefined, 'an undeclared default is dropped');
  assert.deepEqual(await readModelCatalog(() => undefined), { ok: false, providers: [] });
  assert.deepEqual(await readModelCatalog(() => { throw new Error('x'); }), { ok: false, providers: [] });
});

test('levels come from llm.resolveModelInfo, because listModels carries none; a failing or missing resolve keeps the model listed without levels', async () => {
  const resolved = [];
  const host = {
    listProviders: () => [{ id: 'p1', name: 'One' }],
    listModels: async () => [{ provider: 'p1', id: 'a', name: 'A' }, { provider: 'p1', id: 'b', name: 'B' }, { provider: 'p1', id: 'c', name: 'C' }, { provider: 'p1', id: 'd', name: 'D', reasoning: { efforts: [{ id: 'listed', name: 'Listed' }] } }],
    async resolveModelInfo(provider, model, signal) {
      resolved.push([provider, model, signal instanceof AbortSignal]);
      if (model === 'a') return { provider, id: model, name: 'A', reasoning: { efforts: [{ id: 'off', name: 'Off' }, { id: 'high', name: 'High', description: 'slow' }], defaultEffort: 'high' } };
      if (model === 'b') return { provider, id: model, name: 'B' };
      throw new Error('cannot resolve');
    },
  };
  const catalog = await readModelCatalog(() => host);
  const byId = Object.fromEntries(catalog.providers[0].models.map((m) => [m.id, m]));
  assert.deepEqual(byId.a.reasoning, { efforts: [{ id: 'off', name: 'Off' }, { id: 'high', name: 'High', description: 'slow' }], defaultEffort: 'high' });
  assert.equal(byId.b.reasoning, null, 'a model without reasoning metadata has no levels');
  assert.equal(byId.c.reasoning, null, 'a model that cannot be resolved stays listed without levels');
  assert.deepEqual(byId.d.reasoning.efforts.map((e) => e.id), ['listed'], 'a failed resolve falls back to what the listing carried');
  assert.equal(resolved.length, 4);
  assert.ok(resolved.every(([provider, , signal]) => provider === 'p1' && signal), 'every resolve gets a timeout signal');
  assert.equal(checkRoute(catalog, { provider: 'p1', model: 'a', reasoningEffort: 'high' }).ok, true);
  assert.equal(checkRoute(catalog, { provider: 'p1', model: 'a', reasoningEffort: 'max' }).code, 'effort-unsupported');
});

test('many models are resolved a few at a time, never all at once', async () => {
  let running = 0, peak = 0;
  const host = {
    listProviders: () => [{ id: 'p' }],
    listModels: async () => Array.from({ length: 40 }, (_v, i) => ({ id: 'm' + i })),
    async resolveModelInfo() { running += 1; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 1)); running -= 1; return { reasoning: { efforts: [{ id: 'low', name: 'Low' }] } }; },
  };
  const catalog = await readModelCatalog(() => host);
  assert.equal(catalog.providers[0].models.length, 40);
  assert.ok(peak > 1 && peak <= 8, 'peak concurrency ' + peak);
});

test('checkRoute requires an available model and a level that model offers', async () => {
  const catalog = await readModelCatalog(() => llm);
  assert.equal(checkRoute(catalog, { provider: 'p1', model: 'm-think', reasoningEffort: 'high' }).ok, true);
  assert.equal(checkRoute(catalog, { provider: 'p1', model: 'm-think' }).ok, true, 'no level: the model default applies');
  assert.equal(checkRoute(catalog, { provider: 'p1', model: 'm-plain' }).ok, true);
  assert.equal(checkRoute(catalog, { provider: 'p1', model: 'm-think', reasoningEffort: 'max' }).code, 'effort-unsupported');
  assert.equal(checkRoute(catalog, { provider: 'p1', model: 'm-plain', reasoningEffort: 'low' }).code, 'effort-unsupported');
  assert.equal(checkRoute(catalog, { provider: 'p1', model: 'gone' }).code, 'model-unavailable');
  assert.equal(checkRoute(catalog, null).code, 'no-route');
  assert.equal(checkRoute({ ok: false, providers: [] }, { provider: 'p1', model: 'm' }).code, 'no-catalog');
  assert.equal(defaultEffortOf(catalog, { provider: 'p1', model: 'm-think' }), 'low');
  assert.equal(defaultEffortOf(catalog, { provider: 'p1', model: 'm-plain' }), null);
});

test('applyRoute selects on the agent only, with the level when given', () => {
  const calls = [];
  const agent = { model: { select: (selection) => calls.push(selection) } };
  applyRoute(agent, { provider: 'p1', model: 'm-think', reasoningEffort: 'high' });
  applyRoute(agent, { provider: 'p1', model: 'm-plain' });
  assert.deepEqual(calls, [{ provider: 'p1', model: 'm-think', reasoningEffort: 'high' }, { provider: 'p1', model: 'm-plain' }]);
  assert.throws(() => applyRoute(agent, { provider: 'p1' }), /invalid route/);
});

test('slot store: partial updates, clearing, required slots, persisted through injected io', () => {
  let text = null;
  const io = { read: () => text, write: (next) => { text = next; } };
  const store = createSlotStore({ format: 'x@1', slots: ['a', 'b', 'c'], optional: ['c'], io });
  assert.deepEqual(store.missing(), ['a', 'b']);
  assert.equal(store.ready(), false);
  store.write({ a: { provider: 'p', model: 'm', reasoningEffort: 'low' } });
  assert.equal(store.route('a'), 'p/m');
  assert.deepEqual(store.pick('a'), { provider: 'p', model: 'm', reasoningEffort: 'low' });
  assert.deepEqual(store.missing(), ['b']);
  store.write({ b: { provider: 'p', model: 'org/m2' } });
  assert.equal(store.ready(), true);
  assert.deepEqual(JSON.parse(text), { format: 'x@1', a: { provider: 'p', model: 'm', reasoningEffort: 'low' }, b: { provider: 'p', model: 'org/m2' }, c: null });
  store.write({ a: null });
  assert.deepEqual(store.missing(), ['a']);
  assert.throws(() => store.write({ z: { provider: 'p', model: 'm' } }), /unknown setting/);
  assert.throws(() => store.write({ a: { provider: 'p' } }), /invalid model setting/);
  assert.throws(() => store.write(null), /must be an object/);
  text = 'not json';
  assert.deepEqual(store.missing(), ['a', 'b'], 'a damaged file reads as unset');
  text = JSON.stringify({ format: 'other@1', a: { provider: 'p', model: 'm' } });
  assert.deepEqual(store.missing(), ['a', 'b'], 'a foreign format reads as unset');
  const mem = createSlotStore({ format: 'x@1', slots: ['a'], memory: { a: { provider: 'p', model: 'm' } } });
  assert.equal(mem.route('a'), 'p/m');
  mem.write({ a: { provider: 'q', model: 'n', reasoningEffort: 'high' } });
  assert.deepEqual(mem.pick('a'), { provider: 'q', model: 'n', reasoningEffort: 'high' });
});

test('plugin copies of model-route.js are byte-identical to the shared source', () => {
  const source = readFileSync(join(here, '..', 'src', 'model-route.js'), 'utf8');
  const copies = ['review', 'linear-agent', 'architecture-map', 'workflow', 'config-board', 'ai2e', 'ledger', 'team-memory'].map((name) => join(here, '..', '..', name, 'lib', 'model-route.js'));
  for (const file of copies) if (existsSync(file)) assert.equal(readFileSync(file, 'utf8'), source, file + ' differs from ui-kit/src/model-route.js');
});
