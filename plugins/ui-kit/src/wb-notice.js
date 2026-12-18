// 提示条：页面内的一段说明、警告或错误，可带操作按钮。左侧色条表示语气。
// <div class="wb-notice" data-tone="info|success|warn|error" role="note|status|alert">
//   <div class="wb-notice-body">文字</div><div class="wb-notice-actions">按钮…</div></div>
// 不写 data-tone 为 info。错误用 role="alert"。
export const WB_NOTICE_CSS = `
.wb-notice{position:relative;display:flex;align-items:center;gap:12px;margin:0 0 12px;padding:10px 16px 10px 19px;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover);font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);overflow:hidden}
.wb-notice::before{content:'';position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--dsw-alias-label-secondary)}
.wb-notice[data-tone=warn]::before{background:var(--dsw-alias-state-warn-primary,var(--dsw-alias-label-secondary))}
.wb-notice[data-tone=success]::before{background:var(--dsw-alias-state-success-primary)}
.wb-notice[data-tone=error]::before{background:var(--dsw-alias-state-error-primary)}
.wb-notice[data-tone=error]{color:var(--dsw-alias-label-primary)}
.wb-notice-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;overflow-wrap:anywhere}
.wb-notice-body strong{color:var(--dsw-alias-label-primary);font-weight:600}
.wb-notice-actions{flex:none;display:flex;flex-wrap:wrap;gap:8px}
`;
