// 会话头部标签「审核」（conversation.view）：同一面板，只显示该会话所属工作区的数据。
// 每个会话一个作用域 API 与路由；组件按 sessionId 重新挂载，卸载时关闭作用域，旧会话的迟到结果不会出现。
const React = require('react');
const { ReviewPage, createStore, INITIAL_ROUTE } = require('./app');
const { createScopedApi } = require('./scoped-api');

function WorkspaceTab(props) {
  const { sessionId, api } = props;
  const scoped = React.useMemo(() => ({ api: createScopedApi(api, sessionId), routeStore: createStore({ route: INITIAL_ROUTE }) }), [api, sessionId]);
  React.useEffect(() => () => scoped.api.close(), [scoped]);
  // 看着这个标签就算已读：状态点消失，直到出现新的待审（A4A-2187）。
  const dot = props.dot;
  React.useEffect(() => {
    if (!dot) return undefined;
    dot.setViewing(true);
    return () => dot.setViewing(false);
  }, [dot]);
  return React.createElement(ReviewPage, Object.assign({}, props, { api: scoped.api, routeStore: scoped.routeStore, scoped: true }));
}

module.exports = { WorkspaceTab };
