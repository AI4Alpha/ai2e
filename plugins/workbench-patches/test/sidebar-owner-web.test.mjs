import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Script, runInNewContext } from 'node:vm';
import { WEB_OWNER_OUTPUT, buildSidebarOwnerWebSource, compileSidebarOwnerWeb, planSidebarOwnerWebOverlay } from '../maintenance/sidebar-owner-web.mjs';
import { compileSidebarOwner } from '../maintenance/sidebar-owner.mjs';
import { WEB_OWNER_SIDEBAR_HASH, WEB_SOURCE_PROFILES, supportsWebSidebarHashes } from '../src/web-sidebar-dom.js';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const OFFICIAL = process.env.WORKBENCH_SIDEBAR_OWNER_WEB_FIXTURE
  || '/usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-client-ui-sidebar/lib/client.js';
const have = existsSync(OFFICIAL) && sha256(readFileSync(OFFICIAL)) === 'ca42b30e3baf3bb1503d93a35c83ae668a45643c2e51f24b4c01c412b7479b76';
const skip = !have && 'the reviewed rc.3 sidebar is not installed';

test('web owner build rejects unknown sources, other versions and the desktop build rejects rc.3', () => {
  assert.throws(() => compileSidebarOwnerWeb(Buffer.from('not sidebar'), '0.2.2-rc.3'), /fingerprint/);
  assert.throws(() => compileSidebarOwnerWeb(Buffer.alloc(0), '0.2.1-rc.4'), /version/);
  if (have) assert.throws(() => compileSidebarOwner(readFileSync(OFFICIAL), '0.2.1-rc.4'), /fingerprint/, 'desktop rc.4 build never accepts the rc.3 bytes');
});

test('exact rc.3 bytes produce the reviewed owner client without modifying the source', { skip }, () => {
  const source = readFileSync(OFFICIAL);
  const original = Buffer.from(source);
  const candidate = compileSidebarOwnerWeb(source, '0.2.2-rc.3');
  assert.deepEqual(source, original);
  assert.deepEqual(compileSidebarOwnerWeb(source, '0.2.2-rc.3'), candidate);
  assert.equal(sha256(candidate), WEB_OWNER_OUTPUT);
  assert.doesNotThrow(() => new Script(candidate.toString('utf8')));
  const text = candidate.toString('utf8');
  assert.ok(text.includes('workbenchPanelList({panels,wide,usePanelInfo,selectPanel,trackEntryClick,renderFactorySlot}),false&&'), 'native More launcher is never rendered');
  const altered = Buffer.from(original);
  altered[altered.length - 1] ^= 1;
  assert.throws(() => compileSidebarOwnerWeb(altered, '0.2.2-rc.3'), /fingerprint/);
  assert.throws(() => compileSidebarOwnerWeb(candidate, '0.2.2-rc.3'), /fingerprint/, 'the output is not accepted as input');
});

test('the staged package keeps every other file byte for byte', { skip }, () => {
  const dir = new URL('file://' + OFFICIAL.replace(/lib\/client\.js$/, ''));
  const files = buildSidebarOwnerWebSource(path => readFileSync(new URL(path, dir)));
  assert.equal(sha256(files.get('lib/client.js')), WEB_OWNER_OUTPUT);
  for (const [path, bytes] of files) if (path !== 'lib/client.js') assert.deepEqual(bytes, readFileSync(new URL(path, dir)), path);
  assert.throws(() => buildSidebarOwnerWebSource(path => (path === 'package.json' ? Buffer.from('{}') : readFileSync(new URL(path, dir)))), /fingerprint.*package.json/);
});

