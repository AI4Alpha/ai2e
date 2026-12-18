import test from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { makeFixture } from './fixture.mjs';
import { captureProject } from '../lib/capture.js';
import { parseGitignore, ignored } from '../lib/gitignore.js';
import { excludedName, sourceLanguage } from '../lib/rules.js';
import { resolveJs, resolvePy } from '../lib/resolve.js';
import { generate } from '../lib/generate.js';

test('exclusion rules: secrets, VCS, caches and build output are skipped', () => {
  for (const name of ['.env', '.env.production', 'id_rsa', 'id_ed25519.pub', 'server.pem', 'tls.key', 'credentials.json', 'secrets.yaml', '.npmrc', '.netrc']) assert.equal(excludedName(name, false), true, name);
  for (const name of ['.git', 'node_modules', '__pycache__', '.venv', 'dist', 'build', '.cache', 'coverage']) assert.equal(excludedName(name, true), true, name);
  for (const name of ['index.js', 'environment.ts', 'keys.py', 'README.md']) assert.equal(excludedName(name, false), false, name);
  assert.equal(sourceLanguage('a/b.tsx'), 'ts');
  assert.equal(sourceLanguage('a/b.mjs'), 'js');
  assert.equal(sourceLanguage('a/b.py'), 'py');
  assert.equal(sourceLanguage('a/b.min.js'), null);
  assert.equal(sourceLanguage('a/b.d.ts'), null);
  assert.equal(sourceLanguage('vendor/x.js'), null);
  assert.equal(sourceLanguage('a/third_party/x.js'), null);
});

test('gitignore subset: anchored, directory-only, globs; negation never un-ignores', () => {
  const sets = [parseGitignore('results/\n*.log\n/top.js\ndocs/**/tmp\n!keep.log\n', ''), parseGitignore('cache\n', 'sub')];
  assert.equal(ignored(sets, 'results', true), true);
  assert.equal(ignored(sets, 'a/results', true), true);
  assert.equal(ignored(sets, 'results', false), false);
  assert.equal(ignored(sets, 'x/y.log', false), true);
  assert.equal(ignored(sets, 'keep.log', false), true);
  assert.equal(ignored(sets, 'top.js', false), true);
  assert.equal(ignored(sets, 'a/top.js', false), false);
  assert.equal(ignored(sets, 'docs/a/b/tmp', true), true);
  assert.equal(ignored(sets, 'sub/cache', true), true);
  assert.equal(ignored(sets, 'cache', true), false);
});

