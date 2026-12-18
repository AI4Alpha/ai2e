import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, statSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModelSettings, modelSettingsFile, blockedMessage, MODEL_SLOTS } from '../lib/model-settings.js';
import { createInstallationSettings, handleSettingsRequest } from '../lib/installation-settings.js';
import { createSessionHost, HostSessionError } from '../lib/session-host.js';
import { handleRequest } from '../index.js';

const llm = {
  listProviders: () => [{ id: 'p1', name: 'Provider One' }],
  async listModels() {
    return [
      { id: 'm-think', name: 'Thinker', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' } },
      { id: 'm-plain', name: 'Plain' },
    ];
  },
};
const tmp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'architecture-map-model-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('model file lives next to the installation settings and every read goes to the file', (t) => {
  const dir = tmp(t);
  assert.equal(modelSettingsFile({ DSH_HOME: dir }), join(dir, 'architecture-map', 'model-settings.json'));
  const file = join(dir, 'private', 'model-settings.json');
  const a = createModelSettings({ file, getLlm: () => llm });
  const b = createModelSettings({ file, getLlm: () => llm });
  assert.deepEqual(MODEL_SLOTS, ['diagram']);
  assert.deepEqual(a.read(), { diagram: null }, 'nothing is preselected');
  assert.deepEqual(a.store.missing(), ['diagram']);
  a.store.write({ diagram: { provider: 'p1', model: 'm-think', reasoningEffort: 'high', apiKey: 'sk-secret' } });
  assert.deepEqual(b.read(), { diagram: { provider: 'p1', model: 'm-think', reasoningEffort: 'high' } }, 'a second instance sees the save at once');
  const text = readFileSync(file, 'utf8');
  assert.ok(!text.includes('sk-secret'), 'only provider, model and level are stored');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(join(dir, 'private')).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(join(dir, 'private')), ['model-settings.json'], 'atomic replace leaves no temporary file');
  writeFileSync(file, JSON.stringify({ format: 'architecture-map-models@1', diagram: { provider: 'p1', model: 'm-plain' } }));
  assert.deepEqual(a.read().diagram, { provider: 'p1', model: 'm-plain' }, 'edited file is read again');
  writeFileSync(file, 'not json');
  assert.deepEqual(a.read(), { diagram: null }, 'a damaged file reads as unset, never as a default');
  const target = join(dir, 'other.json');
  writeFileSync(target, JSON.stringify({ format: 'architecture-map-models@1', diagram: { provider: 'p1', model: 'm-plain' } }));
  mkdirSync(join(dir, 'link'));
  const link = join(dir, 'link', 'model-settings.json');
  symlinkSync(target, link);
  const linked = createModelSettings({ file: link, getLlm: () => llm });
  assert.deepEqual(linked.read(), { diagram: null }, 'a symlinked settings file is ignored');
});

test('resolve: unset, valid, legacy route without level, removed model, unsupported level, no catalog', async (t) => {
  const dir = tmp(t);
  const file = join(dir, 'model-settings.json');
  const settings = createModelSettings({ file, getLlm: () => llm });
  const unset = await settings.resolve('diagram');
  assert.equal(unset.ok, false);
  assert.equal(unset.code, 'no-route');
  assert.match(unset.message, /尚未选择生成架构图的模型.*插件.*架构图.*配置/);
  settings.store.write({ diagram: { provider: 'p1', model: 'm-think', reasoningEffort: 'high' } });
  assert.deepEqual(await settings.resolve('diagram'), { ok: true, route: { provider: 'p1', model: 'm-think', reasoningEffort: 'high' } });
  settings.store.write({ diagram: { provider: 'p1', model: 'm-think' } });
  assert.deepEqual((await settings.resolve('diagram')).route, { provider: 'p1', model: 'm-think' }, 'a legacy route without a level stays valid and means the model default');
  settings.store.write({ diagram: { provider: 'p1', model: 'm-plain' } });
  assert.equal((await settings.resolve('diagram')).ok, true, 'a model without levels needs none');
  settings.store.write({ diagram: { provider: 'p1', model: 'm-plain', reasoningEffort: 'low' } });
  const noLevel = await settings.resolve('diagram');
  assert.equal(noLevel.code, 'effort-unsupported');
  assert.match(noLevel.message, /p1\/m-plain.*低|p1\/m-plain.*思考等级「low」/);
  settings.store.write({ diagram: { provider: 'p1', model: 'm-think', reasoningEffort: 'turbo' } });
  assert.equal((await settings.resolve('diagram')).code, 'effort-unsupported');
  settings.store.write({ diagram: { provider: 'p1', model: 'removed' } });
  const gone = await settings.resolve('diagram');
  assert.equal(gone.code, 'model-unavailable');
  assert.match(gone.message, /p1\/removed.*已不可用.*配置/);
  const blind = createModelSettings({ file, getLlm: () => undefined });
  settings.store.write({ diagram: { provider: 'p1', model: 'm-plain' } });
  assert.equal((await blind.resolve('diagram')).code, 'no-catalog');
  assert.match(blockedMessage('no-catalog'), /宿主没有可用的模型目录/);
});

