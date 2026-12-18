// Isolated smoke for the installed web rc.3 build. No Git, profile, or network I/O.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { installNaming } from '../maintenance/worktree-naming.js';

const [packages] = process.argv.slice(2);
assert.ok(packages, 'pass the absolute path to the CLI node_modules/@deepseek-ai directory');
const load = name => import(pathToFileURL(resolve(packages, name)).href);
const { Context, Service } = await load('cordis/lib/index.js');
const { ForgePanelController } = await load('dsh-experimental-client-ui-forge/lib/index.js');
const root = new Context();
const home = root.isolate('worktrees');
await root.plugin({ apply(ctx) {
  for (const key of ForgePanelController.inject) ctx.provide(key, key === 'sessionProjections' ? { register: () => ({}) } : {});
} });
let nativeCalls = 0, modelCalls = 0;
class WorktreeService extends Service {
  constructor(ctx) { super(ctx, 'worktrees'); }
  create(_agent, request, _signal, phase) {
    nativeCalls++;
    phase('prepare'); phase('checkout');
    return { branch: request.name, path: '/inert/' + request.name };
  }
}
await home.plugin(WorktreeService);
await root.plugin({ apply(ctx) {
  ctx.provide('llm', { async prepareCall(config, _signal, configure) {
    modelCalls++;
    assert.equal(config.provider, 'fixture-provider');
    assert.equal(configure({}, { reasoning: { efforts: [{ id: 'low' }] } }).reasoningEffort, 'low');
    return { config, async *stream() {
      yield { type: 'text-delta', text: 'fix buttons' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    } };
  } });
} });
await home.plugin(ForgePanelController);
const panel = home.get('forgePanel');
assert.equal(panel.home.fiber.name, 'ForgePanelController');
let stop;
await root.plugin({ apply(ctx) {
  stop = installNaming(ctx, { settings: () => ({}), getVersion: () => '0.2.2-rc.3' });
} });
const agent = { session: { id: 'session-fixture' }, model: { current: () => ({ provider: 'fixture-provider', model: 'fixture-model' }) },
  inbox: { nextTurn: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Fix buttons' }] }] } };
const signal = new AbortController().signal;
const result = await panel.creations.create(agent, null, signal, true);
assert.match(result.branch, /^fix-buttons-[0-9a-f]{6}$/);
assert.equal(result.path, '/inert/' + result.branch);
assert.equal(nativeCalls, 1);
await stop();
const stock = await panel.creations.create(agent, null, signal, true);
assert.match(stock.branch, /^dsh-/);
assert.equal(nativeCalls, 2);
assert.equal(modelCalls, 1);
console.log('Installed web rc.3 Forge + Cordis: name delegation and rollback passed with inert checkout');
