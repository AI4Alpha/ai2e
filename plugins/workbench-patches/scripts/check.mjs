import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildClient } from '../build.mjs';
const root = new URL('../', import.meta.url);
const files = ['maintenance/host-targets.mjs', 'test/host-targets.test.mjs', 'maintenance/host-collection-verify.mjs', 'maintenance/host-collection.mjs', 'test/host-collection.test.mjs', 'maintenance/isolated-host.mjs', 'test/isolated-host.test.mjs', 'index.js', 'client.js', 'src/client.src.js', 'build.mjs', 'maintenance/apply.mjs', 'scripts/check.mjs', 'scripts/check-release.mjs', 'test/maintenance.test.mjs', 'test/client.test.mjs', 'src/dom-journal.js', 'src/navigation.js', 'src/sidebar-dom.js', 'src/sidebar-client.js', 'test/navigation.test.mjs', 'test/sidebar-client.test.mjs', 'maintenance/sidebar-owner.mjs', 'maintenance/tab-order.mjs', 'test/tab-order.test.mjs', 'test/sidebar-owner.test.mjs', 'src/web-sidebar-dom.js', 'src/web-sidebar-client.js', 'test/web-sidebar.test.mjs', 'test/git-branch-menu.test.mjs'];
for (const file of files) { const result = spawnSync(process.execPath, ['--check', fileURLToPath(new URL(file, root))], { timeout: 30000, maxBuffer: 1024 * 1024, encoding: 'utf8' }); if (result.status !== 0) { console.error(result.stderr); process.exit(1); } }
if (fs.readFileSync(new URL('client.js', root), 'utf8') !== buildClient()) throw Error('client requires build');
const pkg = JSON.parse(fs.readFileSync(new URL('package.json', root))); if (!pkg.dsh.component || pkg.dsh.bundle || pkg.dependencies) throw Error('component boundary');
// rc.4 fallback registry discovers bare-name clients through this export.
if (createRequire(import.meta.url).resolve(pkg.name + '/package.json') !== fileURLToPath(new URL('package.json', root))) throw Error('client manifest export');
for (const lang of ['zh', 'en']) if (!JSON.parse(fs.readFileSync(new URL('locale/' + lang + '.json', root))).meta.title) throw Error('locale');
// The sidebar adapter recognises the Workbench account component by module id, never by bytes. A renamed id (or a catalog entry
// that no longer matches) would leave the adapter silently inactive, so the three places that name it must agree.
const { WEB_ACCOUNT_MODULE_ID, WORKBENCH_ACCOUNT_MARK } = await import('../src/web-sidebar-dom.js');
const host = await import('../index.js');
const accountPackage = JSON.parse(fs.readFileSync(new URL('../account/package.json', root), 'utf8')).name;
const catalog = JSON.parse(fs.readFileSync(new URL('../workbench/catalog.json', root), 'utf8'));
if (!catalog.plugins?.account) throw Error('sidebar adapter: the Workbench catalog has no "account" component');
if (accountPackage !== WEB_ACCOUNT_MODULE_ID) throw Error('sidebar adapter: plugins/account is "' + accountPackage + '" but the client recognises "' + WEB_ACCOUNT_MODULE_ID + '" (src/web-sidebar-dom.js)');
if (host.WEB_COMPONENT_SOURCES.account !== WEB_ACCOUNT_MODULE_ID || host.WORKBENCH_ACCOUNT_MARK !== WORKBENCH_ACCOUNT_MARK) throw Error('sidebar adapter: index.js and src/web-sidebar-dom.js disagree on the account module id');
console.log('workbench-patches check ok');
// One tab-order table (plugins/ui-kit/src/tab-order.js); the third-party patches must carry the same numbers.
const { TAB_ORDER } = await import('../../ui-kit/src/tab-order.js');
const { tabOrderProblems } = await import('../maintenance/tab-order.mjs');
const orderProblems = tabOrderProblems({ table: TAB_ORDER, patchDir: fileURLToPath(new URL('../maintenance/', import.meta.url)) });
if (orderProblems.length) throw Error('tab order: ' + orderProblems.join('; '));
