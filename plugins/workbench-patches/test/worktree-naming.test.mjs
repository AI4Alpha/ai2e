import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { createWithWorktreeName, resolveNamingSettings, firstUserText, generateWorktreeName, installNaming, slugFromOutput } from '../maintenance/worktree-naming.js';
import { readNamingSettings, worktreeSettingsRoute } from '../maintenance/worktree-settings.js';

const current = { provider: 'session-provider', model: 'session-model', reasoningEffort: 'high' };
const user = text => ({ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] });
const choice = { provider: 'other-provider', model: 'other-model', level: 'high' };
const modelInfo = { reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] } };
function fakeLlm({ output = 'Fix buttons', kind = 'stop', events = [] } = {}) {
  return { async prepareCall(config, signal, configure) {
    const { provider, model, ...controls } = config;
    const prepared = { provider, model, ...configure(controls, modelInfo) };
    events.push(prepared);
    return { config: prepared, async *stream(options) {
      events.push(options);
      assert.equal(signal, options.signal);
      yield { type: 'reasoning-delta', text: 'not the name' };
      yield { type: 'text-delta', text: output };
      yield { type: 'finish', reason: { kind } };
    } };
  } };
}

test('routes through the configured model or current session at the lowest supported level', async () => {
  const events = [];
  const llm = fakeLlm({ events });
  for (const [settings, provider, model, level] of [[{}, current.provider, current.model, 'low'], [choice, choice.provider, choice.model, 'high']]) {
    const name = await generateWorktreeName({ llm, settings, current, text: '修复按钮' });
    assert.match(name, /^fix-buttons-[a-f0-9]{6}$/);
    assert.ok(name.length <= 20);
    const [call, stream] = events.splice(0);
    assert.deepEqual(call, { provider, model, maxTokens: 96, reasoningEffort: level });
    assert.match(stream.messages[0].content[0].text, /修复按钮/);
    assert.equal(stream.tools, undefined);
  }
  assert.equal(await generateWorktreeName({ llm, settings: { ...choice, level: 'stale' }, current, text: 'task' }), undefined);
  assert.deepEqual(events, [], 'stale settings must not stream or retry another route');
});

test('rejects non-user input, malformed model output, failure and truncation', async () => {
  assert.equal(firstUserText({ ...user('not first'), source: { kind: 'working-directory' } }), undefined);
  assert.equal(firstUserText(user('x'.repeat(3000))).length, 2000);
  assert.equal(firstUserText(user('  ')), '');
  for (const slug of ['../escape', 'HEAD', 'branch.lock', 'two\nlines', '中文', 'a'.repeat(14), '"fix"']) assert.equal(slugFromOutput(slug, 'abcdef'), undefined);
  assert.equal(slugFromOutput('Short name', 'abcdef'), 'short-name-abcdef');
  for (const kind of ['error', 'aborted', 'max-tokens']) {
    assert.equal(await generateWorktreeName({ llm: fakeLlm({ kind }), settings: {}, current, text: 'task' }), undefined);
  }
});

test('timeout, rejected credentials and cancellation delegate exactly once with untouched native inputs', async () => {
  const waitForever = new Promise(() => {});
  for (const scenario of ['prepare-hangs', 'stream-hangs', 'auth-error', 'cancel']) {
    const caller = new AbortController();
    let attempted = 0, observedSignal, native = 0;
    const request = Object.freeze({ name: 'native-random', from: 'base' });
    const agent = { model: { current: () => current } };
    const phase = () => {};
    const llm = { async prepareCall(config, signal) {
      attempted++; observedSignal = signal;
      if (scenario === 'auth-error') throw Error('MISSING_CREDENTIAL');
      if (scenario === 'prepare-hangs') return waitForever;
      if (scenario === 'cancel') caller.abort();
      return { config, async *stream() { await waitForever; } };
    } };
    const result = await createWithWorktreeName({ llm: () => llm, settings: () => choice, firstText: () => 'task', timeoutMs: 10,
      create: (...args) => { native++; assert.deepEqual(args, [agent, request, caller.signal, phase]); assert.equal(args[1], request); return request.name; },
    }, agent, request, caller.signal, phase);
    assert.equal(result, 'native-random');
    assert.equal(attempted, 1); assert.equal(native, 1); assert.equal(observedSignal.aborted, true);
  }
});

test('does not retry native failures and leaves all other lifecycle arguments untouched', async () => {
  let count = 0;
  const request = Object.freeze({ name: 'native', from: 'base' });
  const agent = { model: { current: () => current } };
  const signal = new AbortController().signal, phases = [];
  const phase = value => phases.push(value);
  const failure = Error('native collision');
  await assert.rejects(createWithWorktreeName({ llm: () => fakeLlm(), settings: () => ({}), firstText: () => 'first',
    create: (actualAgent, actualRequest, actualSignal, actualPhase) => {
      count++;
      assert.equal(actualAgent, agent); assert.equal(actualSignal, signal); assert.equal(actualPhase, phase);
      assert.equal(actualRequest.from, 'base'); assert.match(actualRequest.name, /^fix-buttons-/);
      actualPhase('prepare'); throw failure;
    },
  }, agent, request, signal, phase), error => error === failure);
  assert.equal(request.name, 'native'); assert.equal(count, 1); assert.deepEqual(phases, ['prepare']);
});

