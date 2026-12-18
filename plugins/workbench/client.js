// Configuration-only bridge. DSH owns Plugins navigation and row configuration pages.
window.__ModuleLoader__.load({
  id: '@dsh-local/workbench',
  factory(require) {
    const SettingsIcons = (function () {
// Build-time shared adapter. Native icon slot on newer hosts; narrowly scoped rc.4 fallback.
// Legacy host source: ui-settings-general SettingsPanel/navIcon, 0.2.1-rc.4.
const LEGACY_VERSION = '0.2.1-rc.4';
const DIALOG = '[data-shortcut-modal="settings"][role="dialog"][aria-modal="true"]';
const ROW = 'nav._77Pn0W_nav > div._77Pn0W_navList > button._77Pn0W_navCell[type="button"]';

// Existing business glyphs are pure React SVG components. Materialize only this inert
// SVG subset (never HTML, innerHTML, event handlers, URLs or React-owned nodes).
function settingsSvg(document, Icon, size = 16) {
  let budget = 128;
  const tags = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
  const attrs = new Set(['width', 'height', 'viewBox', 'fill', 'stroke', 'strokeWidth', 'strokeLinecap', 'strokeLinejoin', 'strokeDasharray', 'strokeDashoffset', 'opacity', 'd', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'points', 'transform', 'aria-hidden', 'focusable']);
  function visit(tree) {
    if (--budget < 0 || !tree || typeof tree !== 'object') throw Error('Invalid settings SVG');
    if (typeof tree.type === 'function') return visit(tree.type(tree.props || {}));
    if (!tags.has(tree.type)) throw Error('Settings icon must be an inert SVG');
    const node = document.createElementNS('http:' + '//www.w3.org/2000/svg', tree.type);
    for (const [key, value] of Object.entries(tree.props || {})) {
      if (key === 'children' || key === 'key' || key === 'ref') continue;
      if (!attrs.has(key) || !['string', 'number', 'boolean'].includes(typeof value) || /url\s*\(/i.test(String(value))) throw Error('Unsupported settings SVG attribute');
      const name = key === 'viewBox' ? key : key.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
      node.setAttribute(name, String(value));
    }
    for (const child of [tree.props?.children].flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      node.append(visit(child));
    }
    return node;
  }
  const svg = visit(Icon({ size }));
  if (svg.localName !== 'svg') throw Error('Settings icon must have an SVG root');
  svg.setAttribute('width', String(size)); svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
  return svg;
}

function mountLegacySettingsIcon(ctx, id, Icon, document, version) {
  if (version !== LEGACY_VERSION || !document?.body || !document.defaultView?.MutationObserver) return () => {};
  const owned = new Map();
  const subscriptions = [];
  let stopped = false;
  let queued = false;
  function release(row) {
    const record = owned.get(row);
    if (!record) return;
    owned.delete(row);
    record.icon.remove();
    if (record.native.style.getPropertyValue('display') === 'none' && record.native.style.getPropertyPriority('display') === 'important') {
      if (record.display) record.native.style.setProperty('display', record.display, record.priority);
      else record.native.style.removeProperty('display');
    }
  }
  function refresh() {
    if (stopped) return;
    try {
      // Read the complete public ledger: third-party and native labels can collide too.
      const entries = ctx.slots.entries('settings.section');
      const rows = entries.map(e => ({ id: e.options.id, label: typeof e.options.label === 'function' ? e.options.label() : e.options.label }));
      const matches = rows.filter(r => r.id === id);
      const label = matches.length === 1 && typeof matches[0].label === 'string' ? matches[0].label : '';
      const dialogs = document.querySelectorAll(DIALOG);
      const candidates = label && rows.filter(r => r.label === label).length === 1 && dialogs.length === 1
        ? [...dialogs[0].querySelectorAll(ROW)].filter(row => row.querySelector(':scope > span._77Pn0W_navLabel')?.textContent === label) : [];
      const row = candidates.length === 1 ? candidates[0] : null;
      const native = row?.querySelector(':scope > svg._77Pn0W_navIcon');
      for (const [old, record] of owned) {
        const children = [...old.children].filter(node => node !== record.icon);
        if (old !== row || native !== record.native || !old.isConnected || record.icon.parentElement !== old || children.length !== 2 || children[0] !== native || children[1]?.localName !== 'span' || !children[1].classList.contains('_77Pn0W_navLabel')) release(old);
      }
      if (!row || !native || owned.has(row)) return;
      // Exact old markup only. Never remove/move host-owned SVGs or change navigation.
      if (row.children.length !== 2 || row.children[0] !== native || row.children[1].localName !== 'span') return;
      const icon = settingsSvg(document, Icon);
      icon.setAttribute('data-workbench-settings-icon', id);
      icon.style.cssText = 'flex-shrink:0;pointer-events:none';
      const record = { native, icon, display: native.style.getPropertyValue('display'), priority: native.style.getPropertyPriority('display') };
      row.insertBefore(icon, native);
      owned.set(row, record);
      native.style.setProperty('display', 'none', 'important');
    } catch { for (const row of [...owned.keys()]) release(row); }
  }
  const schedule = () => {
    if (stopped || queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; refresh(); });
  };
  const dispose = () => {
    if (stopped) return;
    stopped = true;
    for (const off of subscriptions.reverse()) { try { off(); } catch {} }
    for (const row of [...owned.keys()]) release(row);
  };
  try {
    const observer = new document.defaultView.MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'type', 'data-shortcut-modal', 'role', 'aria-modal'] });
    subscriptions.push(() => observer.disconnect());
    subscriptions.push(ctx.slots.subscribe('settings.section', refresh));
    subscriptions.push(ctx.locale.subscribe(refresh));
    refresh();
  } catch { dispose(); }
  return dispose;
}

function registerSettingsIcon(ctx, id, Icon) {
  const version = typeof window === 'undefined' ? '' : window.__DSH_BOOT__?.release?.version || '';
  const parts = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  const legacy = parts && +parts[1] === 0 && (+parts[2] < 2 || (+parts[2] === 2 && +parts[3] < 2));
  if (!legacy) {
    try { ctx.slots.inject('settings.section.icon', () => ctx.slots.register({ name: 'settings.section.icon', id }, Icon)); } catch {}
  }
  if (version === LEGACY_VERSION && typeof document !== 'undefined') {
    ctx.effect(() => mountLegacySettingsIcon(ctx, id, Icon, document, version), 'workbench: legacy settings icon');
  }
}

return { settingsSvg, mountLegacySettingsIcon, registerSettingsIcon };
})();
    const WbCss = (function () {
// Shared control styles for Workbench plugins. ES module without imports: a plugin build inlines it with
// /*@@MODULE ../ui-kit/src/wb-css.js as WbCss@@*/ and puts WbCss.WB_CSS into its <style>.
// Only host --dsw-alias-* tokens, so light and dark themes follow the host. Radius 6px (controls) / 10px (menus) are literals.
const WB_CSS = `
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

return { WB_CSS };
})();
    const WbSettings = (function () {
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
const WB_SETTINGS_CSS = `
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

return { WB_SETTINGS_CSS };
})();
    const WbSelectKit = (function () {
// WbSelect: a self-drawn select (combobox trigger + listbox popup) shared by Workbench plugins.
// ES module without imports: a plugin build inlines it with /*@@MODULE ../ui-kit/src/wb-select.js as WbSelectKit@@*/ and calls
// WbSelectKit.createWbSelect(React) once. It uses nothing but the React handed in (createElement and hooks), no react-dom.
//
// props: options [{ value, label, description?, disabled? }], value, onChange(value), disabled, placeholder,
//   'aria-label', id, className (on the root), style, onFocus, onOpenChange(open), menuClassName.
// The popup is position:fixed, placed from the trigger rect: left-aligned, at least as wide as the trigger, flipped upwards
// when there is less room below than above, and closed on scroll or resize, so no overflow container clips it. A containing
// block created by an ancestor (transform, contain, container-type) is measured and compensated for.
function createWbSelect(React) {
  const h = React.createElement;
  const { useCallback, useEffect, useLayoutEffect, useRef, useState } = React;
  const MENU_MAX = 280;
  const GAP = 4;
  const EDGE = 8;
  let seq = 0;

  const svg = (className, size, children) => h('svg', { className, width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false' }, children);

  function nextEnabled(options, from, step) {
    const n = options.length;
    if (!n) return -1;
    let i = from;
    for (let k = 0; k < n; k++) {
      i = (i + step + n) % n;
      if (!options[i].disabled) return i;
    }
    return -1;
  }
  const edgeEnabled = (options, last) => {
    const list = last ? options.map((_o, i) => i).reverse() : options.map((_o, i) => i);
    return list.find((i) => !options[i].disabled) ?? -1;
  };

  function WbSelect(props) {
    const { options = [], value, onChange, disabled, placeholder, id, className, style, menuClassName, onFocus, onOpenChange } = props;
    const idRef = useRef(null);
    if (idRef.current === null) idRef.current = 'wb-select-' + (++seq);
    const listId = idRef.current + '-list';
    const [open, setOpenState] = useState(false);
    const [cursor, setCursor] = useState(-1);
    const rootRef = useRef(null);
    const triggerRef = useRef(null);
    const menuRef = useRef(null);
    const selected = options.findIndex((o) => o.value === value);
    const isDisabled = !!disabled || !options.length;
    const hasDescription = options.some((o) => o.description);

    const setOpen = setOpenState;
    const seen = useRef(false);
    useEffect(() => {
      if (seen.current && onOpenChange) onOpenChange(open);
      seen.current = true;
    }, [open]);
    const openMenu = () => {
      if (isDisabled) return;
      setCursor(selected >= 0 && !options[selected].disabled ? selected : edgeEnabled(options, false));
      setOpen(true);
    };
    const choose = (i) => {
      const option = options[i];
      if (!option || option.disabled) return;
      setOpen(false);
      if (triggerRef.current) triggerRef.current.focus();
      if (option.value !== value && onChange) onChange(option.value);
    };

    // Place the fixed menu next to the trigger before paint.
    const place = useCallback(() => {
      const menu = menuRef.current;
      const trigger = triggerRef.current;
      if (!menu || !trigger) return;
      const box = trigger.getBoundingClientRect();
      const vw = window.innerWidth || document.documentElement.clientWidth;
      const vh = window.innerHeight || document.documentElement.clientHeight;
      menu.style.left = '0px';
      menu.style.top = '0px';
      menu.style.maxHeight = MENU_MAX + 'px';
      menu.style.minWidth = box.width + 'px';
      // Rows with a description wrap inside the trigger's width; plain labels may grow to their content.
      menu.style.maxWidth = hasDescription ? Math.max(box.width, 160) + 'px' : '';
      // At (0,0) the menu sits on the origin of its containing block: the viewport, or an ancestor with transform/contain.
      const origin = menu.getBoundingClientRect();
      const width = origin.width;
      const natural = Math.min(menu.scrollHeight + 2, MENU_MAX);
      const below = vh - box.bottom - GAP - EDGE;
      const above = box.top - GAP - EDGE;
      const up = natural > below && above > below;
      const room = Math.max(up ? above : below, 80);
      const height = Math.min(natural, room);
      const left = Math.max(EDGE, Math.min(box.left, vw - width - EDGE));
      const top = up ? box.top - GAP - height : box.bottom + GAP;
      menu.style.maxHeight = Math.min(MENU_MAX, room) + 'px';
      menu.style.left = (left - origin.left) + 'px';
      menu.style.top = (top - origin.top) + 'px';
      menu.style.visibility = 'visible';
    }, [hasDescription]);
    useLayoutEffect(() => { if (open) place(); }, [open, options, place]);

    useEffect(() => {
      if (!open) return undefined;
      const onDown = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false); };
      const onScroll = (e) => { if (!(menuRef.current && e.target && menuRef.current.contains(e.target))) setOpen(false); };
      const onResize = () => setOpen(false);
      document.addEventListener('pointerdown', onDown, true);
      document.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', onResize);
      return () => {
        document.removeEventListener('pointerdown', onDown, true);
        document.removeEventListener('scroll', onScroll, true);
        window.removeEventListener('resize', onResize);
      };
    }, [open]);

    // Keep the cursor row visible while moving with the keyboard.
    useEffect(() => {
      const menu = menuRef.current;
      const row = open && menu ? menu.children[cursor] : null;
      if (!row) return;
      if (row.offsetTop < menu.scrollTop) menu.scrollTop = row.offsetTop - 4;
      else if (row.offsetTop + row.offsetHeight > menu.scrollTop + menu.clientHeight) menu.scrollTop = row.offsetTop + row.offsetHeight - menu.clientHeight + 4;
    }, [open, cursor]);

    const onKeyDown = (e) => {
      const key = e.key;
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        e.preventDefault();
        if (!open) return openMenu();
        const step = key === 'ArrowDown' ? 1 : -1;
        setCursor((c) => (c < 0 ? (step > 0 ? edgeEnabled(options, false) : edgeEnabled(options, true)) : nextEnabled(options, c, step)));
      } else if (key === 'Home' || key === 'End') {
        if (!open) return;
        e.preventDefault();
        setCursor(edgeEnabled(options, key === 'End'));
      } else if (key === 'Enter' || key === ' ') {
        e.preventDefault();
        if (!open) openMenu();
        else choose(cursor);
      } else if (key === 'Escape') {
        if (!open) return;
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      } else if (key === 'Tab' && open) setOpen(false);
    };

    const current = selected >= 0 ? options[selected] : null;
    return h('span', { className: 'wb-select-root' + (className ? ' ' + className : ''), style, ref: rootRef },
      h('button', {
        type: 'button', id, ref: triggerRef, className: 'wb-select', role: 'combobox', disabled: isDisabled,
        'aria-haspopup': 'listbox', 'aria-expanded': open ? 'true' : 'false', 'aria-controls': open ? listId : undefined,
        'aria-activedescendant': open && cursor >= 0 ? idRef.current + '-opt-' + cursor : undefined,
        'aria-label': props['aria-label'], 'aria-labelledby': props['aria-labelledby'],
        'aria-describedby': props['aria-describedby'], 'aria-invalid': props['aria-invalid'], 'aria-required': props['aria-required'],
        onClick: () => (open ? setOpen(false) : openMenu()), onKeyDown, onFocus,
      },
      h('span', { className: 'wb-select-text' + (current ? '' : ' wb-select-placeholder') }, current ? current.label : (placeholder || '')),
      svg('wb-select-arrow', 14, h('path', { d: 'M6 9l6 6 6-6' }))),
      open ? h('ul', { ref: menuRef, id: listId, role: 'listbox', className: 'wb-menu' + (menuClassName ? ' ' + menuClassName : ''), 'aria-label': props['aria-label'], 'aria-labelledby': props['aria-labelledby'], style: { visibility: 'hidden', left: 0, top: 0 } },
        options.map((o, i) => h('li', {
          key: String(o.value), id: idRef.current + '-opt-' + i, role: 'option', 'aria-selected': i === selected ? 'true' : 'false', 'aria-disabled': o.disabled ? 'true' : undefined,
          className: 'wb-option' + (i === cursor ? ' is-cursor' : '') + (i === selected ? ' is-selected' : '') + (o.disabled ? ' is-disabled' : ''),
          onMouseDown: (e) => e.preventDefault(), onMouseEnter: () => { if (!o.disabled) setCursor(i); }, onClick: () => choose(i),
        },
        h('span', { className: 'wb-option-main' }, h('span', { className: 'wb-option-label' }, o.label),
          i === selected ? svg('wb-option-check', 14, h('path', { d: 'M5 12l5 5 9-10' })) : null),
        o.description ? h('span', { className: 'wb-option-desc' }, o.description) : null))) : null);
  }
  return WbSelect;
}

return { createWbSelect };
})();
    const ModelPickerKit = (function () {
// ModelRouteField: provider / model / level (reasoning effort) pickers for one model slot, shared by Workbench plugins.
// ES module without imports: inline with /*@@MODULE ../ui-kit/src/model-picker.js as ModelPickerKit@@*/ and call
// ModelPickerKit.createModelRouteField(React, WbSelect) once. WbSelect comes from ui-kit/src/wb-select.js; the catalog from model-route.js
// readModelCatalog(). Needs wb-css.js (class wb-model-pick).
//
// props: catalog { ok, providers: [{ id, name, models: [{ id, name, reasoning }] }] }, value { provider, model, reasoningEffort? } | null (the saved route),
//   onChange(route) (called once provider and model are both chosen, and again when the level changes), disabled, busy, size ('lg' for the 32px header tier),
//   labels { provider, model, level, levelDefault, levelNone, gone, slot } (all already translated), className.
// Picking a provider clears the model locally (nothing is saved yet). Picking a model preselects the model's own default level (or leaves
// "levelDefault" when it declares none) and saves. A saved route that is no longer in the catalog stays listed, marked with labels.gone.
function createModelRouteField(React, WbSelect) {
  const h = React.createElement;
  const { useState, useEffect } = React;

  const label = (item) => (item.name && item.name !== item.id ? item.name : item.id);

  function ModelRouteField({ catalog, value, onChange, disabled, busy, size, labels, className, followGlobal, onDraftChange }) {
    const follows = Boolean(followGlobal && value?.followGlobal === true);
    const saved = (follows ? followGlobal.route : value) || null;
    const [draft, setDraft] = useState(null);
    useEffect(() => { setDraft(null); }, [saved && saved.provider, saved && saved.model, saved && saved.reasoningEffort, follows]);
    const shown = draft || saved || { provider: '', model: '' };
    const providers = (catalog && catalog.providers) || [];
    const lock = Boolean(follows || disabled || busy || !catalog || catalog.ok === false);
    const sizeClass = size === 'lg' ? ' wb-select-lg' : '';
    const providerOptions = providers.map((p) => ({ value: p.id, label: label(p) }));
    if (shown.provider && !providerOptions.some((o) => o.value === shown.provider)) providerOptions.push({ value: shown.provider, label: shown.provider + labels.gone });
    const provider = providers.find((p) => p.id === shown.provider);
    const modelOptions = provider ? provider.models.map((m) => ({ value: m.id, label: label(m) })) : [];
    if (shown.model && !modelOptions.some((o) => o.value === shown.model)) modelOptions.push({ value: shown.model, label: shown.model + labels.gone });
    const info = provider ? provider.models.find((m) => m.id === shown.model) : null;
    const efforts = info && info.reasoning ? info.reasoning.efforts : [];
    const effortOptions = efforts.map((e) => ({ value: e.id, label: e.name, description: e.description }));
    if (shown.reasoningEffort && !efforts.some((e) => e.id === shown.reasoningEffort)) effortOptions.push({ value: shown.reasoningEffort, label: shown.reasoningEffort + labels.gone });
    const modelChosen = Boolean(shown.provider && shown.model);
    const levelPlaceholder = !modelChosen ? labels.level : efforts.length === 0 ? labels.levelNone : labels.levelDefault;
    const slot = labels.slot ? labels.slot + ' · ' : '';
    const pickers = h('div', { className: 'wb-model-pick' + (className ? ' ' + className : ''), 'data-busy': busy ? 'true' : undefined },
      h(WbSelect, {
        'aria-label': slot + labels.provider, className: 'wb-model-pick-provider' + sizeClass, value: shown.provider, disabled: lock, options: providerOptions, placeholder: labels.provider,
        onChange: (next) => { const partial = { provider: next, model: '' }; setDraft(partial); onDraftChange?.(partial); },
      }),
      h(WbSelect, {
        'aria-label': slot + labels.model, className: 'wb-model-pick-model' + sizeClass, value: shown.model, disabled: lock || !shown.provider, options: modelOptions, placeholder: labels.model,
        onChange: (next) => {
          const found = provider && provider.models.find((m) => m.id === next);
          const effort = found && found.reasoning && found.reasoning.defaultEffort ? found.reasoning.defaultEffort : undefined;
          const route = { provider: shown.provider, model: next };
          if (effort) route.reasoningEffort = effort;
          setDraft(route);
          onChange(route);
        },
      }),
      h(WbSelect, {
        'aria-label': slot + labels.level, className: 'wb-model-pick-level' + sizeClass, value: shown.reasoningEffort || '', disabled: lock || !modelChosen || effortOptions.length === 0, options: effortOptions, placeholder: levelPlaceholder,
        onChange: (next) => {
          const route = { provider: shown.provider, model: shown.model, reasoningEffort: next };
          setDraft(route);
          onChange(route);
        },
      }));
    if (!followGlobal) return pickers;
    const english = labels.provider === 'Provider';
    const title = followGlobal.labels?.follow || (english ? 'Follow Workbench default model' : '跟随全局默认模型');
    const unavailable = followGlobal.labels?.unavailable || (english ? 'Set an available default under Plugins → Workbench, or choose a model here.' : '请在「插件 → Workbench」配置可用的默认模型，或在这里单独选择。');
    return h('div', { 'data-wb-model-source': follows ? 'global' : 'custom', style: { minWidth: 0, display: 'grid', gap: 6 } },
      h('div', { className: 'wb-switch-row' }, h('span', null, title),
        h('button', { className: 'wb-switch', type: 'button', role: 'switch', 'aria-checked': follows,
          'aria-label': slot + title, disabled: Boolean(disabled || busy),
          onClick: () => { setDraft(null); onChange(follows ? null : { followGlobal: true }); } })),
      pickers,
      follows && (!saved || followGlobal.unavailable) ? h('span', { role: 'status' }, unavailable) : null);
  }
  return { ModelRouteField };
}

return { createModelRouteField };
})();
    const AdSlotKit = (function () {
// 广告位（FDE-8）。由 Workbench client 内联，经 ctx.reflect.provide('workbenchAds') 提供给自研插件：
//   const Ad = ctx.get('workbenchAds')?.AdSlot; Ad ? h(Ad, { placement: 'review-list' }) : null
// 同一个框里轮流显示 Carbon 广告和 ads.json 里的返佣推广（云服务器等），框在视野内且页面在前台时每 30 秒换一条。
// Carbon 部分按其 API integration 文档：每次显示一条 Carbon 广告就请求一次（不复用旧响应）；没有投放时显示自己的推广；
// 整条广告一个链接（新标签、rel="sponsored noopener"），链接外显示「ads via Carbon」；图片不裁剪；
// 图片显示后触发 pixel；在视野内满一秒才记 statview。
// 都没有内容时不渲染任何东西，所以广告位只放在内容末尾，出现时不推动上方内容。
const AD_SLOT_CSS = `
.wb-ad-slot{display:flex;flex-direction:column;gap:4px;width:100%;max-width:420px;min-width:0;container-type:inline-size;font-family:inherit}
.wb-ad-box{position:relative;min-height:116px;display:flex}
.wb-ad-box[data-format=cover]{min-height:204px}
.wb-ad-item{display:flex;flex:1;min-width:0;animation:wb-ad-in .2s ease-out}
@keyframes wb-ad-in{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion:reduce){.wb-ad-item{animation:none}}
.wb-ad{display:flex;gap:12px;align-items:flex-start;box-sizing:border-box;width:100%;padding:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1,transparent);color:var(--dsw-alias-label-primary);text-decoration:none;transition:border-color .12s}
.wb-ad:hover,.wb-ad:focus-visible{border-color:var(--dsw-alias-border-l3)}
.wb-ad-img{flex:none;display:flex;align-items:center;justify-content:center;border-radius:4px;overflow:hidden}
.wb-ad-img img{display:block;max-width:100%;height:auto}
.wb-ad-text{flex:1;min-width:0;margin:0;font-size:12px;line-height:18px;overflow-wrap:anywhere}
.wb-ad-promo-icon{width:130px;height:100px;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));color:var(--dsw-alias-label-secondary)}
.wb-ad-promo-icon img{width:40px;height:40px;object-fit:contain}
.wb-ad-promo-body{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0}
.wb-ad-promo-title{font-size:13px;line-height:20px;font-weight:600}
.wb-ad-meta{display:flex;align-items:center;justify-content:flex-end;gap:4px;min-height:16px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.wb-ad-meta a{color:inherit;text-decoration:none}
.wb-ad-meta a:hover{text-decoration:underline}
.wb-ad-cover{position:relative;isolation:isolate;display:grid;grid-template-columns:180px minmax(0,1fr);gap:12px;box-sizing:border-box;width:100%;padding:12px;border-radius:8px;overflow:hidden;color:#fff;text-decoration:none;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--art) center/cover}
.wb-ad-cover::before{content:"";position:absolute;inset:0;z-index:-1;background:color-mix(in srgb,var(--bg) 80%,transparent);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.wb-ad-cover-image{display:block;width:180px;height:180px;border-radius:4px}
.wb-ad-cover-text{display:flex;flex-direction:column;gap:8px;min-width:0}
.wb-ad-cover-logo{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;min-width:0}
.wb-ad-cover-logo p{flex:1 1 120px}
.wb-ad-cover-logo img{flex:none;width:125px;height:50px}
.wb-ad-cover-logo p,.wb-ad-cover-desc{margin:0;font-size:12px;line-height:18px;overflow-wrap:anywhere}
.wb-ad-cover-desc{flex:1}
.wb-ad-cta{align-self:flex-start;padding:4px 12px;border-radius:6px;background:#fff;color:#111;font-size:12px;line-height:20px;font-weight:600;white-space:nowrap}
@container (width < 360px){.wb-ad-cover{grid-template-columns:1fr;justify-items:center}.wb-ad-cover-text{width:100%}}
`;

const HEX = /^#[0-9a-f]{3,8}$/i;
const PLACEMENT = /^[a-z][a-z0-9-]{0,31}$/;
const ROTATE_SECONDS = 30;

function blobUrl(image) {
  if (!image || typeof image.data !== 'string' || typeof image.mime !== 'string') return '';
  try {
    const bytes = Uint8Array.from(atob(image.data), c => c.charCodeAt(0));
    return URL.createObjectURL(new Blob([bytes], { type: image.mime }));
  } catch { return ''; }
}

function shuffle(list, random = Math.random) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 广告是否算在视野内：面积 ≥ 242500px² 时 30%，否则 50%。 */
const inViewRatio = (rect) => rect.width * rect.height >= 242500 ? 0.3 : 0.5;

/** 在视野内满一秒后回调一次（切到后台标签页或滚出视野重新计时）。 */
function watchView(el, onViewed) {
  if (!el || typeof IntersectionObserver !== 'function') return () => {};
  let inView = false, counting = false, timer = null, done = false;
  const stop = () => { clearTimeout(timer); io.disconnect(); document.removeEventListener('visibilitychange', check); };
  function check() {
    const now = inView && !document.hidden;
    if (now === counting || done) return;
    counting = now;
    clearTimeout(timer);
    if (now) timer = setTimeout(() => { done = true; stop(); onViewed(); }, 1000);
  }
  const io = new IntersectionObserver(([entry]) => {
    inView = entry.intersectionRatio >= inViewRatio(entry.boundingClientRect);
    check();
  }, { threshold: [0, 0.3, 0.5, 1] });
  io.observe(el);
  document.addEventListener('visibilitychange', check);
  return stop;
}

/** 持续报告框是否可见（在视野内且页面在前台），轮换计时只在可见时走。 */
function watchVisible(el, onChange) {
  if (!el || typeof IntersectionObserver !== 'function') return () => {};
  let inView = false;
  const report = () => onChange(inView && !document.hidden);
  const io = new IntersectionObserver(([entry]) => { inView = entry.intersectionRatio >= inViewRatio(entry.boundingClientRect); report(); }, { threshold: [0, 0.3, 0.5, 1] });
  io.observe(el);
  document.addEventListener('visibilitychange', report);
  return () => { io.disconnect(); document.removeEventListener('visibilitychange', report); };
}

function CloudIcon(h) {
  return h('svg', { width: 40, height: 40, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('path', { d: 'M7 18a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17 8.5a4.5 4.5 0 0 1 .5 8.97V18H7Z' }),
    h('path', { d: 'M9 14.5h6M12 11.5v6' }));
}

/**
 * request(body) => Promise<json>：POST /api/workbench/ads。label() 返回本地化的「广告」，english() 为 true 时优先用英文推广文案。
 * options.random、options.tickMs 只供测试替换。
 */
function createAdSlot(React, request, label, english = () => false, options = {}) {
  const h = React.createElement;
  const random = options.random || Math.random;
  const tickMs = options.tickMs || 1000;
  function AdSlot({ placement }) {
    const valid = typeof placement === 'string' && PLACEMENT.test(placement);
    const [order, setOrder] = React.useState(null);
    const [index, setIndex] = React.useState(0);
    const [current, setCurrent] = React.useState(null);
    const slot = React.useRef(null);
    const visible = React.useRef(false);
    const renderedSent = React.useRef('');

    // 内容来源：Carbon（启用时排第一）＋ 推广条目（随机顺序）。
    React.useEffect(() => {
      if (!valid) return undefined;
      let alive = true;
      request({ op: 'slot' }).then((info) => {
        if (!alive || !info || !info.ok) return;
        const promos = Array.isArray(info.promotions) ? info.promotions.filter(p => p && typeof p.url === 'string' && p.title && p.text) : [];
        setOrder([...(info.carbon ? [{ kind: 'carbon' }] : []), ...shuffle(promos, random).map(promo => ({ kind: 'promo', promo }))]);
      }).catch(() => {});
      return () => { alive = false; };
    }, [placement]);

    // 当前这一条：推广的图标由 Host 下载转交，这里转成对象 URL；Carbon 每次轮到都重新请求，没有投放就从顺序里去掉 Carbon。
    const item = order && order.length ? order[index % order.length] : null;
    React.useEffect(() => {
      if (!item) { setCurrent(null); return undefined; }
      if (item.kind === 'promo') {
        const icon = blobUrl(item.promo.icon);
        setCurrent({ kind: 'promo', promo: item.promo, icon });
        return () => { if (icon) URL.revokeObjectURL(icon); };
      }
      let alive = true;
      const urls = [];
      request({ op: 'serve', placement }).then((result) => {
        if (!alive) return;
        const ad = result && result.ok ? result.ad : null;
        const image = ad ? blobUrl(ad.image) : '';
        const logo = ad && ad.format === 'cover' ? blobUrl(ad.logo) : '';
        for (const url of [image, logo]) if (url) urls.push(url);
        const usable = ad && typeof ad.token === 'string' && typeof ad.link === 'string' && image && (ad.format !== 'cover' || (logo && HEX.test(ad.backgroundColor || '')));
        if (usable) { setCurrent({ kind: 'carbon', ad, image, logo }); return; }
        setOrder(list => (list || []).filter(entry => entry.kind !== 'carbon'));
        setIndex(0);
      }).catch(() => { if (alive) { setOrder(list => (list || []).filter(entry => entry.kind !== 'carbon')); setIndex(0); } });
      return () => { alive = false; for (const url of urls) URL.revokeObjectURL(url); };
    }, [item, placement]);

    // 轮换：可见时累计秒数，满 30 秒换下一条；只有一条时不换。
    const count = order ? order.length : 0;
    React.useEffect(() => {
      if (count < 2 || !current) return undefined;
      const stopVisible = watchVisible(slot.current, (value) => { visible.current = value; });
      let seconds = 0;
      const timer = setInterval(() => {
        if (!visible.current) return;
        seconds += 1;
        if (seconds >= ROTATE_SECONDS) { seconds = 0; setIndex(i => i + 1); }
      }, tickMs);
      return () => { clearInterval(timer); stopVisible(); };
    }, [count, current && current.kind === 'carbon' ? current.ad.token : current && current.promo.id]);

    // Carbon 的可见度统计：每条 Carbon 广告在视野内满一秒后一次。
    const token = current && current.kind === 'carbon' ? current.ad.token : '';
    React.useEffect(() => {
      if (!token) return undefined;
      return watchView(slot.current, () => { request({ op: 'viewed', token }).catch(() => {}); });
    }, [token]);

    if (!valid || !current) return null;
    const linkProps = (href) => ({ href, target: '_blank', rel: 'sponsored noopener' });
    const key = current.kind === 'carbon' ? current.ad.token : current.promo.id + ':' + index;
    let unit, format = 'classic', via = null;
    if (current.kind === 'promo') {
      const p = current.promo;
      const en = english() && p.titleEn && p.textEn;
      unit = h('a', { ...linkProps(p.url), className: 'wb-ad wb-ad-promo', 'data-promo': p.id },
        h('span', { className: 'wb-ad-img wb-ad-promo-icon' }, current.icon ? h('img', { src: current.icon, alt: '' }) : CloudIcon(h)),
        h('span', { className: 'wb-ad-promo-body' },
          h('span', { className: 'wb-ad-promo-title' }, en ? p.titleEn : p.title),
          h('span', { className: 'wb-ad-text' }, en ? p.textEn : p.text)));
    } else {
      const { ad, image, logo } = current;
      const onImageLoad = () => {
        if (renderedSent.current === ad.token) return;
        renderedSent.current = ad.token;
        request({ op: 'rendered', token: ad.token }).catch(() => {});
      };
      via = ad.viaLink ? h('a', { href: ad.viaLink, target: '_blank', rel: 'noopener' }, 'ads via Carbon') : h('span', null, 'ads via Carbon');
      if (ad.format === 'cover') {
        format = 'cover';
        unit = h('a', { ...linkProps(ad.link), className: 'wb-ad-cover', style: { '--bg': ad.backgroundColor, '--art': 'url("' + image + '")' } },
          h('img', { className: 'wb-ad-cover-image', src: image, alt: ad.company || '', width: 180, height: 180, onLoad: onImageLoad }),
          h('div', { className: 'wb-ad-cover-text' },
            h('div', { className: 'wb-ad-cover-logo' }, h('img', { src: logo, alt: '', width: 125, height: 50 }), h('p', null, ad.tagline)),
            h('p', { className: 'wb-ad-cover-desc' }, ad.description),
            h('span', { className: 'wb-ad-cta' }, ad.callToAction)));
      } else {
        unit = h('a', { ...linkProps(ad.link), className: 'wb-ad' },
          h('span', { className: 'wb-ad-img', style: ad.image.ground && HEX.test(ad.image.ground) ? { background: ad.image.ground, padding: 4 } : undefined },
            h('img', { src: image, alt: ad.company || '', width: ad.image.width, height: ad.image.ground ? undefined : ad.image.height, onLoad: onImageLoad })),
          h('p', { className: 'wb-ad-text' }, ad.description));
      }
    }
    return h('aside', { ref: slot, className: 'wb-ad-slot', 'aria-label': label(), 'data-placement': placement },
      h('style', null, AD_SLOT_CSS),
      h('div', { className: 'wb-ad-box', 'data-format': format }, h('div', { key, className: 'wb-ad-item' }, unit)),
      h('div', { className: 'wb-ad-meta' }, h('span', null, label()), via ? h(React.Fragment, null, h('span', { 'aria-hidden': true }, '·'), via) : null));
  }
  return AdSlot;
}

return { AD_SLOT_CSS, ROTATE_SECONDS, watchView, watchVisible, createAdSlot };
})();
    const React = require('react');
    const h = React.createElement;
    const { ModelRouteField } = ModelPickerKit.createModelRouteField(React, WbSelectKit.createWbSelect(React));
    // The shared wb-settings frame (plugins/ui-kit) draws both pages; only tweaks under Workbench's own roots live here.
    // The Host renders this bundle-config slot before its component list. Keep the shell and slot body in normal flow
    // so child settings (including expanded templates) grow the section; only the Host page scrolls. Do not size slot output.
    // The child's own sticky save bar and our head follow that same Host scroll container.
    const SETTINGS_CSS = WbCss.WB_CSS + WbSettings.WB_SETTINGS_CSS + `
.wb-default-model-settings{display:block;max-width:760px;min-width:0;container-type:inline-size}
.wb-default-model-settings .wb-default-model-title,[data-workbench-component-settings] .wb-component-title{flex:1;min-width:0;margin:0;font-size:16px;line-height:24px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-default-model-settings .wb-setting-row{grid-template-columns:minmax(0,1fr)}
.wb-default-model-settings .wb-setting-row>.wb-setting-control{justify-self:stretch;align-items:stretch}
.wb-default-model-settings .wb-model-pick{grid-template-columns:minmax(0,1.2fr) minmax(0,1.4fr) minmax(0,.8fr)}
.wb-default-model-settings .wb-setting-err{min-height:36px}
.wb-default-model-settings .wb-setting-err[data-tone=info]{color:var(--dsw-alias-label-secondary)}
[data-workbench-component-settings]{display:block;min-width:0;scroll-margin-top:16px;height:auto;box-sizing:border-box}
[data-workbench-component-settings]>.wb-settings{height:auto;overflow:visible}
[data-workbench-component-settings] .wb-component-head{position:sticky;top:0;z-index:2;gap:8px;min-height:48px;background:var(--dsw-alias-bg-base)}
[data-workbench-component-settings]>.wb-settings>.wb-component-body{display:block;flex:none;overflow:visible;padding:8px 0 0}
[data-workbench-component-settings] .wb-component-status{margin:0;min-height:20px}
`;
    const modelPath = '/api/workbench/model-defaults';
    async function requestModelDefaults(init) {
      const transport = globalThis.__DSH_TRANSPORT__;
      const request = transport?.fetch ? transport.fetch.bind(transport) : globalThis.fetch;
      const res = await request(modelPath, { credentials: 'same-origin', ...init });
      if (!res.ok) throw new Error('model defaults request failed');
      return res.json();
    }
    async function requestAds(body) {
      const transport = globalThis.__DSH_TRANSPORT__;
      const request = transport?.fetch ? transport.fetch.bind(transport) : globalThis.fetch;
      const res = await request('/api/workbench/ads', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error('ads request failed');
      return res.json();
    }

    function SettingsIcon({ size = 20 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('rect', { x: 3.5, y: 3.5, width: 7, height: 7, rx: 1.5 }), h('rect', { x: 13.5, y: 3.5, width: 7, height: 7, rx: 1.5 }),
        h('rect', { x: 3.5, y: 13.5, width: 7, height: 7, rx: 1.5 }), h('path', { d: 'M17 14v6M14 17h6' }));
    }
    const sameRoute = (a, b) => a?.provider === b?.provider && a?.model === b?.model && a?.reasoningEffort === b?.reasoningEffort;
    function DefaultModelSettings({ t }) {
      const [data, setData] = React.useState(null);
      const [draft, setDraft] = React.useState(null);
      const [incomplete, setIncomplete] = React.useState(false);
      const [status, setStatus] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [attempt, retry] = React.useState(0);
      const saveController = React.useRef(null);
      React.useEffect(() => () => saveController.current?.abort(), []);
      React.useEffect(() => {
        const controller = new AbortController();
        requestModelDefaults({ signal: controller.signal }).then((value) => {
          if (!controller.signal.aborted) { setData(value); setDraft(value.route); }
        }).catch(() => { if (!controller.signal.aborted) setStatus('modelLoadFailed'); });
        return () => controller.abort();
      }, [attempt]);
      const changed = !sameRoute(draft, data?.route);
      async function save(event) {
        event.preventDefault();
        if (!data || busy || saveController.current || !changed || incomplete) return;
        const controller = new AbortController();
        saveController.current = controller;
        setBusy(true);
        setStatus('');
        try {
          const saved = await requestModelDefaults({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ route: draft }), signal: controller.signal });
          if (controller.signal.aborted) return;
          setData({ ...data, ...saved });
          setDraft(saved.route);
          setStatus('modelSaved');
        } catch { if (!controller.signal.aborted) setStatus('modelSaveFailed'); }
        finally { saveController.current = null; if (!controller.signal.aborted) setBusy(false); }
      }
      const labels = { slot: t('modelTitle'), provider: t('modelProvider'), model: t('modelName'), level: t('modelLevel'), levelDefault: t('modelLevelDefault'), levelNone: t('modelLevelNone'), gone: t('modelGone') };
      const failed = status === 'modelLoadFailed' || status === 'modelSaveFailed';
      const note = status ? t(status) : data?.route && !data.available && !changed ? t('modelUnavailable') : data?.catalog?.ok === false ? t('modelNoCatalog') : '';
      // Head, status line and save bar are always rendered; retry appears to the left of the fixed undo / clear / save buttons.
      return h('form', { onSubmit: save, className: 'wb-default-model-settings', 'aria-label': t('modelTitle'), noValidate: true },
        h('style', null, SETTINGS_CSS),
        h('div', { className: 'wb-settings' },
          h('div', { className: 'wb-settings-body' }, h('section', { className: 'wb-setting-group' },
            h('div', { className: 'wb-setting-title' }, h('span', null, t('modelTitle'))),
            h('div', { className: 'wb-setting-row', 'data-invalid': String(failed) },
              h('div', { className: 'wb-setting-control' },
                h(ModelRouteField, { labels, catalog: data?.catalog, value: draft, busy: busy || !data, onDraftChange: () => { setIncomplete(true); setStatus(''); }, onChange: (value) => { setIncomplete(false); setDraft(value); setStatus(''); } }),
                h('span', { role: 'status', className: 'wb-setting-err', 'data-tone': failed ? undefined : 'info' }, note))))),
          h('div', { className: 'wb-settings-foot', 'data-dirty': String(changed) },
            status === 'modelLoadFailed' ? h('button', { type: 'button', className: 'wb-btn wb-btn-ghost', 'data-keep': 'true', onClick: () => { setStatus(''); retry(n => n + 1); } }, t('modelRetry')) : null,
            h('button', { type: 'button', className: 'wb-btn', disabled: !data || !changed || busy, onClick: () => { setDraft(data.route); setIncomplete(false); setStatus(''); } }, t('modelUndo')),
            h('button', { type: 'submit', className: 'wb-btn wb-btn-primary', disabled: incomplete || !changed || !data || busy }, t('modelSave')))));
    }
    // Workbench global settings: the default model, then the GitHub sync repository that the deploy panel provides
    // through its optional 'workbenchSync' service (absent when that component is disabled).
    function GlobalSettings({ t, ctx }) {
      let Github = null;
      try { Github = ctx?.get?.('workbenchSync')?.GithubSettings ?? null; } catch { Github = null; }
      return h(React.Fragment, null,
        h(DefaultModelSettings, { t }),
        typeof Github === 'function'
          ? h('section', { className: 'wb-default-model-settings', 'aria-label': t('githubTitle') },
            h('div', { className: 'wb-settings' }, h('div', { className: 'wb-settings-body' }, h('section', { className: 'wb-setting-group' },
              h('div', { className: 'wb-setting-title' }, h('span', null, t('githubTitle'))),
              h(Github, null)))))
          : null);
    }
    const SELF = '@dsh-local/workbench';
    const NS = 'dshLocal.workbench';
    const SLOT = 'workbench.component.settings';
    const ROWS = {"review-remote":{"zh":"审核","en":"Review"},"review":{"zh":"审核","en":"Review"},"linear-agent":{"zh":"Linear 委托","en":"Linear Delegation"},"@dsh-local/architecture-map:main":{"zh":"架构图","en":"Architecture map"},"workbench-skills":{"zh":"Workbench 技能","en":"Workbench skills"},"image-limits":{"zh":"图片尺寸上限","en":"Image size limit"},"prompt-rewrite":{"zh":"提示词改写","en":"Prompt rewrite"},"environment-transfer":{"zh":"环境迁移","en":"Environment transfer"},"account":{"zh":"AI4A账号","en":"AI4A Account"},"sidebar-organizer":{"zh":"布局整理器","en":"Layout organizer"},"@dsh-local/hide-contact-feedback:main":{"zh":"Workbench补丁","en":"Workbench patches"},"team-memory":{"zh":"记忆","en":"Memory"}};
    const zh = {"language":"zh","settingsSummary":"组件设置","componentSettings":"指定组件设置","componentSettingsTitle":"{name}设置","backToComponents":"返回组件列表","closeSettings":"关闭","componentUnavailable":"组件设置暂不可用，请先在下方组件列表启用组件，或重新加载后重试。","globalTitle":"Workbench","githubTitle":"GitHub 同步仓库","modelTitle":"全局默认调用模型","modelProvider":"提供商","modelName":"模型","modelLevel":"思考等级","modelLevelDefault":"模型默认","modelLevelNone":"不支持思考等级","modelGone":"（不可用）","modelSave":"保存","modelClear":"清除","modelUndo":"撤销","modelRetry":"重试","modelLoadFailed":"无法读取默认模型设置。","modelSaved":"已保存","modelSaveFailed":"保存失败，请检查模型是否可用后重试。","modelUnavailable":"默认模型或思考等级已不可用，请重新选择。","modelNoCatalog":"没有可用的模型目录，请先配置模型提供商。","adLabel":"广告"};
    const en = {"language":"en","settingsSummary":"Component settings","componentSettings":"Selected component settings","componentSettingsTitle":"{name} settings","backToComponents":"Back to components","closeSettings":"Close","componentUnavailable":"Component settings are unavailable. Enable the component in the list below, or reload and try again.","globalTitle":"Workbench","githubTitle":"GitHub sync repository","modelTitle":"Default model for Workbench calls","modelProvider":"Provider","modelName":"Model","modelLevel":"Thinking level","modelLevelDefault":"Model default","modelLevelNone":"No thinking levels","modelGone":" (unavailable)","modelSave":"Save","modelClear":"Clear","modelUndo":"Undo","modelRetry":"Retry","modelLoadFailed":"Could not load the default model settings.","modelSaved":"Saved","modelSaveFailed":"Could not save. Check that the model is available and try again.","modelUnavailable":"The default model or level is unavailable. Choose another.","modelNoCatalog":"No model catalog is available. Configure a model provider first.","adLabel":"Ad"};

    function createBridge(ctx) {
      const listeners = new Set();
      let target = null;
      let seq = 0;
      let available = false;
      let disposed = false;
      let mounts = 0;
      const publish = () => { for (const listener of listeners) listener(); };
      const clear = (expected = target) => {
        if (target !== expected || target === null) return;
        target = null;
        publish();
      };
      const hasEntry = (name, key) => {
        try { return ctx.slots.entriesOfSlot(name).some(entry => entry.options.key === key); }
        catch { return false; }
      };
      const ready = rowId => available && !disposed && typeof rowId === 'string' && Object.hasOwn(ROWS, rowId)
        && hasEntry('plugins.row.config', SELF + '#' + rowId) && hasEntry(SLOT, rowId);
      const navigation = () => ctx.get?.('pluginNavigation');
      return {
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        getSnapshot() { return target; },
        ready,
        clear,
        activate() { available = true; return () => { available = false; clear(); }; },
        openComponent(rowId) {
          const nav = navigation();
          if (!ready(rowId) || typeof nav?.openBundle !== 'function') { clear(); return false; }
          target = { rowId, seq: ++seq };
          publish();
          try { nav.openBundle(SELF); return true; }
          catch { clear(); return false; }
        },
        openGlobal() {
          const nav = navigation();
          if (!available || disposed || typeof nav?.openBundle !== 'function') return false;
          clear();
          try { nav.openBundle(SELF); return true; }
          catch { return false; }
        },
        back() { clear(); navigation()?.openBundle?.(SELF); },
        close() { clear(); ctx.layout.selectPanel(null); },
        mounted() {
          mounts++;
          return () => {
            mounts--;
            const previous = target;
            // Ignore React effect replay, but never keep a request after its page leaves.
            queueMicrotask(() => { if (!mounts) clear(previous); });
          };
        },
        panelChanged() { if (ctx.layout.panelInfo.getSnapshot().activePanelId !== 'plugins') clear(); },
        dispose() { disposed = true; available = false; clear(); listeners.clear(); },
      };
    }

    // Every open request (including the same row again) brings the settings section to the top of the plugin detail page once.
    const scrolled = new WeakMap();
    function scrollToSection(element, seq) {
      if (!element || scrolled.get(element) === seq) return;
      scrolled.set(element, seq);
      const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (typeof element.scrollIntoView === 'function') element.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    }

    function ComponentSettings({ bridge, ctx, t, renderSlot, view }) {
      const target = React.useSyncExternalStore(bridge.subscribe, bridge.getSnapshot, bridge.getSnapshot);
      const [, update] = React.useState(0);
      React.useEffect(() => bridge.mounted(), [bridge]);
      React.useEffect(() => {
        const unsub = [SLOT, 'plugins.row.config'].map(name => ctx.slots.subscribe(name, () => update(n => n + 1)));
        return () => unsub.forEach(dispose => dispose());
      }, [ctx]);
      if (view === 'summary') return h('span', null, t('settingsSummary'));
      if (!target) return h(GlobalSettings, { t, ctx });
      const row = ROWS[target.rowId];
      const seq = target.seq;
      // Back and close live in the head, which stays at the top of the host page while the component's own page scrolls under it.
      return h('section', { key: target.rowId, ref: element => scrollToSection(element, seq), 'aria-label': t('componentSettings'), 'data-workbench-component-settings': target.rowId },
        h('style', null, SETTINGS_CSS),
        h('div', { className: 'wb-settings' },
          h('div', { className: 'wb-settings-head wb-component-head' },
            h('h3', { className: 'wb-component-title' }, t('componentSettingsTitle', { name: row[t('language')] || row.zh })),
            h('button', { type: 'button', className: 'wb-btn', onClick: () => bridge.back() }, t('backToComponents')),
            h('button', { type: 'button', className: 'wb-btn wb-btn-ghost', onClick: () => bridge.close() }, t('closeSettings'))),
          h('div', { className: 'wb-settings-body wb-component-body' },
            bridge.ready(target.rowId)
              ? renderSlot(SLOT, { view: 'page' }, { entryKey: target.rowId })
              : h('p', { role: 'status', className: 'wb-component-status' }, t('componentUnavailable')))));
    }

    return {
      inject: ['slots', 'locale', 'layout'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'workbench: dictionaries');
        const bridge = createBridge(ctx);
        ctx.effect(() => ctx.reflect.provide('workbenchSettingsNavigation', {
          openComponent: rowId => bridge.openComponent(rowId),
          openGlobal: () => bridge.openGlobal(),
        }), 'workbench: optional settings navigation');
        // 广告位（Carbon 与返佣推广轮流显示在同一个框里），供自研插件可选调用：ctx.get('workbenchAds')?.AdSlot（FDE-8）。
        const tl = () => ctx.locale.bind(NS);
        ctx.effect(() => ctx.reflect.provide('workbenchAds', Object.freeze({
          AdSlot: AdSlotKit.createAdSlot(React, requestAds, () => tl()('adLabel'), () => tl()('language') === 'en'),
        })), 'workbench: ad slot');
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: SELF, order: 90, locale: NS,
          label: () => ctx.locale.bind(NS)('globalTitle'),
          inject: () => ({ ctx }),
        }, GlobalSettings));
        SettingsIcons.registerSettingsIcon(ctx, SELF, SettingsIcon);
        ctx.slots.inject('plugins.bundle.config', function* () {
          yield ctx.slots.register({
            name: 'plugins.bundle.config', key: SELF, locale: NS,
            inject: () => ({ bridge, ctx }),
            children: { [SLOT]: { kind: 'keyed', scope: 'root' } },
          }, ComponentSettings);
          yield bridge.activate();
        });
        ctx.effect(() => ctx.layout.panelInfo.subscribe(() => bridge.panelChanged()), 'workbench: clear settings on panel leave');
        ctx.effect(() => () => bridge.dispose(), 'workbench: release settings target');
      },
    };
  },
});
