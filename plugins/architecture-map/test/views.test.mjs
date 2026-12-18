// Rendered-page cache, fallback attempts and generation pre-rendering.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createViews, generationId, isViewId } from '../lib/views.js';
import { RenderError } from '../lib/render.js';
import { RuntimeError } from '../lib/archify-runtime.js';
import { generateAndRender } from '../index.js';
const temp = async () => realpath(await mkdtemp(join(tmpdir(), 'archmap-views-')));
const graphOf = (at) => ({
  generatedAt: at,
  project: { key: 'k', path: '/p', title: 'p' },
  diagrams: [
    { id: 'tree', nodes: [{ id: 'd:', label: 'p', kind: 'root' }, { id: 'f:a.js', label: 'a.js', kind: 'file', path: 'a.js', line: 1 }], edges: [{ id: 'e', source: 'd:', target: 'f:a.js', kind: 'contains', evidence: 'fact' }] },
    { id: 'architecture', nodes: [{ id: 'g:', kind: 'group', label: 'p' }, { id: 'm:a', kind: 'module', parent: 'g:', label: 'a', dir: 'a', path: 'a/i.js', line: 1, files: 1 }, { id: 'm:b', kind: 'module', parent: 'g:', label: 'b', dir: 'b', path: 'b/i.js', line: 1, files: 1 }], edges: [{ id: 'x', source: 'm:a', target: 'm:b', kind: 'import', evidence: 'fact', count: 2 }] },
    { id: 'class', nodes: [], edges: [] },
  ],
});

/** A fake render that rejects the first `rejectUntilLevel` attempts per kind, then stops with the accepted input. */
function fakeRender(rejectUntilLevel = 0) {
  const calls = [];
  return {
    calls,
    async render({ kind, input }) {
      calls.push({ kind, labels: (input.connections || []).filter((c) => c.label).length });
      if (calls.filter((c) => c.kind === kind).length <= rejectUntilLevel) throw new RenderError('render/rejected', 'layout rejected');
      throw Object.assign(new Error('stop'), { code: 'test/rendered', input });
    },
  };
}

test('view ids are bounded', () => {
  for (const ok of ['tree', 'class', 'architecture-12']) assert.equal(isViewId(ok), true);
  for (const bad of ['tree-0', '../x', 'class-99999', 'other', '', null]) assert.equal(isViewId(bad), false);
});

test('a rejected layout is retried without labels; other failures propagate and are not cached', async () => {
  const root = await temp();
  try {
    const fake = fakeRender(1);
    const views = createViews({ root, runtime: { get: async () => '/rt' }, render: fake.render });
    await assert.rejects(views.get('k', graphOf('t1'), 'architecture'), (e) => e.code === 'test/rendered' && !e.input.connections[0].label);
    assert.deepEqual(fake.calls.map((c) => c.labels), [1, 0]);
    await assert.rejects(views.get('k', graphOf('t1'), 'architecture'), (e) => e.code === 'test/rendered');
    assert.equal(fake.calls.length, 3, 'nothing cached after a failure: the page is rendered again');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('every attempt rejected: the page records the reason; a cached page is served without rendering again', async () => {
  const root = await temp();
  try {
    let n = 0;
    const views = createViews({ root, runtime: { get: async () => '/rt' }, render: async () => { n += 1; throw new RenderError('render/rejected', 'no layout'); } });
    const record = await views.get('k', graphOf('t1'), 'architecture');
    assert.equal(record.error.code, 'render/rejected');
    const tries = n;
    assert.ok(tries >= 2);
    assert.deepEqual(await views.get('k', graphOf('t1'), 'architecture'), record);
    assert.equal(n, tries);
    assert.equal(await views.get('k', graphOf('t1'), 'class-3'), null);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(await readdir(join(root, 'projects', 'k', 'views')), [generationId(graphOf('t1'))]);
    await views.get('k', graphOf('t2'), 'architecture');
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(await readdir(join(root, 'projects', 'k', 'views')), [generationId(graphOf('t2'))], 'older generations are pruned');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a runtime that fails verification fails the generation (the previous graph is kept by the scheduler)', async () => {
  const root = await temp();
  try {
    const views = createViews({ root, runtime: { get: async () => { throw new RuntimeError('Archify 运行时摘要不符，拒绝使用'); } } });
    const run = generateAndRender(views, null, async () => graphOf('t3'));
    await assert.rejects(run({ key: 'k', path: '/p', title: 'p' }), (e) => e.code === 'render/runtime');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

