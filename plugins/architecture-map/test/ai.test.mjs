// AI-generated diagrams: types from the runtime, validation, rendering, source references, limits, deletion, staleness
// and the conversation request opened from the view.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAiDiagrams, prepareSource, parseSourceRefs, requestMessage, isDiagramId, newDiagramId, AI_LIMITS, renderedNodeIds, elementLabels } from '../lib/ai-diagrams.js';
import { isStale, gitState } from '../lib/git.js';
import { createTools, resolveProject } from '../lib/tools.js';
import { describeTypes, AI_TYPES } from '../lib/ai-types.js';
import { createRuntime } from '../lib/archify-runtime.js';
import { createStore, projectKey } from '../lib/store.js';
import { handleRequest } from '../index.js';

const temp = async (prefix) => realpath(await mkdtemp(join(tmpdir(), prefix)));
const data = await temp('archmap-ai-data-');
const runtime = createRuntime({ root: data });
test.after(() => rm(data, { recursive: true, force: true }));

const ERD = () => ({
  schema_version: 1,
  diagram_type: 'erd',
  meta: { title: '配置存储' },
  entities: [
    { id: 'config', label: 'config', row: 0, col: 0, attributes: [{ name: 'id', type: 'text', key: 'pk' }, { name: 'title', type: 'text' }] },
    { id: 'revision', label: 'revision', row: 0, col: 1, attributes: [{ name: 'id', type: 'text', key: 'pk' }, { name: 'config_id', type: 'text', key: 'fk', references: 'config.id' }] },
  ],
  relationships: [{ id: 'rev_config', from: 'revision', to: 'config', fromCardinality: 'many', toCardinality: 'one', label: '属于' }],
});

function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' }).toString().trim();
}

/** A git project with a source file, a secret file and a link pointing outside, plus the services that make it current. */
async function setup() {
  const dir = await temp('archmap-ai-project-');
  const outside = await temp('archmap-ai-outside-');
  await mkdir(join(dir, 'src'), { recursive: true });
  await writeFile(join(dir, 'src', 'store.js'), Array.from({ length: 10 }, (_, i) => '// line ' + (i + 1)).join('\n') + '\n');
  await writeFile(join(dir, '.env'), 'TOKEN=x\n');
  await writeFile(join(outside, 'secret.js'), 'x\n');
  await symlink(join(outside, 'secret.js'), join(dir, 'src', 'linked.js'));
  git(dir, 'init', '-q');
  git(dir, 'add', 'src/store.js');
  git(dir, 'commit', '-q', '-m', 'init');
  await writeFile(join(dir, '.gitignore'), '.env\nsrc/linked.js\n');
  git(dir, 'add', '.gitignore');
  git(dir, 'commit', '-q', '-m', 'ignore');
  const root = await temp('archmap-ai-root-');
  const store = createStore(root);
  const services = {
    sessions: { get: (id) => (id === 's1' ? { id } : undefined) },
    workingDirectory: { get: () => dir },
    workspaceRegistry: { list: () => [{ path: dir, title: 'demo', sessionIds: [] }] },
  };
  const project = { key: projectKey(dir), path: dir, title: 'demo' };
  const cleanup = async () => {
    for (const d of [dir, outside, root]) await rm(d, { recursive: true, force: true });
  };
  return { dir, outside, root, store, services, project, cleanup };
}

test('types: the list, schema points, README and example come from the bundled runtime; explainer is unavailable', async () => {
  const dir = await runtime.get();
  const list = await describeTypes(dir);
  assert.deepEqual(list.types.map((t) => t.type), AI_TYPES);
  const erd = list.types.find((t) => t.type === 'erd');
  assert.deepEqual(erd.required, ['entities']);
  assert.equal(list.types.find((t) => t.type === 'lifecycle').schema_version, 3, 'schema_version read from the schema');
  assert.equal(list.unavailable[0].type, 'explainer');
  const detail = await describeTypes(dir, 'sequence');
  assert.ok(detail.readme.startsWith('# Sequence Renderer'));
  assert.equal(detail.example.diagram_type, 'sequence');
  assert.match(detail.points.fields.messages.items.variant, /dashed/);
  assert.equal(detail.points.fields.participants.items.id.includes('(required)'), true);
  await assert.rejects(describeTypes(dir, 'explainer'), /不可用/);
  await assert.rejects(describeTypes(dir, 'tree'), /不支持/);
});

