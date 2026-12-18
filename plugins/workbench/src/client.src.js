// Configuration-only bridge. DSH owns Plugins navigation and row configuration pages.
window.__ModuleLoader__.load({
  id: '@dsh-local/workbench',
  factory(require) {
    /*@@MODULE ../../ui-kit/src/settings-icon.js as SettingsIcons@@*/
    /*@@MODULE ../../ui-kit/src/wb-css.js as WbCss@@*/
    /*@@MODULE ../../ui-kit/src/wb-settings.js as WbSettings@@*/
    /*@@MODULE ../../ui-kit/src/wb-select.js as WbSelectKit@@*/
    /*@@MODULE ../../ui-kit/src/model-picker.js as ModelPickerKit@@*/
    /*@@MODULE ad-slot.js as AdSlotKit@@*/
    const React = require('react');
    const h = React.createElement;
    const { ModelRouteField } = ModelPickerKit.createModelRouteField(React, WbSelectKit.createWbSelect(React));
    // The shared wb-settings frame (plugins/ui-kit) draws both pages; only tweaks under Workbench's own roots live here.
    // The Host renders this bundle-config slot before its component list. Keep the shell and slot body in normal flow
    // so child settings (including expanded templates) grow the section; only the Host page scrolls. Do not size slot output.
    // The child's own sticky save bar and our head follow that same Host scroll container.
    const SETTINGS_CSS = WbCss.WB_CSS + WbSettings.WB_SETTINGS_CSS + `
.wb-default-model-settings{display:block;max-width:760px;min-width:0;container-type:inline-size}
.wb-default-model-settings .wb-default-model-title,[data-workbench-component-settings] .wb-component-title{flex:1;min-width:0;margin:0;font-size:16px;line-height:24px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-default-model-settings .wb-setting-row{grid-template-columns:minmax(0,1fr)}
.wb-default-model-settings .wb-setting-row>.wb-setting-control{justify-self:stretch;align-items:stretch}
.wb-default-model-settings .wb-model-pick{grid-template-columns:minmax(0,1.2fr) minmax(0,1.4fr) minmax(0,.8fr)}
.wb-default-model-settings .wb-setting-err{min-height:36px}
.wb-default-model-settings .wb-setting-err[data-tone=info]{color:var(--dsw-alias-label-secondary)}
[data-workbench-component-settings]{display:block;min-width:0;scroll-margin-top:16px;height:auto;box-sizing:border-box}
[data-workbench-component-settings]>.wb-settings{height:auto;overflow:visible}
[data-workbench-component-settings] .wb-component-head{position:sticky;top:0;z-index:2;gap:8px;min-height:48px;background:var(--dsw-alias-bg-base)}
[data-workbench-component-settings]>.wb-settings>.wb-component-body{display:block;flex:none;overflow:visible;padding:8px 0 0}
[data-workbench-component-settings] .wb-component-status{margin:0;min-height:20px}
`;
    const modelPath = '/api/workbench/model-defaults';
    async function requestModelDefaults(init) {
      const transport = globalThis.__DSH_TRANSPORT__;
      const request = transport?.fetch ? transport.fetch.bind(transport) : globalThis.fetch;
      const res = await request(modelPath, { credentials: 'same-origin', ...init });
      if (!res.ok) throw new Error('model defaults request failed');
      return res.json();
    }
    async function requestAds(body) {
      const transport = globalThis.__DSH_TRANSPORT__;
      const request = transport?.fetch ? transport.fetch.bind(transport) : globalThis.fetch;
      const res = await request('/api/workbench/ads', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error('ads request failed');
      return res.json();
    }

    function SettingsIcon({ size = 20 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('rect', { x: 3.5, y: 3.5, width: 7, height: 7, rx: 1.5 }), h('rect', { x: 13.5, y: 3.5, width: 7, height: 7, rx: 1.5 }),
        h('rect', { x: 3.5, y: 13.5, width: 7, height: 7, rx: 1.5 }), h('path', { d: 'M17 14v6M14 17h6' }));
    }
    const sameRoute = (a, b) => a?.provider === b?.provider && a?.model === b?.model && a?.reasoningEffort === b?.reasoningEffort;
    function DefaultModelSettings({ t }) {
      const [data, setData] = React.useState(null);
      const [draft, setDraft] = React.useState(null);
      const [incomplete, setIncomplete] = React.useState(false);
      const [status, setStatus] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [attempt, retry] = React.useState(0);
      const saveController = React.useRef(null);
      React.useEffect(() => () => saveController.current?.abort(), []);
      React.useEffect(() => {
        const controller = new AbortController();
        requestModelDefaults({ signal: controller.signal }).then((value) => {
          if (!controller.signal.aborted) { setData(value); setDraft(value.route); }
        }).catch(() => { if (!controller.signal.aborted) setStatus('modelLoadFailed'); });
        return () => controller.abort();
      }, [attempt]);
      const changed = !sameRoute(draft, data?.route);
      async function save(event) {
        event.preventDefault();
        if (!data || busy || saveController.current || !changed || incomplete) return;
        const controller = new AbortController();
        saveController.current = controller;
        setBusy(true);
        setStatus('');
        try {
          const saved = await requestModelDefaults({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ route: draft }), signal: controller.signal });
          if (controller.signal.aborted) return;
          setData({ ...data, ...saved });
          setDraft(saved.route);
          setStatus('modelSaved');
        } catch { if (!controller.signal.aborted) setStatus('modelSaveFailed'); }
        finally { saveController.current = null; if (!controller.signal.aborted) setBusy(false); }
      }
      const labels = { slot: t('modelTitle'), provider: t('modelProvider'), model: t('modelName'), level: t('modelLevel'), levelDefault: t('modelLevelDefault'), levelNone: t('modelLevelNone'), gone: t('modelGone') };
      const failed = status === 'modelLoadFailed' || status === 'modelSaveFailed';
      const note = status ? t(status) : data?.route && !data.available && !changed ? t('modelUnavailable') : data?.catalog?.ok === false ? t('modelNoCatalog') : '';
      // Head, status line and save bar are always rendered; retry appears to the left of the fixed undo / clear / save buttons.
      return h('form', { onSubmit: save, className: 'wb-default-model-settings', 'aria-label': t('modelTitle'), noValidate: true },
        h('style', null, SETTINGS_CSS),
        h('div', { className: 'wb-settings' },
          h('div', { className: 'wb-settings-body' }, h('section', { className: 'wb-setting-group' },
            h('div', { className: 'wb-setting-title' }, h('span', null, t('modelTitle'))),
            h('div', { className: 'wb-setting-row', 'data-invalid': String(failed) },
              h('div', { className: 'wb-setting-control' },
                h(ModelRouteField, { labels, catalog: data?.catalog, value: draft, busy: busy || !data, onDraftChange: () => { setIncomplete(true); setStatus(''); }, onChange: (value) => { setIncomplete(false); setDraft(value); setStatus(''); } }),
                h('span', { role: 'status', className: 'wb-setting-err', 'data-tone': failed ? undefined : 'info' }, note))))),
          h('div', { className: 'wb-settings-foot', 'data-dirty': String(changed) },
            status === 'modelLoadFailed' ? h('button', { type: 'button', className: 'wb-btn wb-btn-ghost', 'data-keep': 'true', onClick: () => { setStatus(''); retry(n => n + 1); } }, t('modelRetry')) : null,
            h('button', { type: 'button', className: 'wb-btn', disabled: !data || !changed || busy, onClick: () => { setDraft(data.route); setIncomplete(false); setStatus(''); } }, t('modelUndo')),
            h('button', { type: 'submit', className: 'wb-btn wb-btn-primary', disabled: incomplete || !changed || !data || busy }, t('modelSave')))));
    }
    // Workbench global settings: the default model, then the GitHub sync repository that the deploy panel provides
    // through its optional 'workbenchSync' service (absent when that component is disabled).
    function GlobalSettings({ t, ctx }) {
      let Github = null;
      try { Github = ctx?.get?.('workbenchSync')?.GithubSettings ?? null; } catch { Github = null; }
      return h(React.Fragment, null,
        h(DefaultModelSettings, { t }),
        typeof Github === 'function'
          ? h('section', { className: 'wb-default-model-settings', 'aria-label': t('githubTitle') },
            h('div', { className: 'wb-settings' }, h('div', { className: 'wb-settings-body' }, h('section', { className: 'wb-setting-group' },
              h('div', { className: 'wb-setting-title' }, h('span', null, t('githubTitle'))),
              h(Github, null)))))
          : null);
    }
    const SELF = '@dsh-local/workbench';
    const NS = 'dshLocal.workbench';
    const SLOT = 'workbench.component.settings';
    const ROWS = {}; // WORKBENCH_ROWS
    const zh = {}; // WORKBENCH_ZH
    const en = {}; // WORKBENCH_EN

    function createBridge(ctx) {
      const listeners = new Set();
      let target = null;
      let seq = 0;
      let available = false;
      let disposed = false;
      let mounts = 0;
      const publish = () => { for (const listener of listeners) listener(); };
      const clear = (expected = target) => {
        if (target !== expected || target === null) return;
        target = null;
        publish();
      };
      const hasEntry = (name, key) => {
        try { return ctx.slots.entriesOfSlot(name).some(entry => entry.options.key === key); }
        catch { return false; }
      };
      const ready = rowId => available && !disposed && typeof rowId === 'string' && Object.hasOwn(ROWS, rowId)
        && hasEntry('plugins.row.config', SELF + '#' + rowId) && hasEntry(SLOT, rowId);
      const navigation = () => ctx.get?.('pluginNavigation');
      return {
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        getSnapshot() { return target; },
        ready,
        clear,
        activate() { available = true; return () => { available = false; clear(); }; },
        openComponent(rowId) {
          const nav = navigation();
          if (!ready(rowId) || typeof nav?.openBundle !== 'function') { clear(); return false; }
          target = { rowId, seq: ++seq };
          publish();
          try { nav.openBundle(SELF); return true; }
          catch { clear(); return false; }
        },
        openGlobal() {
          const nav = navigation();
          if (!available || disposed || typeof nav?.openBundle !== 'function') return false;
          clear();
          try { nav.openBundle(SELF); return true; }
          catch { return false; }
        },
        back() { clear(); navigation()?.openBundle?.(SELF); },
        close() { clear(); ctx.layout.selectPanel(null); },
        mounted() {
          mounts++;
          return () => {
            mounts--;
            const previous = target;
            // Ignore React effect replay, but never keep a request after its page leaves.
            queueMicrotask(() => { if (!mounts) clear(previous); });
          };
        },
        panelChanged() { if (ctx.layout.panelInfo.getSnapshot().activePanelId !== 'plugins') clear(); },
        dispose() { disposed = true; available = false; clear(); listeners.clear(); },
      };
    }

    // Every open request (including the same row again) brings the settings section to the top of the plugin detail page once.
    const scrolled = new WeakMap();
    function scrollToSection(element, seq) {
      if (!element || scrolled.get(element) === seq) return;
      scrolled.set(element, seq);
      const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (typeof element.scrollIntoView === 'function') element.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    }

    function ComponentSettings({ bridge, ctx, t, renderSlot, view }) {
      const target = React.useSyncExternalStore(bridge.subscribe, bridge.getSnapshot, bridge.getSnapshot);
      const [, update] = React.useState(0);
      React.useEffect(() => bridge.mounted(), [bridge]);
      React.useEffect(() => {
        const unsub = [SLOT, 'plugins.row.config'].map(name => ctx.slots.subscribe(name, () => update(n => n + 1)));
        return () => unsub.forEach(dispose => dispose());
      }, [ctx]);
      if (view === 'summary') return h('span', null, t('settingsSummary'));
      if (!target) return h(GlobalSettings, { t, ctx });
      const row = ROWS[target.rowId];
      const seq = target.seq;
      // Back and close live in the head, which stays at the top of the host page while the component's own page scrolls under it.
      return h('section', { key: target.rowId, ref: element => scrollToSection(element, seq), 'aria-label': t('componentSettings'), 'data-workbench-component-settings': target.rowId },
        h('style', null, SETTINGS_CSS),
        h('div', { className: 'wb-settings' },
          h('div', { className: 'wb-settings-head wb-component-head' },
            h('h3', { className: 'wb-component-title' }, t('componentSettingsTitle', { name: row[t('language')] || row.zh })),
            h('button', { type: 'button', className: 'wb-btn', onClick: () => bridge.back() }, t('backToComponents')),
            h('button', { type: 'button', className: 'wb-btn wb-btn-ghost', onClick: () => bridge.close() }, t('closeSettings'))),
          h('div', { className: 'wb-settings-body wb-component-body' },
            bridge.ready(target.rowId)
              ? renderSlot(SLOT, { view: 'page' }, { entryKey: target.rowId })
              : h('p', { role: 'status', className: 'wb-component-status' }, t('componentUnavailable')))));
    }

    return {
      inject: ['slots', 'locale', 'layout'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'workbench: dictionaries');
        const bridge = createBridge(ctx);
        ctx.effect(() => ctx.reflect.provide('workbenchSettingsNavigation', {
          openComponent: rowId => bridge.openComponent(rowId),
          openGlobal: () => bridge.openGlobal(),
        }), 'workbench: optional settings navigation');
        // 广告位（Carbon 与返佣推广轮流显示在同一个框里），供自研插件可选调用：ctx.get('workbenchAds')?.AdSlot（FDE-8）。
        const tl = () => ctx.locale.bind(NS);
        ctx.effect(() => ctx.reflect.provide('workbenchAds', Object.freeze({
          AdSlot: AdSlotKit.createAdSlot(React, requestAds, () => tl()('adLabel'), () => tl()('language') === 'en'),
        })), 'workbench: ad slot');
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: SELF, order: 90, locale: NS,
          label: () => ctx.locale.bind(NS)('globalTitle'),
          inject: () => ({ ctx }),
        }, GlobalSettings));
        SettingsIcons.registerSettingsIcon(ctx, SELF, SettingsIcon);
        ctx.slots.inject('plugins.bundle.config', function* () {
          yield ctx.slots.register({
            name: 'plugins.bundle.config', key: SELF, locale: NS,
            inject: () => ({ bridge, ctx }),
            children: { [SLOT]: { kind: 'keyed', scope: 'root' } },
          }, ComponentSettings);
          yield bridge.activate();
        });
        ctx.effect(() => ctx.layout.panelInfo.subscribe(() => bridge.panelChanged()), 'workbench: clear settings on panel leave');
        ctx.effect(() => () => bridge.dispose(), 'workbench: release settings target');
      },
    };
  },
});
