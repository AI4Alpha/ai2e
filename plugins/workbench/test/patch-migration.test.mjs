import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { discoverPlugins } from '../lib/catalog.js';
import { componentRows, buildComponents } from '../lib/components.js';
import { compositionPlan, migratedPatch } from '../lib/composition.js';
import { run, SELF } from '../bootstrap.mjs';
import { makeHome, readPkg, writePkg, snapshot } from './helpers.mjs';
const plugins = discoverPlugins(), replacement = plugins.find(p => p.id === 'workbench-patches');
// Legacy profile fixtures use the pre-rename identity; the migrated row is the current one.
const row = '@dsh-local/hide-contact-feedback:main', old = '@dsh-local/hide-contact-feedback', current = '@ai4a/hide-contact-feedback:main';
test('catalog replaces legacy component, retains identity/title/default; no dual native row', () => {
 assert.equal(plugins.some(p => p.name === old), false); assert.equal(replacement.title.zh, 'Workbench补丁'); assert.equal(replacement.optional, true);
 assert.deepEqual(componentRows(replacement), [{ rowId: current, moduleName: '@ai4a/workbench-patches' }]);
 assert.equal((buildComponents().match(/id: '@ai4a\/hide-contact-feedback:main'/g) || []).length, 1);
});
for (const marker of [undefined, 1]) for (const enabled of [false, true]) test('legacy selection + old row override migration: marker=' + marker + ' selected=' + enabled, async t => {
 const h = makeHome(); t.after(() => fs.rmSync(h.home, { recursive: true, force: true }));
 const legacyDir = join(h.home, 'legacy-hide-contact-feedback'); fs.mkdirSync(legacyDir); fs.writeFileSync(join(legacyDir, 'package.json'), JSON.stringify({ name: old }));
 const pkg = readPkg(h.dir); pkg.dependencies[old] = 'link:' + legacyDir;
 if (marker) { pkg.dsh.profile.workbenchComposition = marker; pkg.dsh.profile.bundles.push(SELF); }
 if (enabled) pkg.dsh.profile.bundles.push(old); writePkg(h.dir, pkg);
 const original = '# keep literal and disabled\n- id: "' + row + '"\n  name: "' + old + '"\n  disabled: true\n  config:\n    private: !!js doNotRun()\n';
 fs.writeFileSync(join(h.dir, 'cordis.patch.yml'), original);
 const invoke = () => run(['--dsh-home', h.home, '--pnpm', h.fake, '--skip-default-third-party'], { out() {}, err(s) { assert.fail(s); } });
 assert.equal(await invoke(), 0);
 const patch = fs.readFileSync(join(h.dir, 'cordis.patch.yml'), 'utf8');
 assert.ok(patch.includes('  name: "@ai4a/workbench-patches"\n  disabled: true\n  config:\n    private: !!js doNotRun()'));
 assert.equal(readPkg(h.dir).dsh.profile.bundles.includes(old), false);
 assert.equal(readPkg(h.dir).dependencies[old], pkg.dependencies[old], 'retain legacy dependency');
 const before = snapshot(h.dir); assert.equal(await invoke(), 0); assert.deepEqual(snapshot(h.dir), before);
});
test('legacy standalone enabled/disabled without overrides keeps opt-in semantics', () => {
 for (const selected of [true, false]) {
  const profile = { json: { dsh: { profile: {} } }, deps: { [old]: 'link:old' }, bundles: selected ? [old] : [] };
  const plan = compositionPlan(profile, plugins);
  const migrated = [...plan.before, ...plan.after].find(r => r.rowId === current);
  assert.equal(migrated.disabled, !selected);
 }
});
test('old row disabled-only override remains byte-identical and no toggle is inferred from migrated unselected dependency', () => {
 const profile = { json: { dsh: { profile: { workbenchComposition: 1 } } }, deps: { [old]: 'link:old' }, bundles: [SELF] };
 const plan = compositionPlan(profile, plugins); assert.deepEqual(plan.before, []); assert.deepEqual(plan.after, []);
 const original = '- id: "' + row + '"\n  disabled: true\n'; assert.equal(migratedPatch(original, plan), '- id: "' + current + '"\n  disabled: true\n', 'only the renamed id changes');
});
test('the removed hide-contact-feedback package: its row follows workbench-patches and the link to the deleted directory is dropped; repeat is idempotent', async t => {
 assert.equal(replacement.legacyNames.includes(old), true);
 const h = makeHome(); t.after(() => fs.rmSync(h.home, { recursive: true, force: true }));
 const pkg = readPkg(h.dir); pkg.dependencies[old] = 'link:' + join(replacement.dir, '../hide-contact-feedback');
 pkg.dsh.profile.workbenchComposition = 1; pkg.dsh.profile.bundles.push(SELF); writePkg(h.dir, pkg);
 fs.writeFileSync(join(h.dir, 'cordis.patch.yml'), '- id: "' + row + '"\n  name: "' + old + '"\n  disabled: false\n# keep\n- id: ui-chat\n  config:\n    private: !!js doNotRun()\n');
 const lines = [];
 const invoke = () => run(['--dsh-home', h.home, '--pnpm', h.fake, '--skip-default-third-party'], { out(s) { lines.push(s) }, err(s) { assert.fail(s); } });
 assert.equal(await invoke(), 0);
 assert.match(lines.join('\n'), /旧链接将移除：@dsh-local\/workbench-patches、@dsh-local\/hide-contact-feedback|旧链接将移除：@dsh-local\/hide-contact-feedback/);
 assert.equal(fs.readFileSync(join(h.dir, 'cordis.patch.yml'), 'utf8'), '- id: "' + current + '"\n  name: "@ai4a/workbench-patches"\n  disabled: false\n# keep\n- id: ui-chat\n  config:\n    private: !!js doNotRun()\n');
 assert.equal(readPkg(h.dir).dependencies[old], undefined);
 assert.equal(readPkg(h.dir).dependencies[replacement.name], 'link:' + replacement.dir);
 const before = snapshot(h.dir); assert.equal(await invoke(), 0); assert.deepEqual(snapshot(h.dir), before);
});
const renamed = plugins.find(p => p.id === 'account'), oldName = '@local/sub2api-balance';
test('merged ai2e-balance into account: old row override follows the new row, stale old link is dropped, repeat is idempotent', async t => {
 assert.deepEqual(componentRows(renamed), [{ rowId: 'account', moduleName: '@ai4a/account' }]);
 assert.deepEqual(renamed.legacyNames, ['@dsh-local/account', oldName, '@local/ai2e-balance']);
 const h = makeHome(); t.after(() => fs.rmSync(h.home, { recursive: true, force: true }));
 const pkg = readPkg(h.dir); pkg.dependencies[oldName] = 'link:' + join(renamed.dir, '../sub2api-balance');
 pkg.dsh.profile.workbenchComposition = 1; pkg.dsh.profile.bundles.push(SELF); writePkg(h.dir, pkg);
 fs.writeFileSync(join(h.dir, 'cordis.patch.yml'), '- id: "sub2api-balance"\n  name: "@local/sub2api-balance"\n  disabled: false\n# keep\n- id: ui-chat\n  config:\n    private: !!js doNotRun()\n');
 const lines = [];
 const invoke = () => run(['--dsh-home', h.home, '--pnpm', h.fake, '--skip-default-third-party'], { out(s) { lines.push(s) }, err(s) { assert.fail(s); } });
 assert.equal(await invoke(), 0);
 assert.match(lines.join('\n'), /旧链接将移除：@local\/sub2api-balance/);
 assert.equal(fs.readFileSync(join(h.dir, 'cordis.patch.yml'), 'utf8'), '- id: "account"\n  name: "@ai4a/account"\n  disabled: false\n# keep\n- id: ui-chat\n  config:\n    private: !!js doNotRun()\n');
 const after = readPkg(h.dir);
 assert.equal(after.dependencies[oldName], undefined);
 assert.equal(after.dependencies[renamed.name], 'link:' + renamed.dir);
 assert.deepEqual(after.dsh.profile.bundles, ['@deepseek-ai/dsh-base', SELF]);
 const before = snapshot(h.dir); assert.equal(await invoke(), 0); assert.deepEqual(snapshot(h.dir), before);
});
test('scope rename @dsh-local → @ai4a: old links, bundle selection and override module names move to the new names; repeat is idempotent', async t => {
 const h = makeHome(); t.after(() => fs.rmSync(h.home, { recursive: true, force: true }));
 const memory = plugins.find(p => p.id === 'team-memory'), arch = plugins.find(p => p.id === 'architecture-map');
 const pkg = readPkg(h.dir);
 pkg.dependencies['@dsh-local/workbench'] = 'link:' + plugins.find(p => p.self).dir;
 pkg.dependencies['@dsh-local/team-memory'] = 'link:' + memory.dir;
 pkg.dsh.profile.workbenchComposition = 1; pkg.dsh.profile.bundles.push('@dsh-local/workbench'); writePkg(h.dir, pkg);
 fs.writeFileSync(join(h.dir, 'cordis.patch.yml'), '- id: team-memory\n  name: "@dsh-local/team-memory"\n  config:\n    endpoint: https://memory.example\n- id: "@dsh-local/architecture-map:main"\n  disabled: true\n- id: ui-chat\n  config:\n    private: !!js doNotRun()\n');
 const invoke = () => run(['--dsh-home', h.home, '--pnpm', h.fake, '--skip-default-third-party'], { out() {}, err(s) { assert.fail(s); } });
 assert.equal(await invoke(), 0);
 assert.equal(fs.readFileSync(join(h.dir, 'cordis.patch.yml'), 'utf8'), '- id: team-memory\n  name: "@ai4a/team-memory"\n  config:\n    endpoint: https://memory.example\n- id: "@ai4a/architecture-map:main"\n  disabled: true\n- id: ui-chat\n  config:\n    private: !!js doNotRun()\n');
 const after = readPkg(h.dir);
 assert.equal(after.dependencies['@dsh-local/workbench'], undefined);
 assert.equal(after.dependencies['@dsh-local/team-memory'], undefined);
 assert.equal(after.dependencies[memory.name], 'link:' + memory.dir);
 assert.equal(after.dependencies[arch.name], 'link:' + arch.dir);
 assert.deepEqual(after.dsh.profile.bundles, ['@deepseek-ai/dsh-base', SELF]);
 const before = snapshot(h.dir); assert.equal(await invoke(), 0); assert.deepEqual(snapshot(h.dir), before);
});
test('renamed rows: unquoted and CRLF overrides are rewritten; other rows and similar ids are not', () => {
 const plan = { before: [], after: [], renames: [{ ids: ['sub2api-balance'], names: [oldName], rowId: 'account', moduleName: '@ai4a/account' }] };
 assert.equal(migratedPatch("- id: sub2api-balance\r\n  name: '@local/sub2api-balance'\r\n  disabled: true\r\n", plan), "- id: account\r\n  name: '@ai4a/account'\r\n  disabled: true\r\n");
 const untouched = '- id: sub2api-balance-x\n  disabled: true\n- id: other\n  name: "@local/sub2api-balance"\n';
 assert.equal(migratedPatch(untouched, plan), untouched);
});