test('save: a valid ERD is validated, rendered and stored apart from the scanned diagrams, with the code version', async () => {
  const env = await setup();
  try {
    const ai = createAiDiagrams({ root: env.root, runtime });
    const [, save] = createTools({ services: () => env.services, store: env.store, ai, runtime });
    const result = await save.execute({ diagram_type: 'erd', title: '配置与修订', diagram: JSON.stringify(ERD()), sources: { config: 'src/store.js:3', revision: { path: './src/store.js', line: 10 } }, request: '画一下配置表' }, { agent: { id: 's1' } });
    assert.equal(result.saved, true);
    const d = result.diagram;
    assert.ok(isDiagramId(d.id));
    assert.equal(d.type, 'erd');
    assert.equal(d.title, '配置与修订');
    assert.equal(d.head, git(env.dir, 'rev-parse', 'HEAD'));
    assert.equal(d.dirty, false);
    assert.equal(d.sessionId, 's1');
    assert.equal(d.stale, false);
    assert.equal(d.sources, 2);
    assert.match(result.where, /AI 生成/);
    assert.deepEqual(await readdir(join(env.root, 'projects', env.project.key)), ['ai'], 'nothing written next to graph.json or views/');
    assert.deepEqual((await readdir(join(env.root, 'projects', env.project.key, 'ai', d.id))).sort(), ['meta.json', 'source.json', 'view.json']);
    const view = await ai.view(env.project, d.id);
    assert.match(view.html, /Content-Security-Policy/);
    assert.deepEqual(view.nodes.config, { label: 'config', path: 'src/store.js', line: 3 });
    assert.deepEqual(view.nodes.revision, { label: 'revision', path: 'src/store.js', line: 10 });
    const source = JSON.parse(await readFile(join(env.root, 'projects', env.project.key, 'ai', d.id, 'source.json'), 'utf8'));
    assert.equal(source.meta.output, 'diagram.html', 'the Host owns meta.output');
    assert.equal(source.meta.locale, 'zh-CN');
    const listed = await ai.list(env.project);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].request, '画一下配置表');
    // Uncommitted changes are recorded.
    await writeFile(join(env.dir, 'src', 'store.js'), 'changed\n'.repeat(12));
    const second = await save.execute({ diagram_type: 'erd', title: '改动后', diagram: ERD() }, { agent: { id: 's1' } });
    assert.equal(second.diagram.dirty, true);
  } finally {
    await env.cleanup();
  }
});

test('save: schema and layout errors come back one per line with the path and the fix', async () => {
  const env = await setup();
  try {
    const ai = createAiDiagrams({ root: env.root, runtime });
    const bad = ERD();
    delete bad.entities[1].attributes[1].references;
    bad.entities[0].colour = 'red';
    await assert.rejects(ai.save({ project: env.project, type: 'erd', title: 't', diagram: bad }), (e) => {
      assert.equal(e.code, 'ai/invalid');
      const lines = e.errors.map((x) => x.path + ' ' + x.message + ' ' + (x.fix || ''));
      assert.ok(lines.some((l) => l.includes('/entities/1/attributes/1') && l.includes('references')), lines.join('\n'));
      assert.ok(lines.some((l) => l.includes('/entities/0') && l.includes('colour')), lines.join('\n'));
      return true;
    });
    const layout = ERD();
    layout.relationships[0].from = 'nope';
    await assert.rejects(ai.save({ project: env.project, type: 'erd', title: 't', diagram: layout }), (e) => e.code === 'ai/invalid' && e.errors.some((x) => /unknown source entity "nope"/.test(x.message)));
    const [, save] = createTools({ services: () => env.services, store: env.store, ai, runtime });
    await assert.rejects(save.execute({ diagram_type: 'erd', title: 't', diagram: bad }, { agent: { id: 's1' } }), (e) => /\n- \/entities\/1\/attributes\/1/.test(e.message));
    assert.deepEqual(await ai.list(env.project), [], 'nothing stored after a failure');
  } finally {
    await env.cleanup();
  }
});

