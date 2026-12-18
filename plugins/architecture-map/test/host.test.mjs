import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore, projectKey } from '../lib/store.js';
import { createScheduler } from '../lib/scheduler.js';
import { handleRequest, Config, generateAndRender } from '../index.js';
import { createViews } from '../lib/views.js';
import { createRuntime } from '../lib/archify-runtime.js';
import { runInWorker } from '../lib/runner.js';
import { makeFixture } from './fixture.mjs';

async function tempDir() {
  return realpath(await mkdtemp(join(tmpdir(), 'archmap-store-')));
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

test('a trigger while the project is generating is skipped, not queued', async () => {
  const root = await tempDir();
  try {
    const store = createStore(root);
    const gate = deferred();
    let runs = 0;
    const scheduler = createScheduler({ store, run: async () => { runs += 1; await gate.promise; return { generatedAt: '2026-01-01T00:00:00.000Z', diagrams: [] }; } });
    const project = { key: projectKey('/p'), path: '/p', title: 'p' };
    assert.equal(scheduler.trigger(project).status, 'started');
    assert.equal(scheduler.isRunning(project.key), true);
    assert.deepEqual(scheduler.trigger(project), { status: 'skipped', reason: 'running' });
    gate.resolve();
    await scheduler.idle();
    assert.equal(runs, 1);
    assert.equal(scheduler.isRunning(project.key), false);
    assert.equal((await store.readGraph(project.key)).generatedAt, '2026-01-01T00:00:00.000Z');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a failed run keeps the previous graph and records the reason', async () => {
  const root = await tempDir();
  try {
    const store = createStore(root);
    let fail = false;
    const scheduler = createScheduler({ store, run: async () => {
      if (fail) throw Object.assign(new Error('项目目录不存在或无法访问'), { code: 'capture/missing-root' });
      return { generatedAt: '2026-01-01T00:00:00.000Z', diagrams: [{ id: 'tree' }] };
    } });
    const project = { key: projectKey('/p'), path: '/p', title: 'p' };
    await scheduler.trigger(project).promise;
    fail = true;
    const outcome = await scheduler.trigger(project).promise;
    assert.equal(outcome.ok, false);
    const graph = await store.readGraph(project.key);
    assert.equal(graph.generatedAt, '2026-01-01T00:00:00.000Z');
    const status = await store.readStatus(project.key);
    assert.equal(status.lastError.code, 'capture/missing-root');
    assert.equal(status.generatedAt, '2026-01-01T00:00:00.000Z');
    assert.equal(status.running, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('schedule: overdue projects run once at start, then on interval; disabled projects never run', async () => {
  const root = await tempDir();
  try {
    const store = createStore(root);
    let clock = Date.parse('2026-11-18T08:00:00Z');
    const timers = [];
    const started = [];
    const scheduler = createScheduler({
      store, now: () => clock,
      run: async (p) => { started.push(p.key); return { generatedAt: new Date(clock).toISOString(), diagrams: [] }; },
      setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
      clearTimer: () => {},
    });
    const a = { key: projectKey('/a'), path: '/a', title: 'a' };
    const b = { key: projectKey('/b'), path: '/b', title: 'b' };
    await store.setSchedule(a, { enabled: true, intervalMinutes: 30 });
    await store.setSchedule(b, { enabled: false, intervalMinutes: 15 });
    // a was last attempted 2 hours ago, while DSH was closed.
    await store.writeStatus(a.key, { lastAttemptAt: clock - 2 * 3600000 });
    scheduler.start({ startDelayMs: 5, tickMs: 1000 });
    assert.equal(timers[0].ms, 5);
    await timers.shift().fn();
    await scheduler.idle();
    assert.deepEqual(started, [a.key], 'overdue project runs exactly once on start');
    clock += 10 * 60000;
    await timers.shift().fn();
    await scheduler.idle();
    assert.equal(started.length, 1, 'not due yet');
    clock += 21 * 60000;
    await timers.shift().fn();
    await scheduler.idle();
    assert.deepEqual(started, [a.key, a.key]);
    scheduler.stop();
    assert.equal(scheduler.isDue({ enabled: true, intervalMinutes: 15 }, null, clock), true);
    assert.equal(scheduler.isDue({ enabled: false, intervalMinutes: 15 }, null, clock), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('config validation', () => {
  const v = (x) => Config['~standard'].validate(x);
  assert.deepEqual(v(undefined).value, { root: '~/.dsh/architecture-map', python: null });
  assert.ok(v({ root: 'relative' }).issues);
  assert.ok(v({ python: 'python3' }).issues);
});

function post(body) {
  return new Request('http://localhost/api/architecture-map', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

test('route: projects come from workspaces and the session directory; other keys are refused', async () => {
  const root = await tempDir();
  const project = await makeFixture();
  const other = await tempDir();
  try {
    const canonical = await realpath(project);
    const store = createStore(join(root, 'data'));
    await mkdir(join(root, 'data'), { recursive: true });
    const services = {
      sessions: { get: (id) => (id === 's1' ? { id } : undefined) },
      workingDirectory: { get: () => canonical },
      workspaceRegistry: { list: () => [{ path: other, title: 'Other', sessionIds: [] }, { path: canonical, title: 'Demo', sessionIds: ['s1'] }] },
    };
    const views = createViews({ root: join(root, 'data'), runtime: createRuntime({ root: join(root, 'data') }) });
    const scheduler = createScheduler({ store, run: generateAndRender(views, null) });
    const deps = { services: () => services, store, scheduler, views, log: () => {} };
    const list = await (await handleRequest(deps, post({ op: 'projects', sessionId: 's1' }))).json();
    assert.equal(list.ok, true);
    assert.equal(list.currentKey, projectKey(canonical));
    assert.equal(list.projects[0].key, projectKey(canonical));
    assert.equal(list.projects[0].title, 'Demo');
    assert.equal(list.projects.length, 2);
    const unknown = await handleRequest(deps, post({ op: 'refresh', sessionId: 's1', key: projectKey('/etc') }));
    assert.equal(unknown.status, 404);
    const bad = await handleRequest(deps, post({ op: 'graph', sessionId: 's1', key: '../x' }));
    assert.equal(bad.status, 400);
    const first = await (await handleRequest(deps, post({ op: 'refresh', sessionId: 's1', key: list.currentKey }))).json();
    assert.equal(first.admission, 'started');
    assert.equal(first.status.running, true);
    const second = await (await handleRequest(deps, post({ op: 'refresh', sessionId: 's1', key: list.currentKey }))).json();
    assert.equal(second.admission, 'skipped');
    await scheduler.idle();
    const graph = await (await handleRequest(deps, post({ op: 'graph', sessionId: 's1', key: list.currentKey }))).json();
    assert.equal(graph.graph.project.title, 'Demo');
    assert.equal(graph.graph.diagrams.length, 3);
    assert.ok(graph.status.generatedAt);
    assert.deepEqual([...new Set(graph.views.map((v) => v.kind))], ['tree', 'architecture', 'class']);
    const page = await (await handleRequest(deps, post({ op: 'view', sessionId: 's1', key: list.currentKey, viewId: 'class' }))).json();
    assert.equal(page.ok, true);
    assert.equal(page.view.id, 'class');
    assert.match(page.view.html, /Content-Security-Policy/);
    assert.match(page.view.html, /connect-src 'none'/);
    assert.match(page.view.html, /archify-ready/);
    const classPage = graph.views.find((v) => v.id === 'class');
    const circle = Object.entries(classPage.nodes).find(([, t]) => t.node && t.node.endsWith('#Circle'));
    assert.ok(circle, 'Circle is on the class page');
    assert.equal(circle[1].path, 'src/index.ts');
    assert.equal(circle[1].line, 4);
    assert.match(page.view.html, new RegExp('data-node-id="' + circle[0] + '"'));
    assert.equal((await handleRequest(deps, post({ op: 'view', sessionId: 's1', key: list.currentKey, viewId: '../x' }))).status, 400);
    assert.equal((await handleRequest(deps, post({ op: 'view', sessionId: 's1', key: list.currentKey, viewId: 'class-9' }))).status, 404);
    const sched = await (await handleRequest(deps, post({ op: 'schedule', sessionId: 's1', key: list.currentKey, enabled: true, intervalMinutes: 30 }))).json();
    assert.deepEqual(sched.status.schedule, { enabled: true, intervalMinutes: 30 });
    const badInterval = await handleRequest(deps, post({ op: 'schedule', sessionId: 's1', key: list.currentKey, enabled: true, intervalMinutes: 7 }));
    assert.equal(badInterval.status, 400);
    // A remembered (scheduled) project stays visible from another session.
    const fromElsewhere = await (await handleRequest({ ...deps, services: () => ({}) }, post({ op: 'projects', sessionId: 'nope' }))).json();
    assert.deepEqual(fromElsewhere.projects.map((p) => p.key), [list.currentKey]);
    assert.equal(fromElsewhere.currentKey, null);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
    await rm(other, { recursive: true, force: true });
  }
});

test('projects never mix: each key reads only its own graph and status', async () => {
  const root = await tempDir();
  const a = await tempDir();
  const b = await tempDir();
  try {
    await mkdir(join(a, 'alpha'), { recursive: true });
    await writeFile(join(a, 'alpha', 'only-a.ts'), 'export class OnlyA {}\n');
    await mkdir(join(b, 'beta'), { recursive: true });
    await writeFile(join(b, 'beta', 'only-b.py'), 'class OnlyB:\n    pass\n');
    const store = createStore(join(root, 'data'));
    const services = {
      sessions: { get: (id) => (id === 's1' ? { id } : undefined) },
      workingDirectory: { get: () => a },
      workspaceRegistry: { list: () => [{ path: a, title: 'A', sessionIds: ['s1'] }, { path: b, title: 'B', sessionIds: [] }] },
    };
    const scheduler = createScheduler({ store, run: (p) => runInWorker({ path: p.path, title: p.title }) });
    const deps = { services: () => services, store, scheduler, views: { list: () => [], get: async () => null }, log: () => {} };
    const ka = projectKey(a);
    const kb = projectKey(b);
    assert.notEqual(ka, kb);
    for (const key of [ka, kb]) assert.equal((await (await handleRequest(deps, post({ op: 'refresh', sessionId: 's1', key }))).json()).admission, 'started');
    await scheduler.idle();
    const ga = (await (await handleRequest(deps, post({ op: 'graph', sessionId: 's1', key: ka }))).json()).graph;
    const gb = (await (await handleRequest(deps, post({ op: 'graph', sessionId: 's1', key: kb }))).json()).graph;
    assert.equal(ga.project.key, ka);
    assert.equal(gb.project.key, kb);
    const paths = (g) => g.diagrams.flatMap((d) => d.nodes.map((n) => n.path).filter(Boolean));
    assert.ok(paths(ga).includes('alpha/only-a.ts'));
    assert.ok(!paths(ga).some((p) => p.startsWith('beta')), 'no B files in A');
    assert.ok(paths(gb).includes('beta/only-b.py'));
    assert.ok(!paths(gb).some((p) => p.startsWith('alpha')), 'no A files in B');
    // A failure in B does not touch A.
    await chmod(b, 0o000);
    try {
      await (await handleRequest(deps, post({ op: 'refresh', sessionId: 's1', key: kb }))).json();
      await scheduler.idle();
    } finally {
      await chmod(b, 0o755);
    }
    const sb = (await (await handleRequest(deps, post({ op: 'status', sessionId: 's1', key: kb }))).json()).status;
    const sa = (await (await handleRequest(deps, post({ op: 'status', sessionId: 's1', key: ka }))).json()).status;
    assert.equal(sb.lastError.code, 'capture/unreadable-root');
    assert.equal(sa.lastError, null);
    assert.deepEqual((await (await handleRequest(deps, post({ op: 'graph', sessionId: 's1', key: kb }))).json()).graph, gb, 'B keeps its previous graph');
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(a, { recursive: true, force: true });
    await rm(b, { recursive: true, force: true });
  }
});