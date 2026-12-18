// Schedule and plugin lifecycle: due runs, catch-up after DSH was closed, skipping while generating, failures that
// keep the previous graph, and timer cleanup through the plugin's ctx.effect disposal.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, realpath, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore, projectKey } from '../lib/store.js';
import { createScheduler, START_DELAY_MS, TICK_MS } from '../lib/scheduler.js';
import { runInWorker } from '../lib/runner.js';
import { apply } from '../index.js';
import { makeFixture } from './fixture.mjs';

const MIN = 60000;

async function tempDir() {
  return realpath(await mkdtemp(join(tmpdir(), 'archmap-sched-')));
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

/** A scheduler on a fake clock whose timers are stepped by hand. */
function harness(store, run) {
  const env = { clock: Date.parse('2026-11-18T08:00:00Z'), timers: [], cleared: [], runs: [] };
  env.scheduler = createScheduler({
    store,
    now: () => env.clock,
    run: async (project, options) => {
      env.runs.push({ key: project.key, at: env.clock });
      return run(project, options, env);
    },
    setTimer: (fn, ms) => {
      const handle = { fn, ms };
      env.timers.push(handle);
      return handle;
    },
    clearTimer: (h) => env.cleared.push(h),
  });
  /** Fire the next pending timer and wait for the runs it started. */
  env.step = async () => {
    const t = env.timers.shift();
    assert.ok(t, 'a timer is pending');
    await t.fn();
    await env.scheduler.idle();
    return t;
  };
  return env;
}

const ok = (_p, _o, env) => ({ generatedAt: new Date(env.clock).toISOString(), diagrams: [] });

test('due time: a scheduled project runs when lastAttemptAt + interval is reached, not before', async () => {
  const root = await tempDir();
  try {
    const store = createStore(root);
    const env = harness(store, ok);
    const p = { key: projectKey('/p'), path: '/p', title: 'p' };
    await store.setSchedule(p, { enabled: true, intervalMinutes: 15 });
    await store.writeStatus(p.key, { lastAttemptAt: env.clock - 5 * MIN });
    env.scheduler.start({ startDelayMs: 1, tickMs: MIN });
    await env.step();
    assert.equal(env.runs.length, 0, '5 of 15 minutes elapsed');
    env.clock += 9 * MIN + 59000;
    await env.step();
    assert.equal(env.runs.length, 0, 'one second before due');
    env.clock += 1000;
    await env.step();
    assert.equal(env.runs.length, 1, 'due exactly at lastAttemptAt + interval');
    const status = await store.readStatus(p.key);
    assert.equal(status.lastTrigger, 'schedule');
    assert.equal(status.lastAttemptAt, env.clock);
    assert.equal((await store.readGraph(p.key)).trigger, 'schedule');
    env.clock += 14 * MIN;
    await env.step();
    assert.equal(env.runs.length, 1, 'the next run counts from the last attempt');
    env.clock += MIN;
    await env.step();
    assert.equal(env.runs.length, 2);
    env.scheduler.stop();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('catch-up: a project overdue by many intervals while DSH was closed runs once after start', async () => {
  const root = await tempDir();
  try {
    const store = createStore(root);
    const env = harness(store, ok);
    const p = { key: projectKey('/p'), path: '/p', title: 'p' };
    const never = { key: projectKey('/never'), path: '/never', title: 'never' };
    await store.setSchedule(p, { enabled: true, intervalMinutes: 15 });
    await store.setSchedule(never, { enabled: true, intervalMinutes: 60 });
    await store.writeStatus(p.key, { lastAttemptAt: env.clock - 3 * 24 * 60 * MIN });
    env.scheduler.start();
    assert.equal(env.timers[0].ms, START_DELAY_MS, 'first check shortly after start');
    await env.step();
    assert.deepEqual(env.runs.map((r) => r.key).sort(), [p.key, never.key].sort(), 'overdue and never-run projects catch up');
    assert.equal(env.timers[0].ms, TICK_MS);
    for (let i = 0; i < 5; i += 1) {
      env.clock += MIN;
      await env.step();
    }
    assert.equal(env.runs.length, 2, 'no repeated catch-up for the missed intervals');
    env.scheduler.stop();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('skip: a due tick or a manual refresh while the project is generating starts nothing', async () => {
  const root = await tempDir();
  try {
    const store = createStore(root);
    const gate = deferred();
    const env = harness(store, async (p, o, e) => {
      await gate.promise;
      return ok(p, o, e);
    });
    const p = { key: projectKey('/p'), path: '/p', title: 'p' };
    await store.setSchedule(p, { enabled: true, intervalMinutes: 15 });
    assert.equal(env.scheduler.trigger(p, 'manual').status, 'started');
    while (env.runs.length === 0) await new Promise((r) => setTimeout(r, 5));
    env.scheduler.start({ startDelayMs: 1, tickMs: MIN });
    env.clock += 20 * MIN;
    const tick = env.timers.shift();
    await tick.fn();
    assert.equal(env.runs.length, 1, 'due tick skipped while generating');
    assert.deepEqual(env.scheduler.trigger(p, 'manual'), { status: 'skipped', reason: 'running' });
    assert.equal((await store.readStatus(p.key)).running, true);
    gate.resolve();
    await env.scheduler.idle();
    assert.equal(env.runs.length, 1, 'skipped triggers were not queued');
    assert.equal((await store.readStatus(p.key)).lastTrigger, 'manual');
    env.scheduler.stop();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('failure: a failed scheduled run keeps the previous graph, records the reason and waits a full interval', async () => {
  const root = await tempDir();
  try {
    const store = createStore(root);
    let fail = false;
    const env = harness(store, (p, o, e) => {
      if (fail) throw Object.assign(new Error('项目目录无法读取（没有读取权限）'), { code: 'capture/unreadable-root' });
      return { ...ok(p, o, e), diagrams: [{ id: 'tree', nodes: [{ id: 'd:', label: 'p' }] }] };
    });
    const p = { key: projectKey('/p'), path: '/p', title: 'p' };
    await store.setSchedule(p, { enabled: true, intervalMinutes: 30 });
    env.scheduler.start({ startDelayMs: 1, tickMs: MIN });
    await env.step();
    const good = await store.readGraph(p.key);
    assert.ok(good.generatedAt);
    fail = true;
    env.clock += 30 * MIN;
    await env.step();
    assert.equal(env.runs.length, 2);
    assert.deepEqual(await store.readGraph(p.key), good, 'previous graph untouched');
    const status = await store.readStatus(p.key);
    assert.equal(status.lastError.code, 'capture/unreadable-root');
    assert.equal(status.lastError.at, env.clock);
    assert.equal(status.generatedAt, good.generatedAt);
    assert.equal(status.running, false);
    env.clock += 29 * MIN;
    await env.step();
    assert.equal(env.runs.length, 2, 'no retry storm: the failed attempt counts');
    fail = false;
    env.clock += MIN;
    await env.step();
    const fresh = await store.readStatus(p.key);
    assert.equal(env.runs.length, 3);
    assert.equal(fresh.lastError, null, 'the next success clears the reason');
    assert.notEqual((await store.readGraph(p.key)).generatedAt, good.generatedAt);
    env.scheduler.stop();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('stop: clears the timer, aborts in-flight runs and restores their previous status', async () => {
  const root = await tempDir();
  try {
    const store = createStore(root);
    const env = harness(store, (_p, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(Object.assign(new Error('生成已中止'), { code: 'generate/aborted' })));
    }));
    const p = { key: projectKey('/p'), path: '/p', title: 'p' };
    const before = { lastAttemptAt: env.clock - 90 * MIN, lastSuccessAt: env.clock - 90 * MIN, generatedAt: '2026-11-18T06:30:00.000Z', lastError: null };
    await store.writeStatus(p.key, before);
    env.scheduler.start({ startDelayMs: 1, tickMs: MIN });
    const pending = env.timers[0];
    env.scheduler.trigger(p, 'manual');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal((await store.readStatus(p.key)).running, true);
    await env.scheduler.stop();
    assert.deepEqual(env.cleared, [pending], 'pending timer cleared');
    assert.equal(env.scheduler.isRunning(p.key), false);
    const status = await store.readStatus(p.key);
    assert.equal(status.running, false);
    assert.equal(status.lastAttemptAt, before.lastAttemptAt, 'an aborted run is not an attempt; it is caught up on next start');
    assert.equal(status.lastError, null);
    await pending.fn();
    assert.equal(env.runs.length, 1, 'a timer firing after stop does nothing');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('runInWorker: aborting terminates the worker with generate/aborted', async () => {
  const project = await makeFixture();
  try {
    const controller = new AbortController();
    const run = runInWorker({ path: project, title: 'demo' }, { signal: controller.signal });
    controller.abort();
    await assert.rejects(run, (e) => e.code === 'generate/aborted');
    await assert.rejects(runInWorker({ path: project, title: 'demo' }, { signal: controller.signal }), (e) => e.code === 'generate/aborted');
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

/** The smallest Cordis-like context: effect() collects disposers the way Cordis does; dispose() runs them in reverse. */
function fakeContext() {
  const disposers = [];
  const routes = [];
  const tools = [];
  const skills = [];
  const registry = (list) => ({ register: (item) => { list.push(item); return () => list.splice(list.indexOf(item), 1); } });
  const ctx = {
    effect(execute) {
      const d = execute();
      if (typeof d === 'function') disposers.push(d);
      return () => {};
    },
    inject(_names, callback) {
      callback({ ...ctx, connection: { fetch: registry(routes) }, tools: registry(tools), skills: registry(skills) });
    },
    get: () => undefined,
    logger: { warn: () => {} },
  };
  return {
    ctx,
    routes,
    tools,
    skills,
    async dispose() {
      for (const d of disposers.splice(0).reverse()) await d();
    },
  };
}

async function waitForSettledStatus(file) {
  for (let i = 0; i < 300; i += 1) {
    try {
      const status = JSON.parse(await readFile(file, 'utf8'));
      if (status.running === false) return status;
    } catch {
      // not written yet
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('status never settled');
}

test('plugin lifecycle: ctx.effect owns the schedule timer and the route; disposal leaves nothing running', async () => {
  const root = await tempDir();
  const project = await makeFixture();
  try {
    const canonical = await realpath(project);
    const key = projectKey(canonical);
    const settings = { version: 1, projects: { [key]: { path: canonical, title: 'demo', schedule: { enabled: true, intervalMinutes: 15 } } } };
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'settings.json'), JSON.stringify(settings));
    const statusFile = join(root, 'projects', key, 'status.json');

    // Disposed before the first check: the overdue project never starts.
    mock.timers.enable({ apis: ['setTimeout'] });
    const first = fakeContext();
    apply(first.ctx, { root });
    assert.deepEqual(first.routes.map(r => r.path).sort(), ['/api/architecture-map', '/api/architecture-map/settings'], 'business and owner settings routes registered');
    assert.deepEqual(first.tools.map((t) => t.name), ['architecture_diagram_types', 'architecture_diagram_save', 'architecture_diagram_delete']);
    assert.deepEqual(first.skills.map((t) => t.name), ['architecture-map']);
    await first.dispose();
    assert.equal(first.routes.length, 0, 'route removed on disposal');
    assert.equal(first.tools.length + first.skills.length, 0, 'tools and skill removed on disposal');
    mock.timers.tick(START_DELAY_MS + TICK_MS * 3);
    mock.timers.reset();
    await new Promise((r) => setTimeout(r, 300));
    await assert.rejects(readFile(statusFile), { code: 'ENOENT' }, 'nothing ran after disposal');

    // A live plugin catches up the overdue project at the first check.
    mock.timers.enable({ apis: ['setTimeout'] });
    const second = fakeContext();
    apply(second.ctx, { root });
    mock.timers.tick(START_DELAY_MS);
    mock.timers.reset();
    const status = await waitForSettledStatus(statusFile);
    assert.equal(status.lastTrigger, 'schedule');
    assert.equal(status.lastError, null);
    assert.equal(JSON.parse(await readFile(join(root, 'projects', key, 'graph.json'), 'utf8')).diagrams.length, 3);
    const rendered = await readdir(join(root, 'projects', key, 'views'));
    assert.equal(rendered.length, 1, 'first pages rendered for the stored generation');
    assert.deepEqual((await readdir(join(root, 'projects', key, 'views', rendered[0]))).sort(), ['architecture.json', 'class.json', 'tree.json']);
    await second.dispose();
  } finally {
    mock.timers.reset();
    await rm(root, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  }
});