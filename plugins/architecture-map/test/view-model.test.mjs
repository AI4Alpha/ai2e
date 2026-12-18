import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptFrameMessage, fileAddress, formatTime, nodeIndex, pagesOf, safeProjectPath, searchPages, statusLine, tileCounts } from '../src/view-model.js';
import * as VM from '../src/view-model.js';

test('file addresses follow the DSH session file-address grammar', () => {
  assert.equal(fileAddress('s 1', { current: true, path: '/w/p' }, 'src/a b.ts'), 'dsh-resource://file/session/s%201/src/a%20b.ts');
  assert.equal(fileAddress('s1', { current: false, path: '/w/other/' }, 'lib/x.js'), 'dsh-resource://file/session/s1//w/other/lib/x.js');
});

const diagram = {
  id: 'class',
  nodes: [
    { id: 'a', label: 'A', kind: 'class', path: 'src/a.ts', line: 3, members: [{ name: 'run', kind: 'method', line: 4 }] },
    { id: 'b', label: 'B', kind: 'class', path: 'src/b.ts', line: 1, members: [] },
    { id: 'c', label: 'Lonely', kind: 'enum', path: 'src/c.ts', line: 9, members: [] },
  ],
  edges: [{ id: 'e1', source: 'a', target: 'b', kind: 'extends', evidence: 'inferred', refs: [] }],
};

const page = {
  id: 'class', kind: 'class',
  nodes: {
    n1: { node: 'a', path: 'src/a.ts', line: 3 },
    n2: { node: 'b', path: '../outside.ts', line: 1 },
    n3: { node: 'c', path: '/etc/passwd', line: 1 },
    n4: { node: null, dir: 'src', page: 'class-2', modules: 3 },
  },
};

test('frame messages: only from the frame window, known types, ids on the page, paths inside the project', () => {
  const frame = {};
  const msg = (data, source = frame) => ({ source, data });
  assert.deepEqual(acceptFrameMessage(msg({ type: 'archify-open', id: 'n1' }), frame, page), { type: 'archify-open', id: 'n1', target: { node: 'a', path: 'src/a.ts', line: 3 } });
  assert.equal(acceptFrameMessage(msg({ type: 'archify-open', id: 'n1' }, {}), frame, page), null, 'other window');
  assert.equal(acceptFrameMessage(msg({ type: 'archify-open', id: 'n1' }), null, page), null, 'no frame');
  assert.equal(acceptFrameMessage(msg({ type: 'navigate', id: 'n1' }), frame, page), null, 'unknown type');
  assert.equal(acceptFrameMessage(msg({ type: 'archify-open', id: 'n9' }), frame, page), null, 'not on this page');
  assert.equal(acceptFrameMessage(msg({ type: 'archify-open', id: '__proto__' }), frame, page), null);
  assert.equal(acceptFrameMessage(msg({ type: 'archify-open', id: 'constructor' }), frame, page), null);
  assert.equal(acceptFrameMessage(msg({ type: 'archify-open', id: 'n2' }), frame, page), null, 'escapes the project');
  assert.equal(acceptFrameMessage(msg({ type: 'archify-open', id: 'n3' }), frame, page), null, 'absolute path');
  assert.equal(acceptFrameMessage(msg({ type: 'archify-open', id: 'n1', path: '/etc/passwd' }), frame, page).target.path, 'src/a.ts', 'paths in the message are ignored');
  assert.deepEqual(acceptFrameMessage(msg({ type: 'archify-select', id: 'n4' }), frame, page).target, { node: null, dir: 'src', page: 'class-2', modules: 3 });
  assert.deepEqual(acceptFrameMessage(msg({ type: 'archify-select', id: null }), frame, page), { type: 'archify-select', id: null, target: null });
  assert.equal(acceptFrameMessage(msg('x'), frame, page), null);
  assert.deepEqual(acceptFrameMessage(msg({ type: 'archify-camera', camera: { scale: 1.5, x: 10, y: -4, mode: 'manual' } }), frame, page).camera, { scale: 1.5, x: 10, y: -4, mode: 'manual' });
  assert.equal(acceptFrameMessage(msg({ type: 'archify-camera', camera: { scale: 99, x: 0, y: 0 } }), frame, page), null);
});

test('project paths: relative, normalized, never escaping', () => {
  assert.equal(safeProjectPath('./src//a.ts'), 'src/a.ts');
  for (const bad of ['', '/abs', '../x', 'a/../../x', 'C:/x', 'a\\b', 'a\u0000b', null, 3]) assert.equal(safeProjectPath(bad), null, String(bad));
});

