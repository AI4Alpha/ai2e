import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import vm from 'node:vm';
import { test } from 'node:test';
import { PATCHES, processPatches, sha256 } from '../maintenance/apply.mjs';
const NL = String.fromCharCode(10);
function fixture(t) {
 const home = fs.mkdtempSync(join(tmpdir(), 'wb-source-')), root = join(home, 'profile'), dir = join(root, 'node_modules/source-patch');
 t.after(() => fs.rmSync(home, { recursive: true, force: true })); fs.mkdirSync(join(dir, 'lib'), { recursive: true });
 fs.writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'source-patch', version: '1', type: 'module' }));
 const files = ['lib/a.js', 'lib/b.js'];
 const entries = ['old', 'fixed'].map((variant, i) => {
  const before = files.map((_, j) => 'export const n = ' + (10 * i + j) + ';' + NL);
  const after = files.map((_, j) => 'export const n = ' + (100 + 10 * i + j) + ';' + NL);
  const file = variant + '.patch';
  fs.writeFileSync(join(home, file), files.map((f, j) => ['--- a/' + f, '+++ b/' + f, '@@ -1 +1 @@', '-' + before[j].trimEnd(), '+' + after[j].trimEnd(), ''].join(NL)).join(''));
  return { pkg: 'source-patch', version: '1', ...(i ? { variant } : {}), file, files, hashes: Object.fromEntries(files.map((f, j) => [f, { sha256: sha256(before[j]), patchedSha256: sha256(after[j]) }])), before, after };
 });
 const entry = { ...entries[0], variants: [entries[1]] };
 const install = (i, patched = false) => files.forEach((f, j) => fs.writeFileSync(join(dir, f), entries[i][patched ? 'after' : 'before'][j]));
 const run = (mode, extra = {}) => { const rows = processPatches({ roots: [fs.realpathSync(root)], mode, entries: [entry], definitionDir: home, ...extra }); assert.equal(rows.length, 1); return rows[0]; };
 return { home, root, dir, files, entries, entry, install, run };
}
test('same-version source variants each apply, repeat and revert to their own bytes', t => {
 for (const i of [0, 1]) {
  const f = fixture(t); f.install(i);
  assert.equal(f.run('check').state, 'pending');
  const applied = f.run('apply'); assert.equal(applied.state, 'done'); assert.equal(applied.variant, i ? 'fixed' : 'default');
  for (const [j, file] of f.files.entries()) { assert.equal(fs.readFileSync(join(f.dir, file), 'utf8'), f.entries[i].after[j]); assert.equal(fs.readFileSync(join(applied.backup, file), 'utf8'), f.entries[i].before[j]); }
  const backups = fs.readdirSync(join(f.dir, '.workbench-patches-backups')).length;
  assert.equal(f.run('apply').state, 'applied'); assert.equal(fs.readdirSync(join(f.dir, '.workbench-patches-backups')).length, backups);
  assert.equal(f.run('revert').state, 'done'); assert.equal(f.run('revert').state, 'not-applied');
  for (const [j, file] of f.files.entries()) assert.equal(fs.readFileSync(join(f.dir, file), 'utf8'), f.entries[i].before[j]);
 }
});
test('unknown and cross-source mixed vectors refuse writes; same-source partial stays partial', t => {
 const f = fixture(t); f.install(0); fs.writeFileSync(join(f.dir, f.files[1]), f.entries[1].before[1]);
 for (const mode of ['check', 'apply', 'revert']) assert.equal(f.run(mode).state, 'conflict');
 f.install(1); fs.writeFileSync(join(f.dir, f.files[1]), 'unknown'); assert.equal(f.run('apply').state, 'conflict');
 f.install(1); fs.writeFileSync(join(f.dir, f.files[1]), f.entries[1].after[1]); assert.equal(f.run('apply').state, 'partial');
 assert.ok(!fs.existsSync(join(f.dir, '.workbench-patches-backups'))); assert.ok(!fs.existsSync(join(f.dir, '.workbench-patches-lock')));
});
test('ambiguous source output and duplicate variant identity fail closed', t => {
 const f = fixture(t); f.install(0, true);
 const duplicate = { ...f.entry, variants: [{ ...f.entries[1], hashes: f.entry.hashes }] };
 assert.equal(f.run('apply', { entries: [duplicate] }).state, 'conflict');
 assert.throws(() => f.run('check', { entries: [{ ...f.entry, variants: [f.entries[1], f.entries[1]] }] }), /duplicate pkg@version#variant/);
 assert.throws(() => f.run('check', { entries: [{ ...f.entry, variants: [{ ...f.entries[1], version: '2' }] }] }), /variant scope/);
});
test('variant upgrades require their own exact pristine backup and preserve rollback', t => {
 const f = fixture(t); f.install(1);
 const current = f.entries[1]; const previous = 'export const n = -1;' + NL;
 current.hashes[f.files[0]].previousPatchedSha256 = [sha256(previous)];
 const old = () => { f.install(1, true); fs.writeFileSync(join(f.dir, f.files[0]), previous); };
 old(); assert.equal(f.run('apply').reason, 'upgrade-baseline');
 // A backup of the other source is never used for an upgrade.
 const backup = join(f.dir, '.workbench-patches-backups/wrong'); fs.mkdirSync(join(backup, 'lib'), { recursive: true });
 f.files.forEach((file, j) => fs.writeFileSync(join(backup, file), f.entries[0].before[j]));
 assert.equal(f.run('apply').reason, 'upgrade-baseline');
 f.install(1); assert.equal(f.run('apply').state, 'done'); old();
 assert.equal(f.run('apply', { writeTarget() { throw Error('injected'); } }).reason, 'rolled-back');
 assert.equal(fs.readFileSync(join(f.dir, f.files[0]), 'utf8'), previous);
 assert.equal(f.run('apply').state, 'done'); assert.equal(f.run('revert').state, 'done');
 for (const [j, file] of f.files.entries()) assert.equal(fs.readFileSync(join(f.dir, file), 'utf8'), current.before[j]);
});
const task = PATCHES.find(e => e.pkg === '@etony668/dsh-task-board');
test('task-board retains one top-level entry with two distinct source and output hashes', () => {
 assert.equal(PATCHES.filter(e => e.pkg === task.pkg).length, 1); assert.equal(task.variants.length, 1);
 const fixed = task.variants[0]; assert.equal(fixed.variant, 'fixed-upstream');
 assert.notEqual(fixed.hashes['lib/client.js'].sha256, task.hashes['lib/client.js'].sha256);
 assert.notEqual(fixed.hashes['lib/client.js'].patchedSha256, task.hashes['lib/client.js'].patchedSha256);
 assert.equal(fixed.hashes['lib/index.js'].sha256, task.hashes['lib/index.js'].sha256);
 const all = JSON.parse(fs.readFileSync(new URL('../maintenance/hashes.json', import.meta.url)));
 assert.deepEqual(all[task.pkg + '@1.1.5#fixed-upstream'], fixed.hashes);
});
function verifyLifecycle(client) {
 const cleanups = [], removed = [];
 const handleJump = () => {}, tbClickCheck = () => {};
 const styleEl = { parentNode: { removeChild(el) { assert.equal(el, styleEl); removed.push('style'); styleEl.parentNode = null; } } };
 const ctx = { effect(fn) { const dispose = fn(); assert.equal(typeof dispose, 'function'); cleanups.push(dispose); } };
 const window = { removeEventListener(...args) { removed.push(args); } };
 for (const label of ['unread-click', 'styles']) {
  const tail = "}, 'dsh-task-board: " + label + "');";
  const end = client.indexOf(tail); assert.ok(end > 0);
  const start = client.lastIndexOf('ctx.effect(function () {', end); assert.ok(start > 0);
  vm.runInNewContext(client.slice(start, end + tail.length), { ctx, window, handleJump, tbClickCheck, styleEl });
 }
 assert.deepEqual(removed, []); assert.equal(cleanups.length, 2);
 cleanups.forEach(fn => fn()); assert.deepEqual(removed[0], ['click', handleJump, true]); assert.deepEqual(removed[1], ['click', tbClickCheck, true]); assert.equal(removed[2], 'style');
 cleanups[1](); assert.equal(removed.length, 3);
}
test('fixed-source patch explicitly returns click and style cleanup functions', () => {
 const patch = fs.readFileSync(new URL('../maintenance/dsh-task-board-1.1.5-upstream.patch', import.meta.url), 'utf8');
 const after = patch.split(NL).filter(line => (line.startsWith(' ') || line.startsWith('+')) && !line.startsWith('+++')).map(line => line.slice(1)).join(NL);
 verifyLifecycle(after);
});
test('exact task-board sources round trip through the registered variants without network', { skip: !process.env.WORKBENCH_TASKBOARD_BASELINE }, t => {
 const source = resolve(process.env.WORKBENCH_TASKBOARD_BASELINE);
 for (const [folder, variant] of [['reversed-installed', task], ['upstream', task.variants[0]]]) {
  const home = fs.mkdtempSync(join(tmpdir(), 'wb-task-real-')); t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = join(home, 'node_modules', task.pkg); fs.mkdirSync(join(dir, 'lib'), { recursive: true });
  for (const file of [...task.files, 'package.json']) fs.copyFileSync(join(source, folder, file), join(dir, file));
  const original = task.files.map(file => fs.readFileSync(join(dir, file)));
  task.files.forEach((file, i) => assert.equal(sha256(original[i]), variant.hashes[file].sha256));
  const run = mode => { const rows = processPatches({ roots: [home], entries: [task], mode }); assert.equal(rows.length, 1); return rows[0]; };
  assert.equal(run('check').state, 'pending'); const applied = run('apply'); assert.equal(applied.state, 'done');
  task.files.forEach(file => assert.equal(sha256(fs.readFileSync(join(dir, file))), variant.hashes[file].patchedSha256));
  verifyLifecycle(fs.readFileSync(join(dir, 'lib/client.js'), 'utf8'));
  assert.equal(run('apply').state, 'applied'); assert.equal(run('check').state, 'applied'); assert.equal(run('revert').state, 'done');
  task.files.forEach((file, i) => assert.deepEqual(fs.readFileSync(join(dir, file)), original[i]));
 }
});
