// Local-only transformation. Never writes, imports, or runs the vendor input.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { Script } from 'node:vm';

const VERSION = '0.2.1-rc.4';
const INPUT = '0885ceee108617456737ca4d56173a442e25fee896a4a1a3dfec3dd886504fb8';
const OUTPUT = 'd2f203aa0804c05004b32cd1da76639bf4b6c55b3dc6bb5b46c3a7556fd0914c';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const STOCK_ROW = 'ui-sidebar';
const STOCK_PACKAGE = '@deepseek-ai/dsh-client-ui-sidebar';
const OWNER_ROW = 'workbench-sidebar-owner';
const PATCH_ROW = '@dsh-local/hide-contact-feedback:main';
const PATCH_PACKAGE = '@dsh-local/workbench-patches';
const OWNER_SOURCE = './workbench-sidebar-owner/dsh-client-ui-sidebar/lib/index.js';

const SOURCE_FILES = Object.freeze({
  'package.json': 'cd4f3c94f7a96313d4990b79a97283b563addb33e05a70d340b817469a995033',
  'lib/index.js': 'be323c589cda4dbb7714df563ebb66f581a3d37ed2ab6859fed85fcebf970aea',
  'LICENSE': 'ebb4f09972aee8608be255debaf78451a68e95c290f55c240dec2ecfa16ea6be',
  'locale/de.json': '0ef103e44bbd4b3307c9b685c91401bb5fbc472d9be028897bf31749c32dc6e6',
  'locale/en.json': '741eed158e9d7ada56a85f9e72cfcb46463d5b75a4e4a6d5cf639b95e6960e96',
  'locale/es.json': '6dc506bee0746df55dfbef98f857fa7a304245182a08f00c57fa5d1f92d87aec',
  'locale/fr.json': 'cf842a46b1d7b932d24e184a2aa72a4e40df4bc7e338d68f0fe7209c852f31dd',
  'locale/ja.json': '191d098d5f1e7b1a6383d146f04ec3393bb8f738bd23474896601830f5962fc8',
  'locale/pt.json': '7c60eff5963c09bc2b0139bf667a312560554d3bb56baf8004af2bec50dcf661',
  'locale/ru.json': '43d4b6ee0711dd877a35091641732a34163585cd960564a927948032dd621d67',
  'locale/zh.json': '83830de09aa02a4a35d12380a5bc90cf60b0925ea44c62ca75d3a69b8e13e19a',
});

// Produce a staged file map, not an installed package. The caller supplies a
// synchronous reader for the locally installed, unmodified release artifact.
export function buildSidebarOwnerSource(readMember) {
  const files = new Map();
  for (const [path, hash] of Object.entries(SOURCE_FILES)) {
    const input = readMember(path);
    if (!Buffer.isBuffer(input)) throw Error('Missing sidebar source member: ' + path);
    const bytes = Buffer.from(input);
    if (sha256(bytes) !== hash) throw Error('Unsupported sidebar source fingerprint: ' + path);
    files.set(path, bytes);
  }
  const manifest = JSON.parse(files.get('package.json'));
  files.set('lib/client.js', compileSidebarOwner(readMember('lib/client.js'), manifest.version));
  return files;
}

// Input is the composed, pre-activation profile roster, not a list of patches.
// Both outputs are complete alternatives for the same overlay, never cumulative.
export function planSidebarOwnerOverlay({ profile, version, entries }) {
  if (profile !== 'desktop') throw Error('Sidebar overlay is desktop only');
  if (version !== VERSION) throw Error('Unsupported sidebar version');
  if (!Array.isArray(entries)) throw Error('Missing composed sidebar roster');
  const owners = entries.filter(row => row?.id === STOCK_ROW || row?.name === STOCK_PACKAGE);
  const [stock] = owners;
  if (owners.length !== 1 || stock.id !== STOCK_ROW || stock.name !== STOCK_PACKAGE
    || (stock.disabled !== undefined && stock.disabled !== false)
    || Object.keys(stock).some(key => !['id', 'name', 'disabled'].includes(key))
    || entries.some(row => row?.id === OWNER_ROW || row?.name === OWNER_SOURCE)) {
    throw Error('Unexpected or customized sidebar owner in baseline');
  }
  const components = entries.filter(row => row?.id === PATCH_ROW || row?.name === PATCH_PACKAGE);
  const [component] = components;
  if (components.length !== 1 || component.id !== PATCH_ROW || component.name !== PATCH_PACKAGE
    || (component.disabled !== undefined && component.disabled !== false)) {
    throw Error('Expected one enabled Workbench patches component');
  }
  const config = component.config === undefined ? {} : component.config;
  let baseline;
  try {
    if (Object.getPrototypeOf(config) !== Object.prototype
      || (config.sidebarPreview !== undefined && typeof config.sidebarPreview !== 'boolean')) throw Error();
    baseline = JSON.parse(JSON.stringify(config));
    // Overlay configs are serialized to disk. Refuse expressions and values
    // that would lose information instead of silently rewriting the baseline.
    if (!isDeepStrictEqual(config, baseline)) throw Error();
  } catch {
    throw Error('Cannot preserve baseline Workbench patches config');
  }
  const original = { id: STOCK_ROW, name: STOCK_PACKAGE };
  const patch = { id: PATCH_ROW, name: PATCH_PACKAGE };
  return {
    enable: [
      { ...original, disabled: true },
      { insert: [{ id: OWNER_ROW, name: OWNER_SOURCE }] },
      { ...patch, config: { ...structuredClone(baseline), sidebarPreview: true } },
    ],
    // rc.4 hot reconciliation preserves the current values if omitted.
    rollback: [{ ...original, disabled: false }, { ...patch, config: baseline }],
  };
}

