import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let React, renderToString;
try { React = require('react'); ({renderToString} = require('react-dom/server')); } catch {}

test('native row settings keys, summary privacy, page controls and optional navigation', {skip: !React && 'development React not installed'}, () => {
  let entry, dictionary; const slots=[]; const cleanups=[];
  const sandbox = { window: {__ModuleLoader__: {load: x => { entry=x; }}}, console, AbortController, setTimeout, clearTimeout };
  vm.runInNewContext(readFileSync(new URL('../client.js',import.meta.url),'utf8'),sandbox);
  const plugin = entry.factory(name => name === 'react' ? React : null);
  const ctx = { effect(fn){const cleanup=fn(); if (typeof cleanup==='function') cleanups.push(cleanup);},
    locale:{register:(_ns,values)=>{dictionary=values;return ()=>{};},bind:()=>key=>(key==='settingsSummary'?dictionary.zh[key]:key)}, connection:{},
    slots:{inject:(_k,fn)=>fn(),register:(opts,comp)=>{slots.push({opts,comp});return ()=>{};}},
    layout:{panelInfo:{getSnapshot:()=>({})},selectPanel(){}},
  };
  plugin.apply(ctx);
  const settings = slots.filter(r=>r.opts.name==='plugins.row.config');
  assert.deepEqual(settings.map(r=>r.opts.key),['@dsh-local/workbench#@dsh-local/architecture-map:main','@dsh-local/architecture-map#@dsh-local/architecture-map:main']);
  const shared = slots.find(r=>r.opts.name==='workbench.component.settings');
  assert.equal(shared.opts.key,'@dsh-local/architecture-map:main');
  assert.equal(shared.comp,settings[0].comp,'same Settings UI, no duplicated form');
  assert.equal(shared.opts.inject().ctx,ctx);
  const global = slots.find(r=>r.opts.name==='settings.section');
  assert.ok(global);
  assert.equal(global.opts.id, '@dsh-local/architecture-map');
  assert.equal(global.opts.order, 140);
  const icon = slots.find(r=>r.opts.name==='settings.section.icon');
  assert.equal(icon.opts.id,global.opts.id);
  assert.match(renderToString(React.createElement(icon.comp,{size:18})), /width="18"/);
  assert.equal(global.comp, shared.comp);
  assert.equal(global.opts.inject, shared.opts.inject);
  const pageProps = global.opts.inject();
  assert.deepEqual(Object.keys(pageProps).sort(), ['connection', 'ctx', 'store', 't']);
  const globalPage = renderToString(React.createElement(global.comp, pageProps));
  const existingPage = renderToString(React.createElement(shared.comp, {...shared.opts.inject(), view: 'page'}));
  assert.equal(globalPage, existingPage, 'global settings renders the exact page without a native form prop');
  for (const row of settings) {
    assert.equal(global.comp, row.comp);
    assert.equal(global.opts.inject, row.opts.inject);
  }
  for(const r of settings) {
    const injected = r.opts.inject(); assert.equal(injected.ctx,ctx);assert.equal(injected.connection,ctx.connection);
    const summary=renderToString(React.createElement(r.comp,{...injected,view:'summary',form:undefined}));
    assert.match(summary,/数据源已配置/); assert.equal(summary.replace(/<[^>]*>/g, ''), '数据源已配置'); assert.ok(!summary.includes('input'));
    const page=renderToString(React.createElement(r.comp,{...injected,view:'page',form:undefined}));
    assert.ok(!/<h[1-6]/.test(page),'host draws the title');assert.match(page,/<form class="wb-settings"/);assert.match(page,/role="tablist"/);assert.match(page,/class="wb-settings-foot"/);
  }
  const view=slots.find(r=>r.opts.name==='conversation.view'); assert.ok(view);
  const header = renderToString(React.createElement(view.comp, { sessionId: 's1' }));
  const actions = header.match(/<div class="amp-header-actions">([\s\S]*?)<\/div>/)?.[1];
  assert.ok(actions, 'settings and refresh share one header action group');
  const buttons = actions.match(/<button\b[^>]*>[\s\S]*?<\/button>/g);
  assert.equal(buttons?.length, 2);
  const [settingsButton, refreshButton] = buttons;
  assert.match(settingsButton, /aria-label="设置"/);
  assert.match(settingsButton, /viewBox="0 0 24 24"[^>]*stroke-width="2"/);
  assert.match(settingsButton, /M12.22 2h-.44a2 2 0 0 0-2 2v.18/); // the shared header gear (plugins/ui-kit/src/wb-icons.js)
  assert.match(settingsButton, /cx="12" cy="12" r="3"/);
  assert.match(refreshButton, /title="refresh"[^>]*aria-label="refresh"[^>]*disabled=""[^>]*aria-busy="false"/, 'refresh remains unavailable without a project');
  assert.match(refreshButton, /<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">/);
  assert.deepEqual([...refreshButton.matchAll(/<path d="([^"]+)"/g)].map(([, d]) => d), [
    'M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8',
    'M21 3v5h-5',
  ]);
  assert.match(header, /amp-header-actions\{display:flex;align-items:center;justify-self:end;gap:8px\}/);
  assert.match(settingsButton, /class="wb-icon-btn"/);
  assert.match(refreshButton, /class="wb-icon-btn"/);
  assert.doesNotMatch(header, /amp-header-actions \.[\w-]+\{[^}]*32px/, 'no header-specific 32px size');
  assert.match(header, /\.wb-icon-btn\{width:28px;padding:0\}/, 'icon buttons take the shared 28px control size');
  for(const cleanup of cleanups.reverse()) cleanup();
});