test('save: only the AI types are accepted; diagram_type must match the JSON', async () => {
  const env = await setup();
  try {
    const ai = createAiDiagrams({ root: env.root, runtime });
    await assert.rejects(ai.save({ project: env.project, type: 'tree', title: 't', diagram: {} }), (e) => e.code === 'ai/type');
    await assert.rejects(ai.save({ project: env.project, type: 'explainer', title: 't', diagram: {} }), (e) => e.code === 'ai/type' && /不可用/.test(e.message));
    await assert.rejects(ai.save({ project: env.project, type: '../x', title: 't', diagram: {} }), (e) => e.code === 'ai/type');
    await assert.rejects(ai.save({ project: env.project, type: 'sequence', title: 't', diagram: ERD() }), (e) => e.code === 'ai/type-mismatch');
    await assert.rejects(ai.save({ project: env.project, type: 'erd', title: 't', diagram: '{not json' }), (e) => e.code === 'ai/invalid-json');
    assert.equal(prepareSource({ meta: {} }, { type: 'erd', title: 'T' }).input.diagram_type, 'erd');
    assert.equal(prepareSource({ meta: {} }, { type: 'erd', title: 'T' }).input.meta.title, 'T');
  } finally {
    await env.cleanup();
  }
});

test('project: only projects the plugin knows; default is the conversation\'s working directory', async () => {
  const env = await setup();
  try {
    const settings = await env.store.readSettings();
    assert.equal((await resolveProject(env.services, settings, 's1')).path, env.dir);
    assert.equal((await resolveProject(env.services, settings, 's1', 'demo')).path, env.dir);
    assert.equal((await resolveProject(env.services, settings, 's1', env.dir + '/')).path, env.dir);
    assert.equal((await resolveProject(env.services, settings, 's1', env.project.key)).path, env.dir);
    for (const outside of ['/etc', env.outside, env.dir + '/src', 'other']) await assert.rejects(resolveProject(env.services, settings, 's1', outside), (e) => e.code === 'ai/project');
    const noCwd = { ...env.services, sessions: { get: () => undefined }, workingDirectory: { get: () => null } };
    await assert.rejects(resolveProject(noCwd, settings, 'nope'), /没有工作区目录/);
    const ai = createAiDiagrams({ root: env.root, runtime });
    const [, save] = createTools({ services: () => env.services, store: env.store, ai, runtime });
    await assert.rejects(save.execute({ project: '/etc', diagram_type: 'erd', title: 't', diagram: ERD() }, { agent: { id: 's1' } }), /项目不在插件已知的工作区中/);
  } finally {
    await env.cleanup();
  }
});