function uniqueOffset(source, marker) {
  const index = source.indexOf(marker);
  if (index === -1 || index !== source.lastIndexOf(marker)) throw Error('Unexpected sidebar patch anchor: ' + marker);
  return index;
}

function replaceOnce(source, marker, replacement) {
  const index = uniqueOffset(source, marker);
  return source.slice(0, index) + replacement + source.slice(index + marker.length);
}

export function compileSidebarOwner(input, version) {
  if (version !== VERSION) throw Error('Unsupported sidebar version');
  if (!Buffer.isBuffer(input) || sha256(input) !== INPUT) throw Error('Unsupported sidebar source fingerprint');
  let source = input.toString('utf8');
  // Keep the original owner props (including permission-filtered rows and the
  // native analytics/navigation/pinning callbacks) without vendoring them.
  const from = uniqueOffset(source, 'entries: panels.filter(');
  const to = source.indexOf('\t'.repeat(7) + 'trackEntryClick,\n', from);
  if (to < 0) throw Error('Missing native sidebar action props');
  const props = source.slice(from, to).trim();
  const footer = 'renderSlot("sidebar.footer.action", { wide })';
  const showMore = 'hasEntryActions && (0, react_jsx_runtime.jsx)(PanelMoreMenu, {';
  const root = 'function SidebarRoot({ collapsed,';
  const readActions = 'const hasEntryActions = useEntryActions((registered) => registered);';
  const apply = 'function apply(ctx) {';
  const inject = 'const injectProps = () => ({';
  const bridge = readFileSync(new URL('./sidebar-owner.fragment', import.meta.url), 'utf8');
  // The owner renders its own panel order and group; the native More launcher is dropped.
  source = replaceOnce(source, showMore, '!ownerBridge && ' + showMore);
  const list = 'children: [panels.filter(({ id }) => id === "plugins" || !unpinned.includes(id)).map(';
  source = replaceOnce(source, list, 'children: [ownerBridge ? workbenchPanelList({ panels, migrated, wide, usePanelInfo, selectPanel, trackEntryClick, renderSlot }) : panels.filter(({ id }) => id === "plugins" || !unpinned.includes(id)).map(');
  source = replaceOnce(source, root, 'function SidebarRoot({ ownerBridge, collapsed,');
  source = replaceOnce(source, footer, '(0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment,{children:[' + footer + ',ownerBridge && (0, react_jsx_runtime.jsx)(WorkbenchActionsOverlay,{ ownerBridge, enabled: hasEntryActions, renderActions: onDismiss => renderSlot("sidebar.panellist.actions", {' + props + 'onDismiss}) })]})');
  source = replaceOnce(source, readActions, readActions + '\nconst migrated=react.useSyncExternalStore(ownerBridge.active.subscribe,ownerBridge.active.getSnapshot);');
  source = replaceOnce(source, inject, inject + '\nownerBridge,');
  source = replaceOnce(source, apply, bridge + '\n' + apply + '\nconst ownerBridge=createWorkbenchActionBridge(ctx);');
  const output = Buffer.from(source);
  if (sha256(output) !== OUTPUT) throw Error('Unexpected sidebar output fingerprint');
  new Script(source); // Syntax check only; no execution.
  return output;
}