test('rc.4 and missing icon slots retain settings and row configuration', () => {
  for (const options of [{version:'0.2.1-rc.4'}, {rejectIcons:true}]) {
    const host = settingsHost(options); host.plugin.apply(host.ctx);
    assert.equal(host.globals().length,1);
    assert.equal([...host.active].filter(r=>r.opts.name==='plugins.row.config').length,2);
    assert.equal([...host.active].filter(r=>r.opts.name==='settings.section.icon').length,0);
  }
});

// Model the optional slot type arriving/leaving separately from the plugin lifecycle.
// Do not deduplicate registrations in this fixture: duplicate/leaked entries must fail.
function settingsHost({ served = true, language = 'zh', version, rejectIcons = false } = {}) {
  let entry, dictionary;
  const active = new Set(), subscriptions = new Set(), cleanups = [];
  const sandbox = { window: { __DSH_BOOT__: { release: { version } }, __ModuleLoader__: { load: value => { entry = value; } } } };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), sandbox);
  const plugin = entry.factory(() => ({ createElement() {} }));
  const ctx = {
    connection: {},
    effect(fn) { const off = fn(); if (typeof off === 'function') cleanups.push(off); },
    locale: { register(_ns, values) { dictionary = values; return () => {}; }, bind: () => key => dictionary[language][key] },
    slots: {
      register(opts, comp) { const record = { opts, comp }; active.add(record); return () => active.delete(record); },
      inject(name, register) {
        if (name === 'settings.section.icon' && rejectIcons) throw new Error('unknown slot');
        const subscription = { name, register, off: null };
        subscriptions.add(subscription);
        if (name !== 'settings.section' || served) subscription.off = register();
        return () => { subscription.off?.(); subscriptions.delete(subscription); };
      },
    },
  };
  return {
    plugin, ctx, active,
    globals: () => [...active].filter(record => record.opts.name === 'settings.section'),
    serve(value) {
      if (value === served) return;
      served = value;
      for (const subscription of subscriptions) {
        if (subscription.name !== 'settings.section') continue;
        if (value) subscription.off = subscription.register();
        else { subscription.off?.(); subscription.off = null; }
      }
    },
    dispose() { for (const off of cleanups.splice(0).reverse()) off(); },
  };
}

test('global settings uses package identity and localized plugin title with unchanged required injection', () => {
  for (const [language, expected] of [['zh', '架构图'], ['en', 'Architecture map']]) {
    const host = settingsHost({ language });
    assert.deepEqual(Array.from(host.plugin.inject), ['slots', 'locale', 'connection']);
    host.plugin.apply(host.ctx);
    assert.equal(host.globals().length, 1);
    const global = host.globals()[0];
    assert.equal(global.opts.id, '@dsh-local/architecture-map');
    assert.equal(global.opts.order, 140);
    assert.equal(global.opts.locale, 'dshLocal.architectureMap');
    assert.equal(global.opts.label(), expected);
    for (const entry of host.active) {
      if (!['workbench.component.settings', 'plugins.row.config'].includes(entry.opts.name)) continue;
      assert.equal(global.comp, entry.comp);
      assert.equal(global.opts.inject, entry.opts.inject);
    }
    host.dispose();
    assert.equal(host.globals().length, 0);
  }
});

test('optional global settings tolerates an older host and cleans up across slot and plugin remounts without duplicates', () => {
  const host = settingsHost({ served: false });
  host.plugin.apply(host.ctx);
  assert.equal(host.globals().length, 0);
  assert.ok([...host.active].some(entry => entry.opts.name === 'plugins.row.config'));
  for (let cycle = 0; cycle < 3; cycle++) {
    host.serve(true);
    host.serve(true);
    assert.equal(host.globals().length, 1);
    host.serve(false);
    assert.equal(host.globals().length, 0);
  }
  host.serve(true);
  host.dispose();
  assert.equal(host.globals().length, 0, 'plugin disposal unregisters the active entry');
  host.serve(false); host.serve(true);
  assert.equal(host.globals().length, 0, 'disposed subscription cannot register again');
  host.plugin.apply(host.ctx);
  assert.equal(host.globals().length, 1, 'reload contributes one fresh entry');
  host.dispose();
  assert.equal(host.globals().length, 0);
  host.serve(false);
  host.plugin.apply(host.ctx);
  host.dispose();
  host.serve(true);
  assert.equal(host.globals().length, 0, 'disposal before optional slot arrival cancels registration');
});