test('source references: project-relative, existing, not secret, line in range, drawn node only', async () => {
  const env = await setup();
  try {
    assert.deepEqual(parseSourceRefs({ a: 'src/x.js:4', b: 'src/y.js', c: { path: './z.js', line: 2 } }).refs, [{ id: 'a', path: 'src/x.js', line: 4 }, { id: 'b', path: 'src/y.js', line: 1 }, { id: 'c', path: 'z.js', line: 2 }]);
    const syntax = parseSourceRefs({ a: '../outside.js:1', b: '/etc/passwd:1', c: '~/x', d: 'src/x.js:0', 'bad id!': 'x.js', e: 42 });
    assert.equal(syntax.refs.length, 0);
    assert.deepEqual(syntax.errors.map((x) => x.path), ['sources.a', 'sources.b', 'sources.c', 'sources.d', 'sources.bad id!', 'sources.e']);
    assert.match(parseSourceRefs(['x']).errors[0].message, /必须是对象/);
    const ai = createAiDiagrams({ root: env.root, runtime });
    await assert.rejects(ai.save({ project: env.project, type: 'erd', title: 't', diagram: ERD(), sources: { config: '../x.js:1' } }), (e) => e.code === 'ai/sources' && /项目内的相对路径/.test(e.errors[0].message));
    await assert.rejects(ai.save({ project: env.project, type: 'erd', title: 't', diagram: ERD(), sources: { config: 'src/linked.js:1', revision: 'src/missing.js:1', rev_config: 'src/store.js:1' } }), (e) => {
      const byPath = Object.fromEntries(e.errors.map((x) => [x.path, x.message]));
      assert.match(byPath['sources.config'], /项目之外/);
      assert.match(byPath['sources.revision'], /不存在/);
      assert.match(byPath['sources.rev_config'], /没有这个节点/);
      return true;
    });
    await assert.rejects(ai.save({ project: env.project, type: 'erd', title: 't', diagram: ERD(), sources: { config: '.env:1', revision: 'src/store.js:11' } }), (e) => {
      const byPath = Object.fromEntries(e.errors.map((x) => [x.path, x.message]));
      assert.match(byPath['sources.config'], /密钥/);
      assert.match(byPath['sources.revision'], /只有 10 行/);
      return true;
    });
    await assert.rejects(ai.save({ project: env.project, type: 'erd', title: 't', diagram: ERD(), sources: { config: 'src' } }), (e) => /不是文件/.test(e.errors[0].message));
    assert.deepEqual(await ai.list(env.project), []);
  } finally {
    await env.cleanup();
  }
});

test('limits: JSON size, title, reference count and diagrams per project', async () => {
  const env = await setup();
  try {
    const ai = createAiDiagrams({ root: env.root, runtime, perProject: 2 });
    const big = ERD();
    big.meta.subtitle = 'x'.repeat(AI_LIMITS.sourceBytes);
    await assert.rejects(ai.save({ project: env.project, type: 'erd', title: 't', diagram: big }), (e) => e.code === 'ai/too-large');
    await assert.rejects(ai.save({ project: env.project, type: 'erd', title: 't', diagram: JSON.stringify(big) }), (e) => e.code === 'ai/too-large');
    await assert.rejects(ai.save({ project: env.project, type: 'erd', title: 'x'.repeat(AI_LIMITS.title + 1), diagram: ERD() }), (e) => e.code === 'ai/title');
    await assert.rejects(ai.save({ project: env.project, type: 'erd', title: ' ', diagram: ERD() }), (e) => e.code === 'ai/title');
    await assert.rejects(ai.save({ project: env.project, type: 'erd', title: 't', diagram: ERD(), request: 'x'.repeat(AI_LIMITS.request + 1) }), (e) => e.code === 'ai/request');
    const many = Object.fromEntries(Array.from({ length: AI_LIMITS.sources + 1 }, (_, i) => ['n' + i, 'src/store.js:1']));
    await assert.rejects(ai.save({ project: env.project, type: 'erd', title: 't', diagram: ERD(), sources: many }), (e) => e.code === 'ai/sources' && /最多 400/.test(e.errors[0].message));
    const first = await ai.save({ project: env.project, type: 'erd', title: 'a', diagram: ERD() });
    await ai.save({ project: env.project, type: 'erd', title: 'b', diagram: ERD() });
    await assert.rejects(ai.save({ project: env.project, type: 'erd', title: 'c', diagram: ERD() }), (e) => e.code === 'ai/limit');
    const replaced = await ai.save({ project: env.project, type: 'erd', title: 'a2', diagram: ERD(), replaces: first.id });
    assert.equal(replaced.replaced, first.id, 'replacing does not count against the limit');
    assert.deepEqual((await ai.list(env.project)).map((d) => d.title).sort(), ['a2', 'b']);
  } finally {
    await env.cleanup();
  }
});