test('save refuses routes the host cannot run, accepts null to clear and keeps the file valid', async (t) => {
  const dir = tmp(t);
  const file = join(dir, 'model-settings.json');
  const settings = createModelSettings({ file, getLlm: () => llm });
  const ok = await settings.save({ diagram: { provider: 'p1', model: 'm-think', reasoningEffort: 'low' } });
  assert.deepEqual(ok.slots.diagram, { provider: 'p1', model: 'm-think', reasoningEffort: 'low' });
  assert.equal(ok.catalog.ok, true);
  for (const [patch, code] of [
    [{ diagram: { provider: 'p1', model: 'nope' } }, 'model/model-unavailable'],
    [{ diagram: { provider: 'p1', model: 'm-think', reasoningEffort: 'turbo' } }, 'model/effort-unsupported'],
    [{ diagram: { provider: 'a/b', model: 'm' } }, 'settings/invalid'],
    [{ diagram: { followGlobal: true, unexpected: true } }, 'settings/invalid'],
    [{ diagram: { followGlobal: false } }, 'settings/invalid'],
    [{ other: { provider: 'p1', model: 'm-plain' } }, 'settings/invalid'],
    [{}, 'settings/invalid'],
    [null, 'settings/invalid'],
  ]) {
    await assert.rejects(settings.save(patch), (error) => error.code === code, JSON.stringify(patch));
  }
  assert.deepEqual(settings.read().diagram, { provider: 'p1', model: 'm-think', reasoningEffort: 'low' }, 'a refused save changes nothing');
  const blind = createModelSettings({ file, getLlm: () => undefined });
  await assert.rejects(blind.save({ diagram: { provider: 'p1', model: 'm-plain' } }), (error) => error.code === 'model/no-catalog');
  assert.deepEqual((await settings.save({ diagram: null })).slots, { diagram: null });
});

