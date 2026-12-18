// Local-only transformation of the DSH 0.2.2-rc.3 sidebar (web). Never writes, imports, or runs the vendor input.
// The desktop rc.4 build lives in sidebar-owner.mjs and is not touched by this file.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Script } from 'node:vm';

export const WEB_OWNER_VERSION = '0.2.2-rc.3';
const INPUT = 'ca42b30e3baf3bb1503d93a35c83ae668a45643c2e51f24b4c01c412b7479b76';
export const WEB_OWNER_OUTPUT = '7de3a6385c026d6a424ab96a0dbe93d6212514da6575ea7de2cf28035ba88003';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const STOCK_ROW = 'ui-sidebar';
const STOCK_PACKAGE = '@deepseek-ai/dsh-client-ui-sidebar';
const OWNER_ROW = 'workbench-sidebar-owner';
const PATCH_ROW = '@dsh-local/hide-contact-feedback:main';
const PATCH_PACKAGE = '@dsh-local/workbench-patches';
const OWNER_SOURCE = './workbench-sidebar-owner/dsh-client-ui-sidebar/lib/index.js';

const SOURCE_FILES = Object.freeze({
  'package.json': '5da0b9be343e8888dc371d120a5f06f5b755f71143c2cb59ba156651657b31f3',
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

function replaceOnce(source, marker, replacement) {
  const index = source.indexOf(marker);
  if (index === -1 || index !== source.lastIndexOf(marker)) throw Error('Unexpected sidebar patch anchor: ' + marker.slice(0, 80));
  return source.slice(0, index) + replacement + source.slice(index + marker.length);
}

// The native panel list and More launcher as the reviewed rc.3 bytes spell them.
const LIST = 'panels.filter(({id})=>id===`plugins`||!hasEntryActions||!unpinned.includes(id)).map(({id,label})=>(0,react_jsx_runtime.jsx)(PanelRow,{id,label,wide,unpinLabel:t(`panels.unpin`,{name:label}),unpinTooltip:t(`panels.unpinTooltip`),canUnpin:hasEntryActions&&id!==`plugins`,setPinned,usePanelInfo,selectPanel,trackEntryClick,renderFactorySlot},id)),hasEntryActions&&(0,react_jsx_runtime.jsx)(PanelMoreMenu,{';
const ROOT = 'function SidebarRoot({collapsed,';

export function compileSidebarOwnerWeb(input, version) {
  if (version !== WEB_OWNER_VERSION) throw Error('Unsupported sidebar version');
  if (!Buffer.isBuffer(input) || sha256(input) !== INPUT) throw Error('Unsupported sidebar source fingerprint');
  let source = input.toString('utf8');
  const bridge = readFileSync(new URL('./sidebar-owner-web.fragment', import.meta.url), 'utf8');
  // The owner renders its own panel order and group; the native More launcher is never shown.
  source = replaceOnce(source, LIST, 'workbenchPanelList({panels,wide,usePanelInfo,selectPanel,trackEntryClick,renderFactorySlot}),false&&(0,react_jsx_runtime.jsx)(PanelMoreMenu,{');
  source = replaceOnce(source, ROOT, bridge + '\n' + ROOT);
  const output = Buffer.from(source);
  if (sha256(output) !== WEB_OWNER_OUTPUT) throw Error('Unexpected sidebar output fingerprint');
  new Script(source); // Syntax check only; no execution.
  return output;
}

// Produce a staged file map, not an installed package. The caller supplies a synchronous reader for the locally
// installed, unmodified release artifact.
export function buildSidebarOwnerWebSource(readMember) {
  const files = new Map();
  for (const [path, hash] of Object.entries(SOURCE_FILES)) {
    const input = readMember(path);
    if (!Buffer.isBuffer(input)) throw Error('Missing sidebar source member: ' + path);
    const bytes = Buffer.from(input);
    if (sha256(bytes) !== hash) throw Error('Unsupported sidebar source fingerprint: ' + path);
    files.set(path, bytes);
  }
  const manifest = JSON.parse(files.get('package.json'));
  files.set('lib/client.js', compileSidebarOwnerWeb(readMember('lib/client.js'), manifest.version));
  return files;
}

// Input is the composed, pre-activation profile roster. Both outputs are complete alternatives for the same overlay.
export function planSidebarOwnerWebOverlay({ profile, version, entries }) {
  if (profile !== 'web') throw Error('Web sidebar overlay is web only');
  if (version !== WEB_OWNER_VERSION) throw Error('Unsupported sidebar version');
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
    rollback: [{ ...original, disabled: false }, { ...patch, config: baseline }],
  };
}

// Write the staged files under <target>/dsh-client-ui-sidebar. Refuses to overwrite a different file.
export function stageSidebarOwnerWeb(files, target) {
  const base = join(target, 'dsh-client-ui-sidebar');
  for (const [path, bytes] of files) {
    const file = join(base, path);
    if (existsSync(file) && !readFileSync(file).equals(bytes)) throw Error('Refusing to overwrite a different staged file: ' + file);
  }
  for (const [path, bytes] of files) {
    const file = join(base, path);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, bytes, { mode: 0o600 });
  }
  return base;
}

// node maintenance/sidebar-owner-web.mjs stage <official sidebar package dir> <profile>/workbench-sidebar-owner
if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1] && process.argv[2] === 'stage') {
  const [from, to] = process.argv.slice(3);
  if (!from || !to) throw Error('usage: stage <official sidebar package dir> <target dir>');
  const staged = stageSidebarOwnerWeb(buildSidebarOwnerWebSource(path => readFileSync(join(from, path))), to);
  console.log('staged ' + staged);
}