test('capture never lists or reads excluded names, links or ignored paths, and caps file size', async () => {
  const root = await makeFixture();
  try {
    const cap = await captureProject(root);
    const paths = cap.entries.map((e) => e.path);
    for (const hidden of ['.env', '.env.local', 'config/id_rsa', 'config/server.pem', 'config/credentials.json', 'node_modules', '.git', '__pycache__', 'results', 'debug.log', 'local-only.js', 'dist', 'link-out']) {
      assert.ok(!paths.some((p) => p === hidden || p.startsWith(hidden + '/')), hidden + ' must not be listed');
    }
    assert.ok(paths.includes('src/vendor/lib.js'), 'vendored files stay in the tree');
    const read = cap.sources.map((s) => s.path);
    assert.ok(!read.includes('src/vendor/lib.js') && !read.includes('src/app.min.js'), 'vendored and minified code is not parsed');
    assert.ok(read.includes('src/index.ts') && read.includes('py/pkg/user.py'));
    assert.ok(cap.skipped.some((s) => s.path === 'link-out' && s.reason === 'symlink'));
    const small = await captureProject(root, { limits: { fileBytes: 40 } });
    assert.ok(small.skipped.some((s) => s.path === 'src/index.ts' && s.reason === 'too-large'));
    await assert.rejects(captureProject(root + '/missing'), { code: 'capture/missing-root' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('resolution: relative imports are facts, module-name guesses are inferred', () => {
  const files = new Set(['src/a.ts', 'src/b/index.js', 'src/c.ts', 'pkg/__init__.py', 'pkg/m.py', 'pkg/sub/n.py']);
  assert.deepEqual(resolveJs(files, 'src/a.ts', './c.js'), { target: 'src/c.ts', evidence: 'fact' });
  assert.deepEqual(resolveJs(files, 'src/a.ts', './b'), { target: 'src/b/index.js', evidence: 'fact' });
  assert.deepEqual(resolveJs(files, 'src/a.ts', 'react/jsx-runtime'), { external: 'react' });
  assert.deepEqual(resolveJs(files, 'src/a.ts', '@scope/pkg/x'), { external: '@scope/pkg' });
  assert.deepEqual(resolveJs(files, 'src/a.ts', '../../outside'), { unresolved: true });
  const rel = resolvePy(files, 'pkg/sub/n.py', { kind: 'from', module: 'm', level: 2, names: [{ name: 'X', asname: null }] });
  assert.equal(rel.module.target, 'pkg/m.py');
  assert.equal(rel.module.evidence, 'fact');
  const abs = resolvePy(files, 'pkg/sub/n.py', { kind: 'import', module: 'pkg.m', level: 0, names: [{ name: 'pkg.m', asname: null }] });
  assert.equal(abs.module.target, 'pkg/m.py');
  assert.equal(abs.module.evidence, 'inferred');
  assert.equal(resolvePy(files, 'pkg/m.py', { kind: 'import', module: 'numpy', level: 0, names: [] }).module.external, 'numpy');
});

test('generate: three diagrams with source lines and fact/inferred evidence', async () => {
  const root = await makeFixture();
  try {
    const result = await generate({ path: root, title: 'demo' });
    assert.equal(result.schema, 'architecture-map@1');
    const [tree, arch, cls] = result.diagrams;
    assert.deepEqual(result.diagrams.map((d) => d.id), ['tree', 'architecture', 'class']);
    assert.ok(tree.nodes.some((n) => n.id === 'f:src/index.ts' && n.line === 1));
    assert.ok(tree.nodes.some((n) => n.id === 'f:src/broken.js' && n.status === 'invalid'));
    assert.ok(tree.edges.every((e) => e.evidence === 'fact'));
    const node = (id) => cls.nodes.find((n) => n.id === id);
    assert.equal(node('c:src/index.ts#Circle').line, 4);
    assert.equal(node('c:src/index.ts#Circle').members.find((m) => m.name === 'area').line, 6);
    assert.equal(node('c:src/shapes/base.ts#Kind').kind, 'enum');
    assert.equal(node('c:py/pkg/models.py#Model').members.find((m) => m.name === 'id').line, 4);
    const edge = (from, to) => cls.edges.find((e) => e.source === from && e.target === to);
    assert.equal(edge('c:src/index.ts#Circle', 'c:src/shapes/base.ts#Base').evidence, 'fact');
    assert.equal(edge('c:src/index.ts#Circle', 'c:src/shapes/base.ts#Shape').kind, 'implements');
    assert.equal(edge('c:src/shapes/square.js#Square', 'c:src/shapes/base.ts#Base').evidence, 'fact');
    assert.equal(edge('c:py/pkg/user.py#User', 'c:py/pkg/models.py#Model').evidence, 'fact');
    assert.equal(edge('c:py/pkg/admin.py#Admin', 'c:py/pkg/user.py#User').evidence, 'inferred');
    assert.ok(!cls.edges.some((e) => e.source === 'c:src/index.ts#Orphan'), 'unknown bases are not drawn');
    assert.ok(!cls.edges.some((e) => e.source === 'c:src/factory.js#Wrapped'), 'a base bound to a parameter is not matched by name');
    assert.equal(node('c:src/factory.js#Wrapped').heritage[0].resolved, false);
    assert.equal(node('c:src/index.ts#Orphan').heritage[0].resolved, false);
    const archEdge = (from, to) => arch.edges.find((e) => e.source === 'm:' + from && e.target === 'm:' + to);
    assert.equal(archEdge('src', 'src/shapes').evidence, 'fact');
    assert.deepEqual(archEdge('src', 'src/shapes').refs[0], { path: 'src/index.ts', line: 1, target: 'src/shapes/base.ts', evidence: 'fact' });
    assert.ok(arch.nodes.some((n) => n.kind === 'group'));
    assert.ok(arch.externals.some((x) => x.name === 'fs'));
    assert.equal(result.stats.invalid, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('tree folds file leaves past the node budget', async () => {
  const root = await makeFixture();
  try {
    const result = await generate({ path: root, title: 'demo', limits: { treeNodes: 12 } });
    const tree = result.diagrams[0];
    assert.ok(tree.nodes.length <= 12 + 10);
    assert.ok(tree.nodes.some((n) => n.kind === 'more'));
    assert.ok(result.truncated.includes('treeNodes'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