test('settings route: model-read / model-save use the same owner route and strict bodies', async (t) => {
  const dir = tmp(t);
  const installation = createInstallationSettings({ root: dir, python: null }, { file: join(dir, 'installation-settings.json') });
  const file = join(dir, 'model-settings.json');
  let globalModel = { provider: 'p1', model: 'm-think', reasoningEffort: 'high', apiKey: 'test-secret' };
  const model = createModelSettings({ file, getLlm: () => llm, getGlobalModel: () => globalModel });
  const call = async (body) => {
    const response = await handleSettingsRequest(installation, new Request('http://h/api/architecture-map/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), model);
    return { status: response.status, body: await response.json() };
  };
  const read = await call({ op: 'model-read' });
  assert.equal(read.status, 200);
  assert.deepEqual(read.body.slots, { diagram: null });
  assert.deepEqual(read.body.missing, ['diagram'], 'legacy unset slot does not follow an available default');
  assert.deepEqual(read.body.globalRoute, { provider: 'p1', model: 'm-think', reasoningEffort: 'high' });
  assert.equal(read.body.globalUnavailable, false);
  assert.equal((await model.resolve()).code, 'no-route');
  assert.deepEqual(read.body.catalog.providers[0].models[0].reasoning.efforts.map((e) => e.id), ['low', 'high']);
  const saved = await call({ op: 'model-save', slots: { diagram: { provider: 'p1', model: 'm-think', reasoningEffort: 'low' } } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.slots.diagram, { provider: 'p1', model: 'm-think', reasoningEffort: 'low' });
  assert.equal((await call({ op: 'model-read' })).body.missing.length, 0);
  assert.equal((await call({ op: 'model-save', slots: { diagram: { provider: 'p1', model: 'nope' } } })).status, 400);
  assert.equal((await call({ op: 'model-save', slots: {}, extra: 1 })).status, 400);
  assert.equal((await call({ op: 'model-read', extra: 1 })).status, 400);
  assert.equal((await call({ op: 'model-save' })).status, 400);
  const without = await handleSettingsRequest(installation, new Request('http://h/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'model-read' }) }));
  assert.equal(without.status, 400, 'without a model store the op does not exist');
  assert.equal((await call({ op: 'read' })).status, 200, 'sibling ops are unchanged');

  globalModel = null;
  const follow = await call({ op: 'model-save', slots: { diagram: { followGlobal: true } } });
  assert.equal(follow.status, 200, 'following is an explicit choice even without a default');
  assert.deepEqual(follow.body.slots, { diagram: { followGlobal: true } });
  assert.deepEqual(follow.body.missing, ['diagram']);
  assert.equal(follow.body.globalRoute, null);
  assert.equal(follow.body.globalUnavailable, true);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { format: 'architecture-map-models@1', diagram: { followGlobal: true } });

  globalModel = { provider: 'p1', model: 'm-think', reasoningEffort: 'high' };
  const reopened = (await call({ op: 'model-read' })).body;
  assert.deepEqual(reopened.slots, { diagram: { followGlobal: true } });
  assert.deepEqual(reopened.globalRoute, globalModel);
  assert.deepEqual(reopened.missing, []);
  assert.equal(reopened.globalUnavailable, false);
  globalModel = { provider: 'p1', model: 'removed' };
  const stale = (await call({ op: 'model-read' })).body;
  assert.deepEqual(stale.globalRoute, globalModel, 'the saved default can still be shown');
  assert.equal(stale.globalUnavailable, true, 'the catalog rejected the default');

  const custom = await call({ op: 'model-save', slots: { diagram: null } });
  assert.deepEqual(custom.body.slots, { diagram: null });
  globalModel = { provider: 'p1', model: 'm-plain' };
  assert.equal((await model.resolve()).code, 'no-route', 'switching off does not leave a copied default');
});

function fakeHost({ failResolve = false } = {}) {
  const calls = [];
  const agent = { model: { select: (selection) => calls.push(['agent.select', selection]) } };
  const sessionController = {
    async create(request) { calls.push(['create', request]); return { sessionId: 's-new' }; },
    async rename(request) { calls.push(['rename', request]); },
    async resolveAgent(id) { calls.push(['resolveAgent', id]); return failResolve ? { error: { message: 'gone' } } : { agent: { ...agent, followup: (m) => calls.push(['followup', m.content[0].text]), session: 'sess' } }; },
    selectModel() { calls.push(['selectModel']); },
  };
  const services = { sessionController, agents: { withoutInitiator: (fn) => fn() }, sessions: { flush: async () => true } };
  return { calls, get: (name) => services[name] };
}

test('the conversation is created, the saved route is applied to its agent only, then the request is sent', async () => {
  const host = fakeHost();
  const conversations = createSessionHost(host.get);
  const route = { provider: 'p1', model: 'm-think', reasoningEffort: 'high' };
  const { sessionId } = await conversations.create({ cwd: '/work/project', title: 'T', route });
  await conversations.deliver(sessionId, 'draw');
  assert.deepEqual(host.calls.map((c) => c[0]), ['create', 'resolveAgent', 'agent.select', 'rename', 'resolveAgent', 'followup']);
  assert.deepEqual(host.calls[2][1], route);
  assert.ok(!host.calls.some((c) => c[0] === 'selectModel'), 'the global default model is never changed');
  assert.deepEqual(host.calls.find((c) => c[0] === 'rename')[1], { sessionId: 's-new', title: '【架构图】T' }, 'the conversation title starts with the plugin tag');
  await conversations.create({ cwd: '/work/project', title: '【架构图】already', route });
  assert.deepEqual(host.calls.filter((c) => c[0] === 'rename').at(-1)[1].title, '【架构图】already', 'an existing tag is not repeated');
});

test('no route or an agent that cannot take it: nothing is sent and the global model stays untouched', async () => {
  const none = fakeHost();
  await assert.rejects(createSessionHost(none.get).create({ cwd: '/w', title: 'T' }), (error) => error instanceof HostSessionError && error.code === 'model/unset');
  assert.deepEqual(none.calls, [], 'no conversation is created without a route');
  await assert.rejects(createSessionHost(none.get).create({ cwd: '/w', title: 'T', route: { provider: 'bad/x', model: 'm' } }), (error) => error.code === 'model/unset');
  const broken = fakeHost({ failResolve: true });
  await assert.rejects(createSessionHost(broken.get).create({ cwd: '/w', title: 'T', route: { provider: 'p1', model: 'm-plain' } }), (error) => error.code === 'model/apply-failed' && /没有发送生成请求/.test(error.message));
  assert.ok(!broken.calls.some((c) => c[0] === 'followup' || c[0] === 'selectModel'));
});

async function aiRequest(t, savedRoute, getLlm = () => llm, getGlobalModel) {
  const dir = tmp(t);
  const model = createModelSettings({ file: join(dir, 'model-settings.json'), getLlm, getGlobalModel });
  if (savedRoute) model.store.write({ diagram: savedRoute });
  const events = [];
  const project = { key: 'a'.repeat(16), title: 'P', path: dir, source: 'workspace' };
  const deps = {
    services: () => ({ workspaceRegistry: { list: () => [{ path: dir, title: 'P', sessionIds: [] }] }, workingDirectory: { get: () => dir }, sessions: { get: () => ({}) } }),
    store: { readSettings: async () => ({ projects: {} }), readStatus: async () => null, readGraph: async () => null },
    scheduler: { isRunning: () => false }, views: { list: () => [] }, log: () => {}, model,
    ai: { list: async () => [], meta: async () => null, recordRequest: async () => events.push(['record']) },
    conversations: { async create(request) { events.push(['create', request.route]); return { sessionId: 'c1' }; }, async deliver() { events.push(['deliver']); } },
  };
  const post = (body) => handleRequest(deps, new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', ...body }) }));
  const listed = await (await post({ op: 'projects' })).json();
  const key = listed.projects[0].key;
  return { events, post, key, project };
}

test('ai-request without a usable model returns 409 pointing to the settings and starts nothing', async (t) => {
  for (const [saved, code] of [
    [null, 'model/no-route'],
    [{ provider: 'p1', model: 'removed' }, 'model/model-unavailable'],
    [{ provider: 'p1', model: 'm-think', reasoningEffort: 'turbo' }, 'model/effort-unsupported'],
  ]) {
    const { events, post, key } = await aiRequest(t, saved);
    const response = await post({ op: 'ai-request', key, type: 'erd' });
    const body = await response.json();
    assert.equal(response.status, 409, code);
    assert.equal(body.error.code, code);
    assert.match(body.error.message, /配置/);
    assert.deepEqual(events, [], 'no conversation, no request record, no message');
    const status = await (await post({ op: 'ai-model' })).json();
    assert.equal(status.model.ready, false);
    assert.equal(status.model.code, code.slice('model/'.length));
  }
  const noCatalog = await aiRequest(t, { provider: 'p1', model: 'm-plain' }, () => undefined);
  assert.equal((await noCatalog.post({ op: 'ai-request', key: noCatalog.key, type: 'erd' })).status, 409);
  assert.deepEqual(noCatalog.events, []);
});

test('ai-request follows the current Workbench default and never falls back when it becomes unusable', async (t) => {
  let globalModel = { provider: 'p1', model: 'm-think', reasoningEffort: 'low' };
  let getLlm = () => llm;
  const { events, post, key } = await aiRequest(t, { followGlobal: true }, () => getLlm(), () => {
    if (globalModel instanceof Error) throw globalModel;
    return globalModel;
  });
  assert.deepEqual((await (await post({ op: 'ai-model' })).json()).model, { ready: true, route: 'p1/m-think', level: 'low' });
  globalModel = { provider: 'p1', model: 'm-think', reasoningEffort: 'high' };
  assert.equal((await post({ op: 'ai-request', key, type: 'erd' })).status, 200);
  assert.deepEqual(events[0], ['create', globalModel], 'dispatch reads the new default, not the earlier readiness response');
  events.length = 0;
  for (const [value, code] of [
    [null, 'no-route'],
    [new Error('internal default service failure'), 'no-route'],
    [{ provider: 'bad/p1', model: 'm-think' }, 'no-route'],
    [{ provider: 'p1', model: 'removed' }, 'model-unavailable'],
    [{ provider: 'p1', model: 'm-think', reasoningEffort: 'turbo' }, 'effort-unsupported'],
    [{ provider: 'p1', model: 'm-think' }, 'no-catalog'],
  ]) {
    globalModel = value;
    if (code === 'no-catalog') getLlm = () => undefined;
    const status = (await (await post({ op: 'ai-model' })).json()).model;
    assert.equal(status.ready, false);
    assert.equal(status.code, code);
    const response = await post({ op: 'ai-request', key, type: 'erd' });
    assert.equal(response.status, 409);
    const { error } = await response.json();
    assert.equal(error.code, 'model/' + code);
    assert.match(error.message, /Workbench.*全局默认模型.*关闭跟随/);
    assert.deepEqual(events, [], 'no fallback conversation, record, or message');
  }
});

test('ai-request with a usable model passes exactly that route to the new conversation; deps without model block', async (t) => {
  const route = { provider: 'p1', model: 'm-think', reasoningEffort: 'high' };
  const { events, post, key } = await aiRequest(t, route);
  const status = await (await post({ op: 'ai-model' })).json();
  assert.deepEqual(status.model, { ready: true, route: 'p1/m-think', level: 'high' });
  const response = await post({ op: 'ai-request', key, type: 'erd' });
  assert.equal(response.status, 200);
  assert.deepEqual(events.map((e) => e[0]), ['create', 'record', 'deliver']);
  assert.deepEqual(events[0][1], route);
  const bare = {
    services: () => ({ workingDirectory: { get: () => '/x' } }), store: { readSettings: async () => ({ projects: {} }), readStatus: async () => null }, scheduler: { isRunning: () => false }, views: {}, log: () => {},
    ai: { list: async () => [] }, conversations: { create: async () => { throw new Error('must not run'); } },
  };
  const blocked = await handleRequest(bare, new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'ai-model', sessionId: 's' }) }));
  assert.equal((await blocked.json()).model.ready, false);
});
