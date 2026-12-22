// 页面样式：类名统一 rvw- 前缀，颜色只用 --dsw-alias-* 主题 token（随宿主明暗主题切换）。字号：20 / 14（审核内容）/ 13 / 12。
const ACCENT = 'var(--dsw-alias-state-business-primary)';
const DANGER = 'var(--dsw-alias-state-error-primary)';
const WARNING = 'var(--dsw-alias-state-warn-primary,var(--dsw-alias-label-secondary))';
const MONO = 'var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace)';

const { WB_CSS, WB_SETTINGS_CSS, WB_TABS_CSS } = require('./wb');
const { WB_PAGE_CSS } = require('../../../ui-kit/src/wb-page.js');
const { WB_NOTICE_CSS } = require('../../../ui-kit/src/wb-notice.js');

module.exports = WB_CSS + WB_PAGE_CSS + WB_NOTICE_CSS + WB_TABS_CSS + WB_SETTINGS_CSS + `
.rvw-page{width:100%;height:100%;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font-size:13px;line-height:1.6;container-type:inline-size;container-name:rvwpage}
.rvw-scroll{flex:1;min-height:0;overflow:auto;scrollbar-gutter:stable}
.rvw-content{--rvw-head-h:76px;display:flex;flex-direction:column;box-sizing:border-box;min-height:100%;padding:24px 24px 40px;container-type:inline-size;container-name:rvwcontent}
.rvw-content>*{min-width:0}
@container rvwpage (max-width:640px){.rvw-content{padding-left:16px;padding-right:16px}}
.rvw-ad{margin-top:auto;padding-top:24px}.rvw-ad:empty{display:none}
[data-platform=darwin] .rvw-content{--rvw-head-h:calc(76px + var(--dsh-frame-top-clearance,0px));padding-top:calc(24px + var(--dsh-frame-top-clearance,0px))}
.rvw-page :focus-visible{outline:2px solid ${ACCENT};outline-offset:1px}
.rvw-filter-menu{position:relative;display:inline-flex}.rvw-filter-dot{position:absolute;top:4px;right:4px;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary);pointer-events:none}.rvw-filter-panel{position:absolute;top:calc(100% + 6px);right:0;z-index:6;box-sizing:border-box;width:min(280px,calc(100vw - 32px));display:grid;gap:8px;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-base);box-shadow:0 8px 24px color-mix(in srgb,var(--dsw-alias-label-primary) 16%,transparent)}.rvw-filter-panel .wb-input,.rvw-filter-panel .wb-select{width:100%}.rvw-filter-clear{justify-self:end}.rvw-fdims{display:grid;gap:2px}.rvw-fdim{box-sizing:border-box;width:100%;display:flex;align-items:center;gap:8px;height:30px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;text-align:left;cursor:pointer}.rvw-fdim:hover{background:var(--dsw-alias-interactive-bg-hover)}.rvw-fdim-label{flex:none}.rvw-fdim-value{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;color:var(--dsw-alias-label-secondary);font-size:12px}.rvw-fdim-caret{flex:none;color:var(--dsw-alias-label-tertiary)}
.rvw-fopts{display:grid;gap:2px;max-height:260px;overflow:auto}.rvw-fopt{display:flex;align-items:center;gap:8px;height:30px;padding:0 8px;border-radius:6px;cursor:pointer;color:var(--dsw-alias-label-primary)}.rvw-fopt:hover,.rvw-fopt:focus-visible{background:var(--dsw-alias-interactive-bg-hover);outline:none}.rvw-fopt-check{flex:none;min-height:0;pointer-events:none}.rvw-fdim-wrap{position:relative}.rvw-fdim[data-open=true]{background:var(--dsw-alias-interactive-bg-hover)}.rvw-fly{position:absolute;top:-8px;right:calc(100% + 10px);z-index:7;box-sizing:border-box;width:240px;display:grid;gap:8px;padding:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-base);box-shadow:0 8px 24px color-mix(in srgb,var(--dsw-alias-label-primary) 16%,transparent)}.rvw-fly::after{content:'';position:absolute;top:0;bottom:0;left:100%;width:12px}.rvw-fopt-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rvw-fopt-count{flex:none;font-size:12px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.rvw-chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 8px}.rvw-chip{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 4px 0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;font-size:12px;color:var(--dsw-alias-label-secondary);max-width:100%}.rvw-chip>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rvw-chip>button{flex:none;width:16px;height:16px;padding:0;border:0;border-radius:8px;background:transparent;color:inherit;cursor:pointer;line-height:16px}.rvw-chips-clear{height:24px;padding:0 6px;border:0;background:transparent;font:inherit;font-size:12px;color:var(--dsw-alias-label-tertiary);cursor:pointer}.rvw-chips-clear:hover{color:var(--dsw-alias-label-primary)}.rvw-chip>button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.rvw-crumb{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;flex:none;color:var(--dsw-alias-label-secondary);background:transparent;border:0;border-radius:6px;padding:0;cursor:pointer}
.rvw-crumb:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}
.rvw-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.rvw-muted{color:var(--dsw-alias-label-tertiary);font-size:12px}
.rvw-mono{font-family:${MONO};font-size:12px;overflow-wrap:anywhere}
.rvw-badge{font-weight:400}
.rvw-section{margin:28px 0 0;display:flex;flex-direction:column;gap:8px;min-width:0}
.rvw-content-section{margin-top:8px}
.rvw-content-text{font-size:14px;line-height:22px}
.rvw-text{white-space:pre-wrap;overflow-wrap:anywhere;margin:0}
.rvw-pre{margin:0;padding:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;font-family:${MONO};font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto}
.rvw-kv{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 16px;margin:0}
.rvw-kv dd{margin:0;min-width:0}
.rvw-round{border-top:1px solid var(--dsw-alias-border-l1);margin-top:20px;padding-top:4px}
.rvw-round>summary{cursor:pointer;padding:8px 0;font-weight:600}
.rvw-timeline{list-style:none;margin:0;padding:0 0 0 16px;position:relative}
.rvw-timeline::before{content:'';position:absolute;left:4px;top:8px;bottom:8px;width:1px;background:var(--dsw-alias-border-l2)}
.rvw-record{position:relative;display:flex;flex-direction:column;gap:2px;padding:2px 0 12px 12px}
.rvw-record:last-child{padding-bottom:0}
.rvw-record::before{content:'';position:absolute;left:-16px;top:7px;width:9px;height:9px;border-radius:50%;box-sizing:border-box;background:var(--dsw-alias-label-tertiary);box-shadow:0 0 0 3px var(--dsw-alias-bg-base)}
.rvw-record[data-tone=good]::before{background:var(--dsw-alias-state-success-primary,${ACCENT})}
.rvw-record[data-tone=bad]::before{background:${DANGER}}
.rvw-record[data-tone=info]::before{background:${ACCENT}}
.rvw-record[data-tone=neutral]::before{background:var(--dsw-alias-border-l4,var(--dsw-alias-label-tertiary))}
.rvw-record-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.rvw-record-session{margin-top:2px}
.rvw-detail{display:grid;grid-template-columns:minmax(0,1fr);grid-template-areas:"main" "side" "decide";column-gap:32px;align-items:start}
.rvw-main{grid-area:main;min-width:0}
.rvw-side{grid-area:side;min-width:0;margin-top:24px;padding:0;border:0;display:flex;flex-direction:column;gap:12px}
.rvw-side-kv{padding:12px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;font-size:12px;line-height:18px}
.rvw-side-kv dt{color:var(--dsw-alias-label-tertiary)}
.rvw-status{padding:12px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;display:flex;flex-direction:column;gap:8px;min-width:0}
.rvw-status-head{display:flex;align-items:center;gap:8px;min-width:0}
.rvw-status-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-label-tertiary)}
.rvw-status[data-tone=good] .rvw-status-dot{background:var(--dsw-alias-state-success-primary,${ACCENT})}
.rvw-status[data-tone=bad] .rvw-status-dot{background:${DANGER}}
.rvw-status[data-tone=done] .rvw-status-dot{background:var(--dsw-alias-state-done-primary,${ACCENT})}
.rvw-status-text{font-size:14px;line-height:22px;font-weight:600}
.rvw-status-by{margin-left:auto;white-space:nowrap}
.rvw-status-note{font-size:13px;line-height:20px;max-height:168px;overflow:auto}
.rvw-side-kv{grid-template-columns:64px minmax(0,1fr);gap:8px 12px;align-items:center}
.rvw-side-kv dd{overflow-wrap:anywhere}
.rvw-decide{grid-area:decide;position:sticky;bottom:0;z-index:3;display:flex;flex-direction:column;gap:8px;margin-top:16px;padding:12px 0 16px;background:var(--dsw-alias-bg-base);border-top:1px solid var(--dsw-alias-border-l1)}
.rvw-decide-hint{margin:0;font-size:12px;line-height:18px}
.rvw-decide-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px}
.rvw-next{min-width:120px;font-variant-numeric:tabular-nums}
.rvw-reject{display:flex;flex-direction:column;gap:8px}
.rvw-skip{font-size:12px;color:var(--dsw-alias-label-secondary)}
.rvw-link{display:inline;padding:0;border:0;background:transparent;color:${ACCENT};font:inherit;text-align:left;cursor:pointer;text-decoration:underline;text-underline-offset:2px;overflow-wrap:anywhere}
.rvw-session-gone{font-size:12px}
.rvw-session-link{min-width:0;overflow-wrap:anywhere}
.rvw-push{display:flex;flex-direction:column;gap:8px;min-width:0}
.rvw-refline{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}
.rvw-ref{padding:2px 8px;border-radius:6px;background:var(--dsw-alias-interactive-bg-hover);font-family:${MONO};font-size:12.5px;line-height:20px;overflow-wrap:anywhere}
.rvw-ref-arrow{color:var(--dsw-alias-label-tertiary)}
.rvw-ahead{font-variant-numeric:tabular-nums}
.rvw-commits-title{margin-top:4px;font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-tertiary)}
.rvw-commits{list-style:none;margin:0;padding:0;border:1px solid var(--dsw-alias-border-l1);border-radius:8px}
.rvw-commit{display:flex;align-items:baseline;gap:12px;min-height:32px;box-sizing:border-box;padding:6px 12px;min-width:0}
.rvw-commit+.rvw-commit{border-top:1px solid var(--dsw-alias-border-l1)}
.rvw-sha{flex:none;font-family:${MONO};font-size:12px;line-height:20px;color:var(--dsw-alias-label-tertiary)}
.rvw-subject{min-width:0;font-size:13px;line-height:20px;overflow-wrap:anywhere}

.rvw-action-desc{color:var(--dsw-alias-label-secondary)}
.rvw-origin-fold>summary{cursor:pointer;font-size:13px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.rvw-origin-fold[open]>summary{margin-bottom:8px}
.rvw-origin .rvw-md-p{margin:0}
.rvw-opinion,.rvw-status-note{margin:0}
.rvw-related{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.rvw-related a{color:${ACCENT};overflow-wrap:anywhere}
.rvw-argv{position:relative;display:flex;align-items:center;gap:8px;width:100%;min-height:28px;box-sizing:border-box;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-interactive-bg-hover);color:inherit;font:inherit;text-align:left;cursor:copy}
.rvw-argv:hover{border-color:var(--dsw-alias-border-l3)}
.rvw-argv{align-items:flex-start;padding:8px 10px}
.rvw-argv::before{content:'$';flex:none;font-family:${MONO};font-size:12.5px;line-height:20px;color:var(--dsw-alias-label-tertiary);user-select:none}
.rvw-argv-text{flex:1;min-width:0;font-family:${MONO};font-size:12.5px;line-height:20px;white-space:pre-wrap;overflow-wrap:anywhere}
.rvw-argv-flag{flex:none;width:44px;text-align:right;font-size:12px;line-height:20px;color:var(--dsw-alias-state-success-primary,${ACCENT})}
.rvw-kv-params{grid-template-columns:minmax(72px,max-content) minmax(0,1fr)}
.rvw-kv-params dd{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:${MONO};font-size:12px}
.rvw-kv-params dt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rvw-more{margin-top:4px}
@container rvwcontent (min-width:900px){
.rvw-detail{grid-template-columns:minmax(0,1fr) 280px;grid-template-areas:"main side" "main decide";grid-template-rows:auto 1fr}
.rvw-side{margin-top:12px}
.rvw-decide{position:sticky;top:calc(var(--rvw-head-h) + 16px);bottom:auto;margin-top:12px;padding:0;border-top:0;align-self:start}
.rvw-decide-row{justify-content:flex-start}
}
.rvw-textarea{height:auto;min-height:72px;padding:6px 8px;resize:vertical}
.rvw-icon-wrap{position:relative;display:inline-flex}
.rvw-icon-count{position:absolute;bottom:0;right:0;transform:translate(calc(100% - 5px),60%);min-width:12px;height:12px;padding:0 1px;box-sizing:border-box;border-radius:6px;font-size:9px;line-height:12px;text-align:center;background:${DANGER};color:var(--dsw-alias-label-primary-foreground);font-weight:600}

.rvw-head{position:sticky;top:0;z-index:4;box-sizing:content-box;height:40px;min-height:0;margin:-24px 0 0;padding:24px 0 12px;background:var(--dsw-alias-bg-base)}
[data-platform=darwin] .rvw-head{margin-top:calc(-24px - var(--dsh-frame-top-clearance,0px));padding-top:calc(24px + var(--dsh-frame-top-clearance,0px))}
.rvw-scan{display:inline-flex;align-items:center;justify-content:flex-end;gap:8px;min-width:0}
.rvw-scan-state{font-size:12px;line-height:20px;max-width:24ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rvw-scan-time{white-space:nowrap}
@container rvwpage (max-width:640px){.rvw-scan-time{display:none}}
.rvw-toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px 12px;margin:0 0 8px}
@container rvwcontent (max-width:720px){.rvw-toolbar{flex-wrap:wrap}}
.rvw-pills{display:flex;flex-wrap:wrap;gap:4px;min-width:0}
.rvw-pill{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-weight:400;cursor:pointer;white-space:nowrap;transition:background-color .12s,color .12s}
.rvw-pill:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.rvw-pill[aria-selected=true]{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}
.rvw-tab-count{display:inline-block;min-width:2ch;font-size:12px;line-height:20px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.rvw-list{list-style:none;margin:0;padding:0;border-top:1px solid var(--dsw-alias-border-l1)}
.rvw-list>li{border-bottom:1px solid var(--dsw-alias-border-l1)}
.rvw-item{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"head status" "desc meta";column-gap:16px;row-gap:2px;align-items:center;width:100%;min-height:60px;box-sizing:border-box;padding:10px 12px;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background-color .12s}
.rvw-item:hover{background:var(--dsw-alias-interactive-bg-hover)}
.rvw-item:active{background:var(--dsw-alias-interactive-bg-active)}
.rvw-item:focus-visible{outline:2px solid ${ACCENT};outline-offset:-2px}
.rvw-item-head{grid-area:head;display:flex;align-items:center;gap:8px;min-width:0}
.rvw-item-name{flex:0 1 auto;min-width:0;font-weight:500;line-height:20px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rvw-item-head .rvw-badge{flex:none}
.rvw-item-status{grid-area:status;display:flex;justify-content:flex-end}
.rvw-item-status .rvw-badge{min-width:64px;justify-content:center}
.rvw-item-desc{grid-area:desc;min-width:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rvw-item-meta{grid-area:meta;display:flex;align-items:center;min-width:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.rvw-item-meta>span+span::before{content:'·';margin:0 6px}
.rvw-item-ws{max-width:140px;overflow:hidden;text-overflow:ellipsis}
@container rvwcontent (max-width:640px){.rvw-item{grid-template-areas:"head status" "desc desc" "meta meta"}}
.rvw-empty{height:200px;box-sizing:border-box;padding-top:56px;display:flex;flex-direction:column;align-items:center;gap:12px;color:var(--dsw-alias-label-tertiary)}
.rvw-empty-icon{display:flex;align-items:center;justify-content:center;width:48px;height:48px;border-radius:50%;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.rvw-empty-text{font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.rvw-skeleton{min-height:305px}
.rvw-skel-row{height:60px;box-sizing:border-box;padding:10px 12px;display:flex;flex-direction:column;justify-content:center;gap:10px}
.rvw-skel-bar{display:block;height:10px;border-radius:4px;background:var(--dsw-alias-interactive-bg-hover)}
.rvw-skel-title{width:36%}
.rvw-skel-desc{width:62%}
.rvw-section{margin:24px 0 0;display:flex;flex-direction:column;gap:8px;min-width:0}
.rvw-section:first-child{margin-top:12px}
.rvw-section>h2{margin:0;font-size:13px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.rvw-kv dt{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:20px}
.rvw-origin .rvw-kv{grid-template-columns:64px minmax(0,1fr)}
.rvw-decide-row .wb-btn{flex:1 1 0;min-width:0}
.rvw-next-wrap{display:flex;flex-direction:column;gap:4px;min-width:0}
.rvw-next-row{display:flex;align-items:center;gap:8px}
.rvw-decide-next .rvw-next{flex:1;min-width:0}
.rvw-next-cancel{flex:none;min-width:56px}
.rvw-next-cancel[data-visible=false]{visibility:hidden}
.rvw-next-title{font-size:12px;line-height:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rvw-cv{display:flex;flex-direction:column;gap:12px;min-width:0}
.rvw-cv-summary{min-width:0}
.rvw-md{min-width:0;font-size:14px;line-height:22px;overflow-wrap:anywhere}
.rvw-md>*:first-child{margin-top:0}
.rvw-md>*:last-child{margin-bottom:0}
.rvw-md-p{margin:0 0 8px;white-space:pre-wrap}
.rvw-md-h{margin:12px 0 4px;font-size:13px;line-height:20px;font-weight:500}
.rvw-md-list{margin:0 0 8px;padding-left:20px}
.rvw-md-list li{margin:2px 0;padding-left:2px}
.rvw-md-sub{margin:2px 0 2px}
.rvw-md-code{padding:0 4px;border-radius:4px;background:var(--dsw-alias-interactive-bg-hover);font-family:${MONO};font-size:12px}
.rvw-md-pre{margin:0 0 8px;padding:8px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;font-family:${MONO};font-size:12px;line-height:18px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto}
.rvw-md-rule{margin:12px 0;border:0;border-top:1px solid var(--dsw-alias-border-l1)}
.rvw-md-link{color:${ACCENT};text-underline-offset:2px}
.rvw-cv-bar{display:flex;align-items:center;gap:4px;width:100%;height:28px;padding:0 6px 0 2px;box-sizing:border-box;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;text-align:left;cursor:pointer;transition:background-color .12s}
.rvw-cv-bar:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.rvw-cv-bar:focus-visible{outline:2px solid ${ACCENT};outline-offset:-2px}
.rvw-cv-chev{flex:none;transition:transform .12s}
.rvw-cv-chev[data-open=true]{transform:rotate(90deg)}
.rvw-cv-detail-body{margin-top:4px;display:flex;flex-direction:column;gap:8px;min-width:0}
.rvw-cv-notes{margin:0}
.rvw-fgroup{display:flex;flex-direction:column;min-width:0}
.rvw-fgroup+.rvw-fgroup{margin-top:8px}
.rvw-fdir{font-family:${MONO};font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rvw-flist{list-style:none;margin:0;padding:0}
.rvw-frow{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:4px 16px;align-items:baseline;padding:3px 0 3px 12px}
.rvw-fname{display:flex;align-items:baseline;gap:8px;min-width:0;font-family:${MONO};font-size:12px;line-height:20px;color:var(--dsw-alias-label-primary)}
.rvw-fname-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rvw-fdiff{flex:none;color:var(--dsw-alias-label-tertiary);font-size:11px}
.rvw-fnote{min-width:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
@container rvwcontent (max-width:560px){.rvw-frow{grid-template-columns:minmax(0,1fr)}}
.rvw-fold{height:28px;margin-top:4px;align-self:flex-start}
.rvw-cv-risks{flex-direction:column;align-items:stretch;gap:6px;margin:16px 0 0;font-size:inherit;color:var(--dsw-alias-label-primary)}
.rvw-cv-summary .rvw-md-p:first-child:not(:only-child){font-size:15px;line-height:24px;font-weight:500}
.rvw-cv-detail{margin-top:8px}
.rvw-cv-risks .rvw-md-list{margin:0}
.rvw-cv-label{display:flex;align-items:center;gap:6px;font-size:13px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.rvw-cv-count{display:inline-block;min-width:18px;height:18px;padding:0 5px;box-sizing:border-box;border-radius:9px;background:color-mix(in srgb,${WARNING} 24%,transparent);font-size:12px;line-height:18px;text-align:center;font-variant-numeric:tabular-nums}
.rvw-checklist{display:flex;flex-direction:column;gap:8px;margin-top:8px}
.rvw-counts{display:flex;gap:8px}
.rvw-more-line{margin:0}
.rvw-undescribed summary{cursor:pointer;line-height:20px}
.rvw-plist{list-style:none;margin:4px 0 0;padding:0 0 0 12px}
.rvw-describer{margin:8px 0 0}
.rvw-setup{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;min-width:0;margin:8px 0 12px;padding:8px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px}
.rvw-setup-title{font-weight:600}
.rvw-setup-list{display:flex;flex-wrap:wrap;gap:4px 16px;margin:0;padding-left:0;list-style-position:inside;line-height:22px}
.rvw-setup>p{flex-basis:100%;min-width:0;margin:0;white-space:normal;overflow-wrap:anywhere}
.rvw-models{container-type:inline-size;container-name:rvwsettings;display:flex;flex-direction:column;width:100%;max-width:860px;height:100%;min-height:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}
.rvw-models-panel{display:flex;flex-direction:column;gap:8px;min-width:0}.rvw-models-panel[hidden]{display:none}
.rvw-models .wb-setting-control>.wb-select-root{max-width:280px}
.rvw-models .wb-setting-side{min-width:72px;justify-content:flex-end}
.rvw-tip-slot{display:inline-flex;align-items:center;flex:none}
.rvw-models-status{display:flex;align-items:center;gap:8px;height:40px;min-width:0;padding:0 16px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.rvw-models-status-text{flex:1;min-width:0;max-height:36px;overflow:hidden;overflow-wrap:anywhere}
.rvw-models-status[data-tone=error] .rvw-models-status-text{color:${DANGER}}.rvw-models-status[data-tone=warn] .rvw-models-status-text{color:${WARNING}}
.rvw-models-retry{flex:none}.rvw-models-retry[data-visible=false]{visibility:hidden}
.rvw-models,.rvw-page,.rvw-popup{--rvw-risk-low:var(--dsw-alias-state-success-primary);--rvw-risk-medium:var(--dsw-alias-state-warn-primary);--rvw-risk-high:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 55%,var(--dsw-alias-state-error-primary));--rvw-risk-critical:var(--dsw-alias-state-error-primary)}
.rvw-risk-low{--rvw-risk-color:var(--rvw-risk-low)}.rvw-risk-medium{--rvw-risk-color:var(--rvw-risk-medium)}.rvw-risk-high{--rvw-risk-color:var(--rvw-risk-high)}.rvw-risk-critical{--rvw-risk-color:var(--rvw-risk-critical)}.rvw-risk-unknown{--rvw-risk-color:var(--dsw-alias-label-tertiary)}
.rvw-risk{color:var(--rvw-risk-color)}.rvw-badge.rvw-risk{color:var(--rvw-risk-color);background:color-mix(in srgb,var(--rvw-risk-color) 10%,transparent);border-color:color-mix(in srgb,var(--rvw-risk-color) 24%,transparent)}
.rvw-popup-head[data-popup-risk-tone=low] .rvw-popup-risk-icon{color:var(--rvw-risk-low)}.rvw-popup-head[data-popup-risk-tone=medium] .rvw-popup-risk-icon{color:var(--rvw-risk-medium)}.rvw-popup-head[data-popup-risk-tone=high] .rvw-popup-risk-icon{color:var(--rvw-risk-high)}.rvw-popup-head[data-popup-risk-tone=critical] .rvw-popup-risk-icon{color:var(--rvw-risk-critical)}
.rvw-models :focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
@container rvwsettings (max-width:540px){.rvw-models .wb-model-pick{grid-template-columns:minmax(0,1fr)}.rvw-models .wb-model-pick-provider,.rvw-models .wb-model-pick-model,.rvw-models .wb-model-pick-level{grid-column:auto}}
.rvw-model-unset{color:${WARNING}}
.rvw-model-saved{color:var(--dsw-alias-state-success-primary,${ACCENT})}
.rvw-action-objects{display:grid;gap:12px;min-width:0}.rvw-object{display:grid;gap:8px;min-width:0;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px}.rvw-object h4,.rvw-cv-validation h4,.rvw-cv-pending h4{margin:0;font-size:13px;line-height:20px;font-weight:600}.rvw-object-list{list-style:none;margin:0;padding:0;display:grid;gap:6px;min-width:0}.rvw-object-list li{display:flex;gap:8px;flex-wrap:wrap;min-width:0;overflow-wrap:anywhere}.rvw-object-id,.rvw-object-path{overflow-wrap:anywhere;word-break:break-word}.rvw-object-target{color:var(--dsw-alias-label-secondary)}.rvw-technical,.rvw-original,.rvw-cv-full-summary{min-width:0}.rvw-technical>summary,.rvw-original>summary,.rvw-cv-full-summary>summary{cursor:pointer;min-height:28px;line-height:20px;padding:4px 0;box-sizing:border-box}.rvw-technical .rvw-param{white-space:pre-wrap;overflow:visible;overflow-wrap:anywhere;text-overflow:clip}.rvw-technical .rvw-kv-params{grid-template-columns:minmax(90px,1fr) minmax(0,3fr)}.rvw-original .rvw-pre,.rvw-technical .rvw-pre{max-width:100%;max-height:400px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}.rvw-cv-validation,.rvw-cv-pending{display:grid;gap:6px;margin-top:12px}.rvw-cv-full-summary{font-size:13px}
@container rvwcontent (max-width:560px){.rvw-technical .rvw-kv-params{grid-template-columns:minmax(0,1fr)}.rvw-object{padding:10px}}
.rvw-popup-seat{position:absolute;inset:0;pointer-events:none!important;z-index:30}.rvw-popup{box-sizing:border-box;position:absolute;right:max(20px,env(safe-area-inset-right));bottom:max(var(--review-popup-bottom,20px),env(safe-area-inset-bottom));width:min(var(--review-popup-width,400px),calc(100% - 32px));max-height:calc(100% - var(--review-popup-bottom,20px) - 20px);pointer-events:auto;display:flex;flex-direction:column;min-width:0;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-shadow-lv3,none);font-size:13px;line-height:1.6;overflow:hidden}.rvw-popup :focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}.rvw-popup-head{display:flex;gap:8px;align-items:center;padding:10px 16px;border-bottom:1px solid var(--dsw-alias-border-l1)}.rvw-popup-head>strong{flex:1}.rvw-popup-head>svg{flex:none}.rvw-popup-body{min-height:0;overflow:auto;padding:10px 16px;display:grid;gap:8px;overscroll-behavior:contain}.rvw-popup-body h3{margin:0;font-size:15px;line-height:22px;overflow-wrap:anywhere}.rvw-popup-summary,.rvw-popup-action,.rvw-popup-warning{margin:0;overflow-wrap:anywhere;white-space:pre-wrap}.rvw-popup-summary{display:block;overflow:visible;white-space:normal}.rvw-popup-md{max-height:220px;overflow:hidden;-webkit-mask-image:linear-gradient(to bottom,black 82%,transparent);mask-image:linear-gradient(to bottom,black 82%,transparent)}.rvw-popup-md p,.rvw-popup-md ul,.rvw-popup-md ol{margin:0 0 6px}.rvw-popup-md ul,.rvw-popup-md ol{padding-inline-start:18px}.rvw-native-info{display:grid;gap:8px;min-width:0}.rvw-native-reason{margin:0;overflow-wrap:anywhere}.rvw-native-command{display:grid;gap:4px}.rvw-native-label{font-size:12px;color:var(--dsw-alias-label-secondary)}.rvw-native-info .rvw-pre{max-height:180px}.rvw-native-raw>summary{cursor:pointer;min-height:28px;line-height:28px;font-size:12px;color:var(--dsw-alias-label-secondary)}.rvw-native-tool{font-family:inherit;font-weight:600}.rvw-popup-action{font-size:12px;color:var(--dsw-alias-label-secondary)}.rvw-popup-warning{font-size:12px;color:var(--dsw-alias-state-error-primary)}.rvw-popup-state{min-height:20px;font-size:12px;color:var(--dsw-alias-label-tertiary)}.rvw-popup-form{display:grid;gap:10px}.rvw-popup-form>label:first-child{display:grid;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary)}.rvw-popup-form textarea{min-height:72px;resize:vertical}.rvw-popup-foot{padding:10px 16px;flex:none;border-top:1px solid var(--dsw-alias-border-l1)}.rvw-popup-head{flex:none}.rvw-popup-footer-form{display:grid;gap:12px;margin:0;min-width:0}.rvw-popup-footer-row{display:flex;align-items:center;justify-content:space-between;gap:8px}.rvw-popup-footer-row>.rvw-popup-actions{flex-wrap:nowrap;flex:none}.rvw-popup-footer-row>.wb-btn{flex:none}.rvw-popup-form textarea{max-height:96px;resize:none}.rvw-popup-body{flex:0 1 auto;overscroll-behavior:contain}.rvw-popup-actions{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}.rvw-popup-read-error{position:absolute;right:20px;bottom:4px;font-size:11px;color:var(--dsw-alias-state-error-primary);pointer-events:none}
.rvw-popup-storage{position:absolute;right:20px;bottom:20px;max-width:calc(100% - 40px);width:340px;padding:12px 16px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);font-size:12px;pointer-events:auto;display:flex;gap:8px;align-items:center}
.rvw-popup-head[data-popup-risk-tone=normal] .rvw-popup-risk-icon{color:var(--dsw-alias-state-success-primary)}.rvw-popup-head[data-popup-risk-tone=warning] .rvw-popup-risk-icon{color:var(--dsw-alias-state-warn-primary)}.rvw-popup-head[data-popup-risk-tone=danger] .rvw-popup-risk-icon{color:var(--dsw-alias-state-error-primary)}.rvw-popup-risk-icon{display:inline-flex;flex:none}.rvw-popup-head[data-popup-risk=unknown] .rvw-popup-risk-icon{color:var(--dsw-alias-label-tertiary)}.rvw-popup-details{border-top:1px solid var(--dsw-alias-border-l1);padding-top:12px;display:grid;gap:12px;min-width:0}.rvw-popup-details h4{margin:0;font-size:12px;font-weight:600}.rvw-popup-details .rvw-content-text{font-size:13px;line-height:20px}.rvw-popup-details .rvw-pre{max-height:240px;max-width:100%}.rvw-popup-raw>summary{cursor:pointer;min-height:28px;line-height:28px}.rvw-popup .rvw-refline{flex-wrap:wrap}.rvw-popup .rvw-object{padding:10px}.rvw-popup .rvw-object-path{font-size:11px}.rvw-popup-details>*{min-width:0;overflow-wrap:anywhere}
.rvw-question-form{display:grid;gap:12px;min-width:0}.rvw-question{margin:0;padding:12px;min-width:0;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;display:grid;gap:8px}.rvw-question legend{font-weight:600;padding:0 4px;overflow-wrap:anywhere;max-width:100%}.rvw-question-text,.rvw-question-answer p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}.rvw-question-option{display:flex;align-items:flex-start;min-height:0;min-width:0}.rvw-question-option input{margin-top:2px}.rvw-question-option>span{min-width:0;white-space:pre-wrap;overflow-wrap:anywhere}.rvw-question-description{display:block;font-size:12px}.rvw-question-custom{display:grid;gap:6px;min-width:0}.rvw-question-feedback{min-height:20px;font-size:12px;line-height:20px;overflow-wrap:anywhere}.rvw-question-submit{display:flex;justify-content:flex-end}.rvw-question>.wb-btn{justify-self:start}
@media (prefers-reduced-motion:reduce){.rvw-pill,.rvw-item,.rvw-cv-bar,.rvw-cv-chev{transition:none}}
`;
