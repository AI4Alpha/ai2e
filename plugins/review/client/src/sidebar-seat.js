// 右侧栏「审核」面板（Linear A4A-2203）：与 Git、上下文一样出现在「开始」页的卡片里，面板内容就是会话头部标签用的
// WorkspaceTab（按 sessionId 取工作区、各实例自己的路由与作用域 API）。宿主没有 ui-sidebar-right 时什么也不注册。
const React = require('react');
const { Icon } = require('./icons');
const { WorkspaceTab } = require('./workspace-tab');

const h = React.createElement;
const SEAT_ID = '@dsh-local/review/right';
const SEAT_KIND = 'workbench-review';
const GUIDE_ID = 'review';
const GUIDE_ORDER = 33;
const SLOT = 'sidebar.right.pane.tab';

// 右侧栏面板保持挂载（keepMounted），所以「已读」只在面板可见（tab.visible）时才算；拿不到可见性时一律不算。
function SeatBody(props) {
  const { tabProps, claims, shared } = props;
  const info = typeof tabProps.useTabInfo === 'function' ? tabProps.useTabInfo() : null;
  const visible = Boolean(info && info.tab && info.tab.visible === true);
  const claim = React.useMemo(() => claims.claim(), [claims]);
  const sessionId = typeof tabProps.sessionId === 'string' ? tabProps.sessionId : '';
  if (!sessionId) return null;
  // 右侧栏面板位于宿主窗口顶部栏之下，不需要 macOS 窗口按钮的顶部留白（页头的留白变量在这里归零）。
  return h('div', { 'data-rvw-seat': '', style: { width: '100%', height: '100%', minWidth: 0, minHeight: 0, '--dsh-frame-top-clearance': '0px' } },
    h(WorkspaceTab, Object.assign({}, shared, { key: sessionId, sessionId, dot: visible ? claim : undefined })));
}

// deps: { ns, tBound, claims, shared: { api, tBound, refreshPending, openSession, openSettings } }
function registerRightSidebar(ctx, deps) {
  const { ns, tBound, claims, shared } = deps;
  ctx.inject(['sidebarRightTabs', 'slots'], (c) => {
    const tabs = c.get('sidebarRightTabs');
    const slots = c.get('slots');
    if (!tabs || typeof tabs.register !== 'function' || !slots || typeof slots.inject !== 'function') return;
    c.effect(() => {
      const offType = tabs.register({
        id: SEAT_ID,
        kind: SEAT_KIND,
        title: () => tBound('panel'),
        guide: [{
          id: GUIDE_ID,
          order: GUIDE_ORDER,
          title: () => tBound('panel'),
          description: () => '',
          icon: (p) => h(Icon, { name: 'ok', size: p && p.size ? p.size : 16 }),
        }],
        keepMounted: true,
      });
      const offBody = slots.inject(SLOT, () => slots.register({ name: SLOT, key: SEAT_ID, locale: ns }, (tabProps) => h(SeatBody, { tabProps, claims, shared })));
      return () => {
        try { offBody(); } catch (_error) { /* 已释放 */ }
        try { offType(); } catch (_error) { /* 已释放 */ }
      };
    }, 'review: right-sidebar seat');
  });
}

module.exports = { registerRightSidebar, SeatBody, SEAT_ID, SEAT_KIND, GUIDE_ID, GUIDE_ORDER, SLOT };
