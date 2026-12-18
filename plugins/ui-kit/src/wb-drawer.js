// 侧边抽屉：标题栏 + 滚动内容 + 固定页脚。行为（焦点圈定与归还、Esc、点击遮罩关闭、aria）交给 Base UI 的 Dialog，
// 这里只定结构和样式。Dialog 由调用方从 vendor/base-ui.cjs 取来传入，本文件不 import 任何东西（构建期内联）。
// 抽屉渲染在调用处（不挂到 body），所以外层需要一个 position:relative 的页面容器，并继承它的字号与主题变量。
export const WB_DRAWER_CSS = `
.wb-drawer-root{position:absolute;inset:0;z-index:40;pointer-events:none}
.wb-drawer-root *{pointer-events:auto}
.wb-drawer-scrim{position:absolute;inset:0;background:rgba(0,0,0,.28)}
.wb-drawer{position:absolute;top:0;right:0;bottom:0;display:flex;flex-direction:column;width:min(560px,100%);box-sizing:border-box;overflow:hidden;background:var(--dsw-alias-bg-base);border-left:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1));box-shadow:-8px 0 24px rgba(0,0,0,.12);outline:none}
.wb-drawer[data-size=lg]{width:min(880px,100%)}
.wb-drawer-head{flex:none;display:flex;align-items:center;gap:8px;height:56px;padding:0 12px 0 24px;border-bottom:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1))}
.wb-drawer-title{flex:1;min-width:0;margin:0;font-size:16px;line-height:24px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-drawer-title small{margin-left:10px;font-size:13px;font-weight:400;color:var(--dsw-alias-label-secondary)}
.wb-drawer-close{font-size:20px;line-height:1}
.wb-drawer-body{flex:1;min-height:0;overflow:auto;padding:20px 24px 24px;display:flex;flex-direction:column;gap:16px}
.wb-drawer-foot{flex:none;display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;padding:12px 24px;border-top:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1));background:var(--dsw-alias-bg-base)}
.wb-drawer-foot-lead{margin-right:auto;display:flex;align-items:center;gap:8px;min-width:0}
.wb-drawer-foot .wb-btn{height:32px;padding:0 16px}
.wb-drawer-banner{flex:none;padding:10px 24px;border-top:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1));font-size:12px;color:var(--dsw-alias-label-secondary)}
@media(prefers-reduced-motion:no-preference){.wb-drawer{transition:transform .18s ease-out}.wb-drawer-scrim{transition:opacity .18s ease-out}.wb-drawer[data-starting-style]{transform:translateX(24px)}.wb-drawer-scrim[data-starting-style]{opacity:0}}
`;

/** props: title, subtitle, size ('md'|'lg'), headActions, footer, footerLead, banner, closeLabel, onClose, className, children */
export function createWbDrawer(React, Dialog) {
  const h = React.createElement;
  return function WbDrawer({ title, subtitle, size, headActions, footer, footerLead, banner, closeLabel, onClose, className, children }) {
    const [host, setHost] = React.useState(null);
    return h('div', { className: 'wb-drawer-root', ref: setHost },
      host ? h(Dialog.Root, { open: true, onOpenChange: (open) => { if (!open) onClose(); } },
        h(Dialog.Portal, { container: host },
          h(Dialog.Backdrop, { className: 'wb-drawer-scrim' }),
          h(Dialog.Popup, { className: 'wb-drawer' + (className ? ' ' + className : ''), 'data-size': size || 'md' },
            h('header', { className: 'wb-drawer-head' },
              h(Dialog.Title, { className: 'wb-drawer-title' }, title, subtitle ? h('small', null, subtitle) : null),
              headActions || null,
              h(Dialog.Close, { className: 'wb-icon-btn wb-drawer-close', 'aria-label': closeLabel, title: closeLabel }, '\u00d7')),
            h('div', { className: 'wb-drawer-body' }, children),
            footer || footerLead ? h('footer', { className: 'wb-drawer-foot' }, footerLead ? h('div', { className: 'wb-drawer-foot-lead' }, footerLead) : null, footer) : null,
            banner ? h('div', { className: 'wb-drawer-banner', role: 'alert' }, banner) : null))) : null);
  };
}