test('decorator selects only reviewed Forge, handles claimed messages and is removable', async () => {
  const events = [];
  let get, preStep, version = '0.2.2-rc.3', removedAccessor = 0, removedListener = 0;
  const ctx = { get: () => fakeLlm({ events }), on(name, cb, options) {
    assert.equal(name, 'agent/pre-step'); assert.equal(options.prepend, true);
    preStep = cb; return () => { removedListener++; };
  }, reflect: { accessor(name, descriptor) {
    assert.equal(name, 'worktrees.create'); get = descriptor.get; return () => { removedAccessor++; };
  } } };
  const dispose = installNaming(ctx, { settings: () => ({}), getVersion: () => version });
  class Worktrees { create(_agent, { name }) { return { branch: name, path: '/repo/.agents/worktrees/' + name }; } }
  const receiver = new Worktrees();
  const forge = { fiber: { name: 'ForgePanelController' } };
  const agent = { session: {}, model: { current: () => current }, inbox: { nextTurn: [] } };
  const request = { name: 'native' };
  assert.equal(get.call({ fiber: { name: 'tool-worktree' } }, receiver)(agent, request).branch, 'native');
  const result = await preStep({ agent, step: 1, messages: [user('first'), user('later')] }, () => get.call(forge, receiver)(agent, request));
  assert.match(result.branch, /^fix-buttons-/);
  assert.ok(result.path.endsWith('/' + result.branch));
  assert.match(events[1].messages[0].content[0].text, /"first"$/);
  assert.equal((await get.call(forge, receiver)(agent, request)).branch, 'native');
  version = 'future';
  assert.equal(get.call(forge, receiver)(agent, request).branch, 'native');
  const pending = get.call(forge, receiver);
  await dispose();
  assert.equal(pending(agent, request).branch, 'native');
  assert.deepEqual([removedAccessor, removedListener], [1, 1]);
});

test('settings use exact owner transport, whitelist data, and persist only nonsecret IDs', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-worktree-naming-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'separate', 'settings.json');
  const provider = { id: choice.provider, name: 'Other', credentials: 'not-serialized' };
  const model = { id: choice.model, name: 'Text', inputModalities: ['text'] };
  let enabled = true;
  const route = worktreeSettingsRoute({ available: () => enabled, file, getLlm: () => ({
    listProviders: () => [provider], listModels: async () => [model, { id: 'image', inputModalities: ['image'] }],
    resolveModelInfo: async () => modelInfo,
  }) });
  assert.deepEqual(Object.keys(route).sort(), ['fetch', 'methods', 'path', 'requestBody']);
  const url = 'https://dsh.invalid' + route.path;
  const get = qs => route.fetch(new Request(url + (qs ?? '')));
  const post = data => route.fetch(new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }));
  assert.deepEqual(await (await get()).json(), { providers: [{ id: provider.id, name: provider.name }], settings: { provider: '', model: '', level: '', followGlobal: false }, catalog: 'ready', runtime: 'ready', globalModel: null });
  assert.deepEqual(await (await get('?provider=' + choice.provider)).json(), { models: [{ id: model.id, name: model.name }] });
  assert.deepEqual(await (await get('?provider=' + choice.provider + '&model=' + choice.model)).json(), { levels: modelInfo.reasoning.efforts });
  assert.equal((await post({ ...choice, token: 'unallowed' })).status, 400);
  assert.equal((await post({ ...choice, model: 'image' })).status, 400);
  assert.equal((await post({ ...choice, level: 'invalid' })).status, 400);
  assert.equal((await post({ provider: choice.provider })).status, 400);
  assert.equal((await post(choice)).status, 200);
  assert.deepEqual(readNamingSettings(file), { ...choice, followGlobal: false });
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(join(dir, 'separate')).mode & 0o777, 0o700);
  enabled = false;
  assert.equal((await post({})).status, 503);
  assert.deepEqual(readNamingSettings(file), { ...choice, followGlobal: false });
  enabled = true;
  assert.equal((await post({})).status, 200);
  assert.deepEqual(readNamingSettings(file), { provider: '', model: '', level: '', followGlobal: false });
});

