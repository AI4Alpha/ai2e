// Archify input assembly from stored diagrams (pure).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { generate } from '../lib/generate.js';
import { archifyViews, architecturePages, classPages, classRelationships, relaxView, RELAX_LEVELS, shorten, treePages, TREE_PAGE } from '../lib/archify-input.js';
import { makeFixture } from './fixture.mjs';

const ID = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
let graph;
async function fixtureGraph() {
  if (graph) return graph;
  const root = await makeFixture();
  try {
    graph = await generate({ path: root, title: 'demo' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  return graph;
}

test('every view uses schema_version 1, its diagram type, a locale and Archify-valid ids', async () => {
  const views = archifyViews(await fixtureGraph(), 'demo');
  assert.deepEqual(views.map((v) => v.id), ['tree', 'architecture', 'class']);
  for (const v of views) {
    assert.equal(v.input.schema_version, 1);
    assert.equal(v.input.diagram_type, v.kind);
    assert.equal(v.input.meta.locale, 'zh-CN');
    assert.ok(v.input.meta.title.startsWith('demo'));
    const items = v.input.nodes || v.input.components || v.input.types;
    for (const item of items) {
      assert.match(item.id, ID);
      assert.ok(v.nodes[item.id], 'every Archify id maps back');
    }
  }
});

test('class view: members as attributes / methods, UML kinds, inferred relations labelled', async () => {
  const view = archifyViews(await fixtureGraph(), 'demo').find((v) => v.kind === 'class');
  const byLabel = Object.fromEntries(view.input.types.map((t) => [t.label, t]));
  assert.equal(byLabel.Circle.kind, 'class');
  assert.deepEqual(byLabel.Circle.attributes, [{ name: 'radius' }]);
  assert.deepEqual(byLabel.Circle.methods, [{ name: 'area' }]);
  assert.equal(byLabel.Circle.sublabel, 'src/index.ts:4');
  assert.equal(byLabel.Shape.kind, 'interface');
  assert.equal(byLabel.Base.kind, 'abstract');
  const rel = (from, to) => view.input.relationships.find((r) => r.from === Object.keys(view.nodes).find((k) => view.nodes[k].node.endsWith('#' + from)) && r.to === Object.keys(view.nodes).find((k) => view.nodes[k].node.endsWith('#' + to)));
  assert.equal(rel('Circle', 'Shape').kind, 'realization');
  assert.equal(rel('Circle', 'Base').kind, 'inheritance');
  assert.equal(rel('Circle', 'Base').label, undefined, 'a fact carries no label');
  assert.equal(rel('Admin', 'User').kind, 'inheritance');
  const square = rel('Square', 'Base');
  assert.ok(square, 'Square extends Base (inferred by name through require)');
  const stored = (await fixtureGraph()).diagrams.find((d) => d.id === 'class').edges.find((e) => e.id === view.edges[square.id][0]);
  assert.equal(square.label, stored.evidence === 'inferred' ? '推断' : undefined);
  const circleId = Object.keys(view.nodes).find((k) => view.nodes[k].node.endsWith('#Circle'));
  assert.deepEqual({ path: view.nodes[circleId].path, line: view.nodes[circleId].line }, { path: 'src/index.ts', line: 4 });
});

test('class relationships follow Archify notation rules and never form an inheritance cycle', () => {
  const diagram = {
    nodes: [{ id: 'a', kind: 'class' }, { id: 'b', kind: 'class' }, { id: 'i', kind: 'interface' }, { id: 'j', kind: 'interface' }, { id: 'e', kind: 'enum' }],
    edges: [
      { id: '1', source: 'a', target: 'b', kind: 'extends', evidence: 'fact' },
      { id: '2', source: 'b', target: 'a', kind: 'extends', evidence: 'inferred' },
      { id: '3', source: 'a', target: 'i', kind: 'implements', evidence: 'fact' },
      { id: '4', source: 'j', target: 'i', kind: 'extends', evidence: 'fact' },
      { id: '5', source: 'i', target: 'a', kind: 'extends', evidence: 'inferred' },
      { id: '6', source: 'e', target: 'i', kind: 'implements', evidence: 'fact' },
    ],
  };
  const rels = classRelationships(diagram).map((r) => [r.edge.id, r.kind, r.label]);
  assert.deepEqual(rels, [['1', 'inheritance', ''], ['3', 'realization', ''], ['4', 'inheritance', ''], ['5', 'dependency', 'extends · 推断'], ['6', 'realization', '']]);
});

const SYNTH = {
  id: 'architecture',
  nodes: [
    { id: 'g:a', kind: 'group', label: 'a' },
    { id: 'g:b', kind: 'group', label: 'b' },
    { id: 'm:a', kind: 'module', parent: 'g:a', label: 'a', dir: 'a', path: 'a/index.js', line: 1, files: 2, langs: ['js'] },
    { id: 'm:a/x', kind: 'module', parent: 'g:a', label: 'x', dir: 'a/x', path: 'a/x/m.py', line: 1, files: 1, langs: ['py'] },
    { id: 'm:b', kind: 'module', parent: 'g:b', label: 'b', dir: 'b', path: 'b/index.ts', line: 1, files: 3, langs: ['ts'] },
  ],
  edges: [
    { id: 'e:1', source: 'm:a', target: 'm:b', kind: 'import', evidence: 'fact', count: 3 },
    { id: 'e:2', source: 'm:a/x', target: 'm:b', kind: 'import', evidence: 'inferred', count: 1 },
    { id: 'e:3', source: 'm:b', target: 'm:a/x', kind: 'import', evidence: 'inferred', count: 2 },
    { id: 'e:4', source: 'm:a', target: 'm:a/x', kind: 'import', evidence: 'fact', count: 1 },
  ],
};

test('architecture view: modules on a grid, import counts, inferred imports dashed and labelled', async () => {
  const fixture = archifyViews(await fixtureGraph(), 'demo').find((v) => v.kind === 'architecture');
  assert.equal(fixture.input.connections.length, 1);
  const view = archifyViews({ diagrams: [SYNTH] }, 'p')[0];
  const label = (from, to) => view.input.connections.find((c) => view.nodes[c.from].node === from && view.nodes[c.to].node === to);
  assert.deepEqual([label('m:a', 'm:b').label, label('m:a', 'm:b').variant], ['×3', undefined]);
  assert.deepEqual([label('m:a/x', 'm:b').label, label('m:a/x', 'm:b').variant], ['推断', 'dashed']);
  assert.deepEqual([label('m:b', 'm:a/x').label, label('m:b', 'm:a/x').variant], ['推断 ×2', 'dashed']);
  assert.equal(label('m:a', 'm:a/x').label, undefined);
  assert.deepEqual(view.nodes[label('m:a', 'm:b').from], { node: 'm:a', path: 'a/index.js', line: 1 });
  assert.equal(view.input.components.find((c) => c.label === 'x').tag, 'Python');
  assert.equal(view.input.layout.mode, 'grid');
  const cells = new Set(view.input.components.map((c) => c.row + ',' + c.col));
  assert.equal(cells.size, view.input.components.length, 'one component per cell');
  for (const c of view.input.components) assert.ok(c.col < view.input.layout.cols);
  const inferred = view.input.connections.filter((c) => c.variant === 'dashed');
  assert.ok(inferred.length >= 1);
  for (const c of inferred) assert.match(c.label, /^推断/);
  for (const c of view.input.connections.filter((x) => x.variant !== 'dashed')) assert.ok(!c.label || /^×\d+$/.test(c.label));
  for (const [id, edges] of Object.entries(view.edges)) assert.ok(view.input.connections.some((c) => c.id === id) && edges.length >= 1);
});

test('architecture pages: a large module set becomes an overview of directory aggregates, each opening its page', () => {
  const modules = [];
  for (let a = 0; a < 3; a += 1) for (let b = 0; b < 30; b += 1) modules.push({ id: 'm:' + a + '/' + b, dir: 'pkg' + a + '/sub' + b, parent: 'g:x', label: 'sub' + b, files: 1 });
  const pages = architecturePages(modules, 36);
  assert.equal(pages[0].items.length, 3);
  assert.ok(pages[0].items.every((i) => i.aggregate && i.page));
  for (const item of pages[0].items) {
    const page = pages.find((p) => p.id === item.page);
    assert.equal(page.parentPage, 'architecture');
    assert.equal(page.items.length, 30);
  }
  const all = pages.slice(1).flatMap((p) => p.items.flatMap((i) => i.modules.map((m) => m.id)));
  assert.equal(new Set(all).size, 90, 'every module is on exactly one leaf page');
});

test('tree pages: each page stays within budget, oversized directories become stubs that open their page', () => {
  const nodes = [{ id: 'd:', label: 'root', kind: 'root' }];
  const edges = [];
  for (let a = 0; a < 4; a += 1) {
    nodes.push({ id: 'd:a' + a, label: 'a' + a, kind: 'dir', path: 'a' + a });
    edges.push({ id: 'x' + a, source: 'd:', target: 'd:a' + a });
    for (let f = 0; f < 60; f += 1) {
      nodes.push({ id: 'f:a' + a + '/' + f, label: f + '.js', kind: 'file', path: 'a' + a + '/' + f + '.js' });
      edges.push({ id: 'y' + a + f, source: 'd:a' + a, target: 'f:a' + a + '/' + f });
    }
  }
  const diagram = { id: 'tree', nodes, edges };
  const pages = treePages(diagram, TREE_PAGE);
  for (const p of pages) assert.ok(p.nodeIds.size <= TREE_PAGE);
  const covered = new Set(pages.flatMap((p) => [...p.nodeIds]));
  assert.equal(covered.size, nodes.length, 'every node appears on some page');
  const views = archifyViews({ diagrams: [diagram] }, 'root');
  const first = views[0];
  const stubs = Object.values(first.nodes).filter((t) => t.page);
  assert.ok(stubs.length >= 3);
  for (const s of stubs) {
    const target = views.find((v) => v.id === s.page);
    assert.ok(target);
    const back = Object.values(target.nodes).find((t) => t.node === s.node);
    assert.equal(back.page, 'tree', 'the sub page root leads back');
  }
  const file = Object.values(views[1].nodes).find((t) => t.path);
  assert.equal(file.line, 1);
});

test('relaxView: drops labels, then trims to the heaviest relationships, then boxes only', async () => {
  const view = archifyViews({ diagrams: [SYNTH] }, 'p')[0];
  const attempts = [];
  for (let level = 0; level < RELAX_LEVELS; level += 1) {
    const a = relaxView(view, level);
    if (a) attempts.push([level, (a.input.connections || []).length, (a.input.connections || []).some((c) => c.label), a.omitted]);
  }
  assert.deepEqual(attempts[0].slice(1), [view.input.connections.length, true, 0]);
  assert.equal(attempts[1][2], false);
  assert.deepEqual(attempts.at(-1).slice(1), [0, false, view.input.connections.length]);
  assert.equal(relaxView(archifyViews(await fixtureGraph(), 'demo')[0], 1), null, 'trees have no fallback');
  assert.equal(relaxView(view, RELAX_LEVELS), null);
});

test('labels too long for a card are shortened in the middle', () => {
  assert.equal(shorten('short', 10), 'short');
  const s = shorten('.dsh-created-plugins/47a8b37c-eaa4-4357-abe3-82278c9b48b5', 24);
  assert.equal([...s].length, 24);
  assert.ok(s.startsWith('.dsh-created') && s.endsWith('c9b48b5') && s.includes('…'));
});

test('class pages keep inheritance-connected types together', () => {
  const nodes = [];
  const edges = [];
  for (let i = 0; i < 60; i += 1) nodes.push({ id: 'c' + i, kind: 'class', path: 'p' + String(i).padStart(2, '0') + '.js', line: 1 });
  edges.push({ id: 'e', source: 'c59', target: 'c0', kind: 'extends', evidence: 'fact' });
  const pages = classPages({ nodes, edges }, 48);
  const pageOf = (id) => pages.findIndex((p) => p.nodeIds.includes(id));
  assert.equal(pageOf('c59'), pageOf('c0'));
  assert.ok(pages.every((p) => p.nodeIds.length <= 48));
});

void readFileSync;