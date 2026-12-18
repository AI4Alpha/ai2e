// 页头操作图标（新增、设置、刷新、拉取、推送、同步、部署、编辑、删除、返回）：同一套 24 格线条图，统一线宽，所有面板共用，大小和粗细才会一致。
// 线条图取自 Lucide（ISC，见 plugins/experiment-board/third_party/lucide-LICENSE）；“加号”按视觉重量调到和圆形图标同样大。
// 图形都落在 24 格的 2..22 内、线宽 2；用 16px 显示时线宽约 1.33px。要新增页头图标，加在这里，不要在面板里各画各的。
const ICONS = {
  plus: ['M4 12h16', 'M12 4v16'],
  refresh: ['M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8', 'M21 3v5h-5'],
  settings: [
    'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z',
    ['circle', 12, 12, 3],
  ],
  pull: ['M12 17V3', 'm6 11 6 6 6-6', 'M19 21H5'],
  push: ['m18 9-6-6-6 6', 'M12 3v14', 'M5 21h14'],
  sync: ['m21 16-4 4-4-4', 'M17 20V4', 'm3 8 4-4 4 4', 'M7 4v16'],   // 左上右下：一个向上推、一个向下拉，表示双向同步（推送和拉取都在同步页里）
  deploy: ['M15.85 12.2H9.9a4.9 4.9 0 1 1 4.7-6.3h1.25a3.15 3.15 0 1 1 0 6.3Z', ['rect', 3, 15, 18, 6, 2], 'M7 18h.01'], // 云在上、主机在下：部署到生产主机
  trash: ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2', 'M10 11v6', 'M14 11v6'],
  edit: ['M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z', 'm15 5 4 4'],
  filter: ['M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z'],
  back: ['M19 12H5', 'm12 19-7-7 7-7'],
};

/** The drawing of an icon: path strings, ['circle', cx, cy, r] and ['rect', x, y, w, h, rx] entries (a copy, for tests and previews). */
export function wbIconParts(name) {
  return (ICONS[name] || []).slice();
}

/** Pixel sizes: page-header buttons (32px) use 16; row buttons (22px, wb-btn-sm) use 14. Pass { size } to wbIcon; do not draw a separate smaller icon. */
export const WB_ICON_SIZE = { header: 16, row: 14 };

export function hasWbIcon(name) {
  return Object.prototype.hasOwnProperty.call(ICONS, name);
}

/** The svg of a page-header icon. h is React.createElement; options: size (pixels, default 16), className, attrs (extra attributes such as data-icon). */
export function wbIcon(h, name, options) {
  const size = (options && options.size) || 16;
  const parts = ICONS[name] || [];
  return h('svg', Object.assign({ className: options && options.className, width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false' }, options && options.attrs),
    parts.map((p, i) => (typeof p === 'string' ? h('path', { key: i, d: p }) : p[0] === 'rect' ? h('rect', { key: i, x: p[1], y: p[2], width: p[3], height: p[4], rx: p[5] }) : h('circle', { key: i, cx: p[1], cy: p[2], r: p[3] }))));
}
