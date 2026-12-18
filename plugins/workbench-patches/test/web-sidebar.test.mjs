import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { activateWebSidebar, matchesWebSidebarSources, webSidebarMismatch } from '../src/web-sidebar-client.js';
import { mountWebSidebarDom, supportsWebSidebarHashes, unpinnedWebSidebarVersions, WEB_OWNER_SIDEBAR_HASH, WEB_SOURCE_PROFILES } from '../src/web-sidebar-dom.js';
import { readWebSidebarSources, readSidebarSources, apply, WORKBENCH_ACCOUNT_MARK } from '../index.js';
import { sha256 } from '../maintenance/apply.mjs';

// Reviewed fingerprints of one release: its first sidebar variant and the Workbench account marker.
const hashesOf = (version, variant = 0) => ({ sidebar: WEB_SOURCE_PROFILES[version].sidebar[variant], account: WEB_SOURCE_PROFILES[version].account[0] });
const WEB_SOURCE_HASHES = hashesOf('0.2.2-rc.3');
// Minimal DOM: only the structure and the selector forms the adapter uses.
const COMPOUND = /^([a-z]+)?((?:\.[\w-]+)*)((?:\[[^\]]+\])*)$/;
class Element {
  constructor(tagName, attrs = {}) { this.tagName = tagName.toUpperCase(); this.attrs = new Map(Object.entries(attrs)); this.children = []; this.parentElement = null; this.listeners = []; this.styles = new Map(); this.text = ''; }
  get className() { return this.attrs.get('class') ?? ''; }
  set className(value) { this.attrs.set('class', value); }
  get classList() { const names = this.className.split(/\s+/).filter(Boolean); return { contains: name => names.includes(name) }; }
  get isConnected() { let node = this; while (node.parentElement) node = node.parentElement; return node.tagName === 'BODY'; }
  get nextElementSibling() { const list = this.parentElement?.children ?? []; return list[list.indexOf(this) + 1] ?? null; }
  get style() { return { setProperty: (key, value) => this.styles.set(key, value), getPropertyValue: key => this.styles.get(key) ?? '', getPropertyPriority: () => '', removeProperty: key => this.styles.delete(key) }; }
  set textContent(value) { this.text = value; }
  get textContent() { return this.text; }
  getAttribute(name) { return this.attrs.get(name) ?? null; }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  removeAttribute(name) { this.attrs.delete(name); }
  addEventListener(type, fn) { this.listeners.push([type, fn]); }
  click() { for (const [type, fn] of this.listeners) if (type === 'click') fn(); }
  append(...nodes) { for (const node of nodes) this.insertBefore(node, null); }
  insertBefore(node, ref) { node.remove(); const at = ref ? this.children.indexOf(ref) : this.children.length; this.children.splice(at, 0, node); node.parentElement = this; return node; }
  remove() { if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); this.parentElement = null; }
  matches(compound) {
    const [, tag, classes, attrs] = COMPOUND.exec(compound) ?? [];
    if (tag && this.tagName !== tag.toUpperCase()) return false;
    for (const name of classes.split('.').filter(Boolean)) if (!this.classList.contains(name)) return false;
    for (const [, key, op, value] of (attrs ?? '').matchAll(/\[([\w:-]+)(?:(\*?=)"([^"]*)")?\]/g)) {
      const actual = this.getAttribute(key);
      if (actual === null || (op === '=' && actual !== value) || (op === '*=' && !actual.includes(value))) return false;
    }
    return true;
  }
  querySelectorAll(selector) {
    if (selector.startsWith(':scope > ')) return this.children.filter(child => child.matches(selector.slice(9)));
    const found = [], walk = node => { for (const child of node.children) { if (child.matches(selector)) found.push(child); walk(child); } };
    walk(this);
    return found;
  }
}
function world({ plugins = true, toolbox = true, bookmarks = false, panelShape = 'ok', rows = 'wrapped', labels = { plugins: '插件', toolbox: '工具箱' } } = {}) {
  const body = new Element('body');
  const document = {
    body, events: [], created: 0,
    createElement: tag => { document.created++; return new Element(tag); },
    querySelectorAll: selector => body.querySelectorAll(selector),
    dispatchEvent(event) { document.events.push(event.key); if (event.key === 'Escape') closePanel(); },
  };
  const frames = [], observers = [];
  document.defaultView = {
    MutationObserver: class { constructor(fn) { this.fn = fn; observers.push(this); } observe() {} disconnect() { this.gone = true; } },
    KeyboardEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    requestAnimationFrame: fn => frames.push(fn),
  };
  const nav = new Element('nav', { class: 'hHd-Xa_panelList', 'aria-label': '全局面板' });
  // rc.3 wraps each row in an entry element; rc.4 puts the row button directly in the nav.
  const entryOf = label => {
    const button = new Element('button', { class: 'panelRow', 'aria-label': label });
    if (rows === 'direct') return button;
    const entry = new Element('div', { class: 'panelEntry' }); entry.append(button); return entry;
  };
  const pluginsRow = entryOf(labels.plugins), cronRow = entryOf('自动化任务');
  nav.append(pluginsRow, cronRow);
  const slot = new Element('div', { 'data-slot': 'sidebar.footer.action' });
  const footerButton = new Element('button', { class: 'dsh-mcp-footer-action' });
  let footerClicks = 0; footerButton.addEventListener('click', () => footerClicks++);
  slot.append(footerButton);
  // dsh-bookmarks' own footer action ("收藏中心"); it has no open API, so its button is the action.
  const bookmarksButton = new Element('button', { class: 'dshbm_footerAction' });
  let bookmarkClicks = 0; bookmarksButton.addEventListener('click', () => bookmarkClicks++);
  if (bookmarks) slot.append(bookmarksButton);
  const account = new Element('div', { class: 'dsh-account' });
  const trigger = new Element('button', { class: 'dsh-account-trigger', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' });
  account.append(trigger);
  body.append(nav, slot, account);
  let panel;
  const notify = () => observers.filter(o => !o.gone).forEach(o => o.fn());
  function openPanel() {
    trigger.setAttribute('aria-expanded', 'true'); trigger.setAttribute('aria-controls', ':r1:');
    panel = new Element('section', { class: 'dsh-account-panel', role: 'dialog', id: ':r1:' });
    const header = new Element('div', { class: 'dsh-account-panel-header' });
    const rows = ['刷新账号', '退出登录'].map(() => new Element('button', { class: 'dsh-account-action' }));
    const rule = new Element('hr', { class: panelShape === 'ok' ? 'dsh-account-separator' : 'other' });
    const settings = new Element('button', { class: 'dsh-account-action' });
    panel.append(header, ...rows, rule, settings);
    account.append(panel);
    notify();
    return panel;
  }
  function closePanel() { trigger.setAttribute('aria-expanded', 'false'); trigger.removeAttribute('aria-controls'); panel?.remove(); panel = undefined; notify(); }
  const state = { plugins, toolbox, opened: [], toolboxOpens: 0 };
  const services = { labels };
  const options = {
    document, version: '0.2.2-rc.3', sourceHashes: WEB_SOURCE_HASHES,
    entries: () => [{ id: 'plugins', label: labels.plugins }, { id: 'schedules', label: '自动化任务' }],
    mainIds: () => ['plugins', 'schedules'],
    labels: () => labels,
    canOpenPlugins: () => state.plugins, openPlugins: () => state.opened.push('plugins'),
    toolbox: { available: () => state.toolbox, open: () => { state.toolboxOpens++; return true; } },
    subscribe: () => () => {},
  };
  const flush = () => new Promise(resolve => queueMicrotask(resolve));
  return { body, document, nav, pluginsRow, cronRow, slot, footerButton, bookmarksButton, bookmarkClicks: () => bookmarkClicks, trigger, account, openPanel, closePanel, get panel() { return panel; }, state, options, frames, observers, flush, services, footerClicks: () => footerClicks };
}
const visible = el => el.getAttribute === undefined || el.style.getPropertyValue('display') !== 'none';
const menu = w => w.panel.children.find(child => child.getAttribute('data-workbench-menu-actions') !== null);

test('adapter refuses other host versions, other fingerprints and mounts nothing', () => {
  const forbidden = new Proxy({}, { get() { throw Error('DOM must not be read'); } });
  const diagnostics = [];
  for (const patch of [{ version: '0.2.2-rc.4' }, { version: '0.2.1' }, { version: 'constructor' }, { version: undefined }, { version: '0.2.1-rc.4' }, { version: '0.2.2-rc.3', sourceHashes: hashesOf('0.2.1-rc.4') }, { sourceHashes: { ...WEB_SOURCE_HASHES, account: 'x' } }, { sourceHashes: { ...WEB_SOURCE_HASHES, sidebar: 'x' } }, { sourceHashes: undefined }]) {
    const mounted = mountWebSidebarDom({ ...world().options, document: forbidden, ...patch, onDiagnostic: d => diagnostics.push(d) });
    assert.equal(mounted.supported, false);
    mounted.dispose();
  }
  assert.deepEqual(diagnostics, Array(9).fill('unsupported-ui-source'));
});

test('activation requires the exact release, both module revisions and the reviewed fingerprints', () => {
  const ids = ['@deepseek-ai/dsh-client-ui-sidebar', '@dsh-local/account'];
  const sources = { version: '0.2.2-rc.3', sourceHashes: WEB_SOURCE_HASHES, revisions: { [ids[0]]: 'a', [ids[1]]: 'b' } };
  const manifest = { release: { version: '0.2.2-rc.3' }, modules: ids.map((id, i) => ({ id, rev: 'ab'[i] })) };
  assert.equal(matchesWebSidebarSources(sources, manifest), true);
  assert.equal(matchesWebSidebarSources(sources, { ...manifest, release: { version: '0.2.1-rc.4' } }), false);
  // rc.3 fingerprints never validate under rc.4, nor the other way round.
  assert.equal(matchesWebSidebarSources({ ...sources, version: '0.2.1-rc.4' }, { ...manifest, release: { version: '0.2.1-rc.4' } }), false);
  assert.equal(matchesWebSidebarSources({ ...sources, sourceHashes: hashesOf('0.2.1-rc.4') }, manifest), false);
  for (const variant of [0, 1]) {
    const rc4 = { version: '0.2.1-rc.4', sourceHashes: hashesOf('0.2.1-rc.4', variant), revisions: sources.revisions };
    assert.equal(matchesWebSidebarSources(rc4, { ...manifest, release: { version: '0.2.1-rc.4' } }), true, 'rc.4 native and owner sidebar');
  }
  assert.equal(matchesWebSidebarSources(sources, { ...manifest, modules: [manifest.modules[0]] }), false);
  assert.equal(matchesWebSidebarSources(sources, { ...manifest, modules: [{ id: ids[0], rev: 'changed' }, manifest.modules[1]] }), false);
  assert.equal(matchesWebSidebarSources({ ...sources, sourceHashes: { ...WEB_SOURCE_HASHES, account: 'changed' } }, manifest), false);
  // A mismatching page never reads or writes the DOM, even when every service exists.
  const forbidden = new Proxy({}, { get(target, key) { if (typeof key === 'symbol') return target[key]; assert.fail('DOM read: ' + String(key)); }, set(target, key, value) { target[key] = value; return true; } });
  const services = { modules: { manifest: { ...manifest, release: { version: '0.2.1-rc.4' } }, entries: { state: { getSnapshot: () => ({ syncing: false, failures: [] }), subscribe: () => () => {} } } } };
  const stop = activateWebSidebar({ get: name => services[name], slots: { subscribe: () => () => {}, entriesOfSlot: () => [] } }, sources, forbidden);
  stop();
  assert.equal(activateWebSidebar({}, sources, forbidden), undefined);
});

test('rc.4 rows are direct children of the nav; the row button itself is hidden and restored', async () => {
  for (const variant of [0, 1]) {
    const w = world({ rows: 'direct' }); const mounted = mountWebSidebarDom({ ...w.options, version: '0.2.1-rc.4', sourceHashes: hashesOf('0.2.1-rc.4', variant) });
    assert.equal(mounted.supported, true);
    assert.equal(visible(w.pluginsRow), false); assert.equal(visible(w.cronRow), true); assert.equal(visible(w.footerButton), false);
    assert.equal(w.pluginsRow.parentElement, w.nav, 'not reparented');
    w.openPanel(); await w.flush(); await w.flush();
    assert.deepEqual(menu(w).children.map(b => b.textContent), ['插件', '工具箱']);
    mounted.dispose();
    assert.equal(visible(w.pluginsRow), true); assert.equal(visible(w.footerButton), true);
  }
});

test('support is a per-release lookup, not a prototype property', () => {
  assert.equal(supportsWebSidebarHashes(hashesOf('0.2.2-rc.3'), '0.2.2-rc.3'), true);
  assert.equal(supportsWebSidebarHashes(hashesOf('0.2.1-rc.4', 1), '0.2.1-rc.4'), true);
  assert.equal(supportsWebSidebarHashes(hashesOf('0.2.1-rc.4'), '0.2.2-rc.3'), false);
  for (const version of ['toString', '__proto__', 'constructor', '', undefined, 3]) assert.equal(supportsWebSidebarHashes(hashesOf('0.2.2-rc.3'), version), false);
});

test('entries leave the sidebar and appear in the account panel; their actions are kept', async () => {
  const w = world(); const mounted = mountWebSidebarDom(w.options);
  // Collapsed from the first paint, before the account panel is ever opened.
  assert.equal(visible(w.pluginsRow), false); assert.equal(visible(w.footerButton), false); assert.equal(visible(w.cronRow), true);
  w.openPanel(); await w.flush(); await w.flush();
  const actions = menu(w);
  assert.deepEqual(actions.children.map(b => b.textContent), ['插件', '工具箱']);
  assert.equal(actions.nextElementSibling, w.panel.children.at(-1), 'inserted right before Settings');
  assert.equal(actions.children[0].className, 'dsh-account-action');
  // Native nodes stay at their own parents; nothing is reparented.
  assert.equal(w.pluginsRow.parentElement, w.nav); assert.equal(w.footerButton.parentElement, w.slot);
  actions.children[0].click();
  assert.deepEqual(w.document.events, ['Escape']); assert.equal(w.panel, undefined);
  assert.deepEqual(w.state.opened, [], 'the page opens after the panel settled');
  w.frames.shift()(); assert.deepEqual(w.state.opened, ['plugins']);
  // The original toolbox control keeps its own action and the new row reaches the same overlay service.
  w.footerButton.click(); assert.equal(w.footerClicks(), 1);
  w.openPanel(); await w.flush(); await w.flush();
  menu(w).children[1].click(); w.frames.shift()();
  assert.equal(w.state.toolboxOpens, 1);
  mounted.dispose();
});

test('without a capability the native entry stays and the row is not offered', async () => {
  const w = world({ plugins: false, toolbox: false }); const mounted = mountWebSidebarDom(w.options);
  assert.equal(visible(w.pluginsRow), true); assert.equal(visible(w.footerButton), true);
  w.openPanel(); await w.flush(); await w.flush();
  assert.equal(menu(w), undefined);
  // A capability that appears later takes over; one that disappears gives the entry back.
  w.state.toolbox = true; w.observers[0].fn(); await w.flush();
  assert.equal(visible(w.footerButton), false); assert.deepEqual(menu(w).children.map(b => b.textContent), ['工具箱']); assert.equal(visible(w.pluginsRow), true);
  w.state.toolbox = false; w.observers[0].fn(); await w.flush();
  assert.equal(visible(w.footerButton), true); assert.equal(menu(w), undefined);
  mounted.dispose();
});

test('an account panel that is not the reviewed shape gets nothing and the sidebar entries return', async () => {
  const w = world({ panelShape: 'changed' }); const diagnostics = [];
  const mounted = mountWebSidebarDom({ ...w.options, onDiagnostic: d => diagnostics.push(d) });
  assert.equal(visible(w.pluginsRow), false);
  w.openPanel(); await w.flush(); await w.flush();
  assert.equal(menu(w), undefined); assert.deepEqual(diagnostics, ['unsupported-account-menu']);
  assert.equal(visible(w.pluginsRow), true); assert.equal(visible(w.footerButton), true);
  mounted.dispose();
});

test('an ambiguous panel label or a second account control is never touched', async () => {
  const w = world(); w.options.entries = () => [{ id: 'plugins', label: '插件' }, { id: 'other', label: '插件' }];
  const mounted = mountWebSidebarDom(w.options);
  assert.equal(visible(w.pluginsRow), true); assert.equal(visible(w.footerButton), false);
  w.body.append(new Element('div', { class: 'dsh-account' }));
  w.observers[0].fn(); await w.flush();
  assert.equal(visible(w.footerButton), true, 'two account roots: the adapter withdraws');
  mounted.dispose();
});

test('dispose and a stale revision restore the host DOM and remove the panel rows', async () => {
  const w = world(); let current = true; const mounted = mountWebSidebarDom({ ...w.options, isCurrent: () => current });
  w.openPanel(); await w.flush(); await w.flush();
  assert.ok(menu(w));
  current = false; w.observers[0].fn(); await w.flush();
  assert.equal(menu(w), undefined); assert.equal(visible(w.pluginsRow), true); assert.equal(visible(w.footerButton), true);
  current = true; w.observers[0].fn(); await w.flush(); w.closePanel(); w.openPanel(); await w.flush(); await w.flush();
  assert.ok(menu(w)); assert.equal(visible(w.pluginsRow), false);
  mounted.dispose();
  assert.equal(menu(w), undefined); assert.equal(visible(w.pluginsRow), true); assert.equal(visible(w.footerButton), true);
  assert.equal(w.observers[0].gone, true);
});

test('the Workbench-account variant is read for reviewed releases only; desktop falls back to it when the official account module is gone', async () => {
  const ai4a = ['@deepseek-ai/dsh-client-ui-sidebar', '@dsh-local/account'];
  const official = ['@deepseek-ai/dsh-client-ui-sidebar', '@deepseek-ai/dsh-client-ui-settings-account'];
  const registry = (version, ids = ai4a) => {
    const rows = ids.map((id, i) => ({ id, rev: 'r' + i, url: 'plugins/??' + id + '/client.js&rev=r' + i }));
    return { graph: (graph => () => graph)({ release: { version }, entries: rows }), async fetchBundle(request) {
      const row = rows.find(({ url }) => request.url === 'http://dsh.invalid/' + url);
      return new Response(row.id + ';\n//# sourceMappingURL=??' + row.id + '/client.js.map&rev=' + row.rev + '\n');
    } };
  };
  for (const version of ['0.2.2-rc.5', '0.2.2-rc.3', '0.2.1-rc.4']) {
    assert.deepEqual(await readWebSidebarSources(registry(version)), { version, sourceHashes: { sidebar: sha256(ai4a[0] + ';\n'), account: WORKBENCH_ACCOUNT_MARK }, revisions: { [ai4a[0]]: 'r0', [ai4a[1]]: 'r1' } });
  }
  for (const version of ['0.2.2-rc.4', '0.2.2', '0.2.1']) assert.equal(await readWebSidebarSources(registry(version)), null);
  assert.equal(await readSidebarSources(registry('0.2.2-rc.3', official)), null, 'the official-account reader does not accept the web release');
  assert.equal(await readWebSidebarSources(registry('0.2.1-rc.4', official)), null, 'without the Workbench account component there is no web variant');
  // The standalone third-party package is no longer recognised: it must never satisfy the account slot.
  assert.equal(await readWebSidebarSources(registry('0.2.2-rc.3', ['@deepseek-ai/dsh-client-ui-sidebar', 'ai4a-dsh-account'])), null);
  assert.equal(await readWebSidebarSources(), null);
  const serve = async (profile, config, reg) => {
    let route; apply({ effect(fn) { fn(); }, connection: { fetch: { register(r) { route = r; } } }, get: name => name === 'profileContext' ? profile : reg }, config);
    return (await route.fetch()).json();
  };
  const web = { name: 'web', dir: '/nonexistent' }, desktop = { name: 'desktop', dir: '/nonexistent' };
  assert.equal((await serve(web, { sidebarPreview: true }, registry('0.2.2-rc.3'))).runtime.webSidebar.version, '0.2.2-rc.3');
  assert.equal((await serve(web, { sidebarPreview: true }, registry('0.2.1-rc.4'))).runtime.webSidebar.version, '0.2.1-rc.4');
  assert.equal((await serve(web, {}, registry('0.2.2-rc.3'))).runtime.webSidebar, undefined);
  assert.equal((await serve({ name: 'other', dir: '/nonexistent' }, { sidebarPreview: true }, registry('0.2.2-rc.3'))).runtime.webSidebar, undefined);
  assert.equal((await serve(web, { sidebarPreview: true }, registry('0.2.2-rc.3'))).supported, false, 'web never takes the desktop feedback path');
  // Desktop: the Workbench account component replaced the official account module, so the web variant carries the proof; the feedback path stays desktop's.
  const withAi4a = await serve(desktop, { sidebarPreview: true }, registry('0.2.1-rc.4'));
  assert.equal(withAi4a.supported, true); assert.equal(withAi4a.runtime.sidebar, null); assert.equal(withAi4a.runtime.webSidebar.version, '0.2.1-rc.4');
  // Desktop with the official account module keeps its own variant and never offers the Workbench-account one.
  const native = await serve(desktop, { sidebarPreview: true }, registry('0.2.1-rc.4', official));
  assert.equal(native.runtime.sidebar.version, '0.2.1-rc.4'); assert.equal(native.runtime.webSidebar, undefined);
});

test('bookmarks join the account panel between Plugins and Toolbox; the footer entry is hidden and its toggle is the action', async () => {
  const w = world({ bookmarks: true }); w.document.documentElement = { lang: 'zh-CN' }; const mounted = mountWebSidebarDom(w.options);
  assert.equal(visible(w.bookmarksButton), false, 'the native 收藏中心 entry moves into the panel');
  assert.equal(visible(w.footerButton), false);
  assert.equal(visible(w.slot), false, 'a footer strip with every action moved leaves no empty row');
  w.openPanel(); await w.flush(); await w.flush();
  const actions = menu(w);
  assert.deepEqual(actions.children.map(b => b.textContent), ['插件', '收藏', '工具箱']);
  actions.children[1].click(); w.frames.shift()();
  assert.equal(w.bookmarkClicks(), 1, 'the bookmarks toggle opens the center');
  assert.deepEqual(w.state.opened, []);
  mounted.dispose();
  assert.equal(visible(w.bookmarksButton), true); assert.equal(visible(w.slot), true, 'dispose gives the footer back');
});

test('without dsh-bookmarks nothing about bookmarks appears; the strip stays while another action still shows', async () => {
  const w = world({ bookmarks: false, toolbox: false }); const mounted = mountWebSidebarDom(w.options);
  w.openPanel(); await w.flush(); await w.flush();
  assert.deepEqual(menu(w).children.map(b => b.textContent), ['插件']);
  const kept = world({ bookmarks: true, toolbox: false }); const m2 = mountWebSidebarDom(kept.options);
  assert.equal(visible(kept.bookmarksButton), false);
  assert.equal(visible(kept.footerButton), true, 'the toolbox entry stays native without its provider');
  assert.equal(visible(kept.slot), true, 'the strip still holds a visible action');
  mounted.dispose(); m2.dispose();
});

test('the bookmarks label follows the document language unless the host supplies one', async () => {
  const en = world({ bookmarks: true }); en.document.documentElement = { lang: 'en' }; const a = mountWebSidebarDom(en.options);
  en.openPanel(); await en.flush(); await en.flush();
  assert.deepEqual(menu(en).children.map(b => b.textContent), ['插件', 'Bookmarks', '工具箱']);
  const named = world({ bookmarks: true, labels: { plugins: '插件', toolbox: '工具箱', bookmarks: '收藏夹' } }); const b = mountWebSidebarDom(named.options);
  named.openPanel(); await named.flush(); await named.flush();
  assert.deepEqual(menu(named).children.map(x => x.textContent), ['插件', '收藏夹', '工具箱']);
  a.dispose(); b.dispose();
});

// The Workbench account component (@dsh-local/account) is the account of this repository's own web and desktop profiles.
test('the Workbench account component is read by module id, for both reviewed releases', async () => {
  const ids = ['@deepseek-ai/dsh-client-ui-sidebar', '@dsh-local/account'];
  const registry = version => {
    const rows = ids.map((id, i) => ({ id, rev: 'r' + i, url: 'plugins/??' + id + '/client.js&rev=r' + i }));
    return { graph: (graph => () => graph)({ release: { version }, entries: rows }), async fetchBundle(request) {
      const row = rows.find(({ url }) => request.url === 'http://dsh.invalid/' + url);
      return new Response('whatever the component serves today;\n//# sourceMappingURL=??' + row.id + '/client.js.map&rev=' + row.rev + '\n');
    } };
  };
  for (const version of ['0.2.2-rc.5', '0.2.2-rc.3', '0.2.1-rc.4']) {
    const sources = await readWebSidebarSources(registry(version));
    assert.equal(sources.version, version);
    assert.equal(sources.sourceHashes.account, WORKBENCH_ACCOUNT_MARK, 'its bytes are not pinned');
    assert.equal(sources.sourceHashes.sidebar, sha256('whatever the component serves today;\n'));
    assert.deepEqual(sources.revisions, { [ids[0]]: 'r0', [ids[1]]: 'r1' });
    const manifest = { release: { version }, modules: ids.map((id, i) => ({ id, rev: 'r' + i })) };
    // Only the owner/native sidebar fingerprints reviewed for the release are accepted next to it.
    assert.equal(matchesWebSidebarSources({ ...sources, sourceHashes: { ...sources.sourceHashes, sidebar: WEB_SOURCE_PROFILES[version].sidebar[0] } }, manifest), true);
    assert.equal(matchesWebSidebarSources(sources, manifest), false, 'an unreviewed sidebar is refused');
    assert.equal(matchesWebSidebarSources({ ...sources, sourceHashes: { ...sources.sourceHashes, sidebar: WEB_SOURCE_PROFILES[version].sidebar[0], account: 'changed' } }, manifest), false);
    // A stray standalone package row changes nothing: only the component's module id counts.
    assert.equal(matchesWebSidebarSources({ ...sources, sourceHashes: { ...sources.sourceHashes, sidebar: WEB_SOURCE_PROFILES[version].sidebar[0] }, revisions: { ...sources.revisions, 'ai4a-dsh-account': 'x' } }, manifest), true);
    assert.equal(matchesWebSidebarSources({ ...sources, sourceHashes: { ...sources.sourceHashes, sidebar: WEB_SOURCE_PROFILES[version].sidebar[0] }, revisions: { [ids[0]]: 'r0', 'ai4a-dsh-account': 'r1' } }, manifest), false, 'the standalone package cannot stand in for the component');
  }
  assert.equal(await readWebSidebarSources(registry('0.2.2-rc.4')), null);
});

// The adapter inserts its rows into the open account panel by shape: header first, then the native rows, one separator, Settings last.
test('the account component keeps the panel shape the adapter checks', () => {
  const source = readFileSync(new URL('../../account/client.js', import.meta.url), 'utf8');
  const panel = source.slice(source.indexOf("className: 'dsh-account-panel'"));
  const at = text => panel.indexOf(text);
  assert.ok(at("'dsh-account-panel-header'") > 0 && at("'dsh-account-panel-header'") < at("className: 'dsh-account-separator'"));
  assert.ok(at("className: 'dsh-account-separator'") < at("action('settings'"));
  assert.equal(panel.slice(at("action('settings'")).match(/dsh-account-separator/g), null, 'Settings is the last row, after the only separator');
  assert.match(source, /'aria-haspopup': 'dialog'/);
  assert.match(source, /role: 'dialog'/);
  assert.match(source, /className: 'dsh-account-action'/);
  assert.equal(source.match(/dsh-account-separator'/g).length, 1, 'one separator in the panel');
});

// develop vs release: `sidebar: null` means "supported, not yet pinned" — the account is still checked, the sidebar script is not.
test('an unpinned release is supported on develop and refused by the release gate', () => {
  const sidebar = WEB_SOURCE_PROFILES['0.2.2-rc.3'].sidebar[0];
  const account = [WORKBENCH_ACCOUNT_MARK];
  const profiles = { '0.9.0': { sidebar: null, account }, '0.8.0': { sidebar: [sidebar], account } };
  assert.equal(supportsWebSidebarHashes({ sidebar: 'anything', account: WORKBENCH_ACCOUNT_MARK }, '0.9.0', profiles), true);
  assert.equal(supportsWebSidebarHashes({ sidebar: 'anything', account: 'changed' }, '0.9.0', profiles), false, 'the account is still checked');
  assert.equal(supportsWebSidebarHashes({ sidebar: 'anything', account: WORKBENCH_ACCOUNT_MARK }, '0.8.0', profiles), false, 'a pinned release stays strict');
  assert.equal(supportsWebSidebarHashes({ sidebar, account: WORKBENCH_ACCOUNT_MARK }, '0.8.0', profiles), true);
  assert.deepEqual(unpinnedWebSidebarVersions(profiles), ['0.9.0']);
  assert.deepEqual(unpinnedWebSidebarVersions({ '0.9.0': { sidebar: [], account } }), ['0.9.0'], 'an empty pin list is not a pin');
  assert.deepEqual(unpinnedWebSidebarVersions(), [], 'every release this repository supports is pinned');
});

test('every mismatch has a named reason', () => {
  const ids = ['@deepseek-ai/dsh-client-ui-sidebar', '@dsh-local/account'];
  const sources = { version: '0.2.2-rc.3', sourceHashes: WEB_SOURCE_HASHES, revisions: { [ids[0]]: 'a', [ids[1]]: 'b' } };
  const manifest = { release: { version: '0.2.2-rc.3' }, modules: ids.map((id, i) => ({ id, rev: 'ab'[i] })) };
  assert.equal(webSidebarMismatch(sources, manifest), null);
  assert.equal(webSidebarMismatch({ ...sources, revisions: { [ids[0]]: 'a' } }, manifest), 'module-missing');
  assert.equal(webSidebarMismatch(null, manifest), 'module-missing');
  assert.equal(webSidebarMismatch(sources, { ...manifest, release: { version: '0.2.1-rc.4' } }), 'version');
  assert.equal(webSidebarMismatch({ ...sources, version: '0.2.2-rc.4' }, { ...manifest, release: { version: '0.2.2-rc.4' } }), 'version');
  assert.equal(webSidebarMismatch({ ...sources, sourceHashes: { ...WEB_SOURCE_HASHES, sidebar: 'f'.repeat(64) } }, manifest), 'fingerprint');
  assert.equal(webSidebarMismatch(sources, { ...manifest, modules: [{ id: ids[0], rev: 'changed' }, manifest.modules[1]] }), 'module-revision');
});

test('an inactive adapter says why once, and never touches the page', () => {
  const ids = ['@deepseek-ai/dsh-client-ui-sidebar', '@dsh-local/account'];
  const sources = { version: '0.2.2-rc.3', sourceHashes: { ...WEB_SOURCE_HASHES, sidebar: 'f'.repeat(64) }, revisions: { [ids[0]]: 'a', [ids[1]]: 'b' } };
  const manifest = { release: { version: '0.2.2-rc.3' }, modules: ids.map((id, i) => ({ id, rev: 'ab'[i] })) };
  const forbidden = new Proxy({}, { get(target, key) { if (typeof key === 'symbol') return target[key]; assert.fail('DOM read: ' + String(key)); }, set(target, key, value) { target[key] = value; return true; } });
  const listeners = [];
  const services = { modules: { manifest, entries: { state: { getSnapshot: () => ({ syncing: false, failures: [] }), subscribe: fn => { listeners.push(fn); return () => {}; } } } } };
  const warnings = [], warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    const stop = activateWebSidebar({ get: name => services[name], slots: { subscribe: () => () => {}, entriesOfSlot: () => [] } }, sources, forbidden);
    listeners.forEach(fn => fn());
    stop();
  } finally { console.warn = warn; }
  assert.equal(warnings.length, 1, 'one line per distinct reason');
  assert.match(warnings[0], /not mounted \(fingerprint\)/);
});

test('rc.5 host: only the Workbench owner sidebar is accepted, never the unreviewed stock rc.5 sidebar', () => {
  const account = WORKBENCH_ACCOUNT_MARK;
  assert.deepEqual(WEB_SOURCE_PROFILES['0.2.2-rc.5'].sidebar, [WEB_OWNER_SIDEBAR_HASH]);
  assert.equal(supportsWebSidebarHashes({ sidebar: WEB_OWNER_SIDEBAR_HASH, account }, '0.2.2-rc.5'), true);
  assert.equal(supportsWebSidebarHashes({ sidebar: '301a6f64473236589323616ffa17112e347fe2b18348a936ad011e1b29450152', account }, '0.2.2-rc.5'), false);
  assert.equal(supportsWebSidebarHashes({ sidebar: '0'.repeat(64), account }, '0.2.2-rc.5'), false);
});
