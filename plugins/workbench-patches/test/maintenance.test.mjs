import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { PATCHES, processPatches, sha256 } from '../maintenance/apply.mjs';
import { processPatches as legacy } from '../../patches/apply.mjs';
import { readStatus, readSidebarSources, apply } from '../index.js';
function fixture(t, output = 'export const n = 2;\n') {
 const home = fs.mkdtempSync(join(tmpdir(), 'wb-patch-home-')), root = join(home, 'profiles/desktop'), dir = join(root, 'node_modules/test-patch');
 t.after(() => fs.rmSync(home, { recursive: true, force: true })); fs.mkdirSync(join(dir, 'lib'), { recursive: true });
 fs.writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', version: '1' }));
 const original = 'export const n = 1;\n'; const files = ['lib/a.js', 'lib/b.js'];
 for (const file of files) fs.writeFileSync(join(dir, file), original);
 const patch = files.map(file => '--- a/' + file + '\n+++ b/' + file + '\n@@ -1 +1 @@\n-' + original + '+' + output).join('');
 fs.writeFileSync(join(home, 'test.patch'), patch);
 const entry = { pkg: 'test-patch', version: '1', file: 'test.patch', files, hashes: Object.fromEntries(files.map(file => [file, { sha256: sha256(original), patchedSha256: sha256(output) }])) };
 const run = (mode, extra = {}) => processPatches({ roots: [root], mode, entries: [entry], definitionDir: home, ...extra })[0];
 return { home, root, dir, original, output, files, run };
}
test('legacy API is one source; version/hash refusal and check are write-free', t => {
 assert.equal(legacy, processPatches); const f = fixture(t);
 assert.equal(f.run('check').state, 'pending'); assert.deepEqual(fs.readdirSync(f.dir).sort(), ['lib', 'package.json']);
 fs.writeFileSync(join(f.dir, 'package.json'), '{"version":"2"}'); assert.equal(f.run('apply').state, 'version-mismatch');
 fs.writeFileSync(join(f.dir, 'package.json'), '{"version":"1"}'); fs.writeFileSync(join(f.dir, f.files[1]), 'custom');
 assert.equal(f.run('apply').state, 'conflict'); assert.equal(fs.readFileSync(join(f.dir, f.files[0]), 'utf8'), f.original); assert.ok(!fs.existsSync(join(f.dir, '.workbench-patches-backups')));
});
test('multi-file apply/repeat/revert preserves full backups; manual backup restore', t => {
 const f = fixture(t), done = f.run('apply'); assert.equal(done.state, 'done'); assert.ok(done.backup);
 for (const file of f.files) { assert.equal(fs.readFileSync(join(f.dir, file), 'utf8'), f.output); assert.equal(fs.readFileSync(join(done.backup, file), 'utf8'), f.original); assert.equal(fs.statSync(join(done.backup, file)).mode & 0o777, 0o600); }
 assert.equal(f.run('apply').state, 'applied'); assert.equal(fs.readdirSync(join(f.dir, '.workbench-patches-backups')).length, 1);
 assert.equal(f.run('revert').state, 'done'); assert.equal(f.run('revert').state, 'not-applied');
 assert.equal(f.run('apply').state, 'done');
 for (const file of f.files) fs.copyFileSync(join(done.backup, file), join(f.dir, file));
 assert.equal(f.run('check').state, 'pending');
});
test('recognized previous output upgrades from a complete pristine backup and backs up the installed revision', t => {
 const f = fixture(t);
 const previous = 'export const n = 0;\n';
 const entries = [{ pkg: 'test-patch', version: '1', file: 'test.patch', files: f.files, hashes: Object.fromEntries(f.files.map((file, i) => [file, {
  sha256: sha256(f.original), patchedSha256: sha256(f.output), ...(i === 0 ? { previousPatchedSha256: [sha256('another recognized revision'), sha256(previous)] } : {}),
 }])) }];
 const run = (mode, extra = {}) => processPatches({ roots: [fs.realpathSync(f.root)], mode, entries, definitionDir: f.home, ...extra })[0];
 const writeOld = () => f.files.forEach((file, i) => fs.writeFileSync(join(f.dir, file), i === 0 ? previous : f.output));
 writeOld();
 assert.equal(run('check').reason, 'upgrade-baseline');
 assert.equal(run('apply').state, 'conflict');
 assert.equal(fs.readFileSync(join(f.dir, f.files[0]), 'utf8'), previous);
 for (const file of f.files) fs.writeFileSync(join(f.dir, file), f.original);
 assert.equal(run('apply').state, 'done');
 writeOld();
 assert.equal(run('check').state, 'pending');
 const failed = run('apply', { writeTarget() { throw Error('injected'); } });
 assert.equal(failed.reason, 'rolled-back');
 assert.equal(fs.readFileSync(join(f.dir, f.files[0]), 'utf8'), previous);
 const upgraded = run('apply');
 assert.equal(upgraded.state, 'done');
 assert.equal(fs.readFileSync(join(upgraded.backup, f.files[0]), 'utf8'), previous);
 assert.equal(run('check').state, 'applied');
 assert.equal(run('revert').state, 'done');
 assert.equal(run('check').state, 'pending');
 writeOld();
 assert.equal(run('revert').state, 'done', 'recognized old output can be restored directly to pristine');
 assert.equal(run('check').state, 'pending');
});
test('syntax failure before writes; injected second-file failure rolls back every file', t => {
 const bad = fixture(t, 'export const = ;\n'); assert.equal(bad.run('apply').reason, 'syntax'); assert.equal(fs.readFileSync(join(bad.dir, bad.files[0]), 'utf8'), bad.original); assert.ok(!fs.existsSync(join(bad.dir, '.workbench-patches-backups')));
 const f = fixture(t); let writes = 0;
 const result = f.run('apply', { writeTarget(file, data) { if (++writes === 2) throw Error('injected'); fs.writeFileSync(file, data); } });
 assert.equal(result.reason, 'rolled-back'); for (const file of f.files) assert.equal(fs.readFileSync(join(f.dir, file), 'utf8'), f.original);
 let syntax = 0; assert.equal(f.run('apply', { syntaxCheck() { return ++syntax < 3; } }).reason, 'rolled-back');
});
test('faulted mixed state reports partial without writing any file', t => {
 const f = fixture(t); fs.writeFileSync(join(f.dir, f.files[0]), f.output); const r = f.run('apply'); assert.equal(r.state, 'partial'); assert.deepEqual(r.files.map(f => f.state), ['patched', 'original']); assert.equal(fs.readFileSync(join(f.dir, f.files[1]), 'utf8'), f.original);
});
test('exclusive per-package lock refuses a concurrent writer without changes', t => {
 const f = fixture(t); fs.mkdirSync(join(f.dir, '.workbench-patches-lock')); assert.equal(f.run('apply').reason, 'locked'); assert.equal(fs.readFileSync(join(f.dir, f.files[0]), 'utf8'), f.original); assert.ok(fs.existsSync(join(f.dir, '.workbench-patches-lock')));
});
// Two registered versions of one package: each has its own patch file and hashes.
function multiFixture(t, installed) {
 const home = fs.mkdtempSync(join(tmpdir(), 'wb-patch-multi-')), root = join(home, 'profiles/web'), dir = join(root, 'node_modules/multi-patch');
 t.after(() => fs.rmSync(home, { recursive: true, force: true })); fs.mkdirSync(join(dir, 'lib'), { recursive: true });
 const body = { '1': ['export const n = 1;\n', 'export const n = 11;\n'], '2': ['export const m = 2;\n', 'export const m = 22;\n'] };
 const entries = Object.entries(body).map(([version, [before, after]]) => {
  fs.writeFileSync(join(home, 'multi-' + version + '.patch'), '--- a/lib/a.js\n+++ b/lib/a.js\n@@ -1 +1 @@\n-' + before + '+' + after);
  return { pkg: 'multi-patch', title: 'Multi', version, file: 'multi-' + version + '.patch', files: ['lib/a.js'], hashes: { 'lib/a.js': { sha256: sha256(before), patchedSha256: sha256(after) } } };
 });
 fs.writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: installed }));
 const file = join(dir, 'lib/a.js');
 const run = (mode, e = entries) => processPatches({ roots: [root], mode, entries: e, definitionDir: home });
 return { home, root, dir, file, body, entries, run, install: (version, text) => { fs.writeFileSync(join(dir, 'package.json'), JSON.stringify({ version })); fs.writeFileSync(file, text); } };
}
test('same package, several versions: the installed version selects its own entry', t => {
 const f = multiFixture(t, '1'); f.install('1', f.body['1'][0]);
 const check = f.run('check'); assert.equal(check.length, 1); assert.equal(check[0].state, 'pending'); assert.equal(check[0].version, '1');
 const done = f.run('apply'); assert.equal(done[0].state, 'done'); assert.equal(done[0].version, '1');
 assert.equal(fs.readFileSync(f.file, 'utf8'), f.body['1'][1]); assert.equal(fs.readFileSync(join(done[0].backup, 'lib/a.js'), 'utf8'), f.body['1'][0]);
 assert.equal(JSON.parse(fs.readFileSync(join(done[0].backup, 'manifest.json'), 'utf8')).version, '1');
 assert.equal(f.run('check')[0].state, 'applied');
 f.install('2', f.body['2'][0]);
 const two = f.run('apply'); assert.equal(two[0].state, 'done'); assert.equal(two[0].version, '2'); assert.equal(fs.readFileSync(f.file, 'utf8'), f.body['2'][1]);
 assert.equal(f.run('revert')[0].state, 'done'); assert.equal(fs.readFileSync(f.file, 'utf8'), f.body['2'][0]);
 assert.equal(f.run('check')[0].state, 'pending');
 // Entry order does not matter.
 assert.equal(f.run('check', [...f.entries].reverse())[0].state, 'pending');
});
test('same package: an unregistered installed version is a version-mismatch and nothing is written', t => {
 const f = multiFixture(t, '3'); f.install('3', f.body['1'][0]);
 for (const mode of ['check', 'apply', 'revert']) {
  const rows = f.run(mode); assert.equal(rows.length, 1); assert.equal(rows[0].state, 'version-mismatch'); assert.equal(rows[0].installed, '3'); assert.equal(rows[0].version, '1, 2');
 }
 assert.equal(fs.readFileSync(f.file, 'utf8'), f.body['1'][0]); assert.deepEqual(fs.readdirSync(f.dir).sort(), ['lib', 'package.json']);
});
test('same package: hashes of the two versions do not interfere', t => {
 const f = multiFixture(t, '2');
 // Version 2 installed but carrying version 1's original or patched bytes: not original, not patched.
 for (const text of [f.body['1'][0], f.body['1'][1]]) {
  f.install('2', text); const row = f.run('apply')[0]; assert.equal(row.state, 'conflict'); assert.equal(fs.readFileSync(f.file, 'utf8'), text);
 }
 assert.ok(!fs.existsSync(join(f.dir, '.workbench-patches-backups')));
 f.install('1', f.body['2'][1]); assert.equal(f.run('check')[0].state, 'conflict');
});
test('registered patches: every package@version has its own hashes and definition file', () => {
 const keys = Object.keys(JSON.parse(fs.readFileSync(new URL('../maintenance/hashes.json', import.meta.url), 'utf8')));
 assert.ok(keys.every(key => /^.+@[0-9]+[.][0-9]+[.][0-9]+(?:#[a-z0-9-]+)?$/.test(key)));
 assert.equal(new Set(PATCHES.map(e => e.pkg + '@' + e.version)).size, PATCHES.length);
 for (const entry of PATCHES) for (const e of [entry, ...(entry.variants ?? [])]) { assert.ok(keys.includes(e.pkg + '@' + e.version + (e.variant ? '#' + e.variant : ''))); assert.ok(fs.existsSync(new URL('../maintenance/' + e.file, import.meta.url))); }
 const git = PATCHES.filter(e => e.pkg === 'dsh-ide-git'); assert.deepEqual(git.map(e => e.version), ['0.27.4', '0.34.3']);
 assert.notEqual(git[0].hashes['src/client.js'].sha256, git[1].hashes['src/client.js'].sha256);
});
test('read-only host startup never calls apply and has no write endpoint/tools', async t => {
 const f = fixture(t); const called = [];
 assert.equal(readStatus({ name: 'web', dir: f.root }, () => { throw Error('web must not inspect'); }).supported, false);
 assert.equal(readStatus({ name: 'desktop', dir: f.root }, args => { called.push(args); return []; }).readOnly, true);
 assert.equal(called[0].mode, 'check'); let route;
 apply({ effect(fn) { fn(); }, connection: { fetch: { register(r) { route = r; } } }, get() { return { name: 'desktop', dir: f.root }; } });
 assert.deepEqual(route.methods, ['GET']);
 // rc.4 /api bridge answers 400 when a Fetch route omits its body mode.
 assert.equal(route.requestBody, 'buffered'); assert.equal((await (await route.fetch()).json()).readOnly, true);
 let registered = 0, disposed = 0; const cleanups = [];
 const ctx = { effect(fn) { cleanups.push(fn()); }, connection: { fetch: { register() { registered++; return () => { disposed++; }; } } } };
 apply(ctx); apply(ctx); assert.equal(registered, 1);
 // The holder leaving hands the single registration to the remaining row.
 cleanups[0](); assert.equal(disposed, 1); assert.equal(registered, 2); cleanups[1](); assert.equal(disposed, 2); assert.equal(registered, 2);
});
test('rows sharing one Host root register the status route once and serve the preview row config', async t => {
 const f = fixture(t); const root = {}; const live = new Map(); let registrations = 0;
 const register = r => { if (live.has(r.path)) throw Error('connection: exact Fetch route ' + JSON.stringify(r.path) + ' is already registered'); registrations++; live.set(r.path, r); return () => live.delete(r.path); };
 // Distinct connection proxies per row, as the rc.4 Host provides.
 const row = () => { const cleanups = []; const graph = { release: { version: 'other' }, entries: [] };
  return { cleanups, ctx: { root, effect(fn) { cleanups.push(fn()); }, connection: { fetch: { register } }, get(name) { return name === 'profileContext' ? { name: 'desktop', dir: f.root } : { graph: () => graph, fetchBundle() {} }; } } }; };
 const legacyRow = row(), mainRow = row();
 apply(legacyRow.ctx, {}); apply(mainRow.ctx, { sidebarPreview: true });
 assert.equal(registrations, 1);
 let seen = 0; const modules = mainRow.ctx.get; mainRow.ctx.get = name => { if (name === 'clientModules') seen++; return modules(name); };
 await live.get('/api/workbench-patches').fetch();
 assert.equal(seen, 1, 'status must read sidebar sources through the preview row');
 legacyRow.cleanups[0](); assert.equal(registrations, 2); assert.ok(live.has('/api/workbench-patches'));
 mainRow.cleanups[0](); assert.equal(live.size, 0);
 // A route held by an untracked registration does not fail the component.
 live.set('/api/workbench-patches', {}); const blocked = row();
 assert.doesNotThrow(() => apply(blocked.ctx, {})); blocked.cleanups[0](); assert.equal(live.size, 1);
});
test('legacy status ownership does not block Worktree settings or its handoff', async () => {
 const statusPath = '/api/workbench-patches', settingsPath = statusPath + '/worktree-naming';
 const foreign = {}, live = new Map([[statusPath, foreign]]), root = {};
 const registrations = [], releases = [];
 function row(id) {
  const effects = [];
  apply({ root, reflect: {}, effect(fn) { effects.push(fn()); },
   get(name) { return name === 'llm' ? { listProviders: () => [{ id, name: id }], listModels: async () => [] } : undefined; },
   connection: { fetch: { register(route) {
    if (live.has(route.path)) throw Error('route already registered');
    live.set(route.path, route); registrations.push([route.path, id]);
    return () => { assert.equal(live.get(route.path), route); live.delete(route.path); releases.push([route.path, id]); };
   } } },
  });
  return async () => { for (const release of effects.reverse()) await release?.(); };
 }
 const stopA = row('first'), stopB = row('second');
 assert.equal(live.get(statusPath), foreign);
 assert.deepEqual(registrations, [[settingsPath, 'first']]);
 const first = live.get(settingsPath);
 const request = new Request('http://dsh.invalid' + settingsPath);
 assert.equal((await (await first.fetch(request)).json()).providers[0].id, 'first');
 await stopA();
 assert.equal(live.get(statusPath), foreign);
 assert.deepEqual(registrations, [[settingsPath, 'first'], [settingsPath, 'second']]);
 assert.equal((await first.fetch(request)).status, 503, 'stale handler can no longer serve requests');
 assert.equal((await (await live.get(settingsPath).fetch(request)).json()).providers[0].id, 'second');
 await stopB();
 assert.deepEqual(releases, registrations);
 assert.deepEqual([...live], [[statusPath, foreign]], 'foreign route survives all component cleanup');
});
test('sidebar fingerprint binds to the served revision, not mutable disk bytes', async () => {
 const ids = ['@deepseek-ai/dsh-client-ui-sidebar', '@deepseek-ai/dsh-client-ui-settings-account'];
 const rows = ids.map((id, i) => ({ id, rev: 'r'+i, url: 'plugins/??'+id+'/client.js&rev=r'+i }));
 let graph = { release: { version: '0.2.1-rc.4' }, entries: rows };
 let transform = body => body, onRead = () => {};
 const reads = [];
 const registry = { graph: () => graph, clientPath: () => assert.fail('must not inspect disk'), async fetchBundle(request) {
   const row = rows.find(({url}) => request.url === 'http://dsh.invalid/'+url);
   assert.equal(request.method, 'GET'); assert.ok(row); reads.push(row.id); onRead();
   return new Response(transform(row.id+';\n//# sourceMappingURL=??'+row.id+'/client.js.map&rev='+row.rev+'\n'));
 }};
 const actual = await readSidebarSources(registry);
 assert.deepEqual(actual, { version: '0.2.1-rc.4', sourceHashes: { sidebar: sha256(ids[0]+';\n'), account: sha256(ids[1]+';\n') }, revisions: { [ids[0]]: 'r0', [ids[1]]: 'r1' } });
 assert.deepEqual(reads, ids);
 transform = body => 'modified '+body;
 assert.notEqual((await readSidebarSources(registry)).sourceHashes.sidebar, actual.sourceHashes.sidebar);
 transform = body => body.replace('sourceMappingURL', 'unexpected');
 assert.equal(await readSidebarSources(registry), null);
 transform = body => body; onRead = () => { graph = { ...graph }; };
 assert.equal(await readSidebarSources(registry), null);
 graph = { ...graph, entries: [...rows, rows[1]] }; assert.equal(await readSidebarSources(registry), null);
 graph = { ...graph, entries: rows.slice(0, 1) }; assert.equal(await readSidebarSources(registry), null);
 reads.length = 0; graph = { ...graph, release: { version: '0.2.1-rc.5' } };
 assert.equal(await readSidebarSources(registry), null); assert.deepEqual(reads, []);
 assert.equal(await readSidebarSources(), null);
});
test('CLI defaults desktop under isolated DSH_HOME and supports old path', t => {
 const f = fixture(t); const cli = new URL('../../patches/apply.mjs', import.meta.url);
 const result = spawnSync(process.execPath, [cli.pathname, '--check'], { env: { ...process.env, DSH_HOME: f.home }, encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024 });
 assert.equal(result.status, 0, result.stderr); assert.ok(!result.stdout.includes('/profiles/web')); assert.ok(result.stdout.includes('/profiles/desktop'));
});
const toolboxName = 'dsh-toolbox-ui';
const toolboxCli = new URL('../../patches/apply.mjs', import.meta.url).pathname;
const toolboxChoice = ['--patch', toolboxName, '--profile', 'desktop'];
const toolboxClient = 'lib/client.js';
function toolboxFixture(t) {
 const f = fixture(t), dir = join(f.root, 'node_modules', toolboxName);
 fs.mkdirSync(join(dir, 'lib'), { recursive: true });
 const manifest = join(dir, 'package.json'), file = join(dir, toolboxClient);
 fs.writeFileSync(manifest, JSON.stringify({ name: toolboxName, version: '1.9.0' }));
 fs.writeFileSync(file, '// different source');
 const cli = (...args) => spawnSync(process.execPath, [toolboxCli, '--dsh-home', f.home, ...args], { encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024 });
 function state(exitCode, label, ...mode) {
   const result = cli(...toolboxChoice, ...mode);
   assert.equal(result.status, exitCode, result.stderr || result.stdout);
   const row = JSON.parse(result.stdout);
   assert.equal(row.pkg, toolboxName);
   assert.equal(row.state, label);
   return row;
 }
 return { ...f, dir, manifest, file, cli, state };
}
test('Toolbox is excluded from bulk modes and requires one explicit desktop target', t => {
 const f = toolboxFixture(t);
 for (const mode of [[], ['--check'], ['--revert']]) {
   const result = f.cli(...mode);
   assert.equal(result.status, 0, result.stderr);
   assert.deepEqual(result.stdout.trim().split('\n').map(line => JSON.parse(line).pkg), [...new Set(PATCHES.map(e => e.pkg))]);
 }
 for (const scope of [[], ['--profile', 'other'], ['--profile', 'desktop', '--profile', 'web'], ['--root', f.root], ['--profile', 'desktop', '--root', f.root]]) {
   const result = f.cli('--patch', toolboxName, ...scope);
   assert.equal(result.status, 2, result.stderr);
   assert.match(result.stderr, /显式 --profile desktop/);
   assert.equal(result.stdout, '');
 }
 assert.deepEqual(fs.readdirSync(f.dir).sort(), ['lib', 'package.json']);
 assert.equal(fs.readFileSync(f.file, 'utf8'), '// different source');
});
function webToolboxFixture(t, profile, version) {
 const home = fs.mkdtempSync(join(tmpdir(), 'wb-toolbox-web-'));
 t.after(() => fs.rmSync(home, { recursive: true, force: true }));
 const dir = join(home, 'profiles', profile, 'node_modules', toolboxName);
 fs.mkdirSync(join(dir, 'lib'), { recursive: true });
 fs.writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: toolboxName, version }));
 fs.writeFileSync(join(dir, toolboxClient), '// different source');
 const cli = (...args) => spawnSync(process.execPath, [toolboxCli, '--dsh-home', home, ...args], { encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024 });
 return { home, dir, cli };
}
test('Toolbox patches are per profile: web takes 1.12.0 only, desktop 1.9.0 only, other versions are refused unwritten', t => {
 const web = webToolboxFixture(t, 'web', '1.12.0');
 const row = JSON.parse(web.cli('--patch', toolboxName, '--profile', 'web', '--check').stdout);
 assert.deepEqual([row.version, row.state], ['1.12.0', 'conflict']);
 for (const [profile, version] of [['web', '1.9.0'], ['web', '1.13.0'], ['desktop', '1.12.0']]) {
   const f = webToolboxFixture(t, profile, version);
   for (const mode of [['--check'], [], ['--revert']]) {
     const result = f.cli('--patch', toolboxName, '--profile', profile, ...mode);
     assert.equal(result.status, 1, result.stderr);
     assert.equal(JSON.parse(result.stdout).state, 'version-mismatch');
   }
   assert.equal(fs.readFileSync(join(f.dir, toolboxClient), 'utf8'), '// different source');
   assert.deepEqual(fs.readdirSync(f.dir).sort(), ['lib', 'package.json']);
 }
 const entries = PATCHES.length;
 assert.ok(entries > 0);
 for (const mode of [[], ['--check']]) assert.ok(!web.cli(...mode).stdout.includes(toolboxName), 'bulk modes never include the Toolbox patch');
 assert.equal(web.cli('--patch', toolboxName, '--profile', 'web', '--root', web.dir).status, 2);
});
test('web Toolbox hashes are a separate pkg@version key and match the reviewed definition', () => {
 const hashes = JSON.parse(fs.readFileSync(new URL('../maintenance/hashes.json', import.meta.url)));
 const web = hashes[toolboxName + '@1.12.0'][toolboxClient], desktop = hashes[toolboxName + '@1.9.0'][toolboxClient];
 assert.notEqual(web.sha256, desktop.sha256); assert.notEqual(web.patchedSha256, desktop.patchedSha256);
 const spec = name => JSON.parse(fs.readFileSync(new URL('../maintenance/' + name, import.meta.url), 'utf8')).replacements;
 assert.deepEqual(spec('dsh-toolbox-ui-1.12.0.replace.json'), spec('dsh-toolbox-ui-1.9.0.replace.json'));
});
// The release 1.12.0 client, copied by the caller into a temporary directory.
test('exact web Toolbox 1.12.0 candidate applies once and reverts to the exact release bytes', { skip: !process.env.WORKBENCH_TOOLBOX_1120_CLIENT }, t => {
 const source = fs.realpathSync(process.env.WORKBENCH_TOOLBOX_1120_CLIENT);
 assert.ok(source.startsWith(fs.realpathSync(tmpdir()) + '/'), 'fixture must be a temporary release client');
 const f = webToolboxFixture(t, 'web', '1.12.0'), input = fs.readFileSync(source), file = join(f.dir, toolboxClient);
 const { sha256: before, patchedSha256: after } = JSON.parse(fs.readFileSync(new URL('../maintenance/hashes.json', import.meta.url)))[toolboxName + '@1.12.0'][toolboxClient];
 assert.equal(sha256(input), before);
 fs.writeFileSync(file, input);
 const state = (code, label, ...mode) => { const r = f.cli('--patch', toolboxName, '--profile', 'web', ...mode); assert.equal(r.status, code, r.stderr || r.stdout); const row = JSON.parse(r.stdout); assert.equal(row.state, label); return row; };
 state(1, 'pending', '--check');
 const applied = state(0, 'done');
 assert.equal(sha256(fs.readFileSync(file)), after);
 assert.deepEqual(fs.readFileSync(join(applied.backup, toolboxClient)), input);
 state(0, 'applied', '--check');
 state(0, 'done', '--revert');
 assert.deepEqual(fs.readFileSync(file), input);
});
test('explicit Toolbox maintenance refuses unexpected bytes, names, versions and linked source', t => {
 const f = toolboxFixture(t);
 f.state(1, 'conflict');
 fs.writeFileSync(f.manifest, JSON.stringify({ name: toolboxName, version: '1.13.0' }));
 f.state(1, 'version-mismatch', '--revert');
 fs.writeFileSync(f.manifest, JSON.stringify({ name: 'other', version: '1.9.0' }));
 f.state(1, 'package-mismatch', '--check');
 fs.writeFileSync(f.manifest, JSON.stringify({ name: toolboxName, version: '1.9.0' }));
 const shared = join(f.home, 'shared-client.js');
 fs.renameSync(f.file, shared);
 fs.symlinkSync(shared, f.file, 'file');
 f.state(1, 'scope-mismatch');
 fs.unlinkSync(f.file);
 fs.linkSync(shared, f.file);
 f.state(1, 'scope-mismatch', '--revert');
 assert.equal(fs.readFileSync(shared, 'utf8'), '// different source');
 assert.deepEqual(fs.readdirSync(f.dir).sort(), ['lib', 'package.json']);
 const foreign = join(f.home, 'shared-package');
 fs.renameSync(f.dir, foreign);
 fs.symlinkSync(foreign, f.dir, 'dir');
 f.state(1, 'scope-mismatch', '--check');
 assert.deepEqual(fs.readdirSync(foreign).sort(), ['lib', 'package.json']);
});
// Read the release client only from an explicitly supplied temporary copy, never from ~/.dsh.
test('exact Toolbox candidate applies once and reverts to the exact release bytes', { skip: !process.env.WORKBENCH_TOOLBOX_FIXTURE }, t => {
 const f = toolboxFixture(t);
 const source = fs.realpathSync(process.env.WORKBENCH_TOOLBOX_FIXTURE);
 assert.ok(source.startsWith(fs.realpathSync(tmpdir()) + '/'), 'fixture must be a temporary release client');
 const input = fs.readFileSync(source);
 const { sha256: before, patchedSha256: after } = JSON.parse(fs.readFileSync(new URL('../maintenance/hashes.json', import.meta.url)))[toolboxName + '@1.9.0'][toolboxClient];
 assert.equal(sha256(input), before);
 fs.writeFileSync(f.file, input);
 f.state(1, 'pending', '--check');
 assert.deepEqual(fs.readdirSync(f.dir).sort(), ['lib', 'package.json']);
 const applied = f.state(0, 'done');
 assert.equal(sha256(fs.readFileSync(f.file)), after);
 assert.deepEqual(fs.readFileSync(join(applied.backup, toolboxClient)), input);
 f.state(0, 'applied');
 f.state(0, 'applied', '--check');
 assert.equal(fs.readdirSync(join(f.dir, '.workbench-patches-backups')).length, 1);
 const reverted = f.state(0, 'done', '--revert');
 assert.equal(sha256(fs.readFileSync(join(reverted.backup, toolboxClient))), after);
 assert.deepEqual(fs.readFileSync(f.file), input);
 f.state(0, 'not-applied', '--revert');
});
// Optional real-version fixtures are copied to a temporary DSH_HOME by the caller; never use ~/.dsh here.
test('currently applied versions are recognized read-only; exact revert/apply roundtrip', { skip: !process.env.WORKBENCH_PATCH_FIXTURE_ROOT }, t => {
 const root = process.env.WORKBENCH_PATCH_FIXTURE_ROOT;
 assert.ok(root.startsWith(tmpdir()), 'fixture must be a temporary DSH_HOME');
 const installed = pkg => JSON.parse(fs.readFileSync(join(root, 'node_modules', pkg, 'package.json'), 'utf8')).version;
 const active = PATCHES.filter(e => e.version === installed(e.pkg));
 const count = new Set(PATCHES.map(e => e.pkg)).size;
 assert.equal(active.length, count);
 const digest = () => active.flatMap(e => e.files.map(file => sha256(fs.readFileSync(join(root, 'node_modules', e.pkg, file)))));
 const before = digest();
 assert.deepEqual(processPatches({ roots: [root], mode: 'check' }).map(r => r.state), Array(count).fill('applied'));
 assert.deepEqual(digest(), before);
 assert.deepEqual(processPatches({ roots: [root], mode: 'revert' }).map(r => r.state), Array(count).fill('done'));
 assert.deepEqual(processPatches({ roots: [root], mode: 'apply' }).map(r => r.state), Array(count).fill('done'));
 assert.deepEqual(digest(), before);
});
// Optional: the published dsh-ide-git@0.34.3 src/client.js (host/read.js is taken from its sibling host/ directory), copied by the caller into a temporary directory.
test('dsh-ide-git 0.34.3 patch applies to the exact release files and reverts byte-for-byte', { skip: !process.env.WORKBENCH_GIT_0343_CLIENT }, t => {
 const source = fs.realpathSync(process.env.WORKBENCH_GIT_0343_CLIENT);
 assert.ok(source.startsWith(fs.realpathSync(tmpdir()) + '/'), 'fixture must be a temporary release client');
 const entry = PATCHES.find(e => e.pkg === 'dsh-ide-git' && e.version === '0.34.3');
 const input = Object.fromEntries(entry.files.map(file => [file, fs.readFileSync(join(dirname(source), file.replace(/^src\//, '')))]));
 const home = fs.mkdtempSync(join(tmpdir(), 'wb-patch-git-')), root = join(home, 'profiles/web'), dir = join(root, 'node_modules/dsh-ide-git');
 t.after(() => fs.rmSync(home, { recursive: true, force: true }));
 fs.mkdirSync(dir, { recursive: true });
 fs.writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'dsh-ide-git', version: '0.34.3' }));
 for (const file of entry.files) { fs.mkdirSync(dirname(join(dir, file)), { recursive: true }); fs.writeFileSync(join(dir, file), input[file]); }
 const run = mode => processPatches({ roots: [root], mode, entries: [entry] })[0];
 assert.equal(run('check').state, 'pending');
 assert.equal(run('apply').state, 'done');
 for (const file of entry.files) assert.equal(sha256(fs.readFileSync(join(dir, file))), entry.hashes[file].patchedSha256);
 assert.equal(run('check').state, 'applied');
 assert.equal(run('revert').state, 'done');
 for (const file of entry.files) assert.deepEqual(fs.readFileSync(join(dir, file)), input[file]);
});
