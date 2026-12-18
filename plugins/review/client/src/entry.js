// Client 插件入口：挂载 Remote 描述符、注册 locale、左侧栏图标（待审数徽标）、main 页面、
// 会话标签（只看本工作区，带状态点）、右侧栏面板（同一个 WorkspaceTab）。
const React = require('react');
const { Icon } = require('./icons');
const { registerSettingsIcon } = require('./settings-icon');
const { CONTRIBUTION, NAMESPACE } = require('./contract');
const { createApi } = require('./api');
const { ReviewPage, ReviewIcon, createStore, fill, INITIAL_ROUTE } = require('./app');
const { zh, en } = require('./i18n');
const { addRefreshListeners } = require('./ui');
const { WorkspaceTab } = require('./workspace-tab');
const { createScopedApi } = require('./scoped-api');
const { createTabDotController } = require('./tab-dot');
const { createViewingClaims } = require('./viewing-claims');
const { registerRightSidebar } = require('./sidebar-seat');
const { ModelSettingsForm } = require('./models-view');
const STYLES = require('./styles');
const { pollReviews } = require('./review-tone');
const { ReviewPopup } = require('./popup-view');
const { createPopupQueue } = require('./popup-queue');
const { createPendingFeed } = require('./pending-feed');

const PANEL_ID = '@dsh-local/review:board';
const NS = 'dshLocal.review';
const PKG = '@dsh-local/review';
const WORKBENCH = '@dsh-local/workbench';
const ROW_ID = 'review'; // cordis.patch.yml 里客户端行的 id
const PENDING_REFRESH_MS = 60000;
const TAB_DOT_POLL_MS = 20000;

// 会话标签上的状态点（Linear A4A-2187）：只在会话打开时渲染，用来知道当前会话并定时查询。
function TabDotHost(props) {
  const { sessionId, dot, startTimer } = props;
  React.useEffect(() => {
    dot.setSession(sessionId);
    const stop = startTimer(() => dot.tick(), TAB_DOT_POLL_MS);
    const onFocus = () => dot.tick();
    window.addEventListener('focus', onFocus);
    return () => {
      stop();
      window.removeEventListener('focus', onFocus);
      dot.clearSession(sessionId);
    };
  }, [sessionId, dot]);
  return null;
}

// 会话头部标签：每个实例自己 claim 一个「正在查看」句柄，和右侧栏面板同时打开时互不覆盖。
function HeaderTab(props) {
  const { claims } = props;
  const claim = React.useMemo(() => claims.claim(), [claims]);
  return React.createElement(WorkspaceTab, { key: props.sessionId, sessionId: props.sessionId, api: props.api, tBound: props.tBound, refreshPending: props.refreshPending, dot: claim, openSession: props.openSession, openSettings: props.openSettings, ad: props.ad });
}

