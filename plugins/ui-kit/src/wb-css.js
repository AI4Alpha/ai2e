// Shared control styles for Workbench plugins. ES module without imports: a plugin build inlines it with
// /*@@MODULE ../ui-kit/src/wb-css.js as WbCss@@*/ and puts WbCss.WB_CSS into its <style>.
// Only host --dsw-alias-* tokens, so light and dark themes follow the host. Radius 6px (controls) / 10px (menus) are literals.
export const WB_CSS = `
.wb-btn,.wb-icon-btn,.wb-input,.wb-select{box-sizing:border-box;margin:0;font-family:inherit;font-size:13px;font-weight:400;line-height:20px;transition:background-color .12s,border-color .12s,opacity .12s}
.wb-btn,.wb-icon-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:28px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);white-space:nowrap;cursor:pointer;flex-shrink:0}
.wb-btn:hover:not(:disabled,[aria-disabled=true]){border-color:var(--dsw-alias-border-l3);background:var(--dsw-alias-interactive-bg-hover)}
.wb-btn:active:not(:disabled,[aria-disabled=true]){background:var(--dsw-alias-interactive-bg-active)}
.wb-btn-primary{border-color:transparent;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);font-weight:500}
.wb-btn-primary:hover:not(:disabled,[aria-disabled=true]){border-color:transparent;background:var(--dsw-alias-label-primary);opacity:.88}
.wb-btn-primary:active:not(:disabled,[aria-disabled=true]){background:var(--dsw-alias-label-primary);opacity:.76}
.wb-btn-ghost,.wb-icon-btn{border-color:transparent;color:var(--dsw-alias-label-secondary)}
.wb-btn-ghost:hover:not(:disabled,[aria-disabled=true]),.wb-icon-btn:hover:not(:disabled,[aria-disabled=true]){border-color:transparent;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.wb-btn-ghost:active:not(:disabled,[aria-disabled=true]),.wb-icon-btn:active:not(:disabled,[aria-disabled=true]){background:var(--dsw-alias-interactive-bg-active)}
.wb-btn-danger{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.wb-btn-danger:hover:not(:disabled,[aria-disabled=true]){border-color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.wb-icon-btn{width:28px;padding:0}
.wb-btn-sm{height:22px;padding:0 6px;font-size:12px;line-height:18px}
.wb-icon-btn.wb-btn-sm{width:22px;padding:0}
.wb-select-sm .wb-select{height:22px;padding:0 6px;font-size:12px;line-height:18px}
.wb-btn-lg{height:32px}
.wb-icon-btn.wb-btn-lg{width:32px;padding:0}
.wb-input-lg{height:32px}
.wb-select-lg .wb-select{height:32px}
.wb-btn:disabled,.wb-icon-btn:disabled,.wb-select:disabled,.wb-input:disabled,.wb-btn[aria-disabled=true]{opacity:.4;cursor:not-allowed}
.wb-btn:focus-visible,.wb-icon-btn:focus-visible,.wb-select:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.wb-input{display:block;width:100%;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}
.wb-input::placeholder{color:var(--dsw-alias-label-tertiary)}
.wb-input:hover:not(:disabled,:focus){border-color:var(--dsw-alias-border-l3)}
.wb-input:focus{border-color:var(--dsw-alias-state-business-primary);outline:0}
.wb-input[aria-invalid=true]{border-color:var(--dsw-alias-state-error-primary)}
.wb-select-root{position:relative;display:inline-flex;min-width:0;max-width:100%}
.wb-select{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);text-align:left;cursor:pointer}
.wb-select:hover:not(:disabled){border-color:var(--dsw-alias-border-l3);background:var(--dsw-alias-interactive-bg-hover)}
.wb-select[aria-expanded=true]{border-color:var(--dsw-alias-border-l3)}
.wb-select-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-select-placeholder{color:var(--dsw-alias-label-tertiary)}
.wb-select-arrow{flex-shrink:0;color:var(--dsw-alias-label-tertiary)}
.wb-menu{position:fixed;z-index:1000;box-sizing:border-box;margin:0;padding:4px;list-style:none;max-height:280px;max-width:calc(100vw - 16px);overflow:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-primary);box-shadow:0 6px 20px rgba(0,0,0,.12);font-size:13px;line-height:20px}
.wb-option{display:flex;flex-direction:column;box-sizing:border-box;min-height:28px;padding:4px 8px;border-radius:6px;font-weight:400;cursor:pointer}
.wb-option.is-cursor{background:var(--dsw-alias-interactive-bg-hover)}
.wb-option:active:not(.is-disabled){background:var(--dsw-alias-interactive-bg-active)}
.wb-option.is-selected{font-weight:500}
.wb-option.is-disabled{color:var(--dsw-alias-label-tertiary);cursor:not-allowed}
.wb-option-main{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
.wb-option-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-option-check{flex-shrink:0}
.wb-option-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.wb-tag{display:inline-flex;align-items:center;box-sizing:border-box;height:20px;padding:0 6px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:500;line-height:18px;white-space:nowrap}
.wb-tag-business,.wb-tag-success,.wb-tag-warn,.wb-tag-error,.wb-tag-done{border-color:transparent}
.wb-tag-business{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);color:var(--dsw-alias-state-business-primary)}
.wb-tag-success{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent);color:var(--dsw-alias-state-success-primary)}
.wb-tag-warn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent);color:var(--dsw-alias-state-warn-primary)}
.wb-tag-error{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);color:var(--dsw-alias-state-error-primary)}
.wb-tag-done{background:color-mix(in srgb,var(--dsw-alias-state-done-primary) 12%,transparent);color:var(--dsw-alias-state-done-primary)}
.wb-switch{position:relative;display:inline-block;flex-shrink:0;box-sizing:border-box;width:36px;height:20px;margin:0;padding:0;border:0;border-radius:10px;background:var(--dsw-alias-label-tertiary);cursor:pointer;transition:background-color .15s}
.wb-switch::after{content:"";position:absolute;top:2px;bottom:2px;left:2px;aspect-ratio:1;border-radius:50%;background:var(--dsw-alias-bg-base);transition:transform .15s}
.wb-switch[aria-checked=true]{background:var(--dsw-alias-state-business-primary)}
.wb-switch[aria-checked=true]::after{transform:translateX(16px)}
.wb-switch:disabled{opacity:.4;cursor:not-allowed}
.wb-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.wb-switch-row{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}
.wb-model-pick{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;align-items:center;min-width:0}
.wb-model-pick .wb-select-root{width:100%}
@media (prefers-reduced-motion:reduce){.wb-btn,.wb-icon-btn,.wb-input,.wb-select,.wb-switch,.wb-switch::after{transition:none}}
`;
