// 弹出面板：点按钮在其下方弹出一块内容（提示清单、小表单）。定位、点外部 / Esc 关闭、焦点归还交给 Base UI 的 Popover。
// 面板挂到 body，所以自带字号与颜色，不依赖插件页面容器。Popover 由调用方从 vendor/base-ui.cjs 取来传入。
export const WB_POPOVER_CSS = `
.wb-popover-pos{z-index:1000}
.wb-popover{box-sizing:border-box;width:min(400px,calc(100vw - 32px));max-height:min(480px,calc(100vh - 96px));overflow:auto;padding:14px 16px;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1));border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.14);font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);outline:none}
.wb-popover-title{margin:0 0 8px;font-size:13px;line-height:20px;font-weight:600}
@media(prefers-reduced-motion:no-preference){.wb-popover{transition:opacity .12s ease-out,transform .12s ease-out}.wb-popover[data-starting-style],.wb-popover[data-ending-style]{opacity:0;transform:translateY(-4px)}}
`;

/** props: label（按钮内容）, triggerClassName, triggerLabel（aria-label）, title, align ('start'|'center'|'end'), className, hover（悬停即打开，点按仍可用）, children */
export function createWbPopover(React, Popover) {
  const h = React.createElement;
  return function WbPopover({ label, triggerClassName, triggerLabel, title, align, className, hover, children }) {
    return h(Popover.Root, null,
      h(Popover.Trigger, { className: triggerClassName || 'wb-btn', 'aria-label': triggerLabel, openOnHover: hover ? true : undefined, delay: hover ? 0 : undefined, closeDelay: hover ? 240 : undefined }, label),
      h(Popover.Portal, null,
        h(Popover.Positioner, { className: 'wb-popover-pos', sideOffset: 6, align: align || 'end' },
          h(Popover.Popup, { className: 'wb-popover' + (className ? ' ' + className : '') },
            title ? h(Popover.Title, { className: 'wb-popover-title' }, title) : null,
            children))));
  };
}