module.exports = {
  inject: ['slots', 'locale', 'layout', 'remote'],
  async apply(ctx) {
    ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'review: dictionaries');
    const tBound = ctx.locale.bind(NS);
    await ctx.remote.$mount(CONTRIBUTION);
    const remote = ctx.get('remote.' + NAMESPACE);
    if (remote === undefined) throw new Error('review: Remote namespace ' + NAMESPACE + ' is unavailable after $mount');
    const api = createApi(remote);
    registerSettingsIcon(ctx, PKG, ({ size }) => React.createElement(Icon, { name: 'ok', size: size || 20 }));

    const pending = createStore({ total: 0 });
    const routeStore = createStore({ route: INITIAL_ROUTE });
    let disposed = false;
    let inflight = null;
    let dot;
    const feed = createPendingFeed({ setCount: value => pending.set(value), onChange: () => { dot?.tick(); } });
    const refreshPending = () => {
      if (disposed) return Promise.resolve();
      if (inflight) return inflight;
      const version = feed.version();
      inflight = api.getPendingCounts().then((outcome) => {
        inflight = null;
        if (!disposed && version === feed.version() && outcome.ok && outcome.value) pending.set({ total: outcome.value.humanAttentionCount ?? outcome.value.total });
      });
      return inflight;
    };
    ctx.effect(() => {
      refreshPending();
      const timer = setInterval(refreshPending, PENDING_REFRESH_MS);
      const stopListening = addRefreshListeners(refreshPending);
      return () => {
        disposed = true;
        clearInterval(timer);
        stopListening();
      };
    }, 'review: pending counts');

    const hostTimer = (() => {
      try {
        return typeof ctx.get === 'function' ? ctx.get('timer') : null;
      } catch (_error) {
        return null;
      }
    })();
    const startTimer = (fn, ms) => {
      if (hostTimer && typeof hostTimer.interval === 'function') return hostTimer.interval(fn, ms);
      const id = setInterval(fn, ms);
      return () => clearInterval(id);
    };
    // 标签状态点：蓝＝有比上次查看更新的待审审核单；看过即消失。
    dot = createTabDotController({
      doc: typeof document === 'undefined' ? null : document,
      storage: (() => {
        try {
          return window.localStorage;
        } catch (_error) {
          return null;
        }
      })(),
      panel: 'review',
      label: () => tBound('panel'),
      describe: () => tBound('tabDotBlue'),
      poll: (sessionId) => feed.poll(sessionId, () => pollReviews(createScopedApi(api, sessionId))),
    });
    ctx.effect(() => () => dot.dispose(), 'review: tab dot');
    const claims = createViewingClaims(dot);
    ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
      name: 'conversation.session.header.utilities',
      id: '@dsh-local/review:tab-dot',
      order: 9999,
      inject: (sessionId) => ({ sessionId, dot, startTimer }),
    }, TabDotHost));

    // 打开对话：宿主 Client 的 uiWorkspace.openSession（与 linear-agent、config-board 相同）；打不开返回 false
    const openSession = (sessionId) => {
      let workspace;
      try {
        workspace = ctx.get('uiWorkspace');
      } catch (_error) {
        workspace = undefined;
      }
      if (!workspace || typeof workspace.openSession !== 'function') return false;
      try {
        return workspace.openSession(sessionId) !== false;
      } catch (_error) {
        return false;
      }
    };

    // 插件设置：没选模型时审核页面提示去这里；Workbench 没提供导航时返回 false（页面写出手动路径）
    const openSettings = () => {
      try {
        const navigation = ctx.get?.('workbenchSettingsNavigation');
        if (!navigation || typeof navigation.openComponent !== 'function') return false;
        return navigation.openComponent(ROW_ID) !== false;
      } catch (_error) {
        return false;
      }
    };
    const SettingsPage = ({ view }) => (view === 'summary' ? tBound('settings.summary') : React.createElement(ModelSettingsForm, { api, tBound, STYLES }));
    ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section', id: PKG, order: 110, locale: NS,
      label: () => tBound('panel'),
    }, SettingsPage));
    ctx.slots.inject('workbench.component.settings', () => ctx.slots.register({
      name: 'workbench.component.settings', key: ROW_ID, locale: NS,
    }, SettingsPage));
    for (const bundle of [WORKBENCH, PKG]) {
      ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
        name: 'plugins.row.config', key: bundle + '#' + ROW_ID, locale: NS,
      }, SettingsPage));
    }

    // Public root overlay survives main-panel navigation. No Host DOM mutation.
    const storageKey = 'dsh.review.popup.v1:' + (typeof location === 'undefined' ? 'local' : location.origin);
    let storage = null;
    try { storage = window.localStorage; } catch (_error) { /* queue exposes persistence failure */ }
    const popupQueue = createPopupQueue({ storage, key: storageKey });
    ctx.effect(() => () => popupQueue.destroy(), 'review: popup queue');
    try {
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay', id: PKG + ':confirmation', locale: NS,
        inject: () => ({ queue: popupQueue, api, tBound, storageKey, openSession, onChanged: refreshPending, onSnapshot: value => feed.ingest(value) }),
      }, ReviewPopup));
    } catch (_error) { /* Old Hosts retain the complete review panel instead of breaking plugin registration. */ }

    const countLabel = (n) => fill(tBound('pendingCount'), { n });
    const PanelIcon = (props) => React.createElement(ReviewIcon, Object.assign({}, props, { pending, countLabel }));
    // Workbench 广告位（Linear FDE-8）：可选服务，不加进必需 inject；渲染时再取，Workbench 未提供时不显示。
    const adSlot = () => {
      try {
        const service = typeof ctx.get === 'function' ? ctx.get('workbenchAds') : null;
        return service && typeof service.AdSlot === 'function' ? service.AdSlot : null;
      } catch (_error) {
        return null;
      }
    };
    const listAd = { slot: adSlot, placement: 'review-list', listOnly: true };
    const conversationAd = { slot: adSlot, placement: 'review-conversation' };
    ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main',
      key: PANEL_ID,
      locale: NS,
      inject: () => ({ api, tBound, refreshPending, routeStore, openSession, openSettings, ad: listAd }),
    }, ReviewPage));
    ctx.slots.inject('conversation.view', () => ctx.slots.register({
      name: 'conversation.view',
      id: '@dsh-local/review:workspace',
      order: 22,
      label: () => tBound('panel'),
      inject: (sessionId) => ({ sessionId }),
    }, (props) => React.createElement(HeaderTab, { sessionId: props.sessionId, claims, api, tBound, refreshPending, openSession, openSettings, ad: conversationAd })));
    // 右侧栏「开始」页的卡片与面板；宿主没有 ui-sidebar-right 时不注册（ctx.inject 等服务出现）。
    registerRightSidebar(ctx, { ns: NS, tBound, claims, shared: { api, tBound, refreshPending, openSession, openSettings } });
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist',
      id: PANEL_ID,
      order: 46,
      locale: NS,
      label: () => tBound('panel'),
    }, PanelIcon));
    // 最后注册：卸载时先于 slot 释放执行，离开自己的面板。
    ctx.effect(() => () => {
      try {
        if (ctx.layout.panelInfo.getSnapshot().activePanelId === PANEL_ID) ctx.layout.selectPanel(null);
      } catch (_error) {
        // layout 已卸载
      }
    }, 'review: leave own panel');
  },
};
