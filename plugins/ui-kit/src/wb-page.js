// 页头：左边标题（可带返回按钮、徽标），右边操作按钮。
// <div class="wb-page-head"><h1>…<span class="wb-page-title">名称</span></h1><div class="wb-page-actions">按钮…</div></div>
// 标题里用 <span class="wb-page-sep"> 作返回按钮与名称之间的竖线。
export const WB_PAGE_CSS = `
.wb-page-head{position:sticky;top:0;z-index:4;min-height:44px;margin:0 0 12px;display:flex;align-items:center;justify-content:space-between;gap:12px;background:var(--dsw-alias-bg-base)}
.wb-page-head h1{flex:1 1 auto;min-width:0;margin:0;display:flex;align-items:center;gap:8px;font-size:20px;line-height:28px;font-weight:600}
.wb-page-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-page-sep{flex:none;width:1px;height:22px;margin:0 4px;background:var(--dsw-alias-border-l2,var(--dsw-alias-border-l1))}
.wb-page-actions{flex:none;display:flex;align-items:center;gap:8px}
.wb-page-actions .wb-btn{height:32px;padding:0 14px}
.wb-page-actions .wb-icon-btn{position:relative;width:32px;height:32px;border-radius:6px}
@media (pointer:coarse){.wb-page-actions .wb-icon-btn::after{content:'';position:absolute;inset:-6px}}
`;
