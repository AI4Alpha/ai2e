// 表单字段、分区卡片、状态点的统一样式（纯样式，结构见各段注释）。
// 字段：<label class="wb-field"><span class="wb-field-label">名称</span>控件<span class="wb-field-help">说明</span></label>
//       标签在上、控件在下；必填在标签里放 <span class="wb-field-req">*</span>。
// 卡片：<section class="wb-card"><h2 class="wb-card-title">标题</h2>…</section>；标题行带操作时用 <div class="wb-card-head">。
// 状态点：<span class="wb-state" data-tone="ok|warn|error">文字</span>，不写 data-tone 为中性灰。
export const WB_FORM_CSS = `
.wb-field{display:flex;flex-direction:column;gap:6px;min-width:0}
.wb-field-label{display:flex;align-items:center;gap:8px;font-size:13px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary)}
.wb-field-req{color:var(--dsw-alias-state-error-primary);font-weight:400}
.wb-field-help{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.wb-field>.wb-input,.wb-field>.wb-select-root>.wb-select{min-height:32px}
.wb-field>textarea.wb-input{height:auto;min-height:72px;padding:6px 10px;line-height:20px;resize:vertical}
.wb-card{margin:0;padding:20px 24px;border:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1));border-radius:8px;background:var(--dsw-alias-bg-base);min-width:0}
.wb-card-title{margin:0 0 12px;font-size:15px;line-height:22px;font-weight:600;color:var(--dsw-alias-label-primary)}
.wb-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 12px}
.wb-card-head .wb-card-title{margin:0}
.wb-state{display:inline-flex;align-items:center;gap:6px;font-size:13px}
.wb-state::before{content:'';flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-label-secondary)}
.wb-state[data-tone=ok]::before{background:var(--dsw-alias-state-success-primary,var(--dsw-alias-state-business-primary))}
.wb-state[data-tone=warn]::before{background:var(--dsw-alias-state-warn-primary,var(--dsw-alias-label-secondary))}
.wb-state[data-tone=error]::before{background:var(--dsw-alias-state-error-primary)}
`;
