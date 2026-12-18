// 原生权限申请的原始信息：工具、命令、原因、申请范围、有效期。只读展示，宿主给什么就显示什么，不推断、不补全。
const React = require('react');
const h = React.createElement;
const { formatTime } = require('./ui');
const { Markdown } = require('./md');

function NativePermissionInfo({ t, native, reason }) {
  if (!native) return null;
  const rows = [
    native.toolName ? [t('native.tool'), h('code', { className: 'rvw-native-tool' }, native.toolName)] : null,
    native.requestedMode ? [t('native.scope'), native.requestedMode] : null,
    native.expiresAt ? [t('native.expires'), formatTime(native.expiresAt)] : null,
  ].filter(Boolean);
  return h('div', { className: 'rvw-native-info', 'data-native-info': true },
    reason ? h('div', { className: 'rvw-native-reason' }, h(Markdown, { text: reason })) : null,
    native.command ? h('div', { className: 'rvw-native-command' }, h('span', { className: 'rvw-native-label' }, t('native.command')), h('pre', { className: 'rvw-pre', 'data-native-command': true }, native.command)) : null,
    native.arguments || native.callId ? h('details', { className: 'rvw-native-raw' }, h('summary', null, t('native.raw')), h('pre', { className: 'rvw-pre', 'data-native-raw': true }, JSON.stringify({ toolName: native.toolName, callId: native.callId, requestedMode: native.requestedMode, scope: native.scope, expiresAt: native.expiresAt, sessionId: native.sessionId, reason, arguments: native.arguments }, null, 2))) : null,
    rows.length ? h('dl', { className: 'rvw-kv' }, rows.map(([label, value]) => h(React.Fragment, { key: label }, h('dt', null, label), h('dd', null, value)))) : null);
}
module.exports = { NativePermissionInfo };
