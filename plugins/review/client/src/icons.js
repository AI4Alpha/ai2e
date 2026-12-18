const React = require('react');
const h = React.createElement;
const WbIcons = require('../../../ui-kit/src/wb-icons.js');
function Icon({ name, size }) {
  const px = size || 16;
  // 页头图标（刷新、筛选、设置）来自 ui-kit 共用线条图，与其他面板同一大小和线宽。
  if (name === 'refresh' || name === 'filter' || name === 'settings') return WbIcons.wbIcon(h, name, { size: px });
  const common = { width: px, height: px, fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  if (name === 'refresh') {
    // Lucide rotate-cw (ISC; third_party/lucide/LICENSE): one clockwise arc, one arrowhead.
    return h('svg', Object.assign({ viewBox: '0 0 24 24', strokeWidth: 2 }, common),
      h('path', { d: 'M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8' }),
      h('path', { d: 'M21 3v5h-5' }));
  }
  if (name === 'filter') {
    // Lucide funnel (ISC; third_party/lucide/LICENSE).
    return h('svg', Object.assign({ viewBox: '0 0 24 24', strokeWidth: 2 }, common),
      h('path', { d: 'M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z' }));
  }
  if (name === 'x') {
    return h('svg', Object.assign({ viewBox: '0 0 16 16', strokeWidth: 1.6 }, common), h('path', { d: 'm4 4 8 8M12 4l-8 8' }));
  }
  if (name === 'back') {
    return h('svg', Object.assign({ viewBox: '0 0 16 16', strokeWidth: 1.6 }, common), h('path', { d: 'M10 3 5 8l5 5' }));
  }
  if (name === 'scan') {
    // Document inspection: the existing outline icon family, distinct from refresh and QR scanning.
    return h('svg', Object.assign({ viewBox: '0 0 24 24', strokeWidth: 2 }, common),
      h('path', { d: 'M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5M13 3v5h5l-5-5ZM8 12h3M8 16h2' }),
      h('circle', { cx: 16, cy: 16, r: 4 }), h('path', { d: 'm19 19 3 3' }));
  }
  if (name === 'settings') {
    // 与 Linear 委托、实验面板页头同一个齿轮。
    return h('svg', Object.assign({ viewBox: '0 0 16 16', strokeWidth: 1.6 }, common),
      h('path', { d: 'M6.5 1.5h3l.3 1.8 1.1.6 1.7-.6 1.5 2.6-1.4 1.2v1.8l1.4 1.2-1.5 2.6-1.7-.6-1.1.6-.3 1.8h-3l-.3-1.8-1.1-.6-1.7.6-1.5-2.6 1.4-1.2V7.1L1.7 5.9l1.5-2.6 1.7.6L6 3.3Z' }),
      h('circle', { cx: 8, cy: 8, r: 2.25 }));
  }
  if (name === 'risk-neutral' || name === 'risk-unknown') {
    return h('svg', Object.assign({ viewBox: '0 0 24 24', strokeWidth: 1.6 }, common),
      h('path', { d: 'M12 3 5 5.5v6c0 4.5 3 7.5 7 9.5 4-2 7-5 7-9.5v-6Z' }),
      name === 'risk-unknown' ? h('path', { d: 'M10 9a2 2 0 1 1 3 1.7c-1 .5-1 1-1 1.8M12 16h.01' }) : null);
  }
  if (name === 'risk-warning') {
    return h('svg', Object.assign({ viewBox: '0 0 24 24', strokeWidth: 1.8 }, common),
      h('path', { d: 'm12 3 10 18H2L12 3ZM12 9v5M12 17h.01' }));
  }
  if (name === 'ok') {
    // 盾牌勾：侧栏入口图标与列表空状态共用。
    return h('svg', Object.assign({ viewBox: '0 0 24 24', strokeWidth: 1.6 }, common),
      h('path', { d: 'M12 3 5 5.5v6c0 4.5 3 7.5 7 9.5 4-2 7-5 7-9.5v-6Z' }),
      h('path', { d: 'm9 12 2.2 2.2L15.5 10' }));
  }
  return null;
}
function IconButton({ name, label, ...rest }) {
  return h('button', Object.assign({ type: 'button', className: 'wb-icon-btn', title: label, 'aria-label': label }, rest), h(Icon, { name }));
}
module.exports = { Icon, IconButton };
