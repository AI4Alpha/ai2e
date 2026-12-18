// 下拉菜单：按钮下方弹出的一列操作（行内「···」菜单）。点外部 / Esc 关闭由调用方处理。
// <div class="wb-drop"><button aria-haspopup="menu">…</button>
//   <div class="wb-drop-pop" role="menu"><button class="wb-drop-item" role="menuitem" data-danger="true">删除</button></div></div>
export const WB_DROP_CSS = `
.wb-drop{position:relative}
.wb-drop-pop{position:absolute;right:0;top:32px;z-index:5;box-sizing:border-box;width:max-content;min-width:96px;max-width:min(320px,calc(100vw - 16px));padding:4px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 6px 20px rgba(0,0,0,.12);transform-origin:top right}
@media(prefers-reduced-motion:no-preference){.wb-drop-pop{animation:wb-drop-in .12s cubic-bezier(.23,1,.32,1)}}
@keyframes wb-drop-in{from{opacity:0;transform:scale(.98)}to{opacity:1;transform:scale(1)}}
.wb-drop-item{display:block;width:100%;height:28px;padding:0 12px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;text-align:left;cursor:pointer;white-space:nowrap}
.wb-drop-item:hover{background:var(--dsw-alias-interactive-bg-hover)}
.wb-drop-item[data-danger=true]{color:var(--dsw-alias-state-error-primary)}
.wb-drop-item[data-danger=true]:hover{background:var(--dsw-alias-interactive-bg-hover-danger)}
.wb-drop-item:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
`;