test('Forge and model catalog outages still allow reading and resetting settings', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-worktree-status-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'settings.json');
  let runtime = 'ready';
  let catalog = { listProviders: () => [{ id: choice.provider }], listModels: async () => [{ id: choice.model }], resolveModelInfo: async () => modelInfo };
  const route = worktreeSettingsRoute({ available: () => true, runtime: () => runtime, file, getLlm: () => catalog });
  const url = 'https://dsh.invalid' + route.path;
  const get = query => route.fetch(new Request(url + (query || '')));
  const post = value => route.fetch(new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) }));
  runtime = 'forge-unavailable';
  assert.equal((await post(choice)).status, 200);
  catalog.resolveModelInfo = async () => { throw Error('private upstream detail'); };
  assert.deepEqual(await (await get('?provider='+choice.provider+'&model='+choice.model)).json(), { error: 'levels-failed' });
  catalog.listModels = async () => { throw Error('private upstream detail'); };
  assert.deepEqual(await (await get('?provider='+choice.provider)).json(), { error: 'models-failed' });
  catalog.listProviders = () => { throw Error('private upstream detail'); };
  assert.equal((await (await get()).json()).catalog, 'providers-failed');
  catalog = undefined;
  assert.deepEqual(await (await get()).json(), { settings: { ...choice, followGlobal: false }, providers: [], catalog:'llm-unavailable', runtime, globalModel: null });
  assert.deepEqual(await (await post(choice)).json(), { error: 'llm-unavailable' });
  assert.equal((await post({})).status, 200);
  assert.equal(readNamingSettings(file).provider, '');
});

test('follow-global settings: stored without a route, resolved from the Workbench default at use, never substituted when unset', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-worktree-follow-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'settings.json');
  let defaults = { provider: choice.provider, model: choice.model, reasoningEffort: 'low' };
  const route = worktreeSettingsRoute({ available: () => true, file, getGlobalModel: () => defaults, getLlm: () => ({ listProviders: () => [], listModels: async () => [] }) });
  const url = 'https://dsh.invalid' + route.path;
  const post = data => route.fetch(new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }));
  // an explicit route alongside followGlobal, or a non-boolean flag, is rejected
  assert.equal((await post({ provider: choice.provider, model: choice.model, level: '', followGlobal: true })).status, 400);
  assert.equal((await post({ provider: '', model: '', level: '', followGlobal: 'yes' })).status, 400);
  // saving follow-global needs no catalog (the provider list is empty here)
  const saved = await (await post({ provider: '', model: '', level: '', followGlobal: true })).json();
  assert.deepEqual(saved.settings, { provider: '', model: '', level: '', followGlobal: true });
  assert.deepEqual(saved.globalModel, { provider: choice.provider, model: choice.model, level: 'low' });
  assert.deepEqual(readNamingSettings(file), { provider: '', model: '', level: '', followGlobal: true });
  assert.doesNotMatch(JSON.stringify(readNamingSettings(file)), /credentials|token/i);
  assert.deepEqual((await (await route.fetch(new Request(url))).json()).globalModel, { provider: choice.provider, model: choice.model, level: 'low' });
  // an old settings file without the flag still means "not following"
  assert.equal(readNamingSettings(join(dir, 'missing.json')).followGlobal, false);
  // resolution: current default wins over the conversation; unset default is unresolved, not substituted
  assert.deepEqual(resolveNamingSettings({ provider: '', model: '', level: '', followGlobal: true }, () => defaults), { provider: choice.provider, model: choice.model, level: 'low', followGlobal: true });
  assert.equal(resolveNamingSettings({ provider: '', model: '', level: '', followGlobal: true }, () => null).unresolved, true);
  assert.equal(resolveNamingSettings({ provider: '', model: '', level: '', followGlobal: true }, () => { throw new Error('x'); }).unresolved, true);
  const explicit = { provider: 'p', model: 'm', level: '', followGlobal: false };
  assert.equal(resolveNamingSettings(explicit, () => defaults), explicit);
});

test('createWithWorktreeName: follow-global names with the default model, ignores the conversation, and falls back to native when unset', async () => {
  const seen = [];
  const llm = () => ({ prepareCall: async route => { seen.push(route); throw new Error('stop'); } });
  const run = async (globalModel, settings) => { seen.length = 0; let called = 0; const create = async (...args) => { called += 1; return args[1]; };
    const out = await createWithWorktreeName({ create, llm, settings: () => settings, globalModel, lifetime: new AbortController().signal, firstText: () => 'task' }, { model: { current: () => ({ provider: 'conv', model: 'conv-model' }) } }, { name: 'native-name' }, undefined);
    return { out, called }; };
  const follow = { provider: '', model: '', level: '', followGlobal: true };
  const withDefault = await run(() => ({ provider: choice.provider, model: choice.model }), follow);
  assert.equal(withDefault.called, 1); assert.equal(withDefault.out.name, 'native-name');
  assert.ok(seen.every(route => !route || (route.provider !== 'conv')), 'never the conversation model');
  const unset = await run(() => null, follow);
  assert.equal(unset.called, 1); assert.equal(seen.length, 0, 'no model call at all when the default is unset');
});
