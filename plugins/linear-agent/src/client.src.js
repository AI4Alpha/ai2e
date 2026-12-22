window.__ModuleLoader__.load({
  id: '@ai4a/linear-agent',
  factory(require) {
    /*@@MODULE ../ui-kit/src/settings-icon.js as SettingsIcons@@*/
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, useCallback } = React;

    const PKG = '@ai4a/linear-agent';
    const PANEL_ID = PKG + ':page';
    const WORKBENCH = '@ai4a/ai2e';
    const ROW_ID = 'linear-agent'; // cordis.patch.yml 原始行 id
    const NS = 'dshLocal.linearAgent';
    /** 页面读取状态的间隔；Host 报告正在获取时 1.5 秒后再读一次 */
    const REFRESH_MS = 10000;
    const FOLLOW_MS = 1500;
    /** 页面请求超时：超时显示读取失败，不让旧状态一直停在「获取中」 */
    const REQUEST_TIMEOUT_MS = 30000;

    /*@@MODULE lib/view-model.js as VM@@*/
    const NEW_VALUE = VM.NEW_VALUE;
    // ---- shared controls (plugins/ui-kit, inlined by build.mjs) ----
    /*@@MODULE ../ui-kit/src/wb-css.js as WbCss@@*/
    /*@@MODULE ../ui-kit/src/wb-tip.js as WbTipKit@@*/
    const { WbTip } = WbTipKit.createWbTip(React);
    /*@@MODULE ../ui-kit/src/wb-page.js as WbPage@@*/
    /*@@MODULE ../ui-kit/src/wb-tabs.js as WbTabsKit@@*/
/*@@MODULE ../ui-kit/src/wb-table.js as WbTable@@*/
    // Plugin-local page cache (ui-kit/local-cache.js, A4A-2252): the issue/state view opens with the last state at once, also after a
    // page refresh; applyState is the only writer, and a failed load keeps showing the last state.
    /*@@MODULE ../ui-kit/src/local-cache.js as LocalCache@@*/
    const stateCache = LocalCache.createLocalCache({ namespace: 'linear-agent', ttlMs: 30000 });
    const cachedState = () => { const hit = stateCache.read('state'); return hit ? hit.value : null; };
    /*@@MODULE ../ui-kit/src/wb-select.js as WbSelectKit@@*/
    /*@@MODULE ../ui-kit/src/wb-dropdown.js as WbDrop@@*/
    /*@@MODULE ../ui-kit/src/wb-action-menu.js as ActionMenuKit@@*/
    const WbSelect = WbSelectKit.createWbSelect(React);
    const WbTabs = WbTabsKit.createWbTabs(React);
    /*@@MODULE ../ui-kit/src/wb-settings.js as WbSettings@@*/
    /*@@MODULE ../ui-kit/src/wb-icons.js as WbIcons@@*/
    /*@@MODULE ../ui-kit/src/wb-validate.js as WbValidate@@*/
    /*@@MODULE ../ui-kit/src/model-route.js as ModelRoute@@*/
    /*@@MODULE ../ui-kit/src/model-picker.js as ModelPickerKit@@*/
    const { ModelRouteField } = ModelPickerKit.createModelRouteField(React, WbSelect);

/*@@INCLUDE src/dictionaries.js@@*/

/*@@INCLUDE src/host-channel.js@@*/

/*@@INCLUDE src/style.js@@*/

/*@@INCLUDE src/widgets.js@@*/

/*@@INCLUDE src/controls.js@@*/

/*@@INCLUDE src/sections.js@@*/

/*@@INCLUDE src/dialogs.js@@*/

    function Page(props) {
      const { store, actions, openSession, openSettings, ads } = props;
      const t = useT(props.tBound);
      const s = useSyncExternalStore(store.subscribe, store.get, store.get);
      useEffect(() => actions.watch(), [actions]);
      const now = useNow(30000);
      const [navigation, setNavigation] = useState(null);
      const [dialog, setDialog] = useState(null);
      const feature = s.featureTab || 'issues';
      const setFeature = (next) => store.set({ featureTab: next });
      const alert = feature === 'issues' ? VM.taskAlert(s.data) : null;
      const goSettings = (project) => {
        if (project) actions.focusProject(project);
        setNavigation(openSettings() ? null : 'settings.unavailable');
      };
      // FDE-8: optional ai2e ad slot at the very end of the delegation page; only the 'main' page injects `ads`, settings never do.
      let AdSlot = null;
      if (s.data && typeof ads === 'function') { try { const service = ads(); AdSlot = service && typeof service.AdSlot === 'function' ? service.AdSlot : null; } catch (_error) { AdSlot = null; } }
      return h('div', { className: 'lna-page' },
        h('style', null, STYLE),
        h('div', { className: 'lna-content' },
          h('div', { className: 'lna-main' },
          h('div', { className: 'wb-page-head lna-head' },
            h('div', { className: 'lna-head-left' }, h('h1', { className: 'lna-h1' }, t('title'))),
            h(HeaderActions, { s, t, actions, onSettings: () => goSettings(), onAdd: setDialog })),
          h(StatusLine, { s: navigation ? { ...s, navigation: t(navigation) } : s, t }),
          h(FeatureTabs, { tab: feature, onChange: setFeature, t }),
          s.data ? h('div', { className: 'lna-panel', role: 'tabpanel', id: 'lna-feature-panel-' + feature, 'aria-labelledby': 'lna-feature-' + feature },
            // 任务页同一时刻最多一条可操作告警；周报页沿用授权 / 项目目录提示
            feature === 'issues' ? (alert === 'missing' ? null : alert ? h(Blocker, { s, t, onGo: goSettings }) : null) : h(Blocker, { s, t, onGo: goSettings }),
            feature === 'issues' ? h(React.Fragment, null,
              alert === 'missing' ? h(MissingBanner, { s, t, onGo: goSettings }) : null,
              h(IssuesSection, { s, t, openSession, now, store }))
              : h(WeeklyRuns, { s, t, actions, openSession })) : null,
          s.data && dialog === 'issue' ? h(AddIssueDialog, { s, t, actions, onClose: () => setDialog(null) }) : null,
          s.data && dialog === 'workspace' ? h(AddWorkspaceDialog, { s, t, actions, onClose: () => setDialog(null) }) : null),
          AdSlot ? h('div', { className: 'lna-ad' }, h(AdSlot, { placement: 'linear-page' })) : null));
    }

    // The public icon seam starts at 0.2.2; preserve rc.4's native fallback.
    function supportsSettingsIcons() {
      const match = /^(\d+)\.(\d+)\.(\d+)/.exec(String(window.__DSH_BOOT__?.release?.version || ''));
      return !match || Number(match[1]) > 0 || Number(match[2]) > 2 || (Number(match[2]) === 2 && Number(match[3]) >= 2);
    }

    function PanelIcon({ size }) {
      const px = size || 20;
      return h('svg', { width: px, height: px, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('circle', { cx: 12, cy: 12, r: 8.5 }),
        h('path', { d: 'M5.2 15.6 8.4 18.8' }),
        h('path', { d: 'M4 11.6l8.4 8.4' }),
        h('path', { d: 'M4.9 8.2l10.9 10.9' }),
        h('path', { d: 'M7.4 5.4l11.2 11.2' }));
    }

/*@@INCLUDE src/actions.js@@*/

    return {
      inject: ['slots', 'locale', 'layout'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'linear-agent: dictionaries');
        const tBound = ctx.locale.bind(NS);
        const store = createStore({ featureTab: 'issues', issueFilter: 'all', issuePage: 1, data: cachedState(), loadError: null, busy: null, refreshing: false, refreshSince: null, errors: {}, workflow: null, workflowLoading: false, modelsView: null, dirty: {}, focusProject: null, weeklyRun: null });
        const actions = createActions(store);
        ctx.effect(() => () => actions.stop(), 'linear-agent: refresh timer');
        // 打开对话：宿主 Client 的 uiWorkspace.openSession（同 config-board）
        const openSession = (sessionId) => {
          let workspace;
          try {
            workspace = ctx.get('uiWorkspace');
          } catch (_error) {
            workspace = undefined;
          }
          if (!workspace || typeof workspace.openSession !== 'function') return false;
          try {
            workspace.openSession(sessionId);
            return true;
          } catch (_error) {
            return false;
          }
        };
        // Navigation is optional; restricted peers must still load the task page.
        const openSettings = () => {
          try {
            const navigation = ctx.get?.('workbenchSettingsNavigation');
            if (!navigation || typeof navigation.openComponent !== 'function') return false;
            return navigation.openComponent(ROW_ID) !== false;
          } catch (_error) {
            return false;
          }
        };
        // Optional ai2e ads service (not a required inject): absent or failing means no ad.
        const ads = () => {
          try {
            return ctx.get ? ctx.get('workbenchAds') : null;
          } catch (_error) {
            return null;
          }
        };
        const InstallationSettings = ({ view, ...props }) => view === 'summary' ? tBound('settings.summary') : h(SettingsForm, props);
        SettingsIcons.registerSettingsIcon(ctx, '@ai4a/linear-agent', PanelIcon);
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: PKG, order: 100, locale: NS,
          label: () => tBound('panel'),
          inject: () => ({ store, actions, tBound }),
        }, SettingsForm));
        ctx.slots.inject('workbench.component.settings', () => ctx.slots.register({
          name: 'workbench.component.settings', key: ROW_ID, locale: NS,
          inject: () => ({ store, actions, tBound }),
        }, InstallationSettings));
        for (const bundle of [WORKBENCH, PKG]) {
          ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
            name: 'plugins.row.config', key: bundle + '#' + ROW_ID, locale: NS,
            inject: () => ({ store, actions, tBound }),
          }, InstallationSettings));
        }
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ store, actions, tBound, openSession, openSettings, ads }),
        }, Page));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 50,
          locale: NS,
          label: () => tBound('panel'),
        }, PanelIcon));
        ctx.effect(() => () => {
          try {
            if (ctx.layout.panelInfo.getSnapshot().activePanelId === PANEL_ID) ctx.layout.selectPanel(null);
          } catch (_error) {
            // layout already gone
          }
        }, 'linear-agent: leave own panel');
      },
    };
  },
});