// The injected panel list, run against stand-ins for the sidebar's own parts.
const listFor = ids => {
  const fragment = readFileSync(new URL('../maintenance/sidebar-owner-web.fragment', import.meta.url), 'utf8');
  const jsx = (type, props, key) => ({ type, props, key });
  const sandbox = { react_jsx_runtime: { jsx, jsxs: jsx }, PanelRow: 'PanelRow', react: {}, _deepseek_ai_dsh_client_ui_primitives: {}, SidebarRoot_module_css_default: {}, clsx: () => '', document: { documentElement: { lang: 'zh-CN' } }, PANELS: ids.map(id => ({ id, label: id })), out: null };
  runInNewContext(fragment + '\nout = workbenchPanelList({ panels: PANELS, wide: true, usePanelInfo: () => {}, selectPanel: () => {}, trackEntryClick: () => {}, renderFactorySlot: () => null });', sandbox);
  // Back to plain data: the sandbox arrays belong to another realm.
  return JSON.parse(JSON.stringify(sandbox.out.map(node => (node.type === 'PanelRow' ? node.props.id : node.props.entries.map(e => e.id)))));
};

// The Agent Teams console, plugin market ('dsh-market'), context insights ('dsh-context') and team memory entries are never shown in either build.
test('panel list: review is the first row above the group, then the fixed order, then every other panel; absent plugins are skipped', () => {
  const all = ['mnemon', '@dsh-local/linear-agent:page', 'plugins', '@dsh-local/monitor-panel:page', 'dsh-context', '@dsh-local/workflow:page', '@dsh-local/review:board', '@dsh-local/config-board:board', '@dsh-local/experiment-board:board', 'schedules', '@dsh-local/connector:page', '@dsh-local/ledger:page', 'agent-teams-console', 'dsh-market', '@dsh-local/team-memory:memory'];
  assert.deepEqual(listFor(all), [
    '@dsh-local/review:board',
    ['@dsh-local/experiment-board:board', '@dsh-local/config-board:board', '@dsh-local/monitor-panel:page', '@dsh-local/connector:page', '@dsh-local/ledger:page'],
    '@dsh-local/workflow:page', 'mnemon', 'schedules', '@dsh-local/linear-agent:page', 'plugins',
  ]);
  assert.deepEqual(listFor(['mnemon', '@dsh-local/experiment-board:board', 'plugins']), [['@dsh-local/experiment-board:board'], 'mnemon', 'plugins'], 'without the review plugin the group still works');
  assert.deepEqual(listFor(['@dsh-local/review:board', 'mnemon']), ['@dsh-local/review:board', 'mnemon'], 'review alone: a row, no empty group');
  assert.deepEqual(listFor(['mnemon', 'plugins']), ['mnemon', 'plugins'], 'no panels of ours: nothing is grouped');
  assert.deepEqual(listFor([]), []);
});

const sidebar = Object.freeze({ id: 'ui-sidebar', name: '@deepseek-ai/dsh-client-ui-sidebar' });
const workbench = Object.freeze({ id: '@dsh-local/hide-contact-feedback:main', name: '@dsh-local/workbench-patches', disabled: false });
const plan = (entries = [sidebar, workbench], options = {}) => planSidebarOwnerWebOverlay({ profile: 'web', version: '0.2.2-rc.3', entries, ...options });

test('web overlay replaces only the sidebar owner and restores the preview config on rollback', () => {
  const candidate = { id: 'workbench-sidebar-owner', name: './workbench-sidebar-owner/dsh-client-ui-sidebar/lib/index.js' };
  assert.deepEqual(plan([sidebar, { ...workbench, config: { sidebarPreview: true, untouched: 1 } }]), {
    enable: [{ ...sidebar, disabled: true }, { insert: [candidate] }, { id: workbench.id, name: workbench.name, config: { sidebarPreview: true, untouched: 1 } }],
    rollback: [{ ...sidebar, disabled: false }, { id: workbench.id, name: workbench.name, config: { sidebarPreview: true, untouched: 1 } }],
  });
  assert.deepEqual(plan().rollback.at(-1).config, {});
});

test('web overlay refuses desktop, other releases, ambiguous owners and customized baselines', () => {
  assert.throws(() => plan(undefined, { profile: 'desktop' }), /web/);
  assert.throws(() => plan(undefined, { version: '0.2.1-rc.4' }), /version/);
  for (const entries of [[], [sidebar, sidebar, workbench], [{ ...sidebar, disabled: true }, workbench], [{ ...sidebar, config: { custom: true } }, workbench], [sidebar, workbench, { id: 'workbench-sidebar-owner', name: 'x' }]]) {
    assert.throws(() => plan(entries), /sidebar/);
  }
  for (const entries of [[sidebar], [sidebar, workbench, workbench], [sidebar, { ...workbench, disabled: true }]]) assert.throws(() => plan(entries), /Workbench/);
});

