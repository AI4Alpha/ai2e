    // 控件规格（A4A-2133 改版）：高 28px（表格行内 24px）、圆角 6px（弹层 8px、tag 4px）、正文 13px / 说明 12px、间距取 4 的倍数；
    // 只用宿主 --dsw-alias-* token。页面内不用原生 select / checkbox：选择器、tag 输入、开关、分段控件都在下面自写（WAI-ARIA APG）。
    const STYLE = WbCss.WB_CSS + WbPage.WB_PAGE_CSS + WbTabsKit.WB_TABS_CSS + WbTable.WB_TABLE_CSS + WbSettings.WB_SETTINGS_CSS + WbDrop.WB_DROP_CSS + `
.lna-page{width:100%;height:100%;min-height:0;overflow:auto;scrollbar-gutter:stable;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font-size:13px;line-height:20px;container-type:inline-size;container-name:lnapage}
.lna-content{display:flex;flex-direction:column;box-sizing:border-box;min-height:100%;padding:12px 24px 48px;container-type:inline-size;container-name:lna}
.lna-main{min-width:0}
@container lnapage (max-width:640px){.lna-content{padding-left:16px;padding-right:16px}}
[data-platform=darwin] .lna-content{padding-top:calc(12px + var(--dsh-frame-top-clearance,0px))}
.lna-ad{margin-top:auto;padding-top:20px}.lna-ad:empty{display:none}
/* 原生配置页：骨架、字段行、提示、折叠块都用共享的 wb-settings（plugins/ui-kit）；这里只有自有容器下的微调 */
.lna-prefs{width:100%;height:100%;max-width:760px;min-width:0;container-type:inline-size;container-name:lna}
.lna-prefs .wb-settings-head .lna-notice{flex:0 1 auto;max-width:50%;min-height:0;max-height:36px;margin:0;overflow:hidden;line-height:18px}
.lna-prefs-panel{display:flex;flex-direction:column;gap:20px;min-width:0}
.lna-prefs-panel[hidden]{display:none}
.lna-prefs-name{display:flex;align-items:center;gap:6px;min-width:0;overflow-wrap:anywhere}
.lna-prefs-actions{display:flex;align-items:center;flex-wrap:wrap;justify-content:flex-end;gap:8px;font-size:13px;font-weight:400}
.lna-prefs-table{min-width:0;overflow-x:auto}
.lna-prefs .lna-msg{margin:0;padding:4px 16px}
.lna-prefs .wb-setting-control>.lna-selwrap,.lna-prefs .wb-setting-control>.lna-tags{max-width:420px}
.lna-prefs .wb-setting-control>.lna-seg{align-self:flex-start}
.lna-prefs .wb-setting-control>.wb-switch{align-self:flex-start;margin-top:4px}
.lna-prefs .lna-form{align-items:start;margin-top:4px}
.lna-prefs .lna-form>.lna-conn-actions{margin-top:24px}
.lna-prefs .wb-field .wb-input[aria-invalid=true]{border-color:var(--dsw-alias-state-error-primary)}
.lna-head{margin:0;gap:16px}
.lna-head-left{display:flex;align-items:center;min-width:0}
.lna-h1{white-space:nowrap}
.lna-poll{font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;line-height:18px;white-space:nowrap}
.lna-poll[data-mode=backoff]{color:var(--dsw-alias-state-warn-label)}
.lna-poll[data-stale=true]{color:var(--dsw-alias-state-warn-label)}
.lna-notice{min-height:20px;margin-top:4px;font-size:12px;text-align:right}
/* 页头下的状态槽：固定 20 高，不随内容撑开；错误、退避与数据时效只改文字，不改高度 */
.lna-status{display:flex;align-items:center;height:20px;min-width:0;overflow:hidden;font-size:12px;line-height:18px}
.lna-status>*{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lna-status .lna-notice{min-height:0;margin:0;text-align:left;flex:0 1 auto}
.lna-status>.lna-notice:not(:empty){margin-right:16px}
.lna-status>.lna-poll+.lna-poll{margin-left:16px}
.lna-muted{color:var(--dsw-alias-label-secondary)}
.lna-error{color:var(--dsw-alias-state-error-primary)}
.lna-section{margin-top:32px}
.lna-panel>.lna-section:first-child,.lna-panel>.lna-alert+.lna-section,.lna-panel>.lna-alert:first-child{margin-top:16px}
.lna-section-head{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-height:28px;margin-bottom:8px;padding:0 12px}
.lna-h2{flex:1;min-width:0;margin:0;font-size:13px;font-weight:600;line-height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lna-h2.lna-count-summary{font-weight:400;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.lna-count{margin-left:8px;font-weight:400;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.lna-msg{min-height:20px;margin-top:4px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.lna-msg.lna-error{color:var(--dsw-alias-state-error-primary)}

/* 标签页 */
.lna-feature-tabs{margin:8px 0 0}
.lna-tab-dot{width:6px;height:6px;border-radius:3px;background:var(--dsw-alias-state-warn-primary)}

/* 状态文字与徽标 */
.lna-state{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.lna-dot{flex:none;width:6px;height:6px;border-radius:3px;background:var(--dsw-alias-label-tertiary)}
[data-tone=ok]>.lna-dot{background:var(--dsw-alias-state-success-primary)}
[data-tone=warn]>.lna-dot{background:var(--dsw-alias-state-warn-primary)}
[data-tone=error]>.lna-dot{background:var(--dsw-alias-state-error-primary)}
[data-tone=accent]>.lna-dot{background:var(--dsw-alias-state-business-primary)}
.lna-badge{gap:6px}
.lna-sdot{flex:none;width:8px;height:8px;border-radius:4px;background:var(--dsw-alias-label-tertiary)}
.lna-meta{font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.lna-path{font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px}

/* 按钮、输入框、标签：共享的 wb- 类（plugins/ui-kit） */
.lna-header-actions{display:flex;align-items:center;gap:8px;flex:none}
.lna-header-actions .wb-icon-btn{position:relative}
@media (pointer:coarse){.lna-header-actions .wb-icon-btn::after{content:'';position:absolute;inset:-6px}}
.lna-link:focus-visible,.lna-title:focus-visible,.lna-seg button:focus-visible,.lna-tag-x:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}

/* tag 输入（目标分支）与选择器触发器的状态色 */
.lna-tags{box-sizing:border-box;min-width:0;width:100%;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;transition:border-color .12s}
.lna-tags-input::placeholder,.lna-pop-search::placeholder{color:var(--dsw-alias-label-tertiary)}
.lna-tags:hover:not([aria-disabled=true]){border-color:var(--dsw-alias-border-l3)}
.lna-tags:focus-within{outline:none;border-color:var(--dsw-alias-state-business-primary)}
.lna-sel[data-invalid=true],.lna-tags[data-invalid=true],.lna-selwrap[data-invalid=true] .wb-select{border-color:var(--dsw-alias-state-error-primary)}
.lna-sel[data-warn=true],.lna-selwrap[data-warn=true] .wb-select{border-color:var(--dsw-alias-state-warn-primary)}
.lna-sel[data-warn=true] .lna-sel-placeholder,.lna-selwrap[data-warn=true] .wb-select-placeholder{color:var(--dsw-alias-state-warn-label)}
.lna-sel[aria-disabled=true],.lna-tags[aria-disabled=true]{opacity:.4;cursor:not-allowed}

/* 周报页「+」对话框 */
.lna-scrim{position:fixed;inset:0;z-index:30;display:flex;align-items:flex-start;justify-content:center;padding:min(8vh,56px) 16px 16px;background:rgba(0,0,0,.32)}
.lna-dialog{position:relative;width:min(520px,100%);max-height:calc(100vh - 32px);overflow-y:auto;padding:20px 20px 16px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 12px 40px rgba(0,0,0,.18);animation:lna-pop .14s cubic-bezier(.23,1,.32,1)}
.lna-dialog-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
.lna-dialog-title{margin:0;font-size:16px;font-weight:600;color:var(--dsw-alias-label-primary)}
.lna-dlg-form{display:flex;flex-direction:column;gap:12px}
.lna-dlg-field{display:flex;flex-direction:column;gap:6px;min-width:0}
.lna-dlg-label{font-size:12px;color:var(--dsw-alias-label-tertiary)}
.lna-textarea{height:auto;min-height:72px;padding:6px 8px;resize:vertical;line-height:1.5;font-family:inherit}
.lna-plan{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.lna-dlg-newlabel{display:flex;gap:8px;align-items:center}
.lna-dlg-newlabel .wb-input{flex:1;min-width:0}
.lna-dlg-chips{display:flex;flex-wrap:wrap;gap:4px}
.lna-dlg-chip-x{display:inline-flex;align-items:center;justify-content:center;padding:0;border:0;background:transparent;color:inherit;cursor:pointer}
.lna-form-note{min-height:20px;font-size:12px;line-height:20px}
.lna-dialog-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:2px}
.lna-diag-plan{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--dsw-alias-label-secondary)}
.lna-diag-spinner{display:inline-block;width:12px;height:12px;flex:none;border:1.5px solid currentColor;border-right-color:transparent;border-radius:50%;animation:lna-diag-spin .8s linear infinite}
@keyframes lna-diag-spin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.lna-diag-spinner{animation-duration:2s}}
.lna-diag-rows{display:flex;flex-direction:column;gap:10px}
.lna-diag-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;align-items:center;font-size:13px}
.lna-diag-status{font-size:12px;color:var(--dsw-alias-label-tertiary)}
.lna-diag-msg{grid-column:1 / -1;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}

/* 选择器 */
.lna-selwrap{position:relative;min-width:0}
.lna-plain{display:flex;width:100%}
.lna-sel{user-select:none}
.lna-sel[data-multi=true]{height:auto;min-height:28px;padding:3px 8px}
.lna-sel:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.lna-sel .wb-tag,.lna-tags .wb-tag{gap:4px;flex:none;max-width:100%}
.lna-sel-value{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;flex:1;min-width:0}
.lna-sel-one{display:flex;align-items:center;gap:8px;min-width:0;max-width:100%}
.lna-sel-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lna-sel-sub{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary)}
.lna-sel-placeholder{color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lna-caret{flex:none;display:inline-flex;color:var(--dsw-alias-label-tertiary);transition:transform .15s cubic-bezier(.23,1,.32,1)}
[aria-expanded=true] .lna-caret{transform:rotate(180deg)}
.lna-pop-probe{position:fixed;top:0;left:0;width:0;height:0;pointer-events:none;visibility:hidden}
.lna-pop{position:fixed;top:0;left:0;z-index:50;display:flex;flex-direction:column;box-sizing:border-box;min-height:0;padding:4px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 6px 20px rgba(0,0,0,.12);color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;font-weight:400;text-align:left;white-space:normal;transform-origin:top left;animation:lna-pop .12s cubic-bezier(.23,1,.32,1)}
.lna-pop[data-side=top]{transform-origin:bottom left}
@keyframes lna-pop{from{opacity:0;transform:scale(.98)}to{opacity:1;transform:scale(1)}}
@media (prefers-reduced-motion:reduce){.lna-pop,.lna-dialog{animation:none}.lna-caret{transition:none}}
.lna-pop-search{flex:none;height:28px;box-sizing:border-box;margin:0 0 4px;padding:0 8px;border:0;border-bottom:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;outline:none}
.lna-pop-list{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain}
.lna-pop-group{display:flex;align-items:center;height:24px;padding:0 8px;font-size:12px;color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-1)}
.lna-option{display:flex;align-items:center;gap:8px;box-sizing:border-box;min-height:28px;padding:4px 8px;border-radius:6px;cursor:pointer;user-select:none}
.lna-option[data-active=true]{background:var(--dsw-alias-interactive-bg-hover)}
.lna-option[aria-selected=true] .lna-option-label{font-weight:500}
.lna-option[aria-disabled=true]{color:var(--dsw-alias-label-tertiary);cursor:default}
.lna-option-body{display:flex;flex-direction:column;flex:1;min-width:0}
.lna-option-label,.lna-option-sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lna-option-sub{font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.lna-option-check{flex:none;display:inline-flex;color:var(--dsw-alias-label-secondary)}
.lna-option-box{flex:none;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;width:14px;height:14px;border:1px solid var(--dsw-alias-border-l4);border-radius:4px;color:var(--dsw-alias-label-primary-inverted)}
.lna-option[aria-selected=true] .lna-option-box{background:var(--dsw-alias-button-primary-fill);border-color:var(--dsw-alias-button-primary-fill)}
.lna-pop-empty{display:flex;align-items:center;min-height:28px;padding:0 8px;font-size:12px;color:var(--dsw-alias-label-tertiary)}

/* tag：外观是共享的 wb-tag；这里只有目标分支的等宽字与闪烁 */
.lna-tag-text{min-width:0;max-width:160px;overflow:hidden;text-overflow:ellipsis}
.lna-tag-mono .lna-tag-text{font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace)}
.wb-tag[data-flash=true]{border-color:var(--dsw-alias-state-warn-primary)}
.lna-tag-mono{padding-right:2px}
.lna-tag-x{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.lna-tag-x:hover{background:var(--dsw-alias-interactive-bg-hover-accent);color:var(--dsw-alias-label-primary)}
.lna-tags{display:flex;align-items:center;flex-wrap:wrap;gap:4px;min-height:28px;max-width:480px;padding:3px 4px;cursor:text}
.lna-tags-input{flex:1;min-width:96px;height:20px;padding:0 4px;border:0;background:transparent;color:inherit;font:inherit;font-size:13px;outline:none}
.lna-tags[aria-disabled=true] .lna-tags-input{cursor:not-allowed}

/* 开关用共享的 wb-switch；分段控件 */
.lna-seg{display:inline-flex;gap:4px;height:28px;box-sizing:border-box;padding:2px;border-radius:6px;background:var(--dsw-alias-interactive-bg-hover)}
.lna-seg button{height:24px;padding:0 8px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;cursor:pointer;white-space:nowrap;transition:color .15s ease}
.lna-seg button:hover:not(:disabled){color:var(--dsw-alias-label-primary)}
.lna-seg button[aria-checked=true]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-weight:500;box-shadow:0 0 0 1px var(--dsw-alias-border-l2)}
.lna-seg-lg{height:32px}
.lna-seg-lg button{height:28px}
.lna-seg button:disabled{cursor:not-allowed;color:var(--dsw-alias-label-caption)}
.lna-seg button[aria-checked=true]:disabled{color:var(--dsw-alias-label-tertiary)}

/* 菜单 */

/* 警示条 */
.lna-alert{margin-top:16px;padding:6px 12px;border-radius:8px;background:var(--dsw-alias-state-warn-tertiary);box-shadow:inset 3px 0 0 var(--dsw-alias-state-warn-primary)}
.lna-alert[data-tone=error]{background:var(--dsw-alias-interactive-bg-hover-danger);box-shadow:inset 3px 0 0 var(--dsw-alias-state-error-primary)}
.lna-alert[data-tone=info]{background:var(--dsw-alias-interactive-bg-hover);box-shadow:inset 3px 0 0 var(--dsw-alias-label-tertiary)}
.lna-alert-head{display:flex;align-items:center;gap:8px;min-height:28px;font-weight:500}
.lna-alert-head>span:not(.lna-alert-icon){flex:1;min-width:0;overflow-wrap:anywhere}
.lna-alert-icon{flex:none;display:inline-flex;color:var(--dsw-alias-state-warn-primary)}
.lna-alert[data-tone=error] .lna-alert-icon{color:var(--dsw-alias-state-error-primary)}
.lna-alert[data-tone=info] .lna-alert-icon{color:var(--dsw-alias-label-tertiary)}

/* 配置：应用与本人账号 */
.lna-conn-main{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:4px 16px;min-height:28px;min-width:0}
.lna-conn-actions{display:flex;align-items:center;gap:8px}
.lna-form{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:8px;align-items:end;max-width:720px}
.lna-form[data-single=true]{grid-template-columns:minmax(0,1fr) auto}

/* 表格 */
.lna-tbl-wrap.wb-table-wrap{overflow-x:auto}
.lna-tbl{table-layout:fixed}
.lna-data{min-width:560px}
.lna-tbl th{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lna-tbl td{height:44px;padding-top:0;padding-bottom:0;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;overflow-wrap:normal}
.lna-tbl tr[data-attention=true] td:first-child{box-shadow:inset 2px 0 0 var(--dsw-alias-state-warn-primary)}
.lna-tbl tr[data-attention=true][data-tone=error] td:first-child{box-shadow:inset 2px 0 0 var(--dsw-alias-state-error-primary)}
.lna-sub.lna-narrow{display:none}
.lna-tbl tr[data-editing=true] td,.lna-tbl tr[data-editing=true]:hover td{background:transparent}
.lna-tbl tr[data-dim=true] td{color:var(--dsw-alias-label-tertiary)}
.lna-tbl tr[data-dim=true] .lna-link,.lna-tbl tr[data-dim=true] .lna-title{color:var(--dsw-alias-label-tertiary)}
.lna-tbl td.lna-cell-ctrl{overflow:visible}
.lna-right{text-align:right!important}
.lna-num{font-variant-numeric:tabular-nums}
.lna-pager{display:flex;align-items:center;flex-wrap:wrap;gap:4px;min-height:36px;padding:8px 12px 0}
.lna-pager-total{margin-right:auto;font-size:12px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.lna-pager-num{min-width:22px;padding:0 4px;font-variant-numeric:tabular-nums}
.lna-pager-num[aria-current=page]{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover);font-weight:600}
.lna-pager-gap{min-width:16px;text-align:center;color:var(--dsw-alias-label-tertiary)}
.lna-link{color:inherit;font-weight:600;text-decoration:none;font-variant-numeric:tabular-nums}
.lna-link:hover{text-decoration:underline}
.lna-title{display:block;max-width:100%;padding:0;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-decoration:none}
.lna-title:hover{text-decoration:underline}
.lna-sub{display:block;font-size:12px;line-height:16px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lna-sub.lna-error{color:var(--dsw-alias-state-error-primary)}
.lna-tip-pop{position:fixed;z-index:60;width:max-content;max-width:260px;padding:4px 8px;border-radius:6px;background:var(--dsw-alias-label-primary,#222);color:var(--dsw-alias-bg-base,#fff);font-size:12px;font-weight:400;line-height:16px;text-align:left;pointer-events:none;box-shadow:0 2px 8px rgba(0,0,0,.18)}
.lna-tip-probe{position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none}
.lna-icon-on{color:var(--dsw-alias-state-success-primary,currentColor)}
.lna-icon-danger,.lna-icon-danger:hover,.lna-icon-danger:focus-visible{color:var(--dsw-alias-state-error-primary)}
.lna-cell-actions{display:flex;justify-content:flex-end;align-items:center;gap:4px}
.lna-cwd{display:flex;align-items:center;gap:8px;min-width:0}
.lna-cwd>.lna-path{min-width:0;overflow:hidden;text-overflow:ellipsis}
.lna-cwd .lna-selwrap{width:min(100%,320px)}
.lna-edit{display:grid;grid-template-columns:minmax(0,240px) minmax(0,1fr) auto;gap:8px;align-items:center;padding:4px 0}

@container lna (max-width:760px){.lna-opt{display:none}.lna-sub.lna-narrow{display:block}}
@container lna (max-width:640px){
.lna-form,.lna-form[data-single=true],.lna-edit{grid-template-columns:minmax(0,1fr)}
.lna-prefs .lna-form>.lna-conn-actions{margin-top:0}
}
`;