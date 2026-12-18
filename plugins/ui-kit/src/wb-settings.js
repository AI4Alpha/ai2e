// 设置页骨架：头部固定、内容区唯一滚动、底部保存条常驻（纯样式）。
// 结构：
//   <div class="wb-settings">
//     <div class="wb-settings-head">页签或标题、右侧状态与操作</div>
//     <div class="wb-settings-body">
//       <section class="wb-setting-group"><h3 class="wb-setting-title">分组</h3>
//         <div class="wb-setting-row" data-invalid="true|false">
//           <div class="wb-setting-label">名称 <span class="wb-tip" tabindex="0" data-tip="说明" data-tone="info|warn|error">?</span></div>
//           <div class="wb-setting-control">控件<span class="wb-setting-err">错误</span></div>
//           <div class="wb-setting-side">状态</div>
//         </div>
//       </section>
//     </div>
//     <div class="wb-settings-foot" data-dirty="true|false"><span class="wb-settings-foot-msg">状态</span>撤销、保存按钮</div>
//   </div>
// 没有改动（data-dirty=false）时底栏里的撤销、保存按钮不显示；重试、清除这类与改动无关的按钮加 data-keep 保留。底栏高度不变，不挤动内容。
// 宿主容器有固定高度时 body 在框内滚动；容器随内容增高时 foot 吸底。foot 高度不随状态变化。
// wb-setting-err 始终渲染，空时不占视觉但保留行高，报错不挤动布局。
// 复选框：<label class="wb-check"><input type="checkbox">文字</label>；折叠块：<details class="wb-disclosure"><summary>标题</summary>…</details>。
export const WB_SETTINGS_CSS = `
:root{--wb-tip-icon:url("data:image/svg+xml,%3Csvg%20xmlns%3D'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg'%20viewBox%3D'0%200%2016%2016'%3E%3Ccircle%20cx%3D'8'%20cy%3D'8'%20r%3D'6.75'%20fill%3D'none'%20stroke%3D'black'%20stroke-width%3D'1.25'%2F%3E%3Cpath%20d%3D'M6.2%206.3a1.9%201.9%200%201%201%202.7%201.7c-.5.3-.9.6-.9%201.3'%20fill%3D'none'%20stroke%3D'black'%20stroke-width%3D'1.25'%20stroke-linecap%3D'round'%2F%3E%3Ccircle%20cx%3D'8'%20cy%3D'11.5'%20r%3D'.85'%20fill%3D'black'%2F%3E%3C%2Fsvg%3E")}
.wb-settings{display:flex;flex-direction:column;width:100%;height:auto;min-height:0;min-width:0;box-sizing:border-box;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}
.wb-settings-head{flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:40px;min-width:0}
.wb-settings-head .wb-tabs{flex:1;min-width:0;margin:0}
.wb-settings-body{flex:0 1 auto;min-height:0;overflow:auto;overscroll-behavior:auto;scrollbar-gutter:stable;display:flex;flex-direction:column;gap:20px;padding:16px 0}
.wb-settings-foot{flex:none;position:sticky;bottom:0;z-index:1;display:flex;align-items:center;justify-content:flex-end;gap:8px;height:52px;box-sizing:border-box;border-top:1px solid var(--dsw-alias-border-l1);background:transparent}
.wb-settings-foot[data-dirty=false] .wb-btn:not([data-keep]){display:none}
.wb-settings-foot-msg{margin-right:auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--dsw-alias-label-secondary)}
.wb-settings-foot-msg[data-tone=error]{color:var(--dsw-alias-state-error-primary)}
.wb-setting-group{margin:0;min-width:0;border:0;border-radius:0;background:transparent}
.wb-setting-title{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0;padding:4px 0 10px;min-height:32px;box-sizing:border-box;font-size:14px;line-height:22px;font-weight:600;border-bottom:1px solid var(--dsw-alias-border-l1)}
.wb-setting-row{display:grid;grid-template-columns:minmax(min-content,1fr) auto auto;align-items:start;gap:4px 16px;padding:14px 0 8px;min-width:0}
.wb-setting-row+.wb-setting-row{border-top:1px solid var(--dsw-alias-border-l1)}
.wb-setting-label{display:flex;align-items:center;gap:6px;min-height:28px;min-width:0;font-weight:500;overflow-wrap:break-word;white-space:nowrap}
.wb-setting-desc{grid-column:1;margin-top:-2px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.wb-setting-row>.wb-setting-control{align-items:flex-end;justify-self:end;max-width:100%}
.wb-setting-control{display:flex;flex-direction:column;gap:2px;min-width:0}
.wb-setting-control>.wb-input,.wb-setting-control>.wb-select-root{width:240px;max-width:100%}
.wb-setting-side{display:flex;align-items:center;gap:8px;min-height:28px;color:var(--dsw-alias-label-secondary);font-size:12px;white-space:nowrap}
.wb-setting-row:has(.wb-switch-row){grid-template-columns:minmax(120px,200px) minmax(0,1fr) auto}
.wb-setting-row:has(.wb-switch-row)>.wb-setting-control{grid-column:1/3;grid-row:1}
.wb-setting-row:has(.wb-switch-row)>.wb-setting-label{grid-column:1;grid-row:1;z-index:1;align-self:start}
.wb-setting-row:has(.wb-switch-row)>.wb-setting-side{grid-column:3;grid-row:1}
.wb-setting-row .wb-switch-row{justify-content:flex-end;min-height:28px;color:var(--dsw-alias-label-secondary);font-size:12px}
.wb-setting-row .wb-model-pick{grid-template-columns:200px 220px 120px}
.wb-setting-control>.wb-model-pick{max-width:none}
.wb-setting-err{min-height:18px;font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}
.wb-setting-row[data-invalid=true] .wb-input{border-color:var(--dsw-alias-state-error-primary)}
@container (max-width:560px){.wb-setting-row{grid-template-columns:minmax(0,1fr) auto}.wb-setting-row>.wb-setting-label{grid-column:1;grid-row:1}.wb-setting-row>.wb-setting-side{grid-column:2;grid-row:1;justify-self:end}.wb-setting-row>.wb-setting-control{grid-column:1/-1;grid-row:2}}
.wb-tip{position:relative;flex:none;display:inline-flex;width:16px;height:16px;box-sizing:border-box;border:0;border-radius:50%;font-size:0;line-height:0;color:var(--dsw-alias-label-tertiary);cursor:help;user-select:none}
.wb-tip::before{content:'';position:absolute;inset:0;background:currentColor;-webkit-mask:var(--wb-tip-icon) center/contain no-repeat;mask:var(--wb-tip-icon) center/contain no-repeat}
.wb-tip:hover,.wb-tip:focus-visible{color:var(--dsw-alias-label-secondary)}
.wb-tip[data-tone=warn]{color:var(--dsw-alias-state-warn-primary,var(--dsw-alias-label-secondary))}
.wb-tip[data-tone=error]{color:var(--dsw-alias-state-error-primary)}
.wb-tip:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.wb-tip::first-line{font-weight:600}
.wb-tip::after{content:attr(data-tip);font-size:12px;position:absolute;top:calc(100% + 6px);left:-8px;z-index:20;width:max-content;max-width:280px;padding:6px 10px;border:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1));border-radius:6px;background:var(--dsw-alias-bg-base);box-shadow:var(--dsw-elevation-panel,none);color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;font-weight:400;text-align:left;white-space:pre-line;overflow-wrap:anywhere;visibility:hidden;opacity:0;pointer-events:none}
.wb-tip:hover::after,.wb-tip:focus::after{visibility:visible;opacity:1}
.wb-tip[data-side=end]::after{left:auto;right:-8px}
.wb-tip[data-rich]::after{display:none}
.wb-tip-pop{position:fixed;z-index:1000;width:max-content;max-width:320px;white-space:normal;overflow-wrap:anywhere;padding:10px 12px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1));border-radius:8px;background:var(--dsw-alias-bg-base);box-shadow:var(--dsw-elevation-panel,0 6px 20px rgba(0,0,0,.12));color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;font-weight:400;text-align:left;cursor:default;font-size-adjust:none}
.wb-tip-pop p{margin:0}
.wb-tip-pop p+p,.wb-tip-pop p+ul,.wb-tip-pop p+ol,.wb-tip-pop ul+p,.wb-tip-pop ol+p{margin-top:6px}
.wb-tip-pop ul,.wb-tip-pop ol{margin:0;padding-left:16px}
.wb-tip-pop li+li{margin-top:2px}
.wb-tip-pop strong{font-weight:600}
.wb-tip-pop code{padding:0 4px;border-radius:4px;background:var(--dsw-alias-interactive-bg-hover);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}
.wb-tip[data-tone=warn] .wb-tip-pop{border-color:var(--dsw-alias-state-warn-primary,var(--dsw-alias-border-l2))}
.wb-tip[data-tone=error] .wb-tip-pop{border-color:var(--dsw-alias-state-error-primary)}
.wb-check{display:inline-flex;align-items:center;gap:8px;min-height:28px;margin:0;cursor:pointer}
.wb-check>input{appearance:none;flex:none;width:16px;height:16px;margin:0;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1));border-radius:4px;background:var(--dsw-alias-bg-base);cursor:pointer;display:grid;place-content:center}
.wb-check>input[type=radio]{border-radius:50%}
.wb-check>input:checked{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-state-business-primary)}
.wb-check>input:checked::after{content:'';width:8px;height:4px;margin-top:-2px;border-left:2px solid var(--dsw-alias-bg-base);border-bottom:2px solid var(--dsw-alias-bg-base);transform:rotate(-45deg)}
.wb-check>input[type=radio]:checked::after{width:6px;height:6px;margin:0;border:0;border-radius:50%;background:var(--dsw-alias-bg-base);transform:none}
.wb-check>input:disabled{opacity:.4;cursor:not-allowed}
.wb-check>input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.wb-disclosure{min-width:0}
.wb-disclosure>summary{display:flex;align-items:center;gap:6px;min-height:28px;list-style:none;cursor:pointer;font-weight:500;color:var(--dsw-alias-label-secondary)}
.wb-disclosure>summary::-webkit-details-marker{display:none}
.wb-disclosure>summary::before{content:'';flex:none;width:6px;height:6px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(-45deg);transition:transform .12s}
.wb-disclosure[open]>summary::before{transform:rotate(45deg)}
.wb-disclosure>summary:hover{color:var(--dsw-alias-label-primary)}
.wb-disclosure>summary:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px;border-radius:4px}
@media (prefers-reduced-motion:reduce){.wb-disclosure>summary::before{transition:none}}
`;