test('search across the pages of one kind by label, path and member', () => {
  const graph = { diagrams: [diagram] };
  const pages = [{ id: 'class', kind: 'class', nodes: { n1: { node: 'a' }, n2: { node: 'b' } } }, { id: 'class-2', kind: 'class', nodes: { n1: { node: 'c' } } }, { id: 'tree', kind: 'tree', nodes: {} }];
  const index = nodeIndex(graph);
  const classPages = pagesOf(pages, 'class');
  assert.equal(classPages.length, 2);
  assert.deepEqual(searchPages(classPages, index, 'run'), [{ viewId: 'class', id: 'n1', label: 'A', path: 'src/a.ts' }]);
  assert.deepEqual(searchPages(classPages, index, 'lonely').map((m) => m.viewId), ['class-2']);
  assert.deepEqual(searchPages(classPages, index, 'src').length, 3);
  assert.deepEqual(searchPages(classPages, index, '  '), []);
});

test('tile counts and time formatting', () => {
  assert.deepEqual(tileCounts(diagram), { primary: 3, secondary: 1, inferred: 1 });
  const tree = { id: 'tree', nodes: [{ id: 'd:', kind: 'root', label: 'p' }, { id: 'd:a', kind: 'dir', label: 'a' }, { id: 'f:a/x', kind: 'file', label: 'x' }, { id: 'x:a', kind: 'more', count: 4, label: '+4' }], edges: [] };
  assert.deepEqual(tileCounts(tree), { primary: 5, secondary: 1, inferred: 0 });
  assert.equal(formatTime(''), '');
  assert.equal(formatTime('bad'), '');
  assert.match(formatTime('2026-11-18T08:05:00Z'), /^2026-11-18 \d\d:05$/);
});

test('status line: running wins; a newer failure is shown with the older graph kept', () => {
  assert.equal(statusLine({ running: true }, null).kind, 'running');
  assert.equal(statusLine(null, null).kind, 'none');
  const graph = { generatedAt: '2026-11-18T08:00:00Z', durationMs: 1200, trigger: 'schedule' };
  assert.deepEqual(statusLine({ lastSuccessAt: 10, generatedAt: graph.generatedAt }, graph), { kind: 'ready', generatedAt: graph.generatedAt, durationMs: 1200, trigger: 'schedule' });
  const failed = statusLine({ lastSuccessAt: 10, lastError: { message: 'boom', at: 20 } }, graph);
  assert.equal(failed.kind, 'failed');
  assert.equal(failed.generatedAt, graph.generatedAt);
  assert.equal(statusLine({ lastSuccessAt: 30, lastError: { message: 'old', at: 20 } }, graph).kind, 'ready');
});
test('AI diagrams: search uses the page map labels and files; list helpers', () => {
  const page = { id: 'ai-abc', nodes: { config: { label: '配置表', path: 'lib/store.js', line: 3 }, revision: { label: '修订' } } };
  assert.deepEqual(VM.searchPages([page], new Map(), '配置').map((m) => [m.viewId, m.id, m.path]), [['ai-abc', 'config', 'lib/store.js']]);
  assert.deepEqual(VM.searchPages([page], new Map(), 'store').map((m) => m.id), ['config']);
  assert.deepEqual(VM.searchPages([page], new Map(), '修订').map((m) => m.id), ['revision']);
  assert.equal(VM.aiKey('x'), 'ai:x');
  const a = [{ id: '1', title: 't', stale: false, createdAt: 'c' }];
  assert.equal(VM.sameAiList(a, [{ ...a[0] }]), true);
  assert.equal(VM.sameAiList(a, [{ ...a[0], stale: true }]), false);
  assert.equal(VM.newAiDiagram(['1'], [{ id: '2' }, { id: '1' }]).id, '2');
  assert.equal(VM.newAiDiagram(['1'], [{ id: '1' }]), null);
  const list = Array.from({ length: 10 }, (_, i) => ({ id: String(i) }));
  assert.deepEqual(VM.aiCardPage(list, 1, 8), { items: list.slice(8), page: 1, pages: 2 });
  assert.equal(VM.aiCardPage(list, 9, 8).page, 1, 'clamped');
  assert.equal(VM.aiCardPage([], 3, 8).page, 0);
  assert.equal(VM.shortHead('0123456789abcdef0123456789abcdef01234567'), '0123456');
  assert.equal(VM.shortHead(null), '');
});

test('AI diagrams: a frame message resolves files from the AI page map only, inside the project', () => {
  const win = {};
  const page = { id: 'ai-abc', nodes: { config: { label: '配置表', path: 'lib/store.js', line: 3 }, bad: { label: 'x', path: '../etc/passwd', line: 1 } } };
  const ok = VM.acceptFrameMessage({ source: win, data: { type: 'archify-open', id: 'config', path: '/etc/passwd' } }, win, page);
  assert.deepEqual(ok.target, { label: '配置表', path: 'lib/store.js', line: 3 });
  assert.equal(VM.acceptFrameMessage({ source: win, data: { type: 'archify-open', id: 'bad' } }, win, page), null);
  assert.equal(VM.acceptFrameMessage({ source: {}, data: { type: 'archify-open', id: 'config' } }, win, page), null);
});
