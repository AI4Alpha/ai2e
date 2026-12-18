import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
test('manager loads without maintenance sibling and reports missing maintenance only on patch read', async t => {
  const root = mkdtempSync(join(tmpdir(), 'wb-maintenance-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const pkg = join(root, 'workbench'); mkdirSync(pkg);
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({type:'module'}));
  cpSync(new URL('../lib', import.meta.url), join(pkg,'lib'), {recursive:true});
  const { WorkbenchManager } = await import(pathToFileURL(join(pkg,'lib/manager.js')));
  const manager = new WorkbenchManager({ dataDir: join(root,'data') });
  const status = manager.patchStatus(true);
  assert.equal(status[0].state, 'error');
  assert.match(status[0].error, /Cannot find module/);
  const injected = new WorkbenchManager({ dataDir: join(root,'data'), patches: () => [{pkg:'fixture',version:'1',state:'applied'}] });
  assert.equal(injected.patchStatus(true)[0].state, 'applied');
  // A relocated public target works; the manager must not assume maintenance/apply.mjs.
  const patches = join(root, 'workbench-patches'); mkdirSync(patches);
  writeFileSync(join(patches, 'package.json'), JSON.stringify({ name: '@dsh-local/workbench-patches', type: 'module', exports: { './maintenance': './public-entry.js' } }));
  writeFileSync(join(patches, 'public-entry.js'), "export function processPatches() { return [{pkg:'public-fixture',version:'1',state:'applied'}] }");
  assert.equal(manager.patchStatus(true)[0].pkg, 'public-fixture');
});
