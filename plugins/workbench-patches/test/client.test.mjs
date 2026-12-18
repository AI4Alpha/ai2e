import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
const flush = () => new Promise(resolve => setImmediate(resolve));
function setup({ transport, services = {}, configureDocument, fetch = async () => ({ ok: true, json: async () => ({ supported: true }) }) } = {}) {
 const definitions = [], window = { __ModuleLoader__: { load(d) { definitions.push(d); } } }; let observed = 0, stopped = 0, observerCallback, itemMounted = true;
 const attrs = new Map(), button = { textContent: '意见反馈', style: { display: 'inline', getPropertyValue(key) { return this[key] ?? ''; }, getPropertyPriority() { return ''; }, setProperty(key, value) { this[key] = value; }, removeProperty(key) { delete this[key]; } }, hasAttribute: k => attrs.has(k), setAttribute: (k,v) => attrs.set(k,v), getAttribute: k => attrs.get(k) ?? null, removeAttribute: k => attrs.delete(k) };
 let accountOpen = true, ambiguous = false;
 const viewport = { getAttribute: key => key === 'role' ? 'presentation' : null };
 const row = icon => ({ parentElement: { parentElement: viewport, childElementCount: 1, getAttribute: () => null }, closest: () => null, querySelector: selector => selector === 'svg[data-icon="dsw-icon-' + icon + '"]' ? {} : null });
 Object.assign(button, row('paper-plane-outline-medium'));
 button.parentElement.childElementCount = 2;
 const settings = row('settings-outline-medium'), auth = row('user-outline-medium');
 let headerMenus = [];
 const document = { body: {}, querySelectorAll(selector) {
   if (selector.startsWith('button.hjANda_trigger')) return accountOpen ? [{ getAttribute: () => 'true' }] : [];
   if (selector === '[role="menu"]') return headerMenus;
 assert.equal(selector, '[role="menu"][data-menu-material]');
   const menu = { querySelectorAll: () => itemMounted ? [settings, button, auth] : [] };
   return ambiguous ? [menu, { ...menu }] : [menu];
 } };
 configureDocument?.(document);
 const timers = new Map(); let timerId = 0;
 const warnings = [], sandbox = { window, document, Symbol, Set, AbortController, console: { warn: s => warnings.push(s) }, __DSH_TRANSPORT__: transport, MutationObserver: class { constructor(fn) { observerCallback = fn; } observe() { observed++; } disconnect() { stopped++; } }, setTimeout(fn, delay) { timers.set(++timerId, { fn, delay }); return timerId; }, clearTimeout(id) { timers.delete(id); }, fetch };
 const cleanups = [], slots = [], registrations = [], listeners = new Set();
 const ctx = { get: name => services[name], on(name, fn) { assert.equal(name, 'connection/reset'); listeners.add(fn); return () => listeners.delete(fn); }, effect(fn) { cleanups.push(fn()); }, slots: { subscribe: () => () => {}, inject(name, fn) { slots.push(name); fn(); }, register(options, component) { const entry = { options, component }; registrations.push(entry); return () => { const i = registrations.indexOf(entry); if (i >= 0) registrations.splice(i, 1); }; } } };
 return { sandbox, definitions, button, warnings, cleanups, slots, registrations, listeners, timers, setMounted(value) { itemMounted = value; observerCallback(); }, setAccountOpen(value) { accountOpen = value; observerCallback?.(); }, setAmbiguous(value) { ambiguous = value; observerCallback(); }, rescan() { observerCallback(); }, setHeaderMenus(value) { headerMenus = value; observerCallback?.(); }, tick() { const next = timers.entries().next().value; assert.ok(next, "expected pending retry"); timers.delete(next[0]); next[1].fn(); }, observed: () => observed, stopped: () => stopped, reset: () => [...listeners].forEach(fn => fn()), mount(path = '../client.js') { vm.runInNewContext(fs.readFileSync(new URL(path, import.meta.url), 'utf8'), sandbox); definitions.at(-1).factory(() => ({ createElement() {} })).apply(ctx); } };
}
test('two mounted entries share one observer and restore only after last unload', async () => {
 const f = setup(); f.mount(); f.mount(); await flush();
 assert.equal(f.observed(), 1); assert.equal(f.button.style.display, 'none');
 f.cleanups[0](); assert.equal(f.stopped(), 0); assert.equal(f.button.style.display, 'none');
 f.cleanups[1](); assert.equal(f.stopped(), 1); assert.equal(f.button.style.display, 'inline'); assert.equal(f.listeners.size, 0);
});
test('Desktop carrier fetch is used without global file URL fetch or manual authentication', async () => {
 const requests = [], carrier = { fetch(input, init) { assert.equal(this, carrier); requests.push([input, init]); return Promise.resolve({ ok: true, json: async () => ({ supported: true }) }); } };
 const f = setup({ transport: carrier, fetch() { throw Error('must not use file-origin global fetch'); } }); f.mount(); await flush();
 assert.equal(f.observed(), 1); assert.equal(requests[0][0], 'api/workbench-patches'); assert.equal(requests[0][1].method, 'GET'); assert.equal(requests[0][1].headers, undefined); f.cleanups[0]();
});
test('connection reset replaces a pending retry; repeated resets keep one observer', async () => {
 let calls = 0; const f = setup({ fetch: async () => { if (!calls++) throw Error('temporarily unavailable'); return { ok: true, json: async () => ({ supported: true }) }; } });
 f.mount(); await flush(); assert.equal(f.observed(), 0); assert.equal(f.warnings.length, 1);
 f.reset(); await flush(); assert.equal(f.observed(), 1); assert.equal(f.timers.size, 0); f.reset(); await flush(); assert.equal(f.observed(), 1); f.cleanups[0]();
});
test('connection reset drops the sidebar before status arrives but keeps feedback hidden', async () => {
 const { SOURCE_HASHES, SUPPORTED_UI_VERSION } = await import('../src/sidebar-dom.js');
 const ids = ['@deepseek-ai/dsh-client-ui-sidebar', '@deepseek-ai/dsh-client-ui-settings-account'];
 const sidebar = { version: SUPPORTED_UI_VERSION, sourceHashes: SOURCE_HASHES, revisions: Object.fromEntries(ids.map(id => [id, 'baseline'])) };
 const snapshot = { syncing: false, failures: [] };
 const modules = { manifest: { release: { version: sidebar.version }, modules: ids.map(id => ({ id, rev: 'baseline' })) }, entries: { state: { getSnapshot: () => snapshot, subscribe: () => () => {} } } };
 const services = { modules, layout: { selectPanel() {} }, locale: { bind: () => key => key } };
 const pending = [], sheets = new Set();
 const f = setup({ services, fetch: () => new Promise(resolve => pending.push(resolve)), configureDocument(document) {
   const query = document.querySelectorAll;
   Object.assign(document, {
     defaultView: { MutationObserver: class { observe() {} disconnect() {} } },
     addEventListener() {}, removeEventListener() {},
     querySelectorAll(selector) { return selector.includes('aria-expanded="true"') || selector === '[role="menu"][data-menu-material]' ? query(selector) : []; },
     createElement: () => ({ remove() { sheets.delete(this); }, setAttribute(name, value) { this[name] = value; } }),
     head: { append(sheet) { sheets.add(sheet); } },
   });
 }});
 // The start-page scroll rule is its own stylesheet; this test counts the sidebar's.
 const sidebarSheets = () => [...sheets].filter(sheet => sheet['data-workbench-patches'] === undefined).length;
 const respond = (index, source) => pending[index]({ ok: true, json: async () => ({ supported: true, runtime: { sidebar: source } }) });
 f.mount(); respond(0, sidebar); await flush();
 assert.equal(sidebarSheets(), 1);
 f.reset(); assert.equal(sidebarSheets(), 0);
 f.reset(); respond(1, sidebar); await flush();
 assert.equal(sidebarSheets(), 0, 'stale response must not reinstall sidebar');
 assert.equal(f.button.style.display, 'none'); assert.equal(f.observed(), 1);
 respond(2, sidebar); await flush(); assert.equal(sidebarSheets(), 1);
 f.cleanups[0](); assert.equal(sheets.size, 0, 'leaving removes every stylesheet it added');
});
test('the right sidebar start page becomes its own scroll container and the sheet leaves with the plugin', async () => {
 const sheets = new Set();
 const f = setup({ fetch: async () => ({ ok: true, json: async () => ({ supported: false }) }), configureDocument(document) {
   Object.assign(document, { createElement: () => ({ remove() { sheets.delete(this); }, setAttribute(name, value) { this[name] = value; } }), head: { append(sheet) { sheets.add(sheet); } } });
 }});
 f.mount(); await flush();
 const sheet = [...sheets].find(sheet => sheet['data-workbench-patches'] === 'right-sidebar-start-scroll');
 assert.equal(sheets.size, 2, 'scroll and switch sheets have separate owners');
 assert.equal(sheet['data-workbench-patches'], 'right-sidebar-start-scroll');
 assert.match(sheet.textContent, /^div\[data-sidebar-right-guide\]\{/, 'targets the host attribute, not a generated class');
 assert.match(sheet.textContent, /overflow-y:auto/);
 assert.match(sheet.textContent, /min-height:0/, 'overrides the host min-height:100% so the page can shrink to the pane');
 assert.match(sheet.textContent, /justify-content:safe center/, 'centred only while everything fits, never clipping the top');
 f.cleanups[0]();
 assert.equal(sheets.size, 0);
});
test('a transient first failure retries even without a connection reset', async () => {
 let calls = 0; const f = setup({ fetch: async () => { if (!calls++) throw Error('route not ready'); return { ok: true, json: async () => ({ supported: true }) }; } });
 f.mount(); await flush(); assert.equal(f.observed(), 0);
 f.tick(); await flush(); assert.equal(calls, 2); assert.equal(f.observed(), 1); assert.equal(f.timers.size, 0); f.cleanups[0]();
});
test('persistent failure has a finite retry budget and unmount cancels the timer', async () => {
 let calls = 0; const f = setup({ fetch: async () => { calls++; throw Error('offline'); } });
 f.mount(); await flush();
 const delays = []; while (f.timers.size && delays.length < 10) { delays.push(f.timers.values().next().value.delay); f.tick(); await flush(); }
 assert.deepEqual(delays, [250, 1000, 3000]); assert.equal(calls, 4); assert.equal(f.observed(), 0);
 f.reset(); await flush(); assert.equal(f.timers.size, 1); f.cleanups[0](); assert.equal(f.timers.size, 0);
});
test('unmount aborts pending read and late completion never installs observer', async () => {
 let finish, signal; const f = setup({ fetch: (input, init) => { signal = init.signal; return new Promise(resolve => { finish = resolve; }); } });
 f.mount(); f.cleanups[0](); assert.equal(signal.aborted, true); finish({ ok: true, json: async () => ({ supported: true }) }); await flush(); assert.equal(f.observed(), 0); assert.equal(f.listeners.size, 0);
});
test('newer unsupported response releases observer and stale earlier response cannot re-enable', async () => {
 const pending = []; const f = setup({ fetch: () => new Promise(resolve => pending.push(resolve)) }); f.mount(); f.reset();
 pending[1]({ ok: true, json: async () => ({ supported: false }) }); await flush(); pending[0]({ ok: true, json: async () => ({ supported: true }) }); await flush(); assert.equal(f.observed(), 0); f.cleanups[0]();
});
test('feedback is disabled in the mutation delivery, without waiting for a frame', async () => {
 const f = setup(); f.mount(); await flush();
 f.setMounted(false);
 assert.equal(f.button.hasAttribute('disabled'), false, 'detaching restores the native control immediately');
 f.setMounted(true);
 assert.equal(f.button.style.display, 'none');
 assert.equal(f.button.hasAttribute('disabled'), true, 'reopening excludes feedback before native keyboard navigation');
 f.cleanups[0](); assert.equal(f.button.hasAttribute('disabled'), false);
});
test('matching labels and glyphs do not hide actions without an open account trigger', async () => {
 const f = setup(); f.setAccountOpen(false); f.mount(); await flush();
 assert.equal(f.button.style.display, 'inline');
 f.setAccountOpen(true); assert.equal(f.button.style.display, 'none');
 f.setAccountOpen(false); assert.equal(f.button.style.display, 'inline');
 f.cleanups[0]();
});
test('ambiguous native menu matches are left alone until the conflict clears', async () => {
 const f = setup(); f.mount(); await flush();
 assert.equal(f.button.style.display, 'none');
 f.setAmbiguous(true); assert.equal(f.button.style.display, 'inline');
 f.setAmbiguous(false); assert.equal(f.button.style.display, 'none');
 f.cleanups[0]();
});
test('feedback is skipped by native keyboard navigation and reused controls recover', async () => {
 const f = setup(); f.mount(); await flush();
 assert.equal(f.button.style.display, 'none');
 assert.equal(f.button.hasAttribute('disabled'), true);
 assert.equal(f.button.getAttribute('tabindex'), '-1');
 f.button.textContent = '设置'; f.rescan();
 assert.equal(f.button.style.display, 'inline');
 assert.equal(f.button.hasAttribute('disabled'), false);
 assert.equal(f.button.hasAttribute('tabindex'), false);
 f.button.textContent = '意见反馈'; f.rescan();
 assert.equal(f.button.hasAttribute('disabled'), true);
 f.button.setAttribute('tabindex', '3');
 f.cleanups[0]();
 assert.equal(f.button.hasAttribute('disabled'), false);
 assert.equal(f.button.getAttribute('tabindex'), '3');
});
test('the conversation header More menu hides only its Feedback row', async () => {
 const f = setup(); f.setAccountOpen(false); f.mount(); await flush();
 const style = () => { const st = { display: 'flex', getPropertyValue(k) { return this[k] ?? ''; }, getPropertyPriority() { return ''; }, setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } }; return st; };
 const item = (icon, text) => { const a = new Map(); return { textContent: text, style: style(), parentElement: { getAttribute: () => null, childElementCount: 2 }, querySelector: sel => sel === 'svg[data-icon="dsw-icon-' + icon + '"]' ? {} : null, hasAttribute: k => a.has(k), setAttribute: (k, v) => a.set(k, v), getAttribute: k => a.get(k) ?? null, removeAttribute: k => a.delete(k) }; };
 const copy = item('copy-outline-regular', '复制会话为 Markdown'), download = item('download-outline-regular', '下载 Session 日志'), feedback = item('paper-plane-outline-regular', '反馈');
 f.setHeaderMenus([{ querySelectorAll: () => [copy, download, feedback] }]);
 assert.equal(feedback.style.display, 'none'); assert.equal(feedback.hasAttribute('disabled'), true);
 assert.equal(download.style.display, 'flex'); assert.equal(copy.style.display, 'flex');
 // A menu that merely contains a paper-plane row (e.g. a turn trigger) is not touched.
 const other = item('paper-plane-outline-regular', '反馈');
 f.setHeaderMenus([{ querySelectorAll: () => [other] }]);
 assert.equal(other.style.display, 'flex'); assert.equal(feedback.style.display, 'flex', 'closed menu restores its row');
 f.cleanups[0]();
});

test('global patch settings reuses the component renderer without registering on legacy clients', async () => {
 const f = setup(); f.mount(); await flush();
 const global = f.registrations.find(e => e.options.name === 'settings.section');
 const shared = f.registrations.find(e => e.options.name === 'workbench.component.settings');
 const native = f.registrations.filter(e => e.options.name === 'plugins.row.config');
 assert.equal(global.options.id, '@dsh-local/workbench-patches');
 assert.equal(global.options.order, 190);
 assert.equal(global.component, shared.component);
 assert.ok(native.every(e => e.component === global.component));
 f.cleanups.forEach(fn => fn?.());
});
