window.__ModuleLoader__.load({
  id: '@dsh-local/image-limits',
  factory(require) {
    const SettingsIcons = (() => {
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

return { registerSettingsIcon }; })();
    const React = require('react');
    const h = React.createElement;
    const WB_CSS = "\n.wb-btn,.wb-icon-btn,.wb-input,.wb-select{box-sizing:border-box;margin:0;font-family:inherit;font-size:13px;font-weight:400;line-height:20px;transition:background-color .12s,border-color .12s,opacity .12s}\n.wb-btn,.wb-icon-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:28px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);white-space:nowrap;cursor:pointer;flex-shrink:0}\n.wb-btn:hover:not(:disabled,[aria-disabled=true]){border-color:var(--dsw-alias-border-l3);background:var(--dsw-alias-interactive-bg-hover)}\n.wb-btn:active:not(:disabled,[aria-disabled=true]){background:var(--dsw-alias-interactive-bg-active)}\n.wb-btn-primary{border-color:transparent;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);font-weight:500}\n.wb-btn-primary:hover:not(:disabled,[aria-disabled=true]){border-color:transparent;background:var(--dsw-alias-label-primary);opacity:.88}\n.wb-btn-primary:active:not(:disabled,[aria-disabled=true]){background:var(--dsw-alias-label-primary);opacity:.76}\n.wb-btn-ghost,.wb-icon-btn{border-color:transparent;color:var(--dsw-alias-label-secondary)}\n.wb-btn-ghost:hover:not(:disabled,[aria-disabled=true]),.wb-icon-btn:hover:not(:disabled,[aria-disabled=true]){border-color:transparent;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}\n.wb-btn-ghost:active:not(:disabled,[aria-disabled=true]),.wb-icon-btn:active:not(:disabled,[aria-disabled=true]){background:var(--dsw-alias-interactive-bg-active)}\n.wb-btn-danger{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}\n.wb-btn-danger:hover:not(:disabled,[aria-disabled=true]){border-color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}\n.wb-icon-btn{width:28px;padding:0}\n.wb-btn-sm{height:22px;padding:0 6px;font-size:12px;line-height:18px}\n.wb-icon-btn.wb-btn-sm{width:22px;padding:0}\n.wb-select-sm .wb-select{height:22px;padding:0 6px;font-size:12px;line-height:18px}\n.wb-btn-lg{height:32px}\n.wb-icon-btn.wb-btn-lg{width:32px;padding:0}\n.wb-input-lg{height:32px}\n.wb-select-lg .wb-select{height:32px}\n.wb-btn:disabled,.wb-icon-btn:disabled,.wb-select:disabled,.wb-input:disabled,.wb-btn[aria-disabled=true]{opacity:.4;cursor:not-allowed}\n.wb-btn:focus-visible,.wb-icon-btn:focus-visible,.wb-select:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}\n.wb-input{display:block;width:100%;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}\n.wb-input::placeholder{color:var(--dsw-alias-label-tertiary)}\n.wb-input:hover:not(:disabled,:focus){border-color:var(--dsw-alias-border-l3)}\n.wb-input:focus{border-color:var(--dsw-alias-state-business-primary);outline:0}\n.wb-input[aria-invalid=true]{border-color:var(--dsw-alias-state-error-primary)}\n.wb-select-root{position:relative;display:inline-flex;min-width:0;max-width:100%}\n.wb-select{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);text-align:left;cursor:pointer}\n.wb-select:hover:not(:disabled){border-color:var(--dsw-alias-border-l3);background:var(--dsw-alias-interactive-bg-hover)}\n.wb-select[aria-expanded=true]{border-color:var(--dsw-alias-border-l3)}\n.wb-select-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.wb-select-placeholder{color:var(--dsw-alias-label-tertiary)}\n.wb-select-arrow{flex-shrink:0;color:var(--dsw-alias-label-tertiary)}\n.wb-menu{position:fixed;z-index:1000;box-sizing:border-box;margin:0;padding:4px;list-style:none;max-height:280px;max-width:calc(100vw - 16px);overflow:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-primary);box-shadow:0 6px 20px rgba(0,0,0,.12);font-size:13px;line-height:20px}\n.wb-option{display:flex;flex-direction:column;box-sizing:border-box;min-height:28px;padding:4px 8px;border-radius:6px;font-weight:400;cursor:pointer}\n.wb-option.is-cursor{background:var(--dsw-alias-interactive-bg-hover)}\n.wb-option:active:not(.is-disabled){background:var(--dsw-alias-interactive-bg-active)}\n.wb-option.is-selected{font-weight:500}\n.wb-option.is-disabled{color:var(--dsw-alias-label-tertiary);cursor:not-allowed}\n.wb-option-main{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}\n.wb-option-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.wb-option-check{flex-shrink:0}\n.wb-option-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}\n.wb-tag{display:inline-flex;align-items:center;box-sizing:border-box;height:20px;padding:0 6px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:500;line-height:18px;white-space:nowrap}\n.wb-tag-business,.wb-tag-success,.wb-tag-warn,.wb-tag-error,.wb-tag-done{border-color:transparent}\n.wb-tag-business{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);color:var(--dsw-alias-state-business-primary)}\n.wb-tag-success{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent);color:var(--dsw-alias-state-success-primary)}\n.wb-tag-warn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent);color:var(--dsw-alias-state-warn-primary)}\n.wb-tag-error{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);color:var(--dsw-alias-state-error-primary)}\n.wb-tag-done{background:color-mix(in srgb,var(--dsw-alias-state-done-primary) 12%,transparent);color:var(--dsw-alias-state-done-primary)}\n.wb-switch{position:relative;display:inline-block;flex-shrink:0;box-sizing:border-box;width:36px;height:20px;margin:0;padding:0;border:0;border-radius:10px;background:var(--dsw-alias-label-tertiary);cursor:pointer;transition:background-color .15s}\n.wb-switch::after{content:\"\";position:absolute;top:2px;bottom:2px;left:2px;aspect-ratio:1;border-radius:50%;background:var(--dsw-alias-bg-base);transition:transform .15s}\n.wb-switch[aria-checked=true]{background:var(--dsw-alias-state-business-primary)}\n.wb-switch[aria-checked=true]::after{transform:translateX(16px)}\n.wb-switch:disabled{opacity:.4;cursor:not-allowed}\n.wb-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}\n.wb-switch-row{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}\n.wb-model-pick{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;align-items:center;min-width:0}\n.wb-model-pick .wb-select-root{width:100%}\n@media (prefers-reduced-motion:reduce){.wb-btn,.wb-icon-btn,.wb-input,.wb-select,.wb-switch,.wb-switch::after{transition:none}}\n";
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
    const WbTipKit = (function () {
// WbTip: the shared round "?" hint with a rich tooltip. ES module without imports: a plugin build inlines it as a module named WbTipKit and calls WbTipKit.createWbTip(React) once, and uses wb-settings.js's CSS (the .wb-tip / .wb-tip-pop rules live there).
// <WbTip text="**标题**\n- 条目一\n- 条目二 `代码`" tone="info|warn|error" side="end" />
// text is a small Markdown subset: blank line = paragraph, "- " / "* " / "1. " lists, **bold**, `code`; a single newline is a line break.
// The bubble is position:fixed (never clipped by an overflow container), opens at once on hover or focus and closes on leave, Esc or blur.
function parseTipMarkdown(text) {
  const lines = String(text == null ? '' : text).replace(/\r/g, '').split('\n');
  const blocks = [];
  let para = [];
  let list = null;
  const flushPara = () => { if (para.length) { blocks.push({ type: 'p', lines: para }); para = []; } };
  const flushList = () => { if (list) { blocks.push(list); list = null; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (!line.trim()) { flushPara(); flushList(); continue; }
    if (bullet || numbered) {
      flushPara();
      const ordered = Boolean(numbered);
      if (!list || list.ordered !== ordered) { flushList(); list = { type: 'list', ordered, items: [] }; }
      list.items.push((bullet || numbered)[1]);
      continue;
    }
    flushList();
    para.push(line.trim());
  }
  flushPara(); flushList();
  return blocks;
}
function parseTipInline(text) {
  const out = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ type: 'text', value: text.slice(last, m.index) });
    out.push(m[1] !== undefined ? { type: 'b', value: m[1] } : { type: 'code', value: m[2] });
    last = re.lastIndex;
  }
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
  return out;
}
function createWbTip(React) {
  const h = React.createElement;
  const { useState, useRef, useEffect } = React;
  const useLayoutEffect = React.useLayoutEffect || React.useEffect;
  const inline = (text) => parseTipInline(text).map((part, i) => part.type === 'b' ? h('strong', { key: i }, part.value) : part.type === 'code' ? h('code', { key: i }, part.value) : part.value);
  const body = (text) => parseTipMarkdown(text).map((block, i) => block.type === 'p'
    ? h('p', { key: i }, block.lines.map((line, j) => [j ? h('br', { key: 'b' + j }) : null, h('span', { key: j }, inline(line))]))
    : h(block.ordered ? 'ol' : 'ul', { key: i }, block.items.map((item, j) => h('li', { key: j }, inline(item)))));
  function WbTip({ text, tone, side, label }) {
    const [open, setOpen] = useState(false);
    const [pos, setPos] = useState(null);
    const ref = useRef(null);
    const pop = useRef(null);
    const timer = useRef(null);
    const show = () => { clearTimeout(timer.current); setOpen(true); };
    const hide = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(false), 60); };
    useEffect(() => () => clearTimeout(timer.current), []);
    useLayoutEffect(() => {
      if (!open || !ref.current || !pop.current) { setPos(null); return; }
      const a = ref.current.getBoundingClientRect();
      const b = pop.current.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      let left = side === 'end' ? a.right - b.width : a.left - 8;
      left = Math.max(8, Math.min(left, vw - b.width - 8));
      let top = a.bottom + 6;
      if (top + b.height > vh - 8 && a.top - b.height - 6 > 8) top = a.top - b.height - 6;
      setPos({ left, top });
    }, [open, text]);
    useEffect(() => {
      if (!open) return undefined;
      const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
      const onScroll = () => setOpen(false);
      document.addEventListener('keydown', onKey);
      window.addEventListener('scroll', onScroll, true);
      return () => { document.removeEventListener('keydown', onKey); window.removeEventListener('scroll', onScroll, true); };
    }, [open]);
    if (!text) return null;
    return h('span', { ref, className: 'wb-tip', tabIndex: 0, role: 'note', 'aria-label': label || String(text).replace(/[*`]/g, ''), 'data-tip': text, 'data-rich': 'true', 'data-tone': tone, 'data-side': side,
      onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide },
      open ? h('span', { ref: pop, className: 'wb-tip-pop', role: 'tooltip', style: pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }, onMouseEnter: show, onMouseLeave: hide }, body(text)) : null);
  }
  return { WbTip };
}

return { parseTipMarkdown, parseTipInline, createWbTip };
})();
    const { WbTip } = WbTipKit.createWbTip(React);
    const WbValidate = (function () {
// 表单字段的前端格式检查（纯函数）。规则：
//   { type: 'integer'|'number'|'enum'|'timestamp'|'url'|'text', required?, min?, max?, options?, protocols?, maxLength?, pattern? }
//   pattern 是 RegExp，只对文本类型生效，不匹配时报 format。
// validateField(value, rule) 返回 null（通过）或 { code, params }；validateMessage(error, lang) 给出短提示。
// 输入按控件原样传入（字符串或数字）；空值只有 required 时才报错。
const MESSAGES = {
  zh: { required: '必填', integer: '应为整数', number: '应为数字', min: '不能小于 {min}', max: '不能大于 {max}', enum: '不在可选值内', timestamp: '不是有效的时间', url: '不是有效的网址', protocol: '网址须以 {protocols} 开头', maxLength: '不能超过 {maxLength} 个字符', format: '格式不正确' },
  en: { required: 'Required', integer: 'Must be a whole number', number: 'Must be a number', min: 'Must be at least {min}', max: 'Must be at most {max}', enum: 'Not one of the allowed values', timestamp: 'Not a valid time', url: 'Not a valid URL', protocol: 'URL must start with {protocols}', maxLength: 'Must be at most {maxLength} characters', format: 'Invalid format' },
};
const fail = (code, params) => ({ code, params: params || {} });
const isEmpty = (value) => value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
function validateField(value, rule) {
  const r = rule || {};
  if (isEmpty(value)) return r.required ? fail('required') : null;
  if (r.type === 'integer' || r.type === 'number') {
    const text = typeof value === 'number' ? String(value) : String(value).trim();
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(text) || !Number.isFinite(Number(text))) return fail(r.type);
    const n = Number(text);
    if (r.type === 'integer' && !Number.isSafeInteger(n)) return fail('integer');
    if (typeof r.min === 'number' && n < r.min) return fail('min', { min: r.min });
    if (typeof r.max === 'number' && n > r.max) return fail('max', { max: r.max });
    return null;
  }
  if (r.type === 'enum') {
    const options = (r.options || []).map((o) => (o && typeof o === 'object' ? o.value : o));
    return options.some((o) => o === value || String(o) === String(value)) ? null : fail('enum');
  }
  if (r.type === 'timestamp') {
    const text = String(value).trim();
    const ms = /^\d{10}$/.test(text) ? Number(text) * 1000 : /^\d{13}$/.test(text) ? Number(text) : /^\d{4}-\d{2}-\d{2}/.test(text) ? Date.parse(text) : NaN;
    if (!Number.isFinite(ms)) return fail('timestamp');
    if (typeof r.min === 'number' && ms < r.min) return fail('min', { min: r.min });
    if (typeof r.max === 'number' && ms > r.max) return fail('max', { max: r.max });
    return null;
  }
  if (r.type === 'url') {
    const text = String(value).trim();
    const m = /^([a-z][a-z0-9+.-]*):\/\/[^\s/?#]+[^\s]*$/i.exec(text);
    if (!m) return fail('url');
    const protocols = r.protocols || ['http', 'https'];
    if (!protocols.includes(m[1].toLowerCase())) return fail('protocol', { protocols: protocols.map((p) => p + '://').join(' / ') });
    return null;
  }
  if (typeof r.maxLength === 'number' && String(value).length > r.maxLength) return fail('maxLength', { maxLength: r.maxLength });
  if (r.pattern instanceof RegExp && !r.pattern.test(String(value))) return fail('format');
  return null;
}
function validateMessage(error, lang) {
  if (!error) return '';
  const table = MESSAGES[String(lang || '').toLowerCase().startsWith('en') ? 'en' : 'zh'];
  return String(table[error.code] || error.code).replace(/\{(\w+)\}/g, (_, k) => (error.params && error.params[k] !== undefined ? String(error.params[k]) : ''));
}
function validateAll(values, rules) {
  const errors = {};
  for (const key of Object.keys(rules || {})) { const e = validateField(values ? values[key] : undefined, rules[key]); if (e) errors[key] = e; }
  return errors;
}

return { validateField, validateMessage, validateAll };
})();
    const NS = 'image-limits';
    const ROUTE = 'api/image-limits';
    const zh = {
      title: '图片长边上限',
      label: '长边上限（像素）',
      hint: '**建议不超过 2000 像素**\n- 对新图片及发送给模型的图片生效\n- 不改写会话中的旧图片',
      save: '保存', undo: '撤销', saving: '保存中…', reset: '恢复默认',
      saved: '已保存并生效：之后入库的图片和发给模型的图片，长边不超过 {n} 像素。',
      live: '当前生效：{n} 像素', notLive: '当前未生效（附件存储不可用），保存的值会在组件重新加载后应用。',
      unavailable: '读取设置失败，请确认组件已启用。', failed: '保存失败，请重试。', retry: '重试',
    };
    const en = {
      title: 'Image long-edge limit',
      label: 'Long-edge limit (px)',
      hint: '**Use 2000 px or less**\n- Applies to new images and model requests\n- Existing conversation images are unchanged',
      save: 'Save', undo: 'Undo', saving: 'Saving…', reset: 'Default',
      saved: 'Saved and applied: stored and requested images have their long edge at most {n} px.',
      live: 'In effect: {n} px', notLive: 'Not in effect (attachment store unavailable); the saved value applies after the component reloads.',
      unavailable: 'Cannot read the settings; make sure the component is enabled.', failed: 'Save failed. Try again.', retry: 'Retry',
    };
    const fill = (s, v) => String(s).replace(/\{(\w+)\}/g, (_, k) => (v && v[k] !== undefined ? v[k] : ''));
    // The page is the shared wb-settings frame; only local tweaks live under the plugin's own root class.
    const CSS = '.iml-s{width:100%;max-width:680px;min-width:0;container-type:inline-size}.iml-heading{font-weight:600}.iml-s .wb-setting-control>.wb-input{max-width:120px}.iml-s .wb-settings-foot-msg{white-space:normal;line-height:18px;max-height:36px}.iml-status{min-height:36px;margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}.iml-status[data-tone=warn]{color:var(--dsw-alias-state-warn-primary,var(--dsw-alias-label-secondary))}';

    async function call(options) {
      const r = await fetch(ROUTE, options);
      const body = await r.json().catch(() => ({ ok: false }));
      if (!r.ok || !body.ok) throw new Error(body.message || ('HTTP ' + r.status));
      return body;
    }

    function LimitSettings({ t }) {
      const [st, setSt] = React.useState(null);
      const [value, setValue] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [msg, setMsg] = React.useState('');
      const pending = React.useRef(null);
      const [attempt, setAttempt] = React.useState(0);
      const [tone, setTone] = React.useState('');
      const say = (text, kind) => { setMsg(text); setTone(kind || ''); };
      React.useEffect(() => {
        const request = new AbortController(); pending.current = request;
        let gone = false;
        call({ method: 'GET', signal: request.signal }).then((s) => { if (!gone) { setSt(s); setValue(String(s.maxDimension)); } }).catch(() => { if (!gone) say(t('unavailable'), 'error'); });
        return () => { gone = true; pending.current?.abort(); };
      }, [t, attempt]);
      async function save(n) {
        if (busy || !st || !/^\d+$/.test(String(n)) || Number(n) < st.min || Number(n) > st.max || Number(n) === st.maxDimension) return;
        pending.current?.abort(); const request = new AbortController(); pending.current = request;
        setBusy(true); say('');
        try {
          const s = await call({ method: 'POST', signal: request.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ maxDimension: Number(n) }) });
          if (request.signal.aborted) return;
          setSt(s); setValue(String(s.maxDimension)); say(s.live ? fill(t('saved'), { n: s.maxDimension }) : t('notLive'));
        } catch (_) { if (!request.signal.aborted) say(t('failed'), 'error'); }
        finally { if (!request.signal.aborted) setBusy(false); }
      }
      // Whole pixels within the range the Host reports (lib/limits.js MIN_MAX–MAX_MAX); checked on every input, shown under the field.
      const text = value.trim();
      let err = null;
      if (st) {
        err = WbValidate.validateField(text, { type: 'integer', required: true, min: st.min, max: st.max });
        if (!err && !/^\d+$/.test(text)) err = { code: 'integer', params: {} };
      }
      const dirty = Boolean(st) && (Boolean(err) || Number(text) !== st.maxDimension);
      const loadFailed = !st && Boolean(msg);
      const lang = t('save') === 'Save' ? 'en' : 'zh';
      // Every slot below is always rendered (empty or disabled), so loading, errors and retries do not move anything.
      return h('div', { className: 'iml-s', 'data-image-limits-settings': true },
        h('style', null, WB_CSS + WbSettings.WB_SETTINGS_CSS + CSS),
        h('form', { className: 'wb-settings', noValidate: true, 'aria-busy': busy, onSubmit: (e) => { e.preventDefault(); if (st && !err && dirty && !busy) save(text); } },
          h('div', { className: 'wb-settings-head' }, h('span', { className: 'iml-heading' }, t('title')),
            loadFailed ? h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: () => { say(''); setAttempt(n => n + 1); } }, t('retry')) : null),
          h('div', { className: 'wb-settings-body' },
            h('section', { className: 'wb-setting-group' },
              h('div', { className: 'wb-setting-row', 'data-invalid': String(Boolean(err)) },
                h('div', { className: 'wb-setting-label' }, h('label', { htmlFor: 'iml-max' }, t('label')),
                  h(WbTip, { text: t('hint') })),
                h('div', { className: 'wb-setting-control' },
                  h('input', { className: 'wb-input', id: 'iml-max', type: 'text', inputMode: 'numeric', autoComplete: 'off', value, disabled: !st || busy, 'aria-invalid': err ? 'true' : undefined, 'aria-describedby': 'iml-max-err',
                    onChange: (e) => { say(''); setValue(e.target.value); }, onBlur: (e) => { if (e.target.value !== e.target.value.trim()) setValue(e.target.value.trim()); } }),
                  h('span', { id: 'iml-max-err', className: 'wb-setting-err', role: 'status' }, WbValidate.validateMessage(err, lang))),
                h('div', { className: 'wb-setting-side' }))),
            h('p', { className: 'iml-status', 'data-tone': 'warn' }, st && !st.live ? t('notLive') : '')),
          h('div', { className: 'wb-settings-foot', 'data-dirty': String(dirty) },
            h('span', { className: 'wb-settings-foot-msg', role: 'status', 'aria-live': 'polite', 'data-tone': tone || undefined, title: msg || undefined }, msg),
            h('button', { type: 'button', className: 'wb-btn', disabled: !st || busy || !dirty, onClick: () => { say(''); setValue(String(st.maxDimension)); } }, t('undo')),
            h('button', { type: 'submit', className: 'wb-btn wb-btn-primary', disabled: !st || busy || !dirty || Boolean(err) }, busy ? t('saving') : t('save')))));
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'image-limits: dictionaries');
        const t = ctx.locale.bind(NS);
        const Settings = ({ view, ...props }) => (view === 'summary' ? null : h(LimitSettings, props));
        SettingsIcons.registerSettingsIcon(ctx, '@dsh-local/image-limits', function SettingsIcon({ size = 20 } = {}) { return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('rect', { x: 3, y: 3, width: 18, height: 18, rx: 3 }), h('circle', { cx: 8, cy: 8, r: 1.5 }), h('path', { d: 'm3 16 5-5 5 5 3-3 5 5M8 23h8' })); });
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: '@dsh-local/image-limits', order: 170, locale: NS,
          label: () => t('title'), inject: () => ({ t }),
        }, Settings));
        ctx.slots.inject('workbench.component.settings', () => ctx.slots.register({
          name: 'workbench.component.settings', key: 'image-limits', locale: NS, inject: () => ({ t }),
        }, Settings));
        for (const key of ['@dsh-local/workbench#image-limits', '@dsh-local/image-limits#image-limits']) {
          ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
            name: 'plugins.row.config', key, locale: NS, inject: () => ({ t }),
          }, Settings));
        }
      },
    };
  },
});
