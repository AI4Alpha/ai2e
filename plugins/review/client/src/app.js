// 页面根（Linear A4A-2195）：审核列表 ⇄ 审核单详情。全局入口汇总所有工作区；会话标签（scoped=true）只看本工作区。
const React = require('react');
const STYLES = require('./styles');
const { bindConversationViewport } = require('../../../ui-kit/src/wb-viewport.js');
const { ListView } = require('./page-list');
const { DetailView } = require('./page-detail');
const { fill, useLoad, useRefreshOnFocus } = require('./ui');
const { SetupGate } = require('./models-view');
const { Icon } = require('./icons');

const h = React.createElement;
const { useCallback, useLayoutEffect, useRef, useSyncExternalStore } = React;

function createStore(initial) {
  let state = initial;
  const listeners = new Set();
  return {
    get: () => state,
    set(patch) {
      state = Object.assign({}, state, typeof patch === 'function' ? patch(state) : patch);
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const INITIAL_ROUTE = { name: 'list', status: 'pending', type: '', workspaceId: '', keyword: '', source: '', risk: '' };

// props: { api, tBound, refreshPending(), routeStore, scoped?, ad? }
// ad（Linear FDE-8）：{ slot() → Workbench AdSlot 组件或 null, placement, listOnly? }；只有侧栏主页面与会话「审核」标签传入，
// 右侧栏面板与设置页不传。AdSlot 没有内容时渲染 null，所以放在内容末尾，出现时不推动上方内容。
// 路由放在 apply() 持有的 store 里：切换到别的面板再回来，位置还在。
function ReviewPage(props) {
  const { api, tBound, refreshPending, routeStore, scoped, openSession, openSettings, ad } = props;
  const t = useCallback((key, params) => fill(tBound(key), params), [tBound]);
  // 会话标签里量出固定高度：顶栏固定，内容区自己滚动，滚轮在页面中间也能滚（plugins/ui-kit/src/wb-viewport.js）。
  const pageRef = useRef(null);
  useLayoutEffect(() => bindConversationViewport(pageRef.current), []);
  const route = useSyncExternalStore(routeStore.subscribe, routeStore.get, routeStore.get).route;
  const go = (next) => routeStore.set({ route: Object.assign({}, route, next) });
  const nav = {
    list: () => go({ name: 'list' }),
    open: (workspaceId, reviewId) => go({ name: 'detail', detailWorkspaceId: workspaceId, reviewId }),
  };
  const changed = () => { if (refreshPending) refreshPending(); };
  // 模型未就绪只阻止依赖模型的功能，不能隐藏独立的原生权限申请。
  const models = useLoad(() => api.getModels({}), [api]);
  useRefreshOnFocus(models.reload);
  const gated = models.value ? models.value.ready === false : false;
  // Native permission requests remain visible without LLM model configuration.
  const modelNotice = gated ? h(SetupGate, { t, missing: models.value.missing || [], globalUnavailable: models.value.globalAvailable === false && (models.value.missing || []).some((slot) => models.value.settings?.[slot]?.followGlobal === true), onOpen: () => (openSettings ? openSettings() : false) }) : null;
  const body = route.name === 'detail'
    ? h(DetailView, { key: route.detailWorkspaceId + '/' + route.reviewId, api, t, nav, scoped, openSession, modelNotice, filter: { type: route.type, workspaceId: route.workspaceId, keyword: route.keyword, source: route.source, risk: route.risk }, workspaceId: route.detailWorkspaceId, reviewId: route.reviewId, onChanged: changed })
    : h(ListView, { api, t, nav, scoped, view: route, setView: (patch) => go(patch), onChanged: changed, openSettings, modelNotice });
  const AdSlot = ad && typeof ad.slot === 'function' && (route.name === 'list' || !ad.listOnly) ? ad.slot() : null;
  return h('div', { ref: pageRef, className: 'rvw-page' },
    h('style', null, STYLES),
    h('div', { className: 'rvw-scroll' }, h('div', { className: 'rvw-content' }, body,
      AdSlot ? h('div', { className: 'rvw-ad' }, h(AdSlot, { placement: ad.placement })) : null)));
}

function ReviewIcon(props) {
  const px = (props && props.size) || 20;
  const store = props.pending;
  const counts = useSyncExternalStore(store.subscribe, store.get, store.get);
  const total = counts && typeof counts.total === 'number' ? counts.total : 0;
  const svg = h(Icon, { name: 'ok', size: px });
  if (!total) return svg;
  return h('span', { className: 'rvw-icon-wrap' },
    h('style', null, STYLES),
    svg,
    h('span', { className: 'rvw-icon-count', 'aria-label': props.countLabel ? props.countLabel(total) : String(total) }, total > 99 ? '99+' : String(total)));
}

module.exports = { ReviewPage, ReviewIcon, createStore, fill, INITIAL_ROUTE };