// What the client-module registry serves for one module: the bundle without its source-map trailer, newline-terminated,
// followed by ";\n" (dsh-client-modules buildComboScript). The adapter hashes those bytes.
const published = bytes => sha256(Buffer.from(bytes.toString('utf8').replace(/(?:\r?\n)?\/\/# sourceMappingURL=[^\r\n]*(?:\r?\n)?$/, '').replace(/(?!\n)$/, '\n') + ';\n'));

test('the web adapter accepts the owner sidebar by its published bytes, next to the native one, for rc.3 only', { skip }, () => {
  assert.equal(published(compileSidebarOwnerWeb(readFileSync(OFFICIAL), '0.2.2-rc.3')), WEB_OWNER_SIDEBAR_HASH);
  assert.equal(published(readFileSync(OFFICIAL)), '301a6f64473236589323616ffa17112e347fe2b18348a936ad011e1b29450152', 'the derivation reproduces the reviewed native hash');
  const account = WEB_SOURCE_PROFILES['0.2.2-rc.3'].account[0];
  assert.equal(supportsWebSidebarHashes({ sidebar: WEB_OWNER_SIDEBAR_HASH, account }, '0.2.2-rc.3'), true);
  assert.equal(supportsWebSidebarHashes({ sidebar: '301a6f64473236589323616ffa17112e347fe2b18348a936ad011e1b29450152', account }, '0.2.2-rc.3'), true);
  assert.equal(supportsWebSidebarHashes({ sidebar: WEB_OWNER_SIDEBAR_HASH, account }, '0.2.1-rc.4'), false, 'desktop keeps its own reviewed list');
  assert.equal(supportsWebSidebarHashes({ sidebar: '0'.repeat(64), account }, '0.2.2-rc.3'), false);
});

// The desktop (rc.4) fragment orders panels the same way: review first, then the group, then the fixed order.
test('rc.4 fragment: review is the first row above the group, then the fixed order, then every other panel', () => {
  const fragment = readFileSync(new URL('../maintenance/sidebar-owner.fragment', import.meta.url), 'utf8');
  const jsx = (type, props, key) => ({ type, props, key });
  const ids = ['mnemon', '@dsh-local/linear-agent:page', 'plugins', '@dsh-local/monitor-panel:page', 'dsh-context', '@dsh-local/workflow:page', '@dsh-local/review:board', '@dsh-local/config-board:board', '@dsh-local/experiment-board:board', 'schedules', '@dsh-local/connector:page', '@dsh-local/ledger:page', 'agent-teams-console', 'dsh-market', '@dsh-local/team-memory:memory'];
  const sandbox = { react_jsx_runtime: { jsx, jsxs: jsx }, PanelRow: 'PanelRow', react: {}, _deepseek_ai_dsh_client_ui_primitives: {}, SidebarRoot_module_css_default: {}, clsx: () => '', document: { documentElement: { lang: 'zh-CN' } }, PANELS: ids.map(id => ({ id, label: id })), out: null };
  // The rc.4 list also hides Plugins once the account menu carries it ("migrated"); here it is not migrated.
  runInNewContext(fragment + '\nout = workbenchPanelList({ panels: PANELS, migrated: false, wide: true, usePanelInfo: () => {}, selectPanel: () => {}, trackEntryClick: () => {}, renderSlot: () => null });', sandbox);
  const rows = JSON.parse(JSON.stringify(sandbox.out.map(node => (node.type === 'PanelRow' ? node.props.id : node.props.entries.map(e => e.id)))));
  assert.deepEqual(rows, ['@dsh-local/review:board', ['@dsh-local/experiment-board:board', '@dsh-local/config-board:board', '@dsh-local/monitor-panel:page', '@dsh-local/connector:page', '@dsh-local/ledger:page'], '@dsh-local/workflow:page', 'mnemon', 'schedules', '@dsh-local/linear-agent:page', 'plugins']);
});