test('delete: only AI diagrams, through the tool and the route; scanned diagrams stay', async () => {
  const env = await setup();
  try {
    const ai = createAiDiagrams({ root: env.root, runtime });
    await env.store.writeGraph(env.project.key, { generatedAt: 't', diagrams: [] });
    const saved = await ai.save({ project: env.project, type: 'erd', title: 'a', diagram: ERD() });
    const tools = createTools({ services: () => env.services, store: env.store, ai, runtime });
    const del = tools.find((t) => t.name === 'architecture_diagram_delete');
    for (const id of ['architecture', 'tree', 'class-2', '../graph', 'abcdefabcdefabcd']) await assert.rejects(del.execute({ id }, { agent: { id: 's1' } }), /没有这张 AI 图/);
    const deps = { services: () => env.services, store: env.store, scheduler: { isRunning: () => false }, views: { list: () => [] }, ai, log: () => {} };
    const call = (body) => handleRequest(deps, new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', key: env.project.key, ...body }) }));
    assert.equal((await call({ op: 'ai-delete', id: 'architecture' })).status, 400);
    const graph = await (await call({ op: 'graph' })).json();
    assert.deepEqual(graph.ai.map((d) => d.id), [saved.id]);
    const out = await del.execute({ id: saved.id }, { agent: { id: 's1' } });
    assert.equal(out.deleted, true);
    assert.deepEqual(await ai.list(env.project), []);
    assert.ok(await env.store.readGraph(env.project.key), 'the scanned graph is untouched');
    const again = await (await call({ op: 'ai-delete', id: saved.id })).json();
    assert.equal(again.deleted, false);
    assert.equal((await call({ op: 'ai-view', id: saved.id })).status, 404);
  } finally {
    await env.cleanup();
  }
});

test('stale: a diagram generated at another HEAD may be out of date', async () => {
  assert.equal(isStale('a'.repeat(40), 'b'.repeat(40)), true);
  assert.equal(isStale('a'.repeat(40), 'a'.repeat(40)), false);
  assert.equal(isStale(null, 'a'.repeat(40)), false, 'outside git: never stale');
  assert.equal(isStale('a'.repeat(40), null), false);
  const env = await setup();
  try {
    const ai = createAiDiagrams({ root: env.root, runtime });
    await ai.save({ project: env.project, type: 'erd', title: 'a', diagram: ERD() });
    assert.equal((await ai.list(env.project))[0].stale, false);
    await writeFile(join(env.dir, 'src', 'store.js'), 'edited\n');
    assert.equal((await ai.list(env.project))[0].stale, false, 'uncommitted edits alone do not mark it');
    git(env.dir, 'commit', '-q', '-am', 'edit');
    assert.equal((await ai.list(env.project))[0].stale, true, 'a new commit marks it');
    assert.deepEqual(await gitState(env.outside), { head: null, dirty: null });
  } finally {
    await env.cleanup();
  }
});

test('request: the view opens a conversation in the project with the type, note and, when regenerating, the original', async () => {
  const project = { title: 'demo', path: '/p/demo' };
  const fresh = requestMessage({ project, type: 'sequence', note: '刷新按钮到出图' });
  assert.match(fresh.text, /项目「demo」（\/p\/demo）生成一张时序图（Archify `sequence`）/);
  assert.match(fresh.text, /用户说明：刷新按钮到出图/);
  assert.match(fresh.text, /architecture_diagram_types（type: "sequence"）/);
  assert.match(fresh.text, /architecture_diagram_save/);
  assert.match(fresh.text, /推断/);
  assert.equal(fresh.request, '刷新按钮到出图');
  assert.equal(fresh.title, '生成时序图');
  assert.equal(requestMessage({ project, type: 'erd' }).request, '生成实体关系图');
  const previous = { id: 'abcdefabcdefabcd', title: '刷新时序', type: 'sequence', request: '刷新按钮到出图' };
  const again = requestMessage({ project, type: 'sequence', previous, note: '加上失败分支' });
  assert.match(again.text, /重新生成 AI 图「刷新时序」/);
  assert.match(again.text, /原标题：刷新时序/);
  assert.match(again.text, /原始请求：刷新按钮到出图/);
  assert.match(again.text, /这次补充：加上失败分支/);
  assert.match(again.text, /replaces: "abcdefabcdefabcd"/);
  assert.equal(again.request, '刷新按钮到出图；补充：加上失败分支');

  const env = await setup();
  try {
    const ai = createAiDiagrams({ root: env.root, runtime });
    const old = await ai.save({ project: env.project, type: 'erd', title: '配置表', diagram: ERD(), request: '画配置相关的表' });
    const events = [];
    const conversations = {
      async create({ cwd, title, route }) {
        events.push(['create', cwd, title, route]);
        return { sessionId: 'new-session' };
      },
      async deliver(sessionId, text) {
        const recorded = JSON.parse(await readFile(join(env.root, 'projects', env.project.key, 'ai-requests.json'), 'utf8'));
        events.push(['deliver', sessionId, text, recorded[sessionId]]);
      },
    };
    const deps = { services: () => env.services, store: env.store, scheduler: { isRunning: () => false }, views: { list: () => [] }, ai, conversations, model: { resolve: async () => ({ ok: true, route: { provider: 'p1', model: 'm1', reasoningEffort: 'high' } }) }, log: () => {} };
    const call = (body) => handleRequest(deps, new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', key: env.project.key, ...body }) }));
    assert.equal((await call({ op: 'ai-request', type: 'explainer' })).status, 400);
    assert.equal((await call({ op: 'ai-request', type: 'tree' })).status, 400);
    assert.equal((await call({ op: 'ai-request', type: 'erd', note: 'x'.repeat(501) })).status, 400);
    const res = await (await call({ op: 'ai-request', regenerate: old.id, note: '加上索引' })).json();
    assert.equal(res.sessionId, 'new-session');
    assert.deepEqual(events[0], ['create', env.dir, '重新生成「配置表」', { provider: 'p1', model: 'm1', reasoningEffort: 'high' }], 'the conversation is created on the route chosen in the settings');
    assert.equal(events[1][0], 'deliver');
    assert.match(events[1][2], /原始请求：画配置相关的表/);
    assert.match(events[1][2], new RegExp('replaces: "' + old.id + '"'));
    assert.deepEqual({ type: events[1][3].type, replaces: events[1][3].replaces }, { type: 'erd', replaces: old.id }, 'recorded before the message is sent');
    // The conversation saves without repeating request / replaces: the recorded request is kept and the old one replaced.
    const [, save] = createTools({ services: () => env.services, store: env.store, ai, runtime });
    const servicesNew = { ...env.services, sessions: { get: (id) => (id === 'new-session' ? { id } : undefined) } };
    const [, saveNew] = createTools({ services: () => servicesNew, store: env.store, ai, runtime });
    assert.ok(save);
    const out = await saveNew.execute({ diagram_type: 'erd', title: '配置表（含索引）', diagram: ERD() }, { agent: { id: 'new-session' } });
    assert.equal(out.diagram.replaced, old.id);
    assert.equal(out.diagram.request, '画配置相关的表；补充：加上索引');
    assert.deepEqual((await ai.list(env.project)).map((d) => d.title), ['配置表（含索引）']);
  } finally {
    await env.cleanup();
  }
});

test('helpers: ids, drawn node ids and element labels', () => {
  const ids = new Set(Array.from({ length: 200 }, () => newDiagramId()));
  assert.equal(ids.size, 200);
  for (const id of ids) assert.ok(isDiagramId(id));
  assert.deepEqual([...renderedNodeIds('<g data-node-id="a"></g><g data-node-id="b_1"></g>x = \'data-node-id="\' + id + \'"\'')], ['a', 'b_1']);
  assert.deepEqual([...elementLabels(ERD())], [['config', 'config'], ['revision', 'revision'], ['rev_config', '属于']]);
});
