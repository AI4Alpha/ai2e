/* Standalone lazy Client entry. Locale JSON files mirror these dictionaries. */
window.__ModuleLoader__.load({
  id: '@ai4a/account',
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
    const NS = 'dshLocal.account';
    // Remote namespace of the Host service (index.js NAMESPACE).
    const REMOTE = 'workbenchAccount/';
    // Component row id in cordis.patch.yml, and the bundles that may show its config page.
    const ROW_ID = 'account';
    const BUNDLES = ['@ai4a/ai2e', '@ai4a/account'];
    // The AI2E account page: a main page (no sidebar entry) opened from this menu's "API management".
    const AI2E_PANEL = '@ai4a/account:ai2e';
    const en = {"account":"Account","signedOut":"Not signed in","signIn":"Sign in","signOut":"Sign out","settings":"Settings","more":"More","close":"Close account menu","menu":"Account and settings","email":"Email","balance":"Balance","unknown":"Not available","loading":"Loading account…","waiting":"Complete sign-in on the opened page","authorize":"Open the sign-in page","cancel":"Cancel sign-in","refresh":"Refresh account","error":"Unable to update your account. Please try again.","retry":"Retry","loginHint":"The sign-in page is open. Sign in with your AI4A account within 5 minutes; if you do not see it, use the link below.","secureHint":"Sign in or register on the page that opens. No password is entered here.","meta.title":"ai2e-auth","meta.description":"Open the sidebar account menu to sign in with your AI4A account (Casdoor) in DSH's in-app browser; ai2e is then authorized read-write automatically and the menu shows your nickname, email and balance (when ai2e has not enabled token exchange, the ai2e MCP authorization page opens instead; choose read-write permission). The AI2E balance shows under the composer; open it for the daily, weekly and monthly subscription limits and the wallet balance. \"API management\" in the account menu opens the \"AI2E account\" page: on its Keys tab choose an Agent protocol and the plugin creates an API key and adds it as a model route (the key is stored only in the credential store); these keys follow API Keys on the ai2e website: deleting a key on the ai2e account page deletes it on the website together with its route, a key deleted on the website takes its route with it, and a key created on the website gets a route for a group that has none; signing out keeps them. Defaults point to account.ai4a.dev and ai2e.ai4a.dev; ai2e must enable MCP_PUBLIC_URL. This bundle replaces the account menu and disables official account model routing, while retaining the official account Host required for Desktop startup. Removing it restores the prior profile configuration.","error.MCP_DISABLED":"The account server has not enabled MCP. Ask its administrator to configure MCP_PUBLIC_URL, then try again.","error.TIMEOUT":"Sign-in timed out. Start sign-in again and approve access in your browser.","error.REVOCATION_FAILED":"Signed out on this device. Server revocation could not be confirmed; revoke access on the account website if needed.","error.LOGIN_REQUIRED":"Your session has expired. Please sign in again.","error.UNAUTHORIZED":"Your session has expired. Please sign in again.","error.NETWORK":"The account server could not be reached. Check your connection and try again.","error.DENIED":"Authorization was declined. Start sign-in again if you want to connect.","error.CANCELLED":"Sign-in was cancelled.","error.INVALID_METADATA":"The account server does not provide compatible OAuth metadata. Ask its administrator to check the configuration.","diagnostic":"Error diagnostic","diagnosticHint":"Select and copy this diagnostic when reporting the problem.","error.SERVER_ERROR":"The account server could not complete the request. Try again; if it continues, share the diagnostic with its administrator.","error.INVALID_RESPONSE":"The account server returned an invalid response. Ask its administrator to check the service, then try again.","error.INVALID_TOKEN":"The account server returned an invalid or expired authorization token. Please sign in again.","error.INVALID_CLIENT":"The account server rejected the OAuth client. Use the diagnostic to distinguish registration from token exchange.","error.STORAGE":"Authorization could not be saved on this device. Check that credential storage is available, then sign in again.","error.ACCOUNT_ERROR":"The account operation could not be completed. Try again, or share the diagnostic when asking for help.","error.MCP_FAILED":"The account profile service could not complete the request. Try again; if it continues, ask its administrator to check MCP.","error.INVALID_REQUEST":"The account server rejected the authorization request. Start sign-in again; if it continues, ask its administrator to check OAuth.","error.INVALID_SCOPE":"The account server does not allow the requested permissions. Ask its administrator to check the OAuth scopes, then sign in again.","error.INVALID_TARGET":"The account server rejected the requested OAuth resource. Ask its administrator to check the resource configuration, then sign in again.","error.UNSUPPORTED_GRANT_TYPE":"The account server does not support the required OAuth grant type. Ask its administrator to check OAuth compatibility.","error.TOKEN_EXCHANGE_FAILED":"The browser callback was received, but authorization could not be exchanged for a session. Please sign in again.","error.NOT_COMMITTED":"Authorization was received, but the session was not saved. You are not signed in yet. Please sign in again.","error.INVALID_GRANT":"The authorization code or session has expired or was rejected. Please sign in again.","error.UNAUTHORIZED_CLIENT":"The account server does not allow this client to use the requested authorization flow. Ask its administrator to check OAuth.","error.UNSUPPORTED_RESPONSE_TYPE":"The account server does not support the required OAuth response type. Ask its administrator to check OAuth compatibility.","error.ACCESS_DENIED":"Authorization was declined. Start sign-in again if you want to connect.","error.TEMPORARILY_UNAVAILABLE":"The account server is temporarily unavailable. Please try again later.","error.INVALID_URL":"The account server address is not a supported HTTPS origin. Ask its administrator to check the configuration.","error.UNSUPPORTED_PROMPT":"This sign-in flow requires browser authorization. Please start sign-in again and continue in your browser.","error.INVALID_CLIENT_UNKNOWN":"The token endpoint did not recognize the registered client. Ask the administrator to check that registration, browser authorization and token exchange use the same deployment and client-signing key.","error.INVALID_CLIENT_AUTH":"The token endpoint rejected client authentication. Only public clients with no Authorization header or client_secret are accepted. Ask the administrator to check proxy-injected authentication.","waitingAi2e":"Authorize ai2e in your browser","connectingAi2e":"Connecting ai2e…","loginHintAi2e":"The ai2e MCP authorization page was opened. If it did not open, use the link below. Its Permissions setting defaults to Read-only; change it to Read-write before approving so model routes can be added.","ai2eHint":"Signed in. Authorize ai2e to show your balance here.","authorizeAi2e":"Authorize ai2e","error.IDENTITY_NOT_CONFIGURED":"Casdoor sign-in is not configured (issuer and client ID). Contact your administrator.","error.INVALID_ID_TOKEN":"The identity token could not be verified. Sign in again; if this continues, ask the administrator to check the Casdoor application.","refreshing":"Refreshing…","apiManage":"API management","routes":"Add model routes","routesHide":"Hide model routes","routesLoading":"Loading available groups…","routesNeedWrite":"The current authorization is read-only. Click \"Authorize ai2e\" below and change Permissions from Read-only to Read-write on the authorization page before approving.","routesEmpty":"No groups are available for new API keys.","routesSubscription":"Subscription","routesConfigured":"Added","routesAdd":"Create keys and add routes for selected groups","routesAdding":"Creating API keys and adding model routes…","routesAdded":"Added, {n} models","routesExists":"Route already exists, skipped","routesDone":"Pick the new route in the composer model picker, or adjust it in Settings → Models. A route follows its key on the ai2e website and is removed when the key is deleted.","platform.anthropic":"Claude","platform.openai":"Codex / GPT","platform.deepseek":"DeepSeek","error.WRITE_PERMISSION_REQUIRED":"The ai2e authorization is read-only. Re-authorize and change Permissions to Read-write on the authorization page.","error.SETTINGS_UNAVAILABLE":"Model settings cannot be written in this profile.","error.LLM_UNAVAILABLE":"The pi-ai model adapter is not loaded, so routes cannot be added.","error.GROUP_UNAVAILABLE":"This group is not available.","error.MODELS_UNAVAILABLE":"The group model list could not be read. The new key was removed.","error.NO_MODELS":"This group offers no models. The new key was removed.","error.SETTINGS_CONFLICT":"Model settings changed elsewhere. Please try again.","error.ROUTE_FAILED":"The model route could not be saved. The new key was removed.","error.ALREADY_IN_FLIGHT":"Model routes are already being added. Please wait.","error.ROUTES_CLEANUP_FAILED":"Model-route cleanup could not be completed. Signing out keeps API keys and model routes; manage unwanted routes in Settings → Models.","routeMark":"Routes starting with \"AI2E ·\" were added by the ai2e-auth plugin. A route is named after its AI2E key and follows it: it is added when the key is created, removed when the key is disabled, and deleted with the key.","error.KEYS_CLEANUP_FAILED":"API-key cleanup could not be completed. Signing out keeps API keys and model routes and does not retry key deletion; manage unwanted keys on ai2e.","cfg.summary":"Connection: ai2e, Casdoor issuer and client ID","cfg.baseUrl":"ai2e address","cfg.baseUrlHint":"HTTPS origins only (http://localhost for local testing).","cfg.issuer":"Casdoor issuer","cfg.issuerHint":"Must match the issuer in Casdoor OIDC discovery exactly.","cfg.clientId":"Casdoor client ID","cfg.clientIdHint":"The public client Casdoor created for DSH; no client secret is needed.","cfg.openBrowser":"Open the sign-in page automatically when signing in","cfg.save":"Save","cfg.saving":"Saving…","cfg.saved":"Saved. Sign in again.","cfg.unchanged":"No changes","cfg.check":"Settings sent. Reopen to confirm.","cfg.unavailable":"Cannot read the settings; make sure the component is enabled.","cfg.readonly":"This profile cannot be saved from here (no writable profile).","cfg.note":"Defaults are the production services (ai2e.ai4a.dev, account.ai4a.dev). Saving writes the DSH profile and reloads this component.","error.INVALID_CLIENT_ID":"The client ID may contain letters, digits and . _ ~ - only, 4–200 characters.","cfg.failed":"Save failed. Try again.","error.INSUFFICIENT_BALANCE":"Your balance is empty. Pay-as-you-go groups need a top-up before they can be opened; the new key was revoked.","error.SUBSCRIPTION_REQUIRED":"You have no active subscription for this group. Subscribe first; the new key was revoked.","error.USAGE_LIMIT_EXCEEDED":"This subscription has used up its current allowance. Try again after it resets; the new key was revoked.","cfg.undo":"Undo","signOutConfirm":"Sign out on this device","signOutCancel":"Stay signed in","signOutConsequences":"Removes the AI4A and ai2e sign-in authorizations saved on this device and attempts server revocation. If revocation cannot be confirmed, remote access may remain valid.","signOutRetained":"API keys and model routes are kept and may continue working. Browser website sessions and independent Linear or connector credentials are not signed out or cleared.","signOutWebsite":"Revoking access on the account website is a separate action. To stop API key access, delete the key on ai2e; removing a model route alone does not revoke its key."};
    const zh = {"account":"账号","signedOut":"尚未登录","signIn":"登录","signOut":"退出登录","settings":"设置","more":"更多","close":"关闭账号菜单","menu":"账号与设置","email":"邮箱","balance":"余额","unknown":"暂无信息","loading":"正在加载账号…","waiting":"请在打开的页面中完成登录","authorize":"打开登录页","cancel":"取消登录","refresh":"刷新账号","error":"暂时无法更新账号，请重试。","retry":"重试","loginHint":"登录页已打开，请在 5 分钟内使用 AI4A 账号登录；如未看到，请点击下方链接。","secureHint":"在打开的登录页中登录或注册，无需在这里输入密码。","meta.title":"ai2e-auth","meta.description":"点击侧栏账号入口，用 AI4A 账号（Casdoor）在 DSH 内置浏览器登录后，ai2e 自动获得读写授权并显示昵称、邮箱和余额（ai2e 未开启令牌交换时，会改为打开 ai2e MCP 授权页，请选择读写权限）。输入框下方显示 AI2E 余额，点开可看订阅日/周/月额度与钱包余额。账号菜单「API 管理」打开「AI2E 账户」页，在「密钥」标签选 Agent 协议即可自动创建 API Key 并写入模型线路（Key 只存入凭据库）；这些 Key 与 ai2e 网站「API 密钥」同步：在 ai2e 账户页删除密钥会同时删除网站上的 Key 和对应线路，网站上删除的 Key 其线路也会自动移除，网站上新建的 Key 也会为尚无线路的分组自动添加线路；退出登录不会删除它们。默认连接 account.ai4a.dev 与 ai2e.ai4a.dev；ai2e 须启用 MCP_PUBLIC_URL。启用后接管账号菜单并停用官方账号模型路由；为兼容桌面启动保留官方账号 Host。移除后恢复原 profile 配置。","error.MCP_DISABLED":"账号服务端尚未启用 MCP，请管理员配置 MCP_PUBLIC_URL 后重试。","error.TIMEOUT":"登录授权已超时，请重新登录并在浏览器中确认授权。","error.REVOCATION_FAILED":"已在本机退出登录，但未能确认服务端撤销授权；如有需要，请到账号网站撤销访问权限。","error.LOGIN_REQUIRED":"登录状态已失效，请重新登录。","error.UNAUTHORIZED":"登录状态已失效，请重新登录。","error.NETWORK":"暂时无法连接账号服务器，请检查网络后重试。","error.DENIED":"授权已被拒绝。如需连接账号，请重新登录。","error.CANCELLED":"已取消登录授权。","error.INVALID_METADATA":"账号服务端未提供兼容的 OAuth 信息，请管理员检查配置。","diagnostic":"错误诊断","diagnosticHint":"选中并复制此诊断信息，以便反馈问题。","error.SERVER_ERROR":"账号服务器未能完成请求，请重试；如持续失败，请将诊断信息提供给管理员。","error.INVALID_RESPONSE":"账号服务器返回了无效响应，请管理员检查服务后重试。","error.INVALID_TOKEN":"账号服务器返回的授权令牌无效或已过期，请重新登录。","error.INVALID_CLIENT":"账号服务器拒绝了 OAuth 客户端，请按诊断中的阶段区分注册失败或令牌交换失败。","error.STORAGE":"无法在本机保存授权，请检查凭据存储是否可用后重新登录。","error.ACCOUNT_ERROR":"账号操作未能完成，请重试，或在寻求帮助时提供诊断信息。","error.MCP_FAILED":"账号资料服务未能完成请求，请重试；如持续失败，请管理员检查 MCP 服务。","error.INVALID_REQUEST":"账号服务器拒绝了授权请求，请重新登录；如持续失败，请管理员检查 OAuth 配置。","error.INVALID_SCOPE":"账号服务器不允许请求的权限，请管理员检查 OAuth 权限范围后重新登录。","error.INVALID_TARGET":"账号服务器拒绝了请求的 OAuth 资源，请管理员检查资源配置后重新登录。","error.UNSUPPORTED_GRANT_TYPE":"账号服务器不支持所需的 OAuth 授权类型，请管理员检查 OAuth 兼容性。","error.TOKEN_EXCHANGE_FAILED":"已收到浏览器回调，但未能将授权交换为登录会话，请重新登录。","error.NOT_COMMITTED":"已收到授权，但登录会话尚未保存，当前仍未登录，请重新登录。","error.INVALID_GRANT":"授权码或登录会话已过期或被拒绝，请重新登录。","error.UNAUTHORIZED_CLIENT":"账号服务器不允许此客户端使用请求的授权流程，请管理员检查 OAuth 配置。","error.UNSUPPORTED_RESPONSE_TYPE":"账号服务器不支持所需的 OAuth 响应类型，请管理员检查 OAuth 兼容性。","error.ACCESS_DENIED":"授权已被拒绝。如需连接账号，请重新登录。","error.TEMPORARILY_UNAVAILABLE":"账号服务器暂时不可用，请稍后重试。","error.INVALID_URL":"账号服务器地址不是受支持的 HTTPS 源站，请管理员检查配置。","error.UNSUPPORTED_PROMPT":"此登录流程需要浏览器授权，请重新登录并在浏览器中继续。","error.INVALID_CLIENT_UNKNOWN":"令牌接口无法识别刚注册的客户端。请管理员检查注册、浏览器授权和令牌接口是否使用同一部署及客户端签名密钥。","error.INVALID_CLIENT_AUTH":"令牌接口拒绝了客户端认证信息。该服务只接受不含 Authorization 请求头和 client_secret 的公共客户端，请管理员检查反向代理是否注入认证。","waitingAi2e":"请在浏览器中授权 ai2e","connectingAi2e":"正在连接 ai2e…","loginHintAi2e":"已打开 ai2e MCP 授权页；如未打开，请点击下方链接。授权页的「操作权限」默认是「只读」，请改为「读写」再确认授权，才能自动添加模型线路。","ai2eHint":"已登录。授权 ai2e 后可在此查看余额。","authorizeAi2e":"授权 ai2e","error.IDENTITY_NOT_CONFIGURED":"尚未配置 Casdoor 登录（签发方地址与客户端 ID），请联系管理员。","error.INVALID_ID_TOKEN":"身份令牌校验失败，请重新登录；如持续失败，请管理员检查 Casdoor 应用配置。","refreshing":"刷新中…","apiManage":"API 管理","routes":"添加模型线路","routesHide":"收起模型线路","routesLoading":"正在读取可用分组…","routesNeedWrite":"当前授权是只读的。请点击下方「授权 ai2e」，在授权页把「操作权限」从「只读」改为「读写」后确认。","routesEmpty":"没有可用于创建 API Key 的分组。","routesSubscription":"订阅","routesConfigured":"已添加","routesAdd":"为所选分组创建 Key 并添加线路","routesAdding":"正在创建 API Key 并写入模型线路…","routesAdded":"已添加，{n} 个模型","routesExists":"线路已存在，已跳过","routesDone":"可在输入框的模型选择器中使用新线路，也可在「设置 → 模型」中调整。线路跟随 ai2e 网站上的 Key：Key 被删除时线路一并移除。","platform.anthropic":"Claude","platform.openai":"Codex / GPT","platform.deepseek":"DeepSeek","error.WRITE_PERMISSION_REQUIRED":"当前 ai2e 授权是只读的。请重新授权，并在授权页把「操作权限」改为「读写」。","error.SETTINGS_UNAVAILABLE":"当前配置不支持写入模型设置。","error.LLM_UNAVAILABLE":"未加载 pi-ai 模型适配器，无法添加线路。","error.GROUP_UNAVAILABLE":"该分组当前不可用。","error.MODELS_UNAVAILABLE":"无法读取该分组的模型列表，已撤销刚创建的 Key。","error.NO_MODELS":"该分组没有可用模型，已撤销刚创建的 Key。","error.SETTINGS_CONFLICT":"模型设置刚被其他地方修改，请重试。","error.ROUTE_FAILED":"写入模型线路失败，已撤销刚创建的 Key。","error.ALREADY_IN_FLIGHT":"正在添加模型线路，请稍候。","error.ROUTES_CLEANUP_FAILED":"模型线路清理未能完成。退出登录会保留 API Key 和模型线路；不需要的线路请在「设置 → 模型」管理。","routeMark":"「AI2E ·」开头的线路由 ai2e-auth 插件添加，名字是 AI2E 密钥的名字，跟随密钥：创建时加入，停用时移除，删除时一并删除。","error.KEYS_CLEANUP_FAILED":"API Key 清理未能完成。退出登录会保留 API Key 和模型线路，不会重试删除密钥；不需要的密钥请到 ai2e 管理。","cfg.summary":"连接地址：ai2e、Casdoor 签发方与客户端 ID","cfg.baseUrl":"ai2e 地址","cfg.baseUrlHint":"只接受 HTTPS 源站（本机联调可用 http://localhost）。","cfg.issuer":"Casdoor 签发方（issuer）","cfg.issuerHint":"必须与 Casdoor OIDC discovery 中的 issuer 完全一致。","cfg.clientId":"Casdoor 客户端 ID","cfg.clientIdHint":"Casdoor 为 DSH 创建的公开客户端，不需要 client secret。","cfg.openBrowser":"登录时自动打开登录页","cfg.save":"保存","cfg.saving":"保存中…","cfg.saved":"已保存，请重新登录。","cfg.unchanged":"未更改","cfg.check":"设置已发送，请重新打开确认。","cfg.unavailable":"读取设置失败，请确认组件已启用。","cfg.readonly":"当前配置不支持在这里保存（没有可写的 profile）。","cfg.note":"默认值即正式环境（ai2e.ai4a.dev、account.ai4a.dev）。保存会写入 DSH profile 并重新加载本组件。","error.INVALID_CLIENT_ID":"客户端 ID 只能包含字母、数字和 . _ ~ -，长度 4–200。","cfg.failed":"保存失败，请重试。","error.INSUFFICIENT_BALANCE":"余额不足：按量计费分组需要先充值才能开通，已撤销刚创建的 Key。","error.SUBSCRIPTION_REQUIRED":"没有该分组的有效订阅，订阅后才能开通，已撤销刚创建的 Key。","error.USAGE_LIMIT_EXCEEDED":"该订阅当前周期额度已用完，额度重置后再开通，已撤销刚创建的 Key。","cfg.undo":"撤销","signOutConfirm":"在本机退出登录","signOutCancel":"保持登录","signOutConsequences":"移除本机保存的 AI4A 与 ai2e 登录授权，并尝试服务端撤销。若无法确认撤销，远端访问权限可能仍然有效。","signOutRetained":"保留 API Key 和模型线路，它们可能继续可用。不会退出浏览器中的网站会话，也不会清理 Linear 或连接器的独立凭据。","signOutWebsite":"在账号网站撤销访问权限是独立操作。如需停止 API Key 访问，请到 ai2e 删除密钥；仅移除模型线路不会撤销其密钥。"};
    const css = `
.dsh-account{position:relative;min-width:0;width:100%;font:inherit;color:var(--dsw-alias-brand-text)}
.dsh-account button,.dsh-account a{font:inherit;color:inherit;box-sizing:border-box}
.dsh-account button{cursor:pointer;border:0;background:transparent}
.dsh-account button:disabled{cursor:wait;opacity:.55}
.dsh-account button:focus-visible,.dsh-account a:focus-visible{outline:2px solid var(--dsw-alias-brand-primary-new-colorprimary-new-color);outline-offset:2px}
.dsh-account-trigger{width:100%;display:flex;align-items:center;gap:10px;border-radius:12px;padding:10px;text-align:start;min-height:44px}
.dsh-account-trigger:hover,.dsh-account-action:hover{background:var(--dsw-alias-bg-module-platform)}
.dsh-account-avatar{display:grid;place-items:center;width:30px;height:30px;flex-shrink:0;border-radius:50%;background:var(--dsw-alias-bg-module-platform);border:1px solid var(--dsw-alias-border-l2);font-weight:600}
.dsh-account-summary{min-width:0;flex:1;display:grid;gap:2px}
.dsh-account-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:600}
.dsh-account-caption{font-size:12px;opacity:.7;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-account-panel{position:fixed;box-sizing:border-box;width:304px;max-width:calc(100vw - 16px);max-height:calc(100dvh - 24px);overflow:auto;z-index:1000;padding:10px;border-radius:16px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l3);box-shadow:0 12px 40px var(--dsw-alias-bg-mask-1)}
.dsh-account-panel-header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 6px 10px}
.dsh-account-panel-header strong{font-size:14px}
.dsh-account-close{border-radius:8px;width:32px;height:32px;font-size:20px!important}
.dsh-account-details{margin:0 4px 8px;padding:12px;background:var(--dsw-alias-bg-module-platform);border-radius:10px;overflow-wrap:anywhere}
.dsh-account-details dl{margin:10px 0 0;display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 14px;font-size:12px}
.dsh-account-details dt{opacity:.7}.dsh-account-details dd{margin:0;text-align:end}
.dsh-account-refreshing{opacity:.6;font-size:11px}
.dsh-account-action{display:flex;width:100%;align-items:center;gap:10px;text-decoration:none;border-radius:9px;padding:10px 12px;min-height:40px;text-align:start;font-size:13px!important}
.dsh-account-note{font-size:12px;line-height:1.5;margin:8px 10px;opacity:.8;overflow-wrap:anywhere}
.dsh-account-error{padding:10px;border:1px solid var(--dsw-alias-border-l3);border-radius:9px;font-size:12px;line-height:1.5}
.dsh-account-diagnostic{display:block;box-sizing:border-box;width:100%;margin-top:8px;border:0;padding:4px 0;background:transparent;color:inherit;font:11px monospace;user-select:all}
.dsh-account-diagnostic:focus-visible{outline:2px solid var(--dsw-alias-brand-primary-new-colorprimary-new-color);outline-offset:2px}
.dsh-account-separator{border:0;border-top:1px solid var(--dsw-alias-border-l2);margin:6px 2px}
.dsh-account-routes{margin:4px;padding:8px;border-radius:10px;background:var(--dsw-alias-bg-module-platform);display:grid;gap:4px}
.dsh-account-group{display:flex;align-items:center;gap:8px;padding:6px 4px;border-radius:8px;font-size:12px;cursor:pointer}
.dsh-account-group input{margin:0;flex-shrink:0}
.dsh-account-group span{min-width:0;overflow-wrap:anywhere}
.dsh-account-group small{display:block;opacity:.65;font-size:11px}
.dsh-account-group[aria-disabled=true]{cursor:default;opacity:.6}
.dsh-account-route-mark{display:flex;align-items:center;gap:8px;margin:6px 0 0;font-size:12px;line-height:1.5;opacity:.75;color:var(--dsw-alias-brand-text)}
.dsh-account-route-tag{flex-shrink:0;padding:1px 6px;border-radius:6px;border:1px solid var(--dsw-alias-border-l3);font-size:11px;font-weight:600}
.dsh-account-result{font-size:12px;line-height:1.5;margin:2px 4px;overflow-wrap:anywhere}
@media(prefers-reduced-motion:no-preference){.dsh-account-trigger,.dsh-account-action{transition:background .12s}}
`;
    // The config page is the shared wb-settings frame; only local tweaks live under the plugin's own root class.
    const CFG_CSS = '.dsh-account-cfg{width:100%;max-width:680px;min-width:0;container-type:inline-size}.dsh-account-cfg-heading{display:inline-flex;align-items:center;gap:6px;font-weight:600}.dsh-account-cfg .wb-settings-foot-msg{white-space:normal;line-height:18px;max-height:36px}';
    // Project only public fields, even if a future Host accidentally adds secrets.
    function publicState(value) {
      value = value && typeof value === 'object' ? value : {};
      const p = value.connected === true && value.profile;
      const text = v => typeof v === 'string' ? v.slice(0, 320) : undefined;
      const e = value.error;
      const error = e ? (typeof e.code === 'string' && e.code.length >= 1 && e.code.length <= 40 && !/[^A-Z0-9_]/.test(e.code) ? e.code : 'ACCOUNT_ERROR') : undefined;
      const errorStage = error && ['discovery', 'callback', 'registration', 'exchange', 'commit', 'profile'].includes(e.stage) ? e.stage : undefined;
      const errorHttpStatus = error && Number.isInteger(e.httpStatus) && e.httpStatus >= 100 && e.httpStatus <= 599 ? e.httpStatus : undefined;
      const phases = ['identity', 'ai2e'];
      const errorPhase = error && phases.includes(e.phase) ? e.phase : undefined;
      let authorizationUrl;
      try {
        const u = new URL(value.authorizationUrl);
        // Plain HTTP is accepted only for local development servers.
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
        if ((u.protocol === 'https:' || (u.protocol === 'http:' && local)) && !u.username && !u.password) authorizationUrl = u.href;
      } catch (_) { /* no valid authorization link */ }
      return { connected: value.connected === true, inFlight: value.inFlight === true, authorizationUrl, openInApp: value.openInApp === true && authorizationUrl !== undefined,
        identity: p ? text(p.sub) : undefined,
        phase: phases.includes(value.phase) ? value.phase : undefined,
        ai2eConnected: value.connected === true && value.ai2e?.connected === true,
        profileUpdatedAt: Number.isFinite(value.ai2e?.profileUpdatedAt) ? value.ai2e.profileUpdatedAt : undefined,
        error, errorStage, errorHttpStatus, errorPhase, profile: p ? { nickname: text(p.nickname) || text(p.username), email: text(p.email), balance: typeof p.balance === 'number' && Number.isFinite(p.balance) ? String(p.balance) : text(p.balance) } : undefined };
    }
    const ERROR_CODE = /^[A-Z0-9_]{1,40}$/;
    const code = v => typeof v === 'string' && ERROR_CODE.test(v) ? v : 'ACCOUNT_ERROR';
    const PROTOCOLS = ['anthropic-messages', 'openai-responses', 'openai-completions', 'google-generative-ai'];
    // Model-route replies: project only display fields; keys never reach the Client. A group is listed when a
    // route can speak one of the protocols it accepts.
    function publicGroups(value) {
      value = value && typeof value === 'object' ? value : {};
      if (value.error) return { error: code(value.error.code) };
      const groups = (Array.isArray(value.groups) ? value.groups : []).filter(g => g && Number.isSafeInteger(g.id) && g.id > 0 && typeof g.platform === 'string' && Array.isArray(g.protocols) && g.protocols.some(p => PROTOCOLS.includes(p))).slice(0, 200)
        .map(g => ({ id: g.id, name: typeof g.name === 'string' ? g.name.slice(0, 100) : '#' + g.id, platform: g.platform.slice(0, 40), subscription: g.subscription === true, configured: g.configured === true }));
      return { writable: value.writable === true, groups };
    }
    function publicResults(value) {
      value = value && typeof value === 'object' ? value : {};
      if (value.error) return { error: code(value.error.code) };
      return { results: (Array.isArray(value.results) ? value.results : []).slice(0, 10).map(r => ({
        groupId: Number.isSafeInteger(r?.groupId) ? r.groupId : 0, name: typeof r?.name === 'string' ? r.name.slice(0, 100) : '',
        status: ['added', 'exists', 'failed'].includes(r?.status) ? r.status : 'failed',
        models: Number.isSafeInteger(r?.models) ? r.models : undefined, code: r?.status === 'failed' ? code(r.code) : undefined })) };
    }
const Balance = (function () {
    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;
    const NS = 'ai2e-balance';
    const ROUTE = 'api/ai2e.balance';
    const DEFAULT_REFRESH_MS = 60_000;
    const MIN_REFRESH_MS = 10_000;
    /** Delay after a turn ends, so ai2e has recorded the turn's cost. */
    const TURN_END_DELAY_MS = 3_000;
    const TICK_MS = 30_000;
    const PANEL_GAP = 8;
    const PANEL_MARGIN = 12;

    const zh = {
      'trigger.daily': '今日',
      'trigger.weekly': '本周',
      'trigger.monthly': '本月',
      'trigger.api': 'API',
      'trigger.unlimited': '订阅无限制',
      'trigger.loading': '余额加载中…',
      'trigger.error': '余额获取失败',
      'trigger.noKey': '未找到 API Key',
      'title.fallback': 'AI2E 余额',
      'title.daysLeft': '剩余 {days} 天',
      'title.expired': '已过期',
      'title.daysLeftAt': '剩余 {days} 天（{date}）',
      'title.expiredAt': '已过期（{date}）',
      'action.renew': '续费',
      'action.recharge': '充值',
      'status.expired': '已过期',
      'status.exhausted': '额度用尽',
      'status.disabled': '不可用',
      'status.noBalance': '余额不足，调用会被拒绝',
      'section.subscription': '订阅',
      'section.api': 'API 限额',
      'section.wallet': '钱包',
      'section.info': '信息',
      'period.daily': '每日',
      'period.weekly': '每周',
      'period.monthly': '每月',
      'period.quota': '总额度',
      'row.remaining': '剩余 {value}',
      'row.resetIn': '{time} 后重置',
      'row.resetApprox': '约 {time} 后重置',
      'row.noReset': '不重置',
      'sub.noDetail': '剩余 {value}，未获取到周期明细',
      'sub.unlimited': '未设置日 / 周 / 月限额',
      'api.unlimited': '未设置限额',
      'wallet.balance': '余额',
      'wallet.unavailable': '暂时无法查询',
      'wallet.login': 'AI2E 未授权，请在账号菜单授权后查询',
      'wallet.error': '读取失败，刷新后重试',
      'wallet.noAccount': '账号组件未连接此站点',
      'wallet.accountUnavailable': '账号服务未就绪，请重新加载账户组件',
      'wallet.siteMismatch': '账号连接站点与当前模型线路不同',
      'info.multiplier': '倍率',
      'info.route': '线路',
      'info.expires': '订阅到期',
      'info.keyExpires': 'Key 到期',
      'info.status': '状态',
      'info.updated': '更新于',
      'action.refresh': '刷新',
      'error.detail': '错误：{message}',
      'unlimited': '无限制',
      'unknown': '—',
      'dur.d': '{n}d',
      'dur.h': '{n}h',
      'dur.m': '{n}m',
    };
    const en = {
      'trigger.daily': 'Today',
      'trigger.weekly': 'This week',
      'trigger.monthly': 'This month',
      'trigger.api': 'API',
      'trigger.unlimited': 'Unlimited plan',
      'trigger.loading': 'Loading balance…',
      'trigger.error': 'Balance unavailable',
      'trigger.noKey': 'API key not found',
      'title.fallback': 'AI2E balance',
      'title.daysLeft': '{days} days left',
      'title.expired': 'Expired',
      'title.daysLeftAt': '{days} days left ({date})',
      'title.expiredAt': 'Expired ({date})',
      'action.renew': 'Renew',
      'action.recharge': 'Top up',
      'status.expired': 'Expired',
      'status.exhausted': 'Exhausted',
      'status.disabled': 'Unavailable',
      'status.noBalance': 'No balance left; calls are refused',
      'section.subscription': 'Subscription',
      'section.api': 'API limits',
      'section.wallet': 'Wallet',
      'section.info': 'Details',
      'period.daily': 'Daily',
      'period.weekly': 'Weekly',
      'period.monthly': 'Monthly',
      'period.quota': 'Total quota',
      'row.remaining': '{value} left',
      'row.resetIn': 'resets in {time}',
      'row.resetApprox': 'resets in ~{time}',
      'row.noReset': 'no reset',
      'sub.noDetail': '{value} left; period details unavailable',
      'sub.unlimited': 'No daily, weekly, or monthly limit',
      'api.unlimited': 'No key limit',
      'wallet.balance': 'Balance',
      'wallet.unavailable': 'Not available right now',
      'wallet.login': 'AI2E is not authorized; authorize it from the account menu',
      'wallet.error': 'Could not read it; refresh to retry',
      'wallet.noAccount': 'The account component does not serve this site',
      'wallet.accountUnavailable': 'Account service is not ready. Reload the account component.',
      'wallet.siteMismatch': 'The account and model route use different sites.',
      'info.multiplier': 'Rate',
      'info.route': 'Route',
      'info.expires': 'Plan expires',
      'info.keyExpires': 'Key expires',
      'info.status': 'Status',
      'info.updated': 'Updated',
      'action.refresh': 'Refresh',
      'error.detail': 'Error: {message}',
      'unlimited': 'Unlimited',
      'unknown': '—',
      'dur.d': '{n}d',
      'dur.h': '{n}h',
      'dur.m': '{n}m',
    };

    // Trigger and panel copy the host's composer stat pill / stat dialog styling.
    const CSS = `
.s2ab-anchor{display:flex;flex:0 1 auto;min-width:0;max-width:100%;font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px))}
.s2ab-pill{box-sizing:border-box;display:flex;flex:0 1 auto;align-items:center;gap:6px;min-width:0;max-width:100%;padding:1px 8px;border:none;border-radius:var(--dsw-radius-sm);background:0 0;color:var(--dsw-alias-label-tertiary);font:inherit;line-height:inherit;font-variant-numeric:tabular-nums;white-space:nowrap;cursor:pointer}
.s2ab-pill[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
@media (hover:hover){.s2ab-pill:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}}
.s2ab-pill:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}
.s2ab-pill svg{flex:none;width:14px;height:14px}
.s2ab-t-fix{flex:none}
.s2ab-t-clip{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
.s2ab-pill .s2ab-bar{flex:0 4 auto;width:48px;min-width:16px}
.s2ab-tip{position:fixed;z-index:1100;box-sizing:border-box;width:max-content;max-width:min(50vw,calc(100vw - 24px));padding:3px 7px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-tooltip-bg);color:var(--dsw-static-neutral-bluish-00);font-size:13px;line-height:20px;white-space:pre-line;overflow-wrap:break-word;pointer-events:none;transform:translate(-50%,-100%);animation:s2ab-tip-in .15s var(--ds-ease-in-out,ease-in-out)}
@keyframes s2ab-tip-in{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion:reduce){.s2ab-tip{animation:none}}
.s2ab-pill-err{color:var(--dsw-alias-state-error-primary)}
.s2ab-bar{position:relative;display:block;flex:none;height:3px;border-radius:999px;background:var(--dsw-alias-border-l2);overflow:hidden}
.s2ab-bar>i{position:absolute;inset:0 auto 0 0;border-radius:inherit;background:var(--dsw-alias-label-tertiary)}
.s2ab-bar.is-warn>i{background:var(--dsw-alias-state-warn-primary)}
.s2ab-bar.is-full>i{background:var(--dsw-alias-state-error-primary)}
.s2ab-panel{z-index:1100;box-sizing:border-box;position:fixed;width:340px;max-width:min(440px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:hidden auto;padding:16px;border:0;border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-menu);backdrop-filter:var(--dsw-menu-backdrop-filter);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;cursor:default;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}
.s2ab-title{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:8px;color:var(--dsw-alias-label-primary);font-weight:500}
.s2ab-title-l{display:inline-flex;align-items:center;gap:6px;min-width:0}
.s2ab-title-l>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.s2ab-title-text{display:flex;flex-direction:column;min-width:0}
.s2ab-title-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.s2ab-title-sub{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:14px;font-weight:400;font-variant-numeric:tabular-nums}
.s2ab-title-l svg{flex:none;width:14px;height:14px}
.s2ab-title-r{display:inline-flex;align-items:center;gap:6px;flex:none;font-variant-numeric:tabular-nums}
.s2ab-rule{border-top:.5px solid var(--dsw-alias-border-l2);margin:10px 0}
.s2ab-title+.s2ab-rule{margin-top:0}
.s2ab-sec-t{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:6px;color:var(--dsw-alias-label-primary);font-weight:500}
.s2ab-sec-x{min-width:0;color:var(--dsw-alias-label-secondary);font-weight:400;font-variant-numeric:tabular-nums;text-align:right}
.s2ab-cta{display:inline-flex;align-items:center;height:22px;padding:0 10px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-label-primary));color:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-bg-base));font-size:12px;font-weight:500;line-height:22px;text-decoration:none;white-space:nowrap}
@media (hover:hover){.s2ab-cta:hover{opacity:.88}}
.s2ab-cta:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}
.s2ab-dl{display:grid;grid-template-columns:minmax(64px,auto) minmax(0,1fr);gap:6px 16px;margin:0;color:var(--dsw-alias-label-tertiary)}
.s2ab-dl dt,.s2ab-dl dd{min-width:0;margin:0}
.s2ab-dl dd{color:var(--dsw-alias-label-secondary);text-align:right;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.s2ab-dl .s2ab-full{grid-column:1/-1}
.s2ab-dl .s2ab-bar{margin-top:-2px}
.s2ab-sub{display:flex;justify-content:space-between;gap:8px;margin-top:-3px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}
.s2ab-sub+dt{margin-top:4px}.s2ab-sub+dt+dd{margin-top:4px}
.s2ab-note{color:var(--dsw-alias-label-tertiary)}
.s2ab-hint{margin-top:6px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
.s2ab-warn-t{color:var(--dsw-alias-state-warn-primary)}
.s2ab-err-t{color:var(--dsw-alias-state-error-primary)}
.s2ab-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:none;border-radius:var(--dsw-radius-sm);background:0 0;color:var(--dsw-alias-label-tertiary);cursor:pointer}
@media (hover:hover){.s2ab-iconbtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}}
.s2ab-iconbtn:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}
.s2ab-iconbtn svg{width:13px;height:13px}
.s2ab-link{padding:0;border:none;background:none;font:inherit;color:var(--dsw-alias-label-secondary);text-decoration:underline;text-decoration-color:var(--dsw-alias-border-l2);text-underline-offset:2px;cursor:pointer}
.s2ab-link:hover{color:var(--dsw-alias-label-primary);text-decoration-color:currentColor}
.s2ab-spin{animation:s2ab-spin 1s linear infinite}
@keyframes s2ab-spin{to{transform:rotate(360deg)}}
`;

    // ---------- formatting ----------
    function money(value, unit) {
      if (value === undefined || value === null) return undefined;
      const usd = unit === 'USD' || unit === undefined;
      return (usd ? '$' : '') + value.toFixed(2) + (usd ? '' : ' ' + unit);
    }
    function moneyShort(value, unit) {
      if (value === undefined || value === null) return undefined;
      if (Number.isInteger(value)) {
        const usd = unit === 'USD' || unit === undefined;
        return (usd ? '$' : '') + value + (usd ? '' : ' ' + unit);
      }
      return money(value, unit);
    }
    function formatDate(value) {
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) return String(value);
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    }
    function formatClock(value) {
      const d = new Date(value);
      const p = (n) => String(n).padStart(2, '0');
      return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }
    function duration(ms, t) {
      const total = Math.max(0, Math.round(ms / 60_000));
      const d = Math.floor(total / 1440);
      const hr = Math.floor((total % 1440) / 60);
      const m = total % 60;
      if (d) return `${t('dur.d', { n: d })} ${t('dur.h', { n: hr })}`;
      if (hr) return `${t('dur.h', { n: hr })} ${t('dur.m', { n: m })}`;
      return t('dur.m', { n: m });
    }
    function ratioOf(used, limit) {
      return limit > 0 ? used / limit : 0;
    }

    // ---------- icons ----------
    function WalletIcon({ size = 16 } = {}) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('rect', { x: 1.75, y: 3.25, width: 12.5, height: 9.5, rx: 2, stroke: 'currentColor', strokeWidth: 1.3 }),
        h('path', { d: 'M10.5 8h3.75v2.5H10.5a1.25 1.25 0 0 1 0-2.5Z', stroke: 'currentColor', strokeWidth: 1.3 }));
    }
    function RefreshIcon(props) {
      return h('svg', { className: props.spin ? 's2ab-spin' : undefined, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v2.75h-2.75', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }));
    }
    function Bar(props) {
      const r = ratioOf(props.used, props.limit);
      const tone = r >= 1 ? ' is-full' : r >= 0.8 ? ' is-warn' : '';
      return h('span', { className: 's2ab-bar' + tone + (props.className ? ' ' + props.className : ''), style: props.width ? { width: props.width } : undefined, 'aria-hidden': true },
        h('i', { style: { width: `${Math.min(100, Math.max(0, r * 100))}%` } }));
    }

    /** What the single bar under the composer shows. */
    function primaryOf(data) {
      if (data.api?.limited) {
        if (data.api.quota) return { kind: 'bar', label: 'trigger.api', ...data.api.quota };
        const tight = [...(data.api.windows ?? [])].sort((a, b) => ratioOf(b.used, b.limit) - ratioOf(a.used, a.limit))[0];
        if (tight) return { kind: 'bar', rawLabel: `API ${tight.key}`, ...tight };
      }
      if (data.subscription) {
        const periods = data.subscription.periods ?? [];
        const p = periods.find((x) => x.key === 'daily') ?? periods[0];
        if (p) return { kind: 'bar', label: `trigger.${p.key}`, ...p };
        if (data.subscription.hasDetail) return { kind: 'unlimited' };
      }
      if (data.wallet && data.wallet.balance !== undefined) return { kind: 'wallet', balance: data.wallet.balance };
      return { kind: 'none' };
    }

    /** Three dl items: label/value, bar, remaining + reset. */
    function usageItems(key, p, label, unit, now, t) {
      const left = p.remaining ?? Math.max(0, p.limit - p.used);
      const resetMs = p.resetAt ? Date.parse(p.resetAt) - now : NaN;
      let reset;
      if (p.noReset) reset = t('row.noReset');
      else if (Number.isFinite(resetMs) && resetMs > 0) reset = t(p.estimated ? 'row.resetApprox' : 'row.resetIn', { time: duration(resetMs, t) });
      const r = ratioOf(p.used, p.limit);
      return [
        h('dt', { key: `${key}-l` }, label),
        h('dd', { key: `${key}-v` }, `${money(p.used, unit)} / ${money(p.limit, unit)}`),
        h(Bar, { key: `${key}-b`, used: p.used, limit: p.limit, className: 's2ab-full' }),
        h('div', { key: `${key}-s`, className: 's2ab-full s2ab-sub' },
          h('span', { className: r >= 1 ? 's2ab-err-t' : r >= 0.8 ? 's2ab-warn-t' : undefined }, t('row.remaining', { value: money(left, unit) })),
          reset ? h('span', { title: p.resetAt ? formatDate(p.resetAt) : undefined }, reset) : null),
      ];
    }

    function WalletSection(props) {
      const { t, data } = props;
      const wallet = data.wallet ?? {};
      const items = [
        h('dt', { key: 'l' }, t('wallet.balance')),
        h('dd', { key: 'v' }, wallet.balance !== undefined ? money(wallet.balance, data.unit) : t({ login: 'wallet.login', error: 'wallet.error', 'no-account': 'wallet.noAccount', 'account-unavailable': 'wallet.accountUnavailable', 'site-mismatch': 'wallet.siteMismatch' }[wallet.reason] ?? 'wallet.unavailable')),
      ];
      const topUp = data.subscription && data.links?.recharge
        ? h('a', { className: 's2ab-link', href: data.links.recharge, target: '_blank', rel: 'noopener noreferrer', onClick: (e) => props.openLink(e, data.links.recharge) }, t('action.recharge'))
        : null;
      return [
        h('div', { key: 'r', className: 's2ab-rule', 'aria-hidden': true }),
        h('div', { key: 't', className: 's2ab-sec-t' }, h('span', null, t('section.wallet')),
          topUp ? h('span', { style: { fontWeight: 400, display: 'inline-flex', gap: 12 } }, topUp) : null),
        h('dl', { key: 'd', className: 's2ab-dl' }, items),
      ];
    }

    function Details(props) {
      const { t, state, now, refresh, busy } = props;
      const refreshBtn = h('button', {
        type: 'button', className: 's2ab-iconbtn', title: t('action.refresh'), 'aria-label': t('action.refresh'), onClick: refresh,
      }, h(RefreshIcon, { spin: busy }));

      if (state.status !== 'ready') {
        const text = state.status === 'loading' ? t('trigger.loading') : state.status === 'no-key' ? t('trigger.noKey') : t('trigger.error');
        return [
          h('div', { key: 'h', className: 's2ab-title' },
            h('span', { className: 's2ab-title-l' }, h('span', null, t('title.fallback'))),
            h('span', { className: 's2ab-title-r' }, refreshBtn)),
          h('div', { key: 'r', className: 's2ab-rule', 'aria-hidden': true }),
          h('div', { key: 'm', className: state.status === 'loading' ? 's2ab-note' : 's2ab-err-t' }, text),
          // Without a usable key the account page is where an Agent (key + route) is opened or a plan bought.
          props.openAccount ? h('div', { key: 'acct', className: 's2ab-rule', 'aria-hidden': true }) : null,
          props.openAccount ? h('button', { key: 'acct-b', type: 'button', className: state.status === 'no-key' ? 's2ab-cta' : 's2ab-link', style: { border: 0, cursor: 'pointer' }, onClick: props.openAccount }, t('account.open')) : null,
        ];
      }

      const data = state.data;
      const unit = data.unit;
      const sub = data.subscription;
      const api = data.api ?? { limited: false };

      let expiry = null;
      if (sub?.expiresAt) {
        const ms = Date.parse(sub.expiresAt) - now;
        const date = formatDate(sub.expiresAt);
        expiry = ms > 0 ? t('title.daysLeftAt', { days: Math.ceil(ms / 86_400_000), date }) : t('title.expiredAt', { date });
      }

      // Subscription plans renew; wallet and API-key users top up.
      const links = data.links ?? {};
      const cta = sub ? { href: links.renew, label: t('action.renew') } : { href: links.recharge, label: t('action.recharge') };
      const ctaLink = cta.href
        ? h('a', { className: 's2ab-cta', href: cta.href, target: '_blank', rel: 'noopener noreferrer', title: cta.href, onClick: (e) => props.openLink(e, cta.href) }, cta.label)
        : null;

      const out = [
        h('div', { key: 'h', className: 's2ab-title' },
          h('span', { className: 's2ab-title-l' }, h('span', { className: 's2ab-title-text' },
            h('span', { className: 's2ab-title-name', title: data.planName }, data.planName || t('title.fallback')),
            h('span', { className: 's2ab-title-sub' }, t('info.updated') + ' ' + formatClock(data.fetchedAt)))),
          h('span', { className: 's2ab-title-r' }, ctaLink, refreshBtn)),
        h('div', { key: 'r0', className: 's2ab-rule', 'aria-hidden': true }),
      ];

      if (sub) {
        let items;
        if (!sub.hasDetail) {
          const v = sub.remaining === -1 ? t('unlimited') : (money(sub.remaining, unit) ?? t('unknown'));
          items = [h('div', { key: 'n', className: 's2ab-full s2ab-note' }, t('sub.noDetail', { value: v }))];
        } else if (sub.periods.length === 0) {
          items = [h('div', { key: 'u', className: 's2ab-full s2ab-note' }, t('sub.unlimited'))];
        } else {
          items = sub.periods.flatMap((p) => usageItems(p.key, p, t(`period.${p.key}`), unit, now, t));
        }
        out.push(
          h('div', { key: 'st', className: 's2ab-sec-t' },
            h('span', null, t('section.subscription')),
            expiry ? h('span', { className: 's2ab-sec-x' }, expiry) : null),
          h('dl', { key: 'sd', className: 's2ab-dl' }, items),
          h('div', { key: 'r1', className: 's2ab-rule', 'aria-hidden': true }),
        );
      }

      // The key's own limits only when it has some; an unlimited key shows nothing here.
      if (api.limited) {
        const apiItems = [];
        if (api.quota) apiItems.push(...usageItems('q', { ...api.quota, noReset: true }, t('period.quota'), unit, now, t));
        for (const w of api.windows ?? []) apiItems.push(...usageItems(`w-${w.key}`, w, w.key, unit, now, t));
        out.push(
          h('div', { key: 'at', className: 's2ab-sec-t' }, t('section.api')),
          h('dl', { key: 'ad', className: 's2ab-dl' }, apiItems),
        );
      }

      out.push(h(React.Fragment, { key: 'w' }, h(WalletSection, { t, data, openLink: props.openLink })));

      const status = data.status ?? (data.isValid === false ? 'disabled' : 'active');
      let statusKey = { expired: 'expired', quota_exhausted: 'exhausted' }[status] ?? (status === 'active' ? null : 'disabled');
      // Wallet-billed key with nothing left: ai2e refuses calls until a top-up (the CTA above is 充值).
      if (!statusKey && !sub && !api.limited && data.wallet?.balance !== undefined && data.wallet.balance <= 0) statusKey = 'noBalance';
      const info = [];
      if (statusKey) info.push(h('dt', { key: 'sl' }, t('info.status')), h('dd', { key: 'sv', className: 's2ab-err-t' }, t(`status.${statusKey}`)));
      if (api.expiresAt) info.push(h('dt', { key: 'kl' }, t('info.keyExpires')), h('dd', { key: 'kv' }, formatDate(api.expiresAt)));
      if (info.length) {
        out.push(
          h('div', { key: 'r2', className: 's2ab-rule', 'aria-hidden': true }),
          h('dl', { key: 'id', className: 's2ab-dl' }, info),
        );
      }
      if (props.openAccount) {
        out.push(
          h('div', { key: 'r3', className: 's2ab-rule', 'aria-hidden': true }),
          h('div', { key: 'acct-footer', className: 's2ab-account-footer', style: { display: 'flex', justifyContent: 'flex-end', width: '100%' } }, h('button', { key: 'acct', type: 'button', className: 's2ab-link', onClick: props.openAccount }, t('account.open'))),
        );
      }
      return out;
    }

    /** The trigger's reading, shared by its markup and its clipped-text tooltip. */
    function triggerReading(state, t) {
      if (state.status === 'loading') return { kind: 'text', text: t('trigger.loading') };
      if (state.status !== 'ready') return { kind: 'text', error: true, text: state.status === 'no-key' ? t('trigger.noKey') : t('trigger.error') };
      const data = state.data;
      const p = primaryOf(data);
      if (p.kind === 'wallet') return { kind: 'icon', error: p.balance <= 0, text: money(p.balance, data.unit) };
      if (p.kind === 'unlimited') return { kind: 'icon', text: t('trigger.unlimited') };
      if (p.kind === 'none') return { kind: 'icon', text: t('unknown') };
      const label = p.rawLabel ?? t(p.label);
      const value = `${money(p.used, data.unit)} / ${moneyShort(p.limit, data.unit)}`;
      return { kind: 'bar', label, value, used: p.used, limit: p.limit, text: `${label} ${value}` };
    }

    function TriggerContent(props) {
      const { t, state } = props;
      const r = triggerReading(state, t);
      if (r.kind === 'text') return [h('span', { key: 't', className: 's2ab-t-clip' + (r.error ? ' s2ab-pill-err' : '') }, r.text)];
      if (r.kind === 'icon') return [h(WalletIcon, { key: 'i' }), h('span', { key: 'v', className: 's2ab-t-clip' + (r.error ? ' s2ab-pill-err' : '') }, r.text)];
      return [
        h('span', { key: 'l', className: 's2ab-t-fix' }, r.label),
        h(Bar, { key: 'b', used: r.used, limit: r.limit }),
        h('span', { key: 'v', className: 's2ab-t-clip' }, r.value),
      ];
    }

    // Plugin-local page cache (ui-kit/local-cache.js, A4A-2252): the pill opens with the last plans/balance read, also after a page
    // refresh; the fetch in Balance is the only writer, a failed fetch keeps showing the last value, and no-key/hidden clear it. The
    // route result carries no token or key (see lib/account-route.js), and it is stored per provider.
    const LocalCache = (function () {
const PREFIX = 'wb-cache';

function createLocalCache(options = {}) {
  const namespace = String(options.namespace || 'default');
  const version = Number.isInteger(options.version) ? options.version : 1;
  const maxBytes = Number.isFinite(options.maxBytes) ? options.maxBytes : 400000;
  const ttlMs = Number.isFinite(options.ttlMs) ? options.ttlMs : 60000;
  const expireMs = Number.isFinite(options.expireMs) ? options.expireMs : 7 * 24 * 3600 * 1000;
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const sanitize = typeof options.sanitize === 'function' ? options.sanitize : null;
  const memory = new Map();
  const listeners = new Map();
  const base = PREFIX + ':' + namespace + ':v' + version + ':';
  let watching = false;

  const storage = () => {
    if (options.storage !== undefined) return options.storage;
    try { return globalThis.localStorage || null; } catch (_error) { return null; }
  };
  const notify = (key) => {
    const set = listeners.get(key);
    if (!set) return;
    for (const fn of [...set]) { try { fn(); } catch (_error) { /* a subscriber must not break the writer */ } }
  };
  const load = (key) => {
    if (memory.has(key)) return memory.get(key);
    const store = storage();
    if (!store) return null;
    try {
      const raw = store.getItem(base + key);
      if (!raw) return null;
      const entry = JSON.parse(raw);
      if (!entry || entry.v !== version || !Number.isFinite(entry.at) || !('value' in entry)) { store.removeItem(base + key); return null; }
      entry.sig = JSON.stringify(entry.value);
      memory.set(key, entry);
      return entry;
    } catch (_error) { return null; }
  };
  const watch = () => {
    if (watching || typeof globalThis.addEventListener !== 'function') return;
    watching = true;
    // Another tab wrote this key: drop the memory copy so the next read sees it, and tell our subscribers.
    globalThis.addEventListener('storage', (event) => {
      if (!event || typeof event.key !== 'string' || !event.key.startsWith(base)) return;
      const key = event.key.slice(base.length);
      memory.delete(key);
      notify(key);
    });
  };

  function remove(key) {
    memory.delete(key);
    const store = storage();
    if (store) { try { store.removeItem(base + key); } catch (_error) { /* ignore */ } }
    notify(key);
  }
  function read(key) {
    const entry = load(key);
    if (!entry) return null;
    const age = now() - entry.at;
    if (age > expireMs) { remove(key); return null; }
    return { value: entry.value, at: entry.at, stale: age > ttlMs };
  }
  function write(key, value) {
    let kept;
    let sig;
    try { kept = sanitize ? sanitize(key, value) : value; sig = JSON.stringify(kept); } catch (_error) { return { ok: false, persisted: false, reason: 'unserializable' }; }
    if (sig === undefined) return { ok: false, persisted: false, reason: 'unserializable' };
    const previous = memory.get(key);
    const entry = { v: version, at: now(), value: JSON.parse(sig), sig };
    memory.set(key, entry);
    let persisted = false;
    let reason;
    const store = storage();
    if (!store) reason = 'no-storage';
    else if (sig.length > maxBytes) { reason = 'oversize'; try { store.removeItem(base + key); } catch (_error) { /* ignore */ } }
    else {
      try { store.setItem(base + key, JSON.stringify({ v: version, at: entry.at, value: entry.value })); persisted = true; } catch (_error) { reason = 'write-failed'; }
    }
    if (!previous || previous.sig !== sig) notify(key);
    return { ok: true, persisted, ...(reason ? { reason } : {}) };
  }
  function subscribe(key, fn) {
    watch();
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key).add(fn);
    return () => { const set = listeners.get(key); if (set) { set.delete(fn); if (!set.size) listeners.delete(key); } };
  }
  function clear() {
    const keys = new Set(memory.keys());
    const store = storage();
    if (store) {
      try { for (let i = store.length - 1; i >= 0; i--) { const name = store.key(i); if (name && name.startsWith(base)) keys.add(name.slice(base.length)); } } catch (_error) { /* ignore */ }
    }
    for (const key of keys) remove(key);
  }
  return { read, write, remove, subscribe, clear, namespace, version };
}

return { createLocalCache };
})();
    const balanceCache = LocalCache.createLocalCache({ namespace: 'ai2e-balance', ttlMs: 60000 });
    const balanceKey = (provider) => 'data:' + (provider || '');
    const cachedBalance = (provider) => { const hit = balanceCache.read(balanceKey(provider)); return hit ? { status: 'ready', data: hit.value } : null; };

    const EMPTY_STORE = { subscribe: () => () => {}, getSnapshot: () => null };
    const MEASURE_STYLE = { visibility: 'hidden', left: 0, top: 0 };
    let idSeq = 0;
    const RETRY_MIN_MS = 3000;
    const RETRY_MAX_MS = 60000;

    function Balance(props) {
      const t = props.t;
      const store = props.directory ?? EMPTY_STORE;
      const directoryState = React.useSyncExternalStore((fn) => store.subscribe(fn), () => store.getSnapshot());
      const provider = directoryState?.current?.provider;
      const [state, setState] = React.useState(() => cachedBalance(provider) || { status: 'loading' });
      const [nonce, setNonce] = React.useState({ n: 0, force: false });
      const [now, setNow] = React.useState(() => Date.now());
      const [open, setOpen] = React.useState(false);
      const [pos, setPos] = React.useState(null);
      const rootRef = React.useRef(null);
      const pillRef = React.useRef(null);
      const tipTimer = React.useRef(undefined);
      const [tip, setTip] = React.useState(null);
      const panelRef = React.useRef(null);
      const panelId = React.useMemo(() => `s2ab-panel-${++idSeq}`, []);
      const retry = React.useRef(0);
      const retryTimer = React.useRef(undefined);

      React.useEffect(() => { props.load?.(); }, [props.load]);

      React.useEffect(() => {
        const controller = new AbortController();
        setState((prev) => (prev.status === 'ready' && (!provider || prev.data.provider === provider) ? { ...prev, refreshing: true } : { status: 'loading' }));
        const query = new URLSearchParams();
        if (provider) query.set('provider', provider);
        if (nonce.force) query.set('force', '1');
        fetch(`${ROUTE}?${query.toString()}`, { signal: controller.signal })
          .then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.json();
          })
          .then((data) => {
            setNow(Date.now());
            if (data.ok) { balanceCache.write(balanceKey(provider), data); setState({ status: 'ready', data }); }
            else if (data.reason === 'no-key') { balanceCache.remove(balanceKey(provider)); setState({ status: 'no-key' }); }
            else if (data.reason === 'error') failed(data.message);
            else { balanceCache.remove(balanceKey(provider)); setState({ status: 'hidden' }); }
          })
          .catch((error) => {
            if (controller.signal.aborted) return;
            failed(String(error?.message ?? error));
          });
        // A failed read (Host still starting, network hiccup, ai2e busy) keeps the last balance and is retried soon;
        // "unavailable" shows only when there is nothing to show.
        function failed(message) {
          setState((prev) => {
            if (prev.status === 'ready' && prev.data.provider === provider) return { ...prev, refreshing: false };
            return cachedBalance(provider) || { status: 'error', message };
          });
          retry.current = Math.min(RETRY_MAX_MS, retry.current ? retry.current * 2 : RETRY_MIN_MS);
          clearTimeout(retryTimer.current);
          retryTimer.current = setTimeout(() => setNonce({ n: Date.now(), force: true }), retry.current);
        }
        return () => controller.abort();
      }, [provider, nonce]);
      if (state.status === 'ready' && !state.refreshing && retry.current) retry.current = 0;
      React.useEffect(() => () => clearTimeout(retryTimer.current), []);

      // Periodic refresh at the Host-configured interval, paused while the page is hidden.
      // Remember the last interval so a reload in progress does not restart the timer.
      const lastRefresh = React.useRef(undefined);
      if (state.status === 'ready' && Number(state.data.refreshSeconds) > 0) lastRefresh.current = state.data.refreshSeconds;
      const refreshSeconds = lastRefresh.current;
      const intervalMs = Math.max(MIN_REFRESH_MS, Number(refreshSeconds) > 0 ? Number(refreshSeconds) * 1000 : DEFAULT_REFRESH_MS);
      React.useEffect(() => {
        const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
        const refresh = setInterval(() => { if (!hidden()) setNonce({ n: Date.now(), force: true }); }, intervalMs);
        const tick = setInterval(() => setNow(Date.now()), TICK_MS);
        const onVisible = () => { if (!hidden()) setNonce({ n: Date.now(), force: false }); };
        window.addEventListener('focus', onVisible);
        document.addEventListener('visibilitychange', onVisible);
        return () => {
          clearInterval(refresh);
          clearInterval(tick);
          window.removeEventListener('focus', onVisible);
          document.removeEventListener('visibilitychange', onVisible);
        };
      }, [intervalMs]);
      React.useEffect(() => () => clearTimeout(tipTimer.current), []);

      // A finished turn spent money: refresh shortly after the Session stops running.
      const sessionStore = props.session ?? EMPTY_STORE;
      const running = React.useSyncExternalStore((fn) => sessionStore.subscribe(fn), () => Boolean(sessionStore.getSnapshot()?.running));
      const wasRunning = React.useRef(running);
      React.useEffect(() => {
        const was = wasRunning.current;
        wasRunning.current = running;
        if (!was || running) return undefined;
        const timer = setTimeout(() => setNonce({ n: Date.now(), force: true }), TURN_END_DELAY_MS);
        return () => clearTimeout(timer);
      }, [running]);

      // Place the panel above the trigger (below when there is no room), clamped to the viewport.
      React.useLayoutEffect(() => {
        if (!open) { setPos(null); return undefined; }
        function place() {
          const a = rootRef.current?.getBoundingClientRect();
          const p = panelRef.current;
          if (!a || !p) return;
          const w = p.offsetWidth;
          const ht = p.offsetHeight;
          const left = Math.min(Math.max(PANEL_MARGIN, a.left), window.innerWidth - w - PANEL_MARGIN);
          const aboveTop = a.top - PANEL_GAP - ht;
          const top = aboveTop >= PANEL_MARGIN ? aboveTop : Math.max(PANEL_MARGIN, Math.min(a.bottom + PANEL_GAP, window.innerHeight - ht - PANEL_MARGIN));
          setPos((prev) => (prev && prev.left === left && prev.top === top ? prev : { left, top }));
        }
        place();
        const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : undefined;
        if (ro && panelRef.current) ro.observe(panelRef.current);
        window.addEventListener('resize', place);
        window.addEventListener('scroll', place, true);
        return () => {
          ro?.disconnect();
          window.removeEventListener('resize', place);
          window.removeEventListener('scroll', place, true);
        };
      }, [open]);

      // Close on Escape or a pointer press outside the trigger and panel.
      React.useEffect(() => {
        if (!open) return undefined;
        const inside = (target) => target instanceof Node && (rootRef.current?.contains(target) || panelRef.current?.contains(target));
        const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
        const onDown = (e) => { if (!inside(e.target)) setOpen(false); };
        document.addEventListener('keydown', onKey);
        document.addEventListener('pointerdown', onDown, true);
        return () => {
          document.removeEventListener('keydown', onKey);
          document.removeEventListener('pointerdown', onDown, true);
        };
      }, [open]);

      if (state.status === 'hidden') return null;

      const busy = state.status === 'loading' || Boolean(state.refreshing);
      const refresh = () => setNonce({ n: Date.now(), force: true });
      // Open site links in the in-app sidebar browser; modifier clicks and a
      // missing browser keep the normal new-window behavior.
      const openLink = (e, url) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0 || !props.openInApp) return;
        // Desktop's Browser tab (a webview) shows any site. On Web (an iframe) a site that forbids embedding
        // opens in a new browser window; unknown (an older Host without the check) counts as not embeddable.
        const noFrame = state.data?.links?.noFrame;
        if (!desktopBrowser() && (!Array.isArray(noFrame) || noFrame.includes(url))) return;
        // Signed in as the DSH account when ai2e offers a one-time sign-in link (see openSignedIn).
        e.preventDefault();
        setOpen(false);
        openSignedIn(props.openInApp, url).catch(() => { window.open(url, '_blank', 'noopener,noreferrer'); });
      };

      const panel = open
        ? ReactDOM.createPortal(
            h('div', {
              ref: panelRef,
              id: panelId,
              role: 'dialog',
              'aria-label': state.data?.planName || t('title.fallback'),
              className: 's2ab-panel',
              style: pos ?? MEASURE_STYLE,
            }, h(Details, { t, state, now, refresh, busy, openLink,
              openAccount: props.openAccount ? () => { setOpen(false); props.openAccount(); } : undefined })),
            document.body)
        : null;

      return h('span', { ref: rootRef, className: 's2ab-anchor' },
        h('style', null, WB_CSS + CSS),
        h('button', {
          type: 'button',
          className: 's2ab-pill',
          'aria-haspopup': 'dialog',
          'aria-expanded': open,
          'aria-controls': open ? panelId : undefined,
          ref: pillRef,
          'aria-label': triggerReading(state, t).text,
          onPointerEnter: (e) => {
            if (e.pointerType === 'touch') return;
            clearTimeout(tipTimer.current);
            tipTimer.current = setTimeout(() => {
              const el = pillRef.current;
              // Only when the reading is cut off, like the host's stat pills.
              if (!el || ![...el.querySelectorAll('.s2ab-t-clip')].some((n) => n.scrollWidth > n.clientWidth)) return;
              const r = el.getBoundingClientRect();
              const half = Math.min(window.innerWidth / 4, 200);
              setTip({ left: Math.min(Math.max(r.left + r.width / 2, half + 12), window.innerWidth - half - 12), top: r.top - 8 });
            }, 200);
          },
          onPointerLeave: () => { clearTimeout(tipTimer.current); setTip(null); },
          onClick: () => {
            clearTimeout(tipTimer.current);
            setTip(null);
            if (!open) setNow(Date.now());
            setOpen(!open);
          },
        }, h(TriggerContent, { t, state })),
        tip && !open
          ? ReactDOM.createPortal(h('span', { className: 's2ab-tip', role: 'tooltip', style: { left: tip.left, top: tip.top } }, triggerReading(state, t).text), document.body)
          : null,
        panel);
    }

    const WbPage = (function () {
const WB_PAGE_CSS = `
.wb-page-head{position:sticky;top:0;z-index:4;min-height:44px;margin:0 0 12px;display:flex;align-items:center;justify-content:space-between;gap:12px;background:var(--dsw-alias-bg-base)}
.wb-page-head h1{flex:1 1 auto;min-width:0;margin:0;display:flex;align-items:center;gap:8px;font-size:20px;line-height:28px;font-weight:600}
.wb-page-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-page-sep{flex:none;width:1px;height:22px;margin:0 4px;background:var(--dsw-alias-border-l2,var(--dsw-alias-border-l1))}
.wb-page-actions{flex:none;display:flex;align-items:center;gap:8px}
.wb-page-actions .wb-btn{height:32px;padding:0 14px}
.wb-page-actions .wb-icon-btn{position:relative;width:32px;height:32px;border-radius:6px}
@media (pointer:coarse){.wb-page-actions .wb-icon-btn::after{content:'';position:absolute;inset:-6px}}
`;

return { WB_PAGE_CSS };
})();
    const WbTabsKit = (function () {
const WB_TABS_CSS = `
.wb-tabs{display:flex;flex-wrap:wrap;gap:24px;border-bottom:1px solid var(--dsw-alias-border-l1);margin:0 0 16px}
.wb-tab{height:40px;padding:0 2px;margin-bottom:-1px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:14px;font-weight:500;cursor:pointer;display:inline-flex;align-items:center;gap:8px}
.wb-tab:hover{color:var(--dsw-alias-label-primary)}
.wb-tab[aria-selected=true]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-label-primary);font-weight:600}
.wb-tab:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:-2px;border-radius:4px}
.wb-tab-count{min-width:20px;height:20px;padding:0 4px;box-sizing:border-box;border-radius:6px;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);font-size:12px;font-weight:600;line-height:20px;text-align:center}
`;

/** props: items [{ id, label, badge? }], value, onChange(id), label, idPrefix, className */
function createWbTabs(React) {
  const h = React.createElement;
  return function WbTabs(props) {
    const ids = props.items.map((item) => item.id);
    const onKeyDown = (event) => {
      const index = ids.indexOf(props.value);
      let next = -1;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % ids.length;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + ids.length) % ids.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = ids.length - 1;
      if (next < 0) return;
      event.preventDefault();
      props.onChange(ids[next]);
      const list = event.currentTarget;
      const button = list && list.querySelectorAll ? list.querySelectorAll('[role=tab]')[next] : null;
      if (button && typeof button.focus === 'function') button.focus();
      // 切换后页签可能随面板一起重新挂载：按 id 再聚焦一次
      if (props.idPrefix && typeof document !== 'undefined') {
        const id = props.idPrefix + '-tab-' + ids[next];
        setTimeout(() => {
          const again = document.getElementById(id);
          if (again && document.activeElement !== again && typeof again.focus === 'function') again.focus();
        }, 0);
      }
    };
    return h('div', { className: 'wb-tabs' + (props.className ? ' ' + props.className : ''), role: 'tablist', 'aria-label': props.label, onKeyDown },
      props.items.map((item) => h('button', {
        key: item.id, type: 'button', role: 'tab', className: 'wb-tab', 'aria-selected': props.value === item.id,
        tabIndex: props.value === item.id ? 0 : -1,
        id: props.idPrefix ? props.idPrefix + '-tab-' + item.id : undefined,
        'aria-controls': props.idPrefix ? props.idPrefix + '-panel' : undefined,
        onClick: () => props.onChange(item.id),
      }, item.label, item.badge ? h('span', { className: 'wb-tab-count' }, item.badge) : null)));
  };
}

return { WB_TABS_CSS, createWbTabs };
})();
    const WbSelectKit = (function () {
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
    const WbTabs = WbTabsKit.createWbTabs(React);
    const WbSelect = WbSelectKit.createWbSelect(React);
    // ---------- account page (A4A-2137): plan, usage and Agents as an ai2e main page ----------
    // Inlined into client.js by scripts/build.mjs; shares React, h, WB_CSS and the formatters above.
    const WbIcons = (function () {
const ICONS = {
  plus: ['M4 12h16', 'M12 4v16'],
  refresh: ['M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8', 'M21 3v5h-5'],
  settings: [
    'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z',
    ['circle', 12, 12, 3],
  ],
  pull: ['M12 17V3', 'm6 11 6 6 6-6', 'M19 21H5'],
  push: ['m18 9-6-6-6 6', 'M12 3v14', 'M5 21h14'],
  sync: ['m21 16-4 4-4-4', 'M17 20V4', 'm3 8 4-4 4 4', 'M7 4v16'],   // 左上右下：一个向上推、一个向下拉，表示双向同步（推送和拉取都在同步页里）
  deploy: ['M15.85 12.2H9.9a4.9 4.9 0 1 1 4.7-6.3h1.25a3.15 3.15 0 1 1 0 6.3Z', ['rect', 3, 15, 18, 6, 2], 'M7 18h.01'], // 云在上、主机在下：部署到生产主机
  trash: ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2', 'M10 11v6', 'M14 11v6'],
  edit: ['M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z', 'm15 5 4 4'],
  filter: ['M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z'],
  back: ['M19 12H5', 'm12 19-7-7 7-7'],
};

/** The drawing of an icon: path strings, ['circle', cx, cy, r] and ['rect', x, y, w, h, rx] entries (a copy, for tests and previews). */
function wbIconParts(name) {
  return (ICONS[name] || []).slice();
}

/** Pixel sizes: page-header buttons (32px) use 16; row buttons (22px, wb-btn-sm) use 14. Pass { size } to wbIcon; do not draw a separate smaller icon. */
const WB_ICON_SIZE = { header: 16, row: 14 };

function hasWbIcon(name) {
  return Object.prototype.hasOwnProperty.call(ICONS, name);
}

/** The svg of a page-header icon. h is React.createElement; options: size (pixels, default 16), className, attrs (extra attributes such as data-icon). */
function wbIcon(h, name, options) {
  const size = (options && options.size) || 16;
  const parts = ICONS[name] || [];
  return h('svg', Object.assign({ className: options && options.className, width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false' }, options && options.attrs),
    parts.map((p, i) => (typeof p === 'string' ? h('path', { key: i, d: p }) : p[0] === 'rect' ? h('rect', { key: i, x: p[1], y: p[2], width: p[3], height: p[4], rx: p[5] }) : h('circle', { key: i, cx: p[1], cy: p[2], r: p[3] }))));
}

return { wbIconParts, WB_ICON_SIZE, hasWbIcon, wbIcon };
})();
    const ACCOUNT_ROUTE = 'api/ai2e.account';
    /** Panel id of the main page and its sidebar entry; ai2e navigation lists this id. */
    const ACCOUNT_PANEL_ID = '@ai4a/account:ai2e';
    const LOADING_REVEAL_MS = 300;
    const AWAIT_MS = 10 * 60_000;
    const AWAIT_POLL_MS = 15_000;
    /**
     * Desktop's Browser tab is an Electron webview, which a site's X-Frame-Options / frame-ancestors do not block;
     * Web's is an iframe, so there only pages the Host found embeddable open in it.
     */
    const desktopBrowser = () => {
      const carrier = globalThis.dshDesktop;
      return Boolean(carrier && carrier.protocolVersion === 1 && carrier.browser);
    };
    /** `{ open(url), noFrame }` for ai2e links: `open` shows a URL in the in-app Browser tab, or is undefined. */
    let linkContext;
    const LinkContext = () => (linkContext ??= React.createContext({}));
    function canOpenInApp(links, href) {
      if (!links.open || !href) return false;
      if (desktopBrowser()) return true;
      // Framing is decided per page, so a query (`?tab=subscription&group=…`) does not change it.
      const page = (u) => { try { const x = new URL(u); return x.origin + x.pathname; } catch (_error) { return u; } };
      return Array.isArray(links.noFrame) && !links.noFrame.some((u) => page(u) === page(href));
    }
    /** Click handler that opens a ai2e link in the in-app Browser; modifier clicks keep the new-window default. */
    function inAppClick(links, href, after) {
      return (e) => {
        if (!(e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) && canOpenInApp(links, href)) {
          e.preventDefault();
          openSignedIn(links.open, href).catch(() => { window.open(href, '_blank', 'noopener,noreferrer'); });
        }
        after?.();
      };
    }
    /**
     * Open an ai2e page in the in-app Browser already signed in as the DSH account: the Host asks ai2e for a one-time
     * sign-in link that lands on `href`. Without one (older site, read-only authorization, signed out) `href` opens
     * as is. Rejects when the in-app Browser is unavailable.
     */
    function openSignedIn(open, href) {
      return accountPost({ action: 'web.login', href }).then((res) => {
        const url = res && res.ok && typeof res.url === 'string' ? res.url : href;
        return open(url);
      });
    }
    Object.assign(zh, {
      'account.title': 'AI2E 账户',
      'account.open': '更多信息',
      'account.tab.plan': '套餐',
      'account.tab.usage': '用量',
      'account.tab.agents': '密钥',
      'account.loading': '加载中…',
      'account.retry': '重试',
      'account.reason.unavailable': '需要启用「ai2e-auth」组件。',
      'account.reason.login': '请在侧栏账号菜单登录 AI4A 账号并授权 AI2E。',
      'account.reason.mcp-disabled': 'AI2E 未开启 MCP 接入，请联系管理员。',
      'account.reason.error': '读取失败，请重试。',
      'account.reason.readonly': '需要读写授权：在账号菜单重新授权 AI2E 并选择「读写」。',
      'account.reason.invalid': '请求无效。',
      'account.reason.busy': '正在处理上一次操作。',
      'account.updated': '更新于 {time}',
      'plan.current': '当前套餐',
      'plan.none': '未订阅',
      'plan.expires': '到期 {date}（剩余 {days} 天）',
      'plan.balance': '余额',
      'plan.paymentOff': '支付暂不可用，暂不显示已购套餐与余额。',
      'plan.updated': '已更新为 AI2E 最新入账。',
      'plan.month': '/ 月',
      'plan.months': '/ {n} 个月',
      'plan.week': '/ 周',
      'plan.weeks': '/ {n} 周',
      'plan.year': '/ 年',
      'plan.years': '/ {n} 年',
      'plan.days': '/ {n} 天',
      'plan.unpriced': '未定价',
      'plan.action.open': '开通',
      'plan.offers': '开通套餐',
      'plan.duration': '时长',
      'plan.rate': '倍率 ×{rate}',
      'plan.limits': '日 {daily} · 周 {weekly} · 月 {monthly}',
      'plan.official': '以官网价格为准',
      'plan.platform.anthropic': 'Claude',
      'plan.platform.openai': 'Codex',
      'plan.platform.other': '其他',
      'plan.action.renew': '续费',
      'plan.action.recharge': '充值',
      'plan.more': '更多套餐',
      'plan.awaiting': '支付结果以 AI2E 入账为准，回到此页后自动刷新。',
      'plan.subscriptions': '订阅',
      'plan.daily': '每日',
      'plan.weekly': '每周',
      'plan.monthly': '每月',
      'plan.unlimited': '不限',
      'usage.range.today': '今天',
      'usage.range.7d': '7 天',
      'usage.range.30d': '30 天',
      'usage.cost': '扣减',
      'usage.requests': '请求',
      'usage.tokens': 'Tokens',
      'usage.unknown': '价格未知',
      'usage.unknownCount': '{n} 次',
      'usage.unknownSuffix': '+{n} 次未知',
      'usage.unknownOnly': '未知',
      'usage.rest': '未细分',
      'usage.wallet': '余额扣减',
      'usage.plan': '套餐用量',
      'usage.planCost': '套餐 {value}',
      'usage.restHint': '其他应用使用的 Key 只能读到合计，无法按模型、按天细分',
      'usage.date': '日期',
      'usage.check.mismatch': '明细超出 AI2E 合计，可能有新调用写入，请刷新。',
      'usage.byModel': '按模型',
      'usage.byGroup': '按分组',
      'usage.group': '分组',
      'usage.planGroups': '订阅分组',
      'usage.byAgent': '按密钥',
      'usage.byDay': '按天',
      'usage.model': '模型',
      'usage.agent': 'Key',
      'usage.otherKey': '其他',
      'agent.status.active': '运行中',
      'agent.status.inactive': '已停用',
      'agent.status.quota_exhausted': '预算用尽',
      'agent.status.expired': '已过期',
      'agent.status.unknown': '未知',
      'agent.route.disabled': '本机线路已停用', 'agent.route.missing': '未同步到 DSH 的“设置－模型”',
      'agent.route.enabled': '本机线路已启用',
      'agent.dsh': 'DSH',
      'agent.fiveHour': '5 小时上限', 'agent.name': '名称', 'agent.status': '状态', 'agent.limits': '限额', 'agent.switch': '操作',
      'agent.budget': '总预算',
      'agent.daily': '每日上限',
      'agent.weekly': '每周上限',
      'agent.groupsFailed': '可添加密钥的分组读取失败。',
      'agent.expiredHint': '已过期，无法启用。',
      'agent.noBudget': '未设预算',
      'agent.used': '已用 {value}',
      'agent.lastUsed': '最近调用 {date}',
      'agent.stopped': '已达预算或限额，调用已停止。',
      'agent.status.limited': '限额用尽',
      'agent.none': '没有可创建密钥的分组，请联系管理员开放分组。',
      'agent.create': '创建密钥',
      'agent.createDo': '创建',
      'agent.createPending': '名称和可选设置仅作本次草稿，创建时不会提交，关闭即丢弃。',
      'agent.draft.fiveHour': '5 小时上限（草稿，USD）', 'agent.draft.daily': '每日上限（草稿，USD）', 'agent.draft.weekly': '每周上限（草稿，USD）',
      'agent.creating': '创建中…',
      'agent.protocol': 'Agent 协议',
      'agent.group': '分组',
      'agent.createBudget': '预算 (USD)',
      'agent.unlimited': '不限',
      'agent.goRecharge': '去充值',
      'agent.budgetFailed': '预算未设置：{reason}',
      'agent.budgetNoKey': '没有找到新建的密钥',
      'agent.editBudget': '编辑设置',
      'agent.siteSettings': '在 AI2E 网站编辑名称、分组、IP、有效期与用量重置',
      'agent.siteSettingsHint': '这些设置尚未接入本地编辑，请前往 AI2E 密钥页面选择此密钥。',
      'agent.enable': '启用',
      'agent.disable': '停用',
      'agent.toggle': '启用 {name}',
      'agent.save': '保存',
      'agent.cancel': '取消',
      'agent.saving': '保存中…',
      'agent.invalid': '请输入不小于 0 的数字。',
      'agent.saved': '已保存。', 'agent.syncPending': '已保存到 AI2E；未同步到 DSH 的“设置－模型”，请在此密钥行重试同步。',
      'agent.draftTitle': '待接入设置 · 本次编辑草稿',
      'agent.pending': '以下设置仅保留本次草稿，不会保存到 AI2E；关闭后丢弃。',
      'agent.saveSupported': '仅保存状态与额度',
      'agent.partialSaved': '仅状态与四项额度已保存到 AI2E；名称、分组、IP、有效期草稿未保存，用量未重置。',
      'agent.resetUsed': '重置总量 / 窗口用量',
      'agent.resetUnavailable': '尚未接入，不能重置AI2E用量',
      'agent.resetMeaning': '重置指清零上游密钥的总额度或限流窗口计数，不是退款，也不会删除账单或历史记录。当前不支持，不会执行任何操作。',
      'agent.advanced': '高级设置', 'agent.pendingBadge': '待接入', 'agent.usageSummary': '已用量',
      'agent.draft.name': '名称',
      'agent.draft.groupId': '分组',
      'agent.draft.ipAllow': 'IP 白名单（草稿）',
      'agent.draft.ipDeny': 'IP 黑名单（草稿）',
      'agent.draft.expiry': '有效期（日期草稿，待接入时区）',
      'agent.opened': '已添加 {name} 密钥，可在输入框模型选择器中选用。',
      'agent.openExists': '{name} 已有密钥。',
      'agent.openFailed': '{name} 添加密钥失败。',
      'agent.openFailed.INSUFFICIENT_BALANCE': '{name} 添加密钥失败：余额不足，按量计费分组需要先充值。',
      'agent.openFailed.SUBSCRIPTION_REQUIRED': '{name} 添加密钥失败：没有该分组的有效订阅。',
      'agent.openFailed.USAGE_LIMIT_EXCEEDED': '{name} 添加密钥失败：该订阅当前周期额度已用完。',
      'agent.openFailed.GROUP_UNAVAILABLE': '{name} 添加密钥失败：该分组当前不可用。',
      'agent.openFailed.NO_MODELS': '{name} 添加密钥失败：该分组没有可用模型。',
      'agent.partial': '只显示了前 {n} 个密钥。',
      'agent.delete': '删除',
      'agent.deleteConfirm': '同时删除 AI2E 网站上的所选密钥及其 DSH 模型线路，使用这些密钥的应用将无法再调用。',
      'agent.selectAll': '全选密钥', 'agent.select': '选择 {name}', 'agent.selectedCount': '已选 {n} 个', 'agent.clearSelection': '清除选择', 'agent.deleteSelected': '删除 {n} 个密钥', 'agent.deleteTitle': '删除 {n} 个密钥？', 'agent.deleteResult': '已删除 {ok} 个，失败 {failed} 个。',
      'agent.deleteYes': '确认删除',
      'agent.deleting': '删除中…',
      'agent.deleted': '已删除 {name}。',
      'agent.routesRemoved': '{n} 条模型线路的密钥已在 AI2E 网站删除，已从模型设置中移除。',
      'agent.routesAdded': '已为 AI2E 网站上新建的 {n} 个密钥添加模型线路。',
    });
    Object.assign(en, {
      'account.title': 'AI2E account',
      'account.open': 'More info',
      'account.tab.plan': 'Plan',
      'account.tab.usage': 'Usage',
      'account.tab.agents': 'Keys',
      'account.loading': 'Loading…',
      'account.retry': 'Retry',
      'account.reason.unavailable': 'Enable the "ai2e-auth" component.',
      'account.reason.login': 'Sign in to your AI4A account and authorize AI2E from the sidebar account menu.',
      'account.reason.mcp-disabled': 'AI2E has MCP access turned off. Contact the administrator.',
      'account.reason.error': 'Could not load. Try again.',
      'account.reason.readonly': 'Read-write access is required: re-authorize AI2E in the account menu and choose read-write.',
      'account.reason.invalid': 'Invalid request.',
      'account.reason.busy': 'The previous operation is still running.',
      'account.updated': 'Updated {time}',
      'plan.current': 'Current plan',
      'plan.none': 'No subscription',
      'plan.expires': 'Expires {date} ({days} days left)',
      'plan.balance': 'Balance',
      'plan.paymentOff': 'Payment is unavailable, so purchased plans and balance are not shown.',
      'plan.updated': 'Updated from ai2e.',
      'plan.month': '/ month',
      'plan.months': '/ {n} months',
      'plan.week': '/ week',
      'plan.weeks': '/ {n} weeks',
      'plan.year': '/ year',
      'plan.years': '/ {n} years',
      'plan.days': '/ {n} days',
      'plan.unpriced': 'Not priced',
      'plan.action.open': 'Get',
      'plan.offers': 'Plans',
      'plan.duration': 'Duration',
      'plan.rate': 'Rate ×{rate}',
      'plan.limits': 'Day {daily} · Week {weekly} · Month {monthly}',
      'plan.official': 'Prices on the official site prevail',
      'plan.platform.anthropic': 'Claude',
      'plan.platform.openai': 'Codex',
      'plan.platform.other': 'Other',
      'plan.action.renew': 'Renew',
      'plan.action.recharge': 'Top up',
      'plan.more': 'More plans',
      'plan.awaiting': 'Payment counts once AI2E records it; this page refreshes when you come back.',
      'plan.subscriptions': 'Subscriptions',
      'plan.daily': 'Daily',
      'plan.weekly': 'Weekly',
      'plan.monthly': 'Monthly',
      'plan.unlimited': 'Unlimited',
      'usage.range.today': 'Today',
      'usage.range.7d': '7 days',
      'usage.range.30d': '30 days',
      'usage.cost': 'Charged',
      'usage.requests': 'Requests',
      'usage.tokens': 'Tokens',
      'usage.unknown': 'Unknown price',
      'usage.unknownCount': '{n}',
      'usage.unknownSuffix': '+{n} unknown',
      'usage.unknownOnly': 'Unknown',
      'usage.rest': 'Not split',
      'usage.wallet': 'Charged to balance',
      'usage.plan': 'Plan usage',
      'usage.planCost': 'Plan {value}',
      'usage.restHint': 'Keys used by other apps report totals only and cannot be split by model or day',
      'usage.date': 'Date',
      'usage.check.mismatch': 'Details exceed the AI2E total; new calls may have arrived. Refresh.',
      'usage.byModel': 'By model',
      'usage.byGroup': 'By group',
      'usage.group': 'Group',
      'usage.planGroups': 'Subscription groups',
      'usage.byAgent': 'By key',
      'usage.byDay': 'By day',
      'usage.model': 'Model',
      'usage.agent': 'Key',
      'usage.otherKey': 'Other',
      'agent.status.active': 'Running',
      'agent.status.inactive': 'Stopped',
      'agent.status.quota_exhausted': 'Budget used up',
      'agent.status.expired': 'Expired',
      'agent.status.unknown': 'Unknown',
      'agent.route.disabled': 'Local route disabled', 'agent.route.missing': 'Not synced to DSH Settings → Models',
      'agent.route.enabled': 'Local route enabled',
      'agent.dsh': 'DSH',
      'agent.fiveHour': '5-hour limit', 'agent.name': 'Name', 'agent.status': 'Status', 'agent.limits': 'Limits', 'agent.switch': 'Actions',
      'agent.budget': 'Budget',
      'agent.daily': 'Daily limit',
      'agent.weekly': 'Weekly limit',
      'agent.groupsFailed': 'Could not load the groups you can add keys for.',
      'agent.expiredHint': 'Expired; cannot be enabled.',
      'agent.noBudget': 'No budget',
      'agent.used': '{value} used',
      'agent.lastUsed': 'Last call {date}',
      'agent.stopped': 'Budget or limit reached; calls are stopped.',
      'agent.status.limited': 'Limit reached',
      'agent.none': 'No group is available for a new key. Ask the administrator to grant one.',
      'agent.create': 'Create key',
      'agent.createDo': 'Create',
      'agent.createPending': 'Name and optional settings are session drafts only; not submitted and discarded on close.',
      'agent.draft.fiveHour': '5-hour limit (draft, USD)', 'agent.draft.daily': 'Daily limit (draft, USD)', 'agent.draft.weekly': 'Weekly limit (draft, USD)',
      'agent.creating': 'Creating…',
      'agent.protocol': 'Agent protocol',
      'agent.group': 'Group',
      'agent.createBudget': 'Budget (USD)',
      'agent.unlimited': 'No limit',
      'agent.goRecharge': 'Top up',
      'agent.budgetFailed': 'Budget not set: {reason}',
      'agent.budgetNoKey': 'the new key was not found',
      'agent.editBudget': 'Edit settings',
      'agent.siteSettings': 'Edit name, group, IP, expiry and usage resets on AI2E',
      'agent.siteSettingsHint': 'These settings are not available in this editor. Select this key on the AI2E keys page.',
      'agent.enable': 'Enable',
      'agent.disable': 'Disable',
      'agent.toggle': 'Enable {name}',
      'agent.save': 'Save',
      'agent.cancel': 'Cancel',
      'agent.saving': 'Saving…',
      'agent.invalid': 'Enter a number of 0 or more.',
      'agent.saved': 'Saved.', 'agent.syncPending': 'Saved to AI2E; not synced to DSH Settings → Models. Retry sync on this key row.',
      'agent.draftTitle': 'Pending settings · session draft',
      'agent.pending': 'These settings remain session drafts only; not saved to AI2E and discarded on close.',
      'agent.saveSupported': 'Save status and limits only',
      'agent.partialSaved': 'Only status and four limits saved to AI2E. Name, group, IP and expiry drafts were not saved; usage was not reset.',
      'agent.resetUsed': 'Reset total / window usage',
      'agent.resetUnavailable': 'Not connected; AI2E usage cannot be reset',
      'agent.resetMeaning': 'Reset means clearing upstream key quota or rate-window counters, not refunds or deleting bills or history. Unsupported: no action will run.',
      'agent.advanced': 'Advanced settings', 'agent.pendingBadge': 'Pending', 'agent.usageSummary': 'Usage',
      'agent.draft.name': 'Name',
      'agent.draft.groupId': 'Group',
      'agent.draft.ipAllow': 'IP allowlist (draft)',
      'agent.draft.ipDeny': 'IP denylist (draft)',
      'agent.draft.expiry': 'Expiry (date draft; timezone pending)',
      'agent.opened': 'Added a {name} key; pick it in the composer model picker.',
      'agent.openExists': '{name} already has a key.',
      'agent.openFailed': 'Could not add a {name} key.',
      'agent.openFailed.INSUFFICIENT_BALANCE': 'Could not add a {name} key: your balance is empty; pay-as-you-go groups need a top-up first.',
      'agent.openFailed.SUBSCRIPTION_REQUIRED': 'Could not add a {name} key: you have no active subscription for this group.',
      'agent.openFailed.USAGE_LIMIT_EXCEEDED': 'Could not add a {name} key: this subscription has used up its current allowance.',
      'agent.openFailed.GROUP_UNAVAILABLE': 'Could not add a {name} key: the group is not available.',
      'agent.openFailed.NO_MODELS': 'Could not add a {name} key: the group offers no models.',
      'agent.partial': 'Only the first {n} keys are shown.',
      'agent.delete': 'Delete',
      'agent.deleteConfirm': 'Selected keys are deleted on the AI2E website together with their DSH model routes. Apps using these keys can no longer call.',
      'agent.selectAll': 'Select all keys', 'agent.select': 'Select {name}', 'agent.selectedCount': 'Selected {n}', 'agent.clearSelection': 'Clear', 'agent.deleteSelected': 'Delete {n} keys', 'agent.deleteTitle': 'Delete {n} keys?', 'agent.deleteResult': 'Deleted {ok}; failed {failed}.',
      'agent.deleteYes': 'Delete key',
      'agent.deleting': 'Deleting…',
      'agent.deleted': 'Deleted {name}.',
      'agent.routesRemoved': '{n} model routes used keys deleted on the AI2E website and were removed from model settings.',
      'agent.routesAdded': 'Added model routes for {n} keys created on the AI2E website.',
    });

    const ACCOUNT_CSS = `
.s2aa-dialog{box-sizing:border-box;width:min(520px,calc(100vw - 32px));max-height:80vh;overflow:auto;padding:24px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}
.s2aa-editor-dialog{padding:0;overflow:hidden;max-height:min(80vh,760px)}
.s2aa-editor-dialog[open]{display:flex;flex-direction:column}.s2aa-editor-dialog .s2aa-dialog-header{padding:20px 24px;flex:none;border-bottom:1px solid var(--dsw-alias-border-l2)}.s2aa-editor-dialog .s2aa-dialog-header h3{margin:0}
.s2aa-editor{display:flex;flex-direction:column;min-height:0;overflow:hidden}.s2aa-editor-body{padding:20px 24px;overflow:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:18px}.s2aa-editor-section{display:flex;flex-direction:column;gap:16px;min-width:0}.s2aa-editor .s2aa-field{width:100%;gap:7px}.s2aa-editor .s2aa-field .wb-input{box-sizing:border-box;width:100%;height:36px}.s2aa-editor-footer{flex:none;padding:12px 24px 20px;border-top:1px solid var(--dsw-alias-border-l2)}.s2aa-editor-message{min-height:20px;margin-bottom:8px}.s2aa-editor-footer .s2aa-actions{justify-content:flex-end}.s2aa-editor-section .s2aa-link{overflow-wrap:anywhere}
.s2aa-create-submit{min-width:104px}.s2aa-create-pending{display:inline-flex;align-items:center;min-width:120px;visibility:hidden;animation:s2aa-pending-reveal 0s 300ms forwards}.s2aa-create-dots{display:inline-flex;width:24px;justify-content:space-evenly}.s2aa-create-dots>span{animation:s2aa-pending-dot 900ms ease-in-out infinite;opacity:.35}@keyframes s2aa-pending-dot{50%{opacity:1}}@keyframes s2aa-pending-reveal{to{visibility:visible}}@media(prefers-reduced-motion:reduce){.s2aa-create-dots>span{animation:none;opacity:1}}
.s2aa-editor-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.s2aa-field-heading{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap}.s2aa-inline-used{font-size:12px;font-weight:400;white-space:nowrap}.s2aa-editor-advanced{border-top:1px solid var(--dsw-alias-border-l2);padding-top:14px}.s2aa-editor-advanced summary{cursor:pointer;min-height:28px}.s2aa-pending-badge{font-size:11px;border:1px solid var(--dsw-alias-border-l2);border-radius:4px;padding:1px 5px;margin-left:8px}.s2aa-editor-advanced>.s2aa-editor-section{padding-top:12px}.s2aa-editor-advanced p{margin:0;overflow-wrap:anywhere}.s2aa-usage-summary{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.s2aa-usage-summary .wb-btn{width:auto;flex:none}.s2aa-editor-dialog{container-type:inline-size}@container (max-width:420px){.s2aa-editor-grid{grid-template-columns:minmax(0,1fr)}}
.s2aa-dialog:modal{overscroll-behavior:contain}.s2aa-dialog::backdrop{background:rgba(0,0,0,.35);overflow:hidden;overscroll-behavior:contain}
.s2aa-table-scroll{overflow:auto;max-inline-size:100%;border:0;box-shadow:none}.s2aa-key-table,.s2aa-key-table tr{border-inline:0;box-shadow:none}.s2aa-key-table th,.s2aa-key-table td{border-inline:0}.s2aa-key-table{border-collapse:separate;border-spacing:0;min-width:760px;width:100%}.s2aa-key-table th,.s2aa-key-table td{padding:8px 10px;text-align:start;vertical-align:middle;border-bottom:.5px solid var(--dsw-alias-border-l2)}.s2aa-key-table th{font-weight:500;white-space:nowrap;position:sticky;top:0;background:var(--dsw-alias-container-bg)}.s2aa-key-table{table-layout:fixed}.s2aa-key-table .s2aa-pick{flex-basis:28px}.s2aa-key-table .s2aa-pick input:disabled{opacity:.5}.s2aa-key-table th:first-child{width:36px}.s2aa-key-table th:nth-child(2){width:20%}.s2aa-key-table th:nth-child(3){width:78px}.s2aa-key-table th:nth-child(4){width:88px}.s2aa-key-table th:nth-child(5){width:18%}.s2aa-key-table th:nth-child(6){width:23%}.s2aa-key-table th:last-child{width:112px}.s2aa-key-table .s2aa-key-name{display:block}.s2aa-key-table .s2aa-pick{min-height:28px}.s2aa-key-table .s2aa-key-actions{gap:6px;opacity:1;visibility:visible}.s2aa-key-table th,.s2aa-key-table td{box-shadow:none}.s2aa-key-table tr:hover td{background:var(--dsw-alias-interactive-bg-hover)}.s2aa-limit-meter{display:flex;flex-direction:column;gap:3px}.s2aa-limits{display:grid;gap:4px;white-space:nowrap;font-variant-numeric:tabular-nums}
.s2aa-key-open{font:inherit;text-align:left;border:0;background:none;color:inherit;padding:8px 0;cursor:pointer}.s2aa-key-row{cursor:pointer}.s2aa-dialog h3{margin:0 0 16px}.s2aa-dialog li{overflow-wrap:anywhere}

.s2aa-page{width:100%;height:100%;min-height:0;overflow:auto;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);scrollbar-gutter:stable;container-type:inline-size;container-name:s2aapage}
.s2aa{display:flex;flex-direction:column;gap:14px;box-sizing:border-box;min-width:0;min-height:100%;padding:12px 24px 48px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;font-variant-numeric:tabular-nums}
@container s2aapage (max-width:640px){.s2aa{padding-left:16px;padding-right:16px}}
.s2aa>.wb-page-head{margin:0}
.s2aa-heading{display:flex;flex-direction:column;gap:4px;min-width:0}
.s2aa-heading .s2aa-stamp{margin:0;align-self:flex-start}
.s2aa .wb-page-actions .wb-icon-btn svg{width:16px;height:16px}
.s2aa .wb-tabs{margin:0}
.s2aa-placeholder{height:64px;border-radius:10px;background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-interactive-bg-hover));opacity:.6}
.s2aa-seg{align-self:flex-start;display:inline-flex;gap:2px;padding:2px;border-radius:8px;background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-interactive-bg-hover));min-width:0}
.s2aa-seg button{flex:1;min-width:0;height:24px;padding:0 10px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;white-space:nowrap;cursor:pointer}
.s2aa-seg button[aria-pressed=true]{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-weight:500;box-shadow:0 0 0 .5px var(--dsw-alias-border-l2)}
.s2aa-seg button:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}
.s2aa-muted{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.s2aa-msg{min-height:18px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.s2aa-warn{color:var(--dsw-alias-state-warn-primary)}
.s2aa-err{color:var(--dsw-alias-state-error-primary)}
.s2aa-ok{color:var(--dsw-alias-state-success-primary)}
.s2aa-box{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;min-width:0}
.s2aa-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-width:0}
.s2aa-row>*{min-width:0}
.s2aa-name{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.s2aa-big{font-size:16px;line-height:24px;font-weight:600}
.s2aa-actions{display:flex;flex-wrap:wrap;gap:6px}
.s2aa-sec{display:flex;flex-direction:column;gap:8px;min-width:0}
.s2aa-ad{margin-top:auto;padding-top:10px}
.s2aa-sec>h4{margin:0;font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.s2aa-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(112px,1fr));gap:8px}
.s2aa-stat{display:flex;flex-direction:column;gap:0;padding:6px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-interactive-bg-hover))}
.s2aa-stat b{font-size:14px;line-height:22px;font-weight:600}
.s2aa-table{width:100%;border-collapse:collapse;table-layout:fixed}
.s2aa-table th,.s2aa-table td{padding:6px 8px;border-bottom:.5px solid var(--dsw-alias-border-l2);text-align:right;font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.s2aa-table th{color:var(--dsw-alias-label-tertiary);font-size:12px}
.s2aa-table th:first-child,.s2aa-table td:first-child{width:34%;padding-left:0;text-align:left}
.s2aa-table td.s2aa-cost{white-space:normal;overflow-wrap:anywhere}
.s2aa-plan{color:var(--dsw-alias-state-business-primary)}
.s2aa-meta{display:flex;flex-wrap:wrap;gap:2px 12px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.s2aa-wallet{display:flex;align-items:center;gap:16px;padding-block:6px 16px;border-bottom:1px solid var(--dsw-alias-border-l2)}
.s2aa-wallet-value{display:flex;align-items:baseline;flex-wrap:wrap;gap:6px 12px;min-inline-size:0}
.s2aa-wallet .s2aa-actions{margin-inline-start:auto}
.s2aa-wallet .s2aa-muted{font-size:14px;line-height:22px}
.s2aa-wallet .s2aa-big{font-size:16px;line-height:24px;font-weight:600}
.s2aa-footer-right{align-self:stretch;text-align:end}
.s2aa-subscriptions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:start}
.s2aa-subscription{display:flex;flex-direction:column;gap:16px;min-inline-size:0;padding:16px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px}
.s2aa-subscription-head{display:flex;flex-direction:column;gap:3px;min-inline-size:0}
.s2aa-subscription-head .s2aa-name{white-space:normal;overflow-wrap:anywhere;font-size:14px;line-height:20px;font-weight:600}
.s2aa-periods{display:grid;gap:10px}
.s2aa-period{display:grid;grid-template-columns:42px minmax(0,1fr);align-items:center;gap:4px 10px;min-inline-size:0}
.s2aa-period-value{text-align:end;overflow-wrap:anywhere;font-size:12px;line-height:18px}
.s2aa-period> :last-child:not(.s2aa-period-value){grid-column:2}
@container s2aapage (max-width:700px){.s2aa-subscriptions{grid-template-columns:minmax(0,1fr)}}
.s2aa-link{color:var(--dsw-alias-state-business-primary);font-size:12px;text-decoration:none;cursor:pointer}
.s2aa-link:hover{text-decoration:underline}
.s2aa:has(.s2aa-keys){min-height:100%}.s2aa-sec:has(>.s2aa-keys){flex:1}.s2aa-keys{display:flex;flex:1;flex-direction:column;gap:6px;min-width:0}
.s2aa-toolbar{display:flex;align-items:center;gap:8px;min-height:28px;min-width:0}
.s2aa-stamp{margin-left:auto;flex:none;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;white-space:nowrap}
.s2aa-create,.s2aa-more{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px 10px;min-width:0}
.s2aa-vendors{border:0;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px}.s2aa-vendors legend{margin-bottom:8px}.s2aa-vendor{display:flex;align-items:center;gap:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;padding:10px;cursor:pointer}.s2aa-vendor:has(input:checked){outline:2px solid var(--dsw-alias-border-l2)}.s2aa-vendor-mark{font-weight:600}.s2aa-create{display:flex;flex-direction:column;flex-wrap:nowrap;align-items:stretch;gap:0;min-height:0;overflow:hidden}.s2aa-create .s2aa-field{width:100%;gap:7px}.s2aa-create .s2aa-field .wb-input{box-sizing:border-box;width:100%;height:36px}.s2aa-create .wb-select-root{width:100%}.s2aa-create .s2aa-editor-section h4{margin:0}.s2aa-create .s2aa-editor-section p{margin:0}.s2aa-keys>.s2aa-msg:empty{display:none}
.s2aa-more{padding:0 0 8px}
.s2aa-grow{flex:1 1 220px;min-width:0}
.s2aa-field{display:flex;flex-direction:column;gap:2px;min-width:0;font-size:12px}
.s2aa-field .wb-input{width:112px;height:28px}
.s2aa-field .wb-select-root{min-width:112px}
.s2aa-create .s2aa-actions,.s2aa-more .s2aa-actions{flex-wrap:nowrap}
.s2aa-list{display:flex;flex-direction:column;padding-bottom:72px}
.s2aa-list-head{display:flex;align-items:center;gap:10px;min-height:44px;border-bottom:1px solid var(--dsw-alias-border-l2)}
.s2aa-pick{display:inline-flex;align-items:center;justify-content:center;flex:0 0 44px;min-height:44px;cursor:pointer}
.s2aa-pick input{width:16px;height:16px;margin:0;accent-color:var(--dsw-alias-state-business-primary)}
.s2aa-pick input:disabled{cursor:not-allowed;opacity:.5}
.s2aa-key[data-selected=true]{background:var(--dsw-alias-interactive-bg-hover)}
.s2aa-key .s2aa-pick input{opacity:1}
.s2aa-selection-anchor{position:sticky;bottom:16px;height:0;margin-top:auto;z-index:2;display:flex;justify-content:center;pointer-events:none}
.s2aa-selection-bar{position:absolute;bottom:0;display:flex;align-items:center;flex-wrap:wrap;justify-content:center;gap:8px 16px;max-width:100%;box-sizing:border-box;padding:10px 16px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-base);box-shadow:0 4px 20px rgb(0 0 0 / .12);pointer-events:auto}
.s2aa-key{border-bottom:.5px solid var(--dsw-alias-border-l2)}
.s2aa-key-row{display:flex;flex-wrap:nowrap;align-items:center;gap:4px 10px;min-height:40px;min-width:0}
@container s2aapage (max-width:720px){.s2aa-key-row{flex-wrap:wrap}}
.s2aa-key-name{flex:1 1 140px;min-width:0;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.s2aa-meter{display:flex;flex:0 0 190px;flex-direction:column;justify-content:center;gap:3px;min-width:0;font-size:12px;line-height:16px}
.s2aa-meter-t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.s2aa-key-actions{display:flex;align-items:center;gap:8px;flex-wrap:nowrap}
.s2aa .s2aa-key-edit{color:var(--dsw-alias-label-primary)}
.s2aa .s2aa-key-delete{color:var(--dsw-alias-state-error-primary)}
.s2aa-key-actions svg{pointer-events:none;flex:none}
.s2aa .s2aa-key-actions .wb-switch[aria-checked=true]{background:var(--dsw-alias-state-success-primary)}
.s2aa-key[data-state=quota_exhausted] .s2aa-meter-t,.s2aa-key[data-state=limited] .s2aa-meter-t{color:var(--dsw-alias-state-error-primary)}
.s2aa-link{color:var(--dsw-alias-label-secondary);text-decoration:underline;text-decoration-color:var(--dsw-alias-border-l2);text-underline-offset:2px;cursor:pointer}
.s2aa-link:hover{color:var(--dsw-alias-label-primary);text-decoration-color:currentColor}
.s2aa .wb-switch{position:relative;display:inline-block!important;flex:0 0 36px!important;width:36px!important;min-width:36px;height:20px!important;min-height:20px;padding:0;border:0;border-radius:10px;background:var(--dsw-alias-label-tertiary,#888)}
.s2aa .wb-switch::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-bg-base,#fff)}
.s2aa .wb-switch[aria-checked=true]{background:var(--dsw-alias-state-success-primary,#16a765)}
.s2aa .wb-switch[aria-checked=true]::after{transform:translateX(16px)}
.s2aa .wb-tag{flex:none}
.s2aa-dialog{box-sizing:border-box;width:min(520px,calc(100vw - 32px));max-height:calc(100dvh - 48px);overflow:auto;padding:20px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}
.s2aa-editor-dialog{padding:0;width:min(560px,calc(100vw - 32px))}.s2aa-create .s2aa-editor-body{gap:14px}.s2aa-create .s2aa-editor-body>p{margin:0}.s2aa-create .s2aa-editor-section{padding-top:12px;border-top:1px solid var(--dsw-alias-border-l2);gap:12px}.s2aa-create .s2aa-editor-section .s2aa-field-heading{align-items:center;min-height:24px}
.s2aa-dialog::backdrop{background:rgb(0 0 0 / .28)}
.s2aa-dialog h3{margin:0 0 16px;font-size:16px}
.s2aa-key-open{background:none;border:0;color:inherit;font:inherit;text-align:start;cursor:pointer;padding:8px 0}
.s2aa-key-open:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
`;

    function accountFetch(query, init) {
      return fetch(ACCOUNT_ROUTE + (query ? '?' + query : ''), init).then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      });
    }
    function accountPost(body) {
      return accountFetch('', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
        .catch(() => ({ ok: false, reason: 'error' }));
    }
    const LOADING_MIN_MS = 400;
    /** A view read this recently is shown without asking ai2e again. */
    const FRESH_MS = 30_000;
    /** Reasons after which earlier data must not stay on screen (signed out, account component gone). */
    const PRIVATE_REASONS = new Set(['login', 'unavailable', 'mcp-disabled']);

    // Memory only: navigation may unmount the page, but must not discard its last readable view.
    const accountViews = new Map();
    const accountReads = new Map();
    const accountViewListeners = new Set();
    let accountViewEpoch = 0;
    function invalidateAccountViews() {
      accountViewEpoch++;
      accountViews.clear();
      accountReads.clear();
      accountViewListeners.forEach((fn) => fn());
    }
    /**
     * Load views of the account page. Every read lands in one memory cache shared by the visible view and the
     * background prefetch, and a read in flight is reused instead of repeated. A view read within FRESH_MS shows at
     * once without a new request; an older one shows while it refreshes; a failed refresh keeps the last data (the
     * failure goes to `error`) unless the failure means the account is no longer readable. A first load reveals a
     * quiet placeholder only after a delay and keeps it for a minimum time, so fast replies never flash.
     */
    function useAccountView(query, nonce, prefetch) {
      const scope = React.useSyncExternalStore(
        (fn) => { accountViewListeners.add(fn); return () => accountViewListeners.delete(fn); },
        () => accountViewEpoch);
      const cache = { current: accountViews };
      const inflight = { current: accountReads };
      const alive = React.useRef(true);
      React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
      const [shown, setShown] = React.useState(null);
      const [reveal, setReveal] = React.useState(false);
      const [busy, setBusy] = React.useState(false);

      function load(q, n) {
        const running = inflight.current.get(q);
        if (running && running.nonce === n) return running.promise;
        const promise = accountFetch(q)
          .then((data) => (data.ok ? { data } : { reason: data.reason || 'error' }), () => ({ reason: 'error' }))
          .then((res) => {
            // A newer read or auth boundary owns the result, even if the old transport ignores cancellation.
            if (scope !== accountViewEpoch || inflight.current.get(q)?.promise !== promise) return undefined;
            if (PRIVATE_REASONS.has(res.reason) && [...accountViews.values()].some((entry) => entry.data)) {
              invalidateAccountViews();
              return undefined;
            }
            const prev = cache.current.get(q);
            let entry;
            if (res.data) entry = { data: res.data, at: Date.now() };
            else if (prev?.data && !PRIVATE_REASONS.has(res.reason)) entry = { data: prev.data, error: res.reason, at: 0 };
            else entry = { reason: res.reason, at: 0 };
            entry.nonce = n;
            cache.current.set(q, entry);
            return entry;
          });
        inflight.current.set(q, { nonce: n, promise });
        promise.then(() => { if (inflight.current.get(q)?.promise === promise) inflight.current.delete(q); });
        return promise;
      }
      React.useEffect(() => {
        if (!query) return undefined;
        let live = true;
        const cached = cache.current.get(query);
        if (cached) setShown({ query, scope, entry: cached });
        if (cached?.data && !cached.error && (nonce === 0 || cached.nonce === nonce) && Date.now() - cached.at < FRESH_MS) {
          setBusy(false);
          setReveal(false);
          return undefined;
        }
        setBusy(true);
        // Busy is UI feedback, not request completion. Cached content stays interactive during revalidation.
        const feedback = cached?.data ? setTimeout(() => { if (live) setBusy(false); }, 200) : undefined;
        setReveal(false);
        let shownAt = 0;
        const timer = cached?.data ? undefined : setTimeout(() => { shownAt = Date.now(); if (live) setReveal(true); }, LOADING_REVEAL_MS);
        load(query, nonce).then((entry) => {
          if (!entry || !live || !alive.current || scope !== accountViewEpoch) return;
          clearTimeout(timer);
          clearTimeout(feedback);
          const wait = shownAt ? Math.max(0, LOADING_MIN_MS - (Date.now() - shownAt)) : 0;
          setTimeout(() => {
            if (!live || !alive.current || scope !== accountViewEpoch) return;
            setShown({ query, scope, entry });
            setBusy(false);
            setReveal(false);
          }, wait);
        });
        return () => { live = false; clearTimeout(timer); clearTimeout(feedback); };
      }, [query, nonce, scope]);

      // Once the visible view has data, read the other views in the background so switching tabs is immediate.
      const entry = cache.current.get(query) ?? (shown && shown.query === query && shown.scope === scope ? shown.entry : undefined);
      const ready = Boolean(entry?.data);
      const prefetchKey = (prefetch ?? []).join('|');
      React.useEffect(() => {
        if (!ready || !query) return;
        for (const q of prefetch ?? []) {
          if (q !== query && !cache.current.has(q) && !inflight.current.has(q)) load(q, nonce);
        }
      }, [ready, query, prefetchKey, scope]);

      return { data: entry?.data, reason: entry?.reason, error: entry?.error, busy, reveal };
    }
    /** Segmented choice (a small group of toggle buttons). */
    function Segmented({ value, options, onChange, label }) {
      return h('div', { className: 's2aa-seg', role: 'group', 'aria-label': label },
        options.map((o) => h('button', { key: o.value, type: 'button', 'aria-pressed': o.value === value, onClick: () => onChange(o.value) }, o.label)));
    }
    function Reason({ t, reason, retry }) {
      const known = ['unavailable', 'login', 'mcp-disabled', 'readonly', 'invalid', 'busy'].includes(reason) ? reason : 'error';
      return h('div', { className: 's2aa-sec' },
        h('div', { className: known === 'error' ? 's2aa-err' : undefined }, t('account.reason.' + known)),
        h('div', null, h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: retry }, t('account.retry'))));
    }
    function Loading({ t, reveal }) {
      return h('div', { className: 's2aa-sec', 'aria-busy': true },
        h('div', { className: 's2aa-placeholder', style: { visibility: reveal ? 'visible' : 'hidden' } }),
        h('span', { className: 's2aa-muted', style: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' } }, reveal ? t('account.loading') : ''));
    }
    function daysLeft(iso, now) {
      return Math.max(0, Math.ceil((Date.parse(iso) - now) / 86_400_000));
    }
    function PurchaseLink({ href, label, primary, link, onOpen }) {
      // In-app Browser tab when it can show the site (always on Desktop); otherwise, and on modifier clicks, a new window.
      const links = React.useContext(LinkContext());
      return h('a', { className: link ? 's2aa-link' : 'wb-btn wb-btn-sm' + (primary ? ' wb-btn-primary' : ''), href, target: '_blank', rel: 'noopener noreferrer', onClick: inAppClick(links, href, onOpen), style: link ? undefined : { textDecoration: 'none' } }, label);
    }
    /** One compact allowance row; missing periods stay absent and unknown usage stays unknown. */
    function PeriodCell({ t, label, p }) {
      if (!p || (p.used === undefined && p.limit === undefined)) return null;
      return h('div', { className: 's2aa-period' },
        h('span', { className: 's2aa-muted' }, label),
        h('span', { className: 's2aa-period-value' }, (money(p.used) ?? t('unknown')) + ' / ' + (p.limit !== undefined ? money(p.limit) : t('plan.unlimited'))),
        p.limit !== undefined && p.used !== undefined ? h(Bar, { used: p.used, limit: p.limit }) : null);
    }
    /** What a completed payment changes; compared before leaving and after coming back. */
    function planSnapshot(data) {
      if (!data) return '';
      const subs = (data.subscriptions ?? []).filter((s) => s.active).map((s) => s.id + ':' + s.expiresAt);
      return JSON.stringify([data.current ?? null, data.wallet?.balance ?? null, subs]);
    }
    function PlanView({ t, data, now, onAwait, notice }) {
      const payment = Boolean(data.payment?.available);
      const links = data.links ?? {};
      const active = (data.subscriptions ?? []).filter((s) => s.active);
      const out = [];
      if (!payment) {
        out.push(h('div', { key: 'off', className: 's2aa-warn' }, t('plan.paymentOff')));
      } else {
        // Wallet and subscriptions are independent: no aggregate name or misleading shared expiry.
        out.push(h('div', { key: 'wallet', className: 's2aa-wallet' },
          h('div', { className: 's2aa-wallet-value' },
            h('span', { className: 's2aa-muted' }, t('plan.balance')),
            h('span', { className: 's2aa-big' }, data.wallet ? money(data.wallet.balance) : t('unknown'))),
          links.recharge ? h('div', { className: 's2aa-actions' }, h(PurchaseLink, { href: links.recharge, label: t('plan.action.recharge'), onOpen: onAwait })) : null));
        if (active.length) {
          out.push(h('section', { key: 'subs', className: 's2aa-sec' }, h('h4', null, t('plan.subscriptions')),
            h('div', { className: 's2aa-subscriptions' }, active.map((s) => h('article', { key: s.id, className: 's2aa-subscription' },
              h('div', { className: 's2aa-subscription-head' }, h('span', { className: 's2aa-name' }, s.groupName),
                s.expiresAt ? h('span', { className: 's2aa-muted' }, t('plan.expires', { date: formatDate(s.expiresAt), days: daysLeft(s.expiresAt, now) })) : null),
              h('div', { className: 's2aa-periods' },
                h(PeriodCell, { t, label: t('plan.daily'), p: s.daily }),
                h(PeriodCell, { t, label: t('plan.weekly'), p: s.weekly }),
                h(PeriodCell, { t, label: t('plan.monthly'), p: s.monthly })))))));
        }
        // Buying and comparing plans happens on the site itself; one link replaces the plan cards.
        if (links.renew) out.push(h('div', { key: 'more', className: 's2aa-footer-right' }, h(PurchaseLink, { href: links.renew, label: t('plan.more'), link: true, onOpen: onAwait })));
      }
      out.push(h('div', { key: 'await', className: 's2aa-msg' + (notice === 'updated' ? ' s2aa-ok' : ''), role: 'status' },
        notice === 'awaiting' ? t('plan.awaiting') : notice === 'updated' ? t('plan.updated') : ''));
      return out;
    }
    /** Cost cell: unknown prices are never shown as 0. */
    /** Deduction split by billing source: the plan's part reads "套餐 $x", the rest is the amount charged elsewhere. */
    function costParts(t, row) {
      const plan = row.plan ?? 0;
      const other = Math.round(((row.cost ?? 0) - plan) * 1e6) / 1e6;
      const parts = [];
      if (other > 0.00005 || plan <= 0.00005) parts.push(h('span', { key: 'w' }, money(plan > 0.00005 ? other : row.cost)));
      if (plan > 0.00005) parts.push(h('span', { key: 'p', className: 's2aa-plan' }, t('usage.planCost', { value: money(plan) })));
      return parts.flatMap((part, i) => (i ? [' + ', part] : [part]));
    }
    function CostCell({ t, row }) {
      const unknown = row.unknownRequests ?? 0;
      if (unknown > 0 && unknown === row.requests) return h('td', { className: 's2aa-cost' }, t('usage.unknownOnly'));
      return h('td', { className: 's2aa-cost' }, costParts(t, row),
        unknown > 0 ? h('span', { className: 's2aa-warn' }, ' ' + t('usage.unknownSuffix', { n: unknown })) : null);
    }
    const tokensText = (n) => new Intl.NumberFormat().format(n);
    const hasRest = (rest) => Boolean(rest) && (rest.requests > 0 || rest.cost > 0.0001);

    /** Rows plus, when the reports do not cover the whole total, one remainder row so the table adds up. */
    function UsageTable({ t, first, rows, name, rest, restLabel }) {
      const tail = hasRest(rest) ? [{ ...rest, rest: true }] : [];
      return h('table', { className: 's2aa-table' },
        h('thead', null, h('tr', null, h('th', null, first), h('th', null, t('usage.requests')), h('th', null, t('usage.tokens')), h('th', null, t('usage.cost')))),
        h('tbody', null, [...rows, ...tail].map((r, i) => h('tr', { key: i, className: r.rest ? 's2aa-muted' : undefined },
          h('td', { title: r.rest ? t('usage.restHint') : name(r) }, r.rest ? restLabel : name(r)),
          h('td', null, r.requests), h('td', null, tokensText(r.tokens)), h(CostCell, { t, row: r })))));
    }
    function UsageView({ t, data }) {
      const total = data.total;
      const rest = data.rest ?? {};
      return [
        h('div', { key: 'stats', className: 's2aa-stats' },
          // Split known: what the wallet paid and what the plan covered; else one total.
          ...(total.plan !== undefined && total.wallet !== undefined
            ? [h('div', { key: 'w', className: 's2aa-stat' }, h('span', { className: 's2aa-muted' }, t('usage.wallet')), h('b', null, money(total.wallet))),
              h('div', { key: 'p', className: 's2aa-stat' }, h('span', { className: 's2aa-muted' }, t('usage.plan')), h('b', { className: 's2aa-plan' }, money(total.plan)))]
            : [h('div', { key: 'c', className: 's2aa-stat' }, h('span', { className: 's2aa-muted' }, t('usage.cost')), h('b', null, money(total.cost)))]),
          h('div', { className: 's2aa-stat' }, h('span', { className: 's2aa-muted' }, t('usage.requests')), h('b', null, total.requests)),
          h('div', { className: 's2aa-stat' }, h('span', { className: 's2aa-muted' }, t('usage.tokens')), h('b', null, tokensText(total.tokens))),
          data.unknownRequests > 0
            ? h('div', { className: 's2aa-stat' }, h('span', { className: 's2aa-muted' }, t('usage.unknown')), h('b', { className: 's2aa-warn' }, t('usage.unknownCount', { n: data.unknownRequests })))
            : null),
        data.check?.state === 'mismatch' ? h('div', { key: 'check', className: 's2aa-msg s2aa-warn' }, t('usage.check.mismatch')) : null,
        data.models.length || hasRest(rest.models) ? h('div', { key: 'models', className: 's2aa-sec' }, h('h4', null, t('usage.byModel')),
          h(UsageTable, { t, first: t('usage.model'), rows: data.models, name: (r) => r.model, rest: rest.models, restLabel: t('usage.rest') })) : null,
        data.keys.length || hasRest(rest.keys) ? h('div', { key: 'keys', className: 's2aa-sec' }, h('h4', null, t('usage.byAgent')),
          h(UsageTable, { t, first: t('usage.agent'), rows: data.keys, name: (r) => r.name ?? '#' + r.id, rest: rest.keys, restLabel: t('usage.otherKey') })) : null,
        // Where the wallet was charged: each pay-as-you-go group, then everything billed to subscription groups.
        data.groups && (data.groups.length || hasRest(rest.groups)) ? h('div', { key: 'groups', className: 's2aa-sec' }, h('h4', null, t('usage.byGroup')),
          h(UsageTable, { t, first: t('usage.group'), rows: data.groups, name: (r) => r.name ?? '#' + r.id, rest: rest.groups, restLabel: t('usage.planGroups') })) : null,
        data.days.length || hasRest(rest.days) ? h('div', { key: 'days', className: 's2aa-sec' }, h('h4', null, t('usage.byDay')),
          h(UsageTable, { t, first: t('usage.date'), rows: data.days, name: (r) => r.date, rest: rest.days, restLabel: t('usage.rest') })) : null,
      ];
    }
    function parseLimit(value) {
      const s = String(value ?? '').trim();
      if (s === '') return 0;
      const n = Number(s);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    }
    /** Category label of an Agent group: Claude / Codex for the two platforms ai2e sells, else the platform as is. */
    function protocolLabel(t, platform) {
      const labels = { anthropic: 'Anthropic', openai: 'OpenAI', deepseek: 'DeepSeek', gemini: 'Gemini', google: 'Google', xai: 'xAI / Grok', mixed: '混合 / Mixed', antigravity: 'Antigravity', opencode: 'OpenCode' };
      if (Object.hasOwn(labels, platform)) return labels[platform];
      return platform || t('plan.platform.other');
    }
    const PROTOCOLS = ['anthropic-messages', 'openai-responses', 'openai-completions', 'google-generative-ai'];
    /** The Agent protocols a group accepts, in its order (the first is its default). */
    const groupProtocols = (group) => (Array.isArray(group?.protocols) ? group.protocols : []).filter((p) => PROTOCOLS.includes(p));
    /** Label of a key's Agent protocol: the protocol its model route speaks, else its group's platform. */
    function keyProtocolLabel(t, agent) {
      if (PROTOCOLS.includes(agent.protocol)) return t('agent.protocol.' + agent.protocol);
      return agent.platform ? protocolLabel(t, agent.platform) : undefined;
    }
    /** Groups a key can be created for, one entry per server platform category (not wire protocol), in the order ai2e lists them. */
    function protocolsOf(groups) {
      const byPlatform = new Map();
      for (const g of groups) {
        const key = g.platform || '';
        if (!byPlatform.has(key)) byPlatform.set(key, []);
        byPlatform.get(key).push(g);
      }
      return [...byPlatform].map(([platform, items]) => ({ platform, groups: items }));
    }
    const reached = (l) => l.limit !== undefined && (l.used ?? 0) >= l.limit;
    /** A running key whose daily or weekly limit is used up is stopped too; the status ai2e reports does not say so. */
    const statusOf = (agent) => (agent.status === 'active' && (reached(agent.fiveHour ?? {}) || reached(agent.daily) || reached(agent.weekly)) ? 'limited' : agent.status);

    // Native modal supplies focus containment, Escape and focus restoration without a second overlay engine.
    function KeyDialog({ title, onClose, busy = false, editor = false, children }) {
      const ref = React.useRef(null);
      React.useEffect(() => {
        const dialog = ref.current;
        if (!dialog) return undefined;
        const invoker = document.activeElement;
        dialog.showModal();
        return () => { dialog.close(); if (invoker?.isConnected) invoker.focus(); };
      }, []);
      return h('dialog', { ref, className: 's2aa-dialog' + (editor ? ' s2aa-editor-dialog' : ''), closedby: busy ? 'none' : 'closerequest', 'aria-busy': busy, 'aria-label': title, onCancel: (e) => { e.preventDefault(); if (!busy) onClose(); }, onClick: (e) => { if (!busy && e.target === e.currentTarget) { const r = e.currentTarget.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose(); } } },
        h('header', { className: 's2aa-dialog-header' }, h('h3', null, title)), children);
    }
    /** Modal budget editor: supported key settings in a single scrollable column. */
    function BudgetForm({ t, agent, groups = [], onSave, onClose, onBusy = () => {}, settingsHref }) {
      const initial = (l) => (l.limit !== undefined ? String(l.limit) : '');
      const [status, setStatus] = React.useState(['active', 'inactive'].includes(agent.status) ? agent.status : '');

      const submitLock = React.useRef(false);
      const [budget, setBudget] = React.useState(initial(agent.budget));
      const [fiveHour, setFiveHour] = React.useState(initial(agent.fiveHour ?? {}));
      const [daily, setDaily] = React.useState(initial(agent.daily));
      const [weekly, setWeekly] = React.useState(initial(agent.weekly));
      const [busy, setBusy] = React.useState(false);
      const [message, setMessage] = React.useState('');
      async function submit(e) {
        e.preventDefault();
        if (submitLock.current) return;
        const fields = { quota: parseLimit(budget), rate_limit_5h: parseLimit(fiveHour), rate_limit_1d: parseLimit(daily), rate_limit_7d: parseLimit(weekly) };
        if (Object.values(fields).some((v) => v === undefined)) { setMessage(t('agent.invalid')); return; }
        if (status) fields.status = status;
        submitLock.current = true; setBusy(true); onBusy(true);
        setMessage('');
        try {
          const reason = await onSave(fields);
          if (reason) setMessage(t('account.reason.' + reason));
          else setMessage(t('agent.saved'));
        } catch { setMessage(t('account.reason.error')); }
        finally { submitLock.current = false; setBusy(false); onBusy(false); }
      }
      const input = (value, set, label, usage, first) => h('label', { className: 's2aa-field s2aa-limit-field' },
        h('span', { className: 's2aa-field-heading' }, h('span', null, label), h('span', { className: 's2aa-muted s2aa-inline-used' }, t('agent.used', { value: usage === undefined ? '—' : money(usage) }))),
        h('input', { className: 'wb-input', inputMode: 'decimal', value, disabled: busy, autoFocus: first, onChange: (e) => set(e.target.value), placeholder: t('agent.unlimited') }));
      return h('form', { className: 's2aa-editor', onSubmit: submit, 'aria-busy': busy },
        h('div', { className: 's2aa-editor-body' },
          h('section', { className: 's2aa-editor-section', 'aria-label': t('agent.status') },
            h('label', { className: 's2aa-field' }, h('span', null, t('agent.status')),
              h('select', { className: 'wb-input', value: status, disabled: busy, onChange: (e) => setStatus(e.target.value) },
                !status ? h('option', { value: '' }, t('agent.status.' + agent.status)) : null,
                h('option', { value: 'active' }, t('agent.status.active')), h('option', { value: 'inactive' }, t('agent.status.inactive'))))),
          h('section', { className: 's2aa-editor-grid', 'aria-label': t('agent.limits') },
            input(budget, setBudget, t('agent.budget') + ' (USD)', agent.budget.used, true),
            input(fiveHour, setFiveHour, t('agent.fiveHour') + ' (USD)', agent.fiveHour?.used),
            input(daily, setDaily, t('agent.daily') + ' (USD)', agent.daily.used),
            input(weekly, setWeekly, t('agent.weekly') + ' (USD)', agent.weekly.used)),
          h('p', { className: 's2aa-muted' }, t('agent.capabilityUnknown'))),
        h('footer', { className: 's2aa-editor-footer' },
          h('div', { className: 's2aa-editor-message s2aa-err', role: 'status' }, message),
          h('div', { className: 's2aa-actions' },
            h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: () => { if (!submitLock.current) onClose(false); }, disabled: busy }, t('agent.cancel')),
            h('button', { type: 'submit', className: 'wb-btn wb-btn-sm wb-btn-primary', disabled: busy }, busy ? t('agent.saving') : t('agent.saveSupported')))));
    }
    /** Spent / budget with a thin bar; without a budget one line of text. */
    function Meter({ t, agent }) {
      const b = agent.budget;
      if (b.limit !== undefined) {
        return h('div', { className: 's2aa-meter' }, h('span', { className: 's2aa-meter-t' }, (b.used === undefined ? '—' : money(b.used)) + ' / ' + money(b.limit)), h(Bar, { used: b.used ?? 0, limit: b.limit }));
      }
      return h('div', { className: 's2aa-meter' }, h('span', { className: 's2aa-meter-t s2aa-muted' }, t('agent.noBudget') + (b.used !== undefined ? ' · ' + t('agent.used', { value: money(b.used) }) : '')));
    }
    /** One key on one compact row; the budget editor and the delete confirmation open as a second line under it. */
    function AgentRow({ t, agent, groups, writable, settingsHref, update, selectable, selected, onSelect, deleting, notify, duplicate, onDelete, retrySync }) {
      const [panel, setPanel] = React.useState(null);
      const [editorBusy, setEditorBusy] = React.useState(false);
      // Busy from the request until the refreshed Agent arrives, so the old state cannot be toggled again.
      const [busy, setBusy] = React.useState(false);
      const budgetButton = React.useRef(null);
      const refocus = React.useRef(false);
      React.useEffect(() => { setBusy(false); }, [agent]);
      React.useEffect(() => {
        if (!busy) return undefined;
        const timer = setTimeout(() => setBusy(false), 10_000);
        return () => clearTimeout(timer);
      }, [busy]);
      React.useEffect(() => {
        if (panel === null && refocus.current) { refocus.current = false; budgetButton.current?.focus?.(); }
      }, [panel]);
      async function change(fields) {
        setBusy(true);
        const reason = await update(agent.id, fields);
        if (reason) setBusy(false);
        return reason;
      }
      const status = statusOf(agent);
      const on = agent.status === 'active';
      const switchable = writable && (agent.status === 'active' || agent.status === 'inactive');
      const stopped = status === 'quota_exhausted' || status === 'limited';
      const why = !writable ? t('account.reason.readonly') : stopped ? t('agent.stopped') : agent.status === 'expired' ? t('agent.expiredHint') : agent.status === 'unknown' ? t('agent.status.unknown') : on ? t('agent.disable') : t('agent.enable');
      const tone = { active: 'wb-tag-success', inactive: '', quota_exhausted: 'wb-tag-error', limited: 'wb-tag-error', expired: 'wb-tag-error' }[status] ?? 'wb-tag-warn';
      // A DSH key is named after the group it was created in, and the group can be changed on the site later:
      // its title is the group it bills to now.
      const base = agent.dsh && agent.groupName ? agent.groupName : agent.name;
      // Keys of one group share its name; the id tells them apart.
      const title = duplicate ? base + ' #' + agent.id : base;
      const limitLine = (label, l) => (l.limit !== undefined ? label + ' ' + money(l.used ?? 0) + ' / ' + money(l.limit) : null);
      const tip = [agent.name + (agent.dsh ? ' · ' + t('agent.dsh') : ''), agent.groupName && agent.groupName !== title ? agent.groupName : null,
        limitLine(t('agent.daily'), agent.daily), limitLine(t('agent.weekly'), agent.weekly),
        agent.lastUsedAt ? t('agent.lastUsed', { date: formatDate(agent.lastUsedAt) }) : null].filter(Boolean).join('\n');
      const openBudget = () => { if (writable && !busy && !deleting) setPanel('budget'); };
      return h(React.Fragment, null, h('tr', { className: 's2aa-key', 'data-state': status, 'data-selected': selected || undefined },
        h('td', { title: tip }, h('label', { className: 's2aa-pick', onClick: (e) => e.stopPropagation() }, h('input', { type: 'checkbox', checked: selected, disabled: !selectable || deleting, 'aria-label': t('agent.select', { name: title }), onClick: (e) => e.stopPropagation(), onKeyDown: (e) => e.stopPropagation(), onChange: () => { if (selectable) onSelect(agent.id); } }))),
        h('td', null, h('span', { className: 's2aa-key-name', title: tip }, title)),
        h('td', null, keyProtocolLabel(t, agent) ? h('span', { className: 'wb-tag' }, keyProtocolLabel(t, agent)) : '—'),
        h('td', null, h('span', { className: 'wb-tag ' + tone }, t('agent.status.' + status)), ['disabled', 'enabled', 'missing'].includes(agent.routeState) ? h('div', { className: 's2aa-muted' }, t('agent.route.' + agent.routeState)) : null),
        h('td', null, h(Meter, { t, agent })),
        h('td', null, h('div', { className: 's2aa-limits' }, [['fiveHour', agent.fiveHour], ['daily', agent.daily], ['weekly', agent.weekly]].filter(([, l]) => l?.limit !== undefined).map(([label, l]) => h('div', { key: label, className: 's2aa-limit-meter' }, h('span', null, t('agent.' + label) + ' · ' + (l.used === undefined ? '—' : money(l.used)) + ' / ' + money(l.limit)), l.used !== undefined ? h(Bar, { used: l.used, limit: l.limit }) : null)))),
        h('td', null, h('div', { className: 's2aa-key-actions' },
          h('button', { type: 'button', role: 'switch', className: 'wb-switch', 'aria-checked': on, 'aria-label': t('agent.toggle', { name: title }), disabled: !switchable || busy || deleting, title: why, onKeyDown: (e) => e.stopPropagation(), onClick: async (e) => { e.stopPropagation(); const reason = await change({ status: on ? 'inactive' : 'active' }); if (reason) notify({ error: true, text: t('account.reason.' + reason) }); } }),
          agent.routeState === 'missing' ? h('button', { type: 'button', className: 'wb-btn wb-btn-sm', disabled: !writable || busy || deleting || agent.routeReason === 'unsupported-protocol', title: t('agent.syncReason.' + (agent.routeReason === 'unsupported-protocol' ? 'unsupported' : 'pending')), 'aria-busy': busy, onClick: async () => { if (busy) return; setBusy(true); try { await retrySync(agent.id); } finally { setBusy(false); } } }, t(busy ? 'agent.syncing' : 'agent.retrySync')) : null,
          h('button', { ref: budgetButton, type: 'button', className: 'wb-icon-btn s2aa-key-edit', title: t('agent.editBudget') + ' · ' + title, 'aria-label': t('agent.editBudget') + ' · ' + title, 'aria-haspopup': 'dialog', disabled: !writable || busy || deleting, onClick: (e) => { e.stopPropagation(); openBudget(); } }, WbIcons.wbIcon(h, 'edit')),
          h('button', { type: 'button', className: 'wb-icon-btn s2aa-key-delete', title: t('agent.delete') + ' · ' + title, 'aria-label': t('agent.delete') + ' · ' + title, 'aria-haspopup': 'dialog', disabled: !selectable || busy || deleting, onClick: (e) => { e.stopPropagation(); onDelete(agent); } }, WbIcons.wbIcon(h, 'trash'))))),
        panel === 'budget' ? h('tr', null, h('td', { colSpan: 7 }, h(KeyDialog, { editor: true, busy: editorBusy, title: t('agent.editBudget') + ' · ' + title, onClose: () => { refocus.current = true; setPanel(null); } }, h(BudgetForm, { t, agent, groups, settingsHref, onBusy: setEditorBusy, onClose: (saved) => { refocus.current = true; setPanel(null); if (saved) notify({ text: t('agent.saved') }); }, onSave: (fields) => change(fields) })))) : null);
    }
    function CreateForm({ t, groups, onCreate, onClose, onBusy }) {
      const protocols = React.useMemo(() => protocolsOf(groups), [groups]);
      const [platform, setPlatform] = React.useState(protocols[0]?.platform ?? '');
      const [groupId, setGroupId] = React.useState(undefined);
      const [protocol, setProtocol] = React.useState(undefined);
      const [draft, setDraft] = React.useState({ name: '', fiveHour: '', daily: '', weekly: '' });
      const submitLock = React.useRef(false);
      const [budget, setBudget] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [invalid, setInvalid] = React.useState(false);
      const current = protocols.find((p) => p.platform === platform) ?? protocols[0];
      const group = current?.groups.find((g) => g.id === groupId) ?? current?.groups[0];
      // The Agent protocols the chosen group accepts; the group's default until another is picked.
      const accepted = groupProtocols(group);
      const chosen = accepted.includes(protocol) ? protocol : accepted[0];
      async function submit(e) {
        e.preventDefault(); if (submitLock.current) return; const quota = parseLimit(budget);
        if (quota === undefined) { setInvalid(true); return; }
        if (!group || !draft.name.trim()) { setInvalid(true); return; }
        setInvalid(false); submitLock.current = true; setBusy(true); onBusy(true);
        const started = Date.now();
        const finishPending = async () => {
          const elapsed = Date.now() - started;
          if (elapsed >= LOADING_REVEAL_MS && elapsed < LOADING_REVEAL_MS + 300) await new Promise((resolve) => setTimeout(resolve, LOADING_REVEAL_MS + 300 - elapsed));
        };
        try {
          const fields = { name: draft.name, quota, ...(chosen ? { protocol: chosen } : {}) };
          for (const [key, field] of [['fiveHour', 'rate_limit_5h'], ['daily', 'rate_limit_1d'], ['weekly', 'rate_limit_7d']]) {
            if (draft[key] !== '') { const value = parseLimit(draft[key]); if (value === undefined) { setInvalid(true); return; } fields[field] = value; }
          }
          const done = await onCreate(group, fields); await finishPending(); if (done) onClose();
        }
        finally { await finishPending(); submitLock.current = false; setBusy(false); onBusy(false); }
      }
      return h('form', { className: 's2aa-create', onSubmit: submit, 'aria-busy': busy },
        h('div', { className: 's2aa-editor-body' },
        h('fieldset', { className: 's2aa-vendors' }, h('legend', null, t('agent.category')),
          protocols.map((p) => h('label', { key: p.platform, className: 's2aa-vendor' },
            h('input', { type: 'radio', name: 'category', value: p.platform, checked: current?.platform === p.platform, disabled: busy, onChange: () => { setPlatform(p.platform); setGroupId(undefined); setProtocol(undefined); } }),
            h('span', { className: 's2aa-vendor-mark', 'aria-hidden': true }, p.platform.slice(0, 1).toUpperCase()), protocolLabel(t, p.platform)))),
        h('label', { className: 's2aa-field' }, h('span', null, t('agent.group')), h(WbSelect, { 'aria-label': t('agent.group'), value: group?.id, disabled: busy, onChange: (v) => { setGroupId(v); setProtocol(undefined); }, options: (current?.groups ?? []).map((g) => ({ value: g.id, label: g.name })) })),
        accepted.length
          ? h('label', { className: 's2aa-field' }, h('span', null, t('agent.protocol')), h(WbSelect, { 'aria-label': t('agent.protocol'), value: chosen, disabled: busy || accepted.length < 2, onChange: setProtocol, options: accepted.map((p) => ({ value: p, label: t('agent.protocol.' + p) })) }))
          : h('p', { className: 's2aa-muted', role: 'status' }, t('agent.unsupportedProtocol')),
        h('label', { className: 's2aa-field' }, h('span', null, t('agent.draft.name')), h('input', { className: 'wb-input', name: 'name', required: true, maxLength: 100, value: draft.name, disabled: busy, autoComplete: 'off', onChange: (e) => setDraft((prev) => ({ ...prev, name: e.target.value })) })),
        h('label', { className: 's2aa-field' }, h('span', { className: 's2aa-muted' }, t('agent.createBudget')), h('input', { className: 'wb-input', name: 'quota', inputMode: 'decimal', value: budget, disabled: busy, 'aria-invalid': invalid ? 'true' : undefined, placeholder: t('agent.unlimited'), onChange: (e) => { setBudget(e.target.value); setInvalid(false); } })),
        h('details', { className: 's2aa-editor-advanced' }, h('summary', null, t('agent.advanced')),
          h('div', { className: 's2aa-editor-grid' }, ['fiveHour', 'daily', 'weekly'].map((key) => h('label', { key, className: 's2aa-field' }, h('span', null, t('agent.' + key) + ' (USD)'), h('input', { className: 'wb-input', name: key, inputMode: 'decimal', value: draft[key], disabled: busy, onChange: (e) => setDraft((prev) => ({ ...prev, [key]: e.target.value })) })))),
          h('p', { className: 's2aa-muted' }, t('agent.capabilityUnknown')))),

        h('footer', { className: 's2aa-editor-footer' }, h('div', { className: 's2aa-editor-message' + (invalid ? ' s2aa-err' : ' s2aa-muted'), role: 'status', 'aria-live': 'polite', 'aria-atomic': true }, invalid ? t('agent.invalid') : busy ? h('span', { className: 's2aa-create-pending' }, t('agent.creating'), h('span', { className: 's2aa-create-dots', 'aria-hidden': true }, [0, 1, 2].map((i) => h('span', { key: i, style: { animationDelay: (i * 150) + 'ms' } }, '·')))) : ''),
          h('div', { className: 's2aa-actions' }, h('button', { type: 'button', className: 'wb-btn wb-btn-sm', disabled: busy, onClick: onClose }, t('agent.cancel')), h('button', { type: 'submit', className: 'wb-btn wb-btn-sm wb-btn-primary s2aa-create-submit', disabled: busy || !group }, busy ? t('agent.creating') : t('agent.createDo')))));
    }
    function RechargeLink({ t, href, onAwait }) {
      const links = React.useContext(LinkContext());
      return h('a', { className: 's2aa-link', href, target: '_blank', rel: 'noopener noreferrer', onClick: inAppClick(links, href, onAwait) }, t('agent.goRecharge'));
    }
    Object.assign(zh, { 'agent.category': '供应商 / 类别', 'agent.draftBadge': '草稿', 'agent.unsupportedProtocol': '此分组尚无已验证的模型线路适配器，暂不能在此创建。', 'agent.option.ip': 'IP 限制', 'agent.option.limits': '速率额度', 'agent.option.expiry': '有效期' });
    Object.assign(en, { 'agent.category': 'Vendor / category', 'agent.draftBadge': 'Draft', 'agent.unsupportedProtocol': 'No verified model route adapter for this group; creation is unavailable here.', 'agent.option.ip': 'IP restrictions', 'agent.option.limits': 'Rate limits', 'agent.option.expiry': 'Expiry' });
    Object.assign(zh, { 'agent.unsupportedProtocol': '可创建密钥；此类别暂不支持模型线路。', 'agent.capabilityUnknown': 'IP 限制与有效期尚无已验证的写入能力，请在 AI2E 网站管理。', 'agent.saved': '已保存。', 'agent.keyCreated': '已创建密钥：{name}', 'agent.limitsPending': '密钥已保留，但限额未保存；请编辑此密钥重试，不要重复创建。' });
    Object.assign(en, { 'agent.unsupportedProtocol': 'Key creation available; model routes are not supported for this category.', 'agent.capabilityUnknown': 'IP restrictions and expiry have no verified write capability; manage them on AI2E.', 'agent.saved': 'Saved.', 'agent.keyCreated': 'Key created: {name}', 'agent.limitsPending': 'Key retained, but limits were not saved. Edit this key to retry; do not create again.' });
    Object.assign(zh, { 'agent.retrySync': '重试同步', 'agent.syncing': '同步中', 'agent.syncReason.pending': '模型线路尚未同步；只重试此密钥，不会创建或删除密钥。', 'agent.syncReason.unsupported': '此类别暂不支持模型线路。' });
    Object.assign(en, { 'agent.retrySync': 'Retry sync', 'agent.syncing': 'Syncing', 'agent.syncReason.pending': 'Model route pending; retries this key without creating or deleting keys.', 'agent.syncReason.unsupported': 'Model routes are not supported for this category.' });
    Object.assign(zh, { 'agent.protocol.anthropic-messages': 'Claude', 'agent.protocol.openai-responses': 'Codex', 'agent.protocol.openai-completions': 'Chat Completions', 'agent.protocol.google-generative-ai': 'Gemini', 'agent.openFailed.PROTOCOL_UNAVAILABLE': '{name} 添加密钥失败：该分组不支持所选 Agent 协议。' });
    Object.assign(en, { 'agent.protocol.anthropic-messages': 'Claude', 'agent.protocol.openai-responses': 'Codex', 'agent.protocol.openai-completions': 'Chat Completions', 'agent.protocol.google-generative-ai': 'Gemini', 'agent.openFailed.PROTOCOL_UNAVAILABLE': 'Could not add a {name} key: the group does not accept the chosen Agent protocol.' });
    const OPEN_FAILURES  = ['INSUFFICIENT_BALANCE', 'SUBSCRIPTION_REQUIRED', 'USAGE_LIMIT_EXCEEDED', 'GROUP_UNAVAILABLE', 'NO_MODELS', 'PROTOCOL_UNAVAILABLE'];
    function AgentsView({ t, data, refresh, onAwait }) {
      const [creating, setCreating] = React.useState(false);
      const [createBusy, setCreateBusy] = React.useState(false);
      const [selected, setSelected] = React.useState([]);
      const [confirming, setConfirming] = React.useState(null);
      const [deleting, setDeleting] = React.useState(false);
      const deleteLock = React.useRef(false);
      const [message, setMessage] = React.useState(null);
      const selectedAgents = data.agents.filter((a) => selected.includes(a.id));
      const selectable = Boolean(data.writable && data.deletable);
      const toggleSelection = (id) => { if (!deleteLock.current) setSelected((ids) => ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id]); };
      async function update(id, fields) { const res = await accountPost({ action: 'agent.update', id, ...fields }); if (res.ok) { for (const key of accountViews.keys()) if (key !== 'view=agents') accountViews.delete(key); refresh(); if (res.sync && res.sync.status !== 'synced') setMessage({ error: true, text: t('agent.syncPending') }); } return res.ok ? null : (res.reason || 'error'); }
      async function retrySync(id) {
        const res = await accountPost({ action: 'key.sync', id });
        const synced = res.ok && res.sync?.status === 'synced';
        setMessage({ error: !synced, text: t(synced ? 'agent.saved' : 'agent.syncPending') });
        refresh();
      }
      async function removeSelected() {
        if (deleteLock.current || !confirming?.length || !data.writable || !data.deletable) return;
        deleteLock.current = true; setDeleting(true);
        const targets = confirming.slice(); const failed = []; const reasons = [];
        try {
          for (const agent of targets) { const res = await accountPost({ action: 'agent.delete', id: agent.id }); if (!res.ok) { failed.push(agent.id); reasons.push(agent.name + ': ' + t('account.reason.' + (res.reason || 'error'))); } }
          setSelected(failed); setMessage({ error: failed.length > 0, text: t('agent.deleteResult', { ok: targets.length - failed.length, failed: failed.length }) + (reasons.length ? ' ' + reasons.join('; ') : '') });
        } finally { setConfirming(null); setDeleting(false); deleteLock.current = false; refresh(); }
      }
      async function create(group, fields) {
        setMessage(null);
        const res = await accountPost({ action: 'key.create', groupId: group.id, ...fields });
        if (!res.ok) { setMessage({ error: true, text: t('account.reason.' + (res.reason || 'error')) }); return false; }
        const partial = res.limits === 'failed' || res.sync?.status === 'failed';
        setMessage({ error: partial, text: t('agent.keyCreated', { name: res.name }) + (res.limits === 'failed' ? ' ' + t('agent.limitsPending') : '') + (res.sync?.status === 'failed' ? ' ' + t('agent.syncPending') : '') });
        refresh(); return true;
      }
      const groups = data.groups; const canCreate = Boolean((data.creatable ?? data.writable) && groups?.length);
      const whyNot = !data.writable ? t('account.reason.readonly') : groups === undefined ? t('agent.groupsFailed') : !groups.length ? t('agent.none') : undefined;
      return h('div', { className: 's2aa-keys' },
        h('div', { className: 's2aa-toolbar' }, h('button', { type: 'button', className: 'wb-btn wb-btn-sm' + (creating ? '' : ' wb-btn-primary'), 'aria-haspopup': 'dialog', disabled: !canCreate || deleting, title: whyNot, onClick: () => setCreating(true) }, t('agent.create')), groups === undefined ? h('span', { className: 's2aa-err' }, t('agent.groupsFailed')) : null, groups === undefined ? h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: refresh }, t('account.retry')) : null),
        creating ? h(KeyDialog, { editor: true, busy: createBusy, title: t('agent.create'), onClose: () => setCreating(false) }, h(CreateForm, { t, groups, onCreate: create, onBusy: setCreateBusy, onClose: () => setCreating(false) })) : null,
        confirming ? h(KeyDialog, { title: t('agent.deleteTitle', { n: confirming.length }), busy: deleting, onClose: () => { if (!deleteLock.current) setConfirming(null); } }, h('p', { className: 's2aa-warn' }, t('agent.deleteConfirm')), h('div', { className: 's2aa-actions' }, h('button', { type: 'button', className: 'wb-btn wb-btn-sm', disabled: deleting, autoFocus: true, onClick: () => { if (!deleteLock.current) setConfirming(null); } }, t('agent.cancel')), h('button', { type: 'button', className: 'wb-btn wb-btn-sm wb-btn-danger', disabled: deleting, onClick: removeSelected }, deleting ? t('agent.deleting') : t('agent.deleteYes')))) : null,
        !data.writable ? h('div', { className: 's2aa-warn' }, t('account.reason.readonly')) : null,
        data.removedRoutes ? h('div', { className: 's2aa-muted', role: 'status' }, t('agent.routesRemoved', { n: data.removedRoutes })) : null,
        data.addedRoutes ? h('div', { className: 's2aa-muted', role: 'status' }, t('agent.routesAdded', { n: data.addedRoutes })) : null,
        h('div', { className: 's2aa-msg' + (message?.error ? ' s2aa-err' : message ? ' s2aa-ok' : ''), role: 'status' }, message?.text ?? '', message?.recharge && data.links?.recharge ? [' ', h(RechargeLink, { key: 'recharge', t, href: data.links.recharge, onAwait })] : null),
        h('div', { className: 's2aa-list s2aa-table-scroll', role: 'region', tabIndex: 0, 'aria-label': t('account.tab.agents'), 'data-selecting': selectedAgents.length > 0 || undefined }, h('table', { className: 's2aa-key-table' }, h('thead', null, h('tr', null,
          h('th', { scope: 'col' }, data.agents.length ? h('label', { className: 's2aa-pick' }, h('input', { type: 'checkbox', 'aria-label': t('agent.selectAll'), checked: selectedAgents.length === data.agents.length, ref: (el) => { if (el) el.indeterminate = selectedAgents.length > 0 && selectedAgents.length < data.agents.length; }, disabled: !selectable || deleting, onChange: () => { if (selectable && !deleteLock.current) setSelected(selectedAgents.length === data.agents.length ? [] : data.agents.map((a) => a.id)); } })) : null), ['name', 'protocol', 'status', 'budget', 'limits', 'switch'].map((field) => h('th', { key: field, scope: 'col' }, t('agent.' + field))))), h('tbody', null, data.agents.map((a, _i, all) => h(AgentRow, { key: a.id, t, agent: a, groups: data.groups, duplicate: all.filter((o) => (o.dsh && o.groupName ? o.groupName : o.name) === (a.dsh && a.groupName ? a.groupName : a.name)).length > 1, writable: data.writable, settingsHref: data.links?.settings, selectable, selected: selected.includes(a.id), onSelect: toggleSelection, deleting, update, retrySync, onDelete: (agent) => { if (!deleteLock.current && selectable) setConfirming([agent]); }, notify: setMessage }))))),
        !data.complete ? h('div', { className: 's2aa-muted' }, t('agent.partial', { n: data.agents.length })) : null,
        selectable && selectedAgents.length ? h('div', { className: 's2aa-selection-anchor' }, h('div', { className: 's2aa-selection-bar', role: 'group', 'aria-label': t('agent.selectedCount', { n: selectedAgents.length }) }, h('span', { role: 'status' }, t('agent.selectedCount', { n: selectedAgents.length })), h('button', { type: 'button', className: 'wb-btn wb-btn-sm wb-btn-danger', disabled: deleting, onClick: () => { if (!deleteLock.current) setConfirming(selectedAgents.slice()); } }, t('agent.deleteSelected', { n: selectedAgents.length })), h('button', { type: 'button', className: 'wb-btn wb-btn-sm', disabled: deleting, onClick: () => { if (!deleteLock.current) setSelected([]); } }, t('agent.clearSelection')))) : null);
    }


    let accountSeq = 0;
    const PREFETCH = ['view=overview', 'view=usage&range=7d', 'view=agents', 'view=usage&range=today', 'view=usage&range=30d'];
    function AccountPage({ t, openInApp, ads }) {
      const idPrefix = React.useMemo(() => 's2aa-' + ++accountSeq, []);
      const [tab, setTab] = React.useState('plan');
      const [range, setRange] = React.useState('7d');
      const [nonce, setNonce] = React.useState(0);
      const [notice, setNotice] = React.useState(null);
      const snapshot = React.useRef(null);
      const query = tab === 'plan' ? 'view=overview' : tab === 'usage' ? 'view=usage&range=' + range : 'view=agents';
      const view = useAccountView(query, nonce, PREFETCH);
      const refresh = React.useCallback(() => setNonce((n) => n + 1), []);
      React.useEffect(() => {
        if (tab === 'usage') return undefined;
        const onFocus = () => { if (document.visibilityState !== 'hidden') refresh(); };
        window.addEventListener('focus', onFocus);
        return () => window.removeEventListener('focus', onFocus);
      }, [tab, refresh]);
      // After a purchase link, the notice stays until ai2e reports a change in plan, expiry or balance.
      const planData = tab === 'plan' ? view.data : undefined;
      React.useEffect(() => {
        if (notice !== 'awaiting' || !planData || snapshot.current === null) return;
        if (planSnapshot(planData) !== snapshot.current) { snapshot.current = null; setNotice('updated'); }
      }, [planData, notice]);
      // A purchase in the in-app Browser does not move window focus, so re-read for a while after a purchase link.
      const [awaitUntil, setAwaitUntil] = React.useState(0);
      React.useEffect(() => {
        // Usage reads are heavy queries on ai2e; they stay manual.
        if (!awaitUntil || tab === 'usage') return undefined;
        const timer = setInterval(() => { if (Date.now() > awaitUntil) setAwaitUntil(0); else refresh(); }, AWAIT_POLL_MS);
        return () => clearInterval(timer);
      }, [awaitUntil, refresh, tab]);
      React.useEffect(() => { if (notice === 'updated') setAwaitUntil(0); }, [notice]);
      const onAwait = () => {
        if (tab === 'plan') { snapshot.current = planSnapshot(planData); setNotice('awaiting'); }
        setAwaitUntil(Date.now() + AWAIT_MS);
      };
      const now = Date.now();
      let body;
      if (view.data) {
        if (tab === 'plan') body = h(PlanView, { t, data: view.data, now, notice, onAwait });
        else if (tab === 'usage') body = h(UsageView, { t, data: view.data });
        else body = h(AgentsView, { t, data: view.data, refresh, onAwait });
      } else if (view.reason) body = h(Reason, { t, reason: view.reason, retry: refresh });
      else body = h(Loading, { t, reveal: view.reveal });
      const linkValue = React.useMemo(() => ({ open: openInApp, noFrame: view.data?.links?.noFrame }), [openInApp, view.data?.links?.noFrame]);
      // 广告位（FDE-8）放在页面内容末尾；ai2e 没提供服务时不显示。
      let AdSlot = null;
      try { const service = typeof ads === 'function' ? ads() : null; AdSlot = service && typeof service.AdSlot === 'function' ? service.AdSlot : null; } catch { AdSlot = null; }
      return h(LinkContext().Provider, { value: linkValue }, h('div', { className: 's2aa-page' }, h('div', { className: 's2aa' },
        h('style', null, WB_CSS + WbPage.WB_PAGE_CSS + WbTabsKit.WB_TABS_CSS + CSS + ACCOUNT_CSS),
        h('div', { className: 'wb-page-head' }, h('div', { className: 's2aa-heading' }, h('h1', { className: 'wb-page-title' }, t('account.title')), view.data?.fetchedAt ? h('span', { className: 's2aa-stamp' }, t('account.updated', { time: formatClock(view.data.fetchedAt) })) : null), h('div', { className: 'wb-page-actions' }, h('button', { type: 'button', className: 'wb-icon-btn', title: t('action.refresh'), 'aria-label': t('action.refresh'), onClick: refresh }, h(RefreshIcon, { spin: view.busy && Boolean(view.data) })))),
        h(WbTabs, { idPrefix, label: t('account.title'), value: tab, onChange: setTab, items: ['plan', 'usage', 'agents'].map((v) => ({ id: v, label: t('account.tab.' + v) })) }),
        h('div', { id: idPrefix + '-panel', role: 'tabpanel', 'aria-labelledby': idPrefix + '-tab-' + tab, className: 's2aa-sec' }, tab === 'usage' ? h(Segmented, { label: t('account.tab.usage'), value: range, onChange: setRange, options: ['today', '7d', '30d'].map((v) => ({ value: v, label: t('usage.range.' + v) })) }) : null, body,
          view.data && view.error ? h('div', { className: 's2aa-row' }, h('span', { className: 's2aa-err' }, t('account.reason.' + (['unavailable', 'login', 'mcp-disabled', 'readonly'].includes(view.error) ? view.error : 'error'))), h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: refresh }, t('account.retry'))) : null),
        AdSlot ? h('div', { className: 's2aa-ad' }, h(AdSlot, { placement: 'ai2e-account' })) : null)));
    }
    function accountOpener(ctx) {
      const layout = ctx.get('layout');
      return layout && typeof layout.selectPanel === 'function' ? () => layout.selectPanel(ACCOUNT_PANEL_ID) : undefined;
    }
    function registerAccountPage(ctx, t) {
      const openInApp = (url) => { const sidebar = ctx.get('sidebarRight'); if (!sidebar || typeof sidebar.openTab !== 'function') throw new Error('in-app browser unavailable'); sidebar.openTab('browser', { params: { url } }); };
      const ads = () => (typeof ctx.get === 'function' ? ctx.get('workbenchAds') : null);
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: ACCOUNT_PANEL_ID, locale: NS }, () => h(AccountPage, { t, openInApp, ads })));
    }

    return {
      invalidateAccountViews,
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ai2e-balance: dictionaries');
        const t = ctx.locale.bind(NS);
        registerAccountPage(ctx, t);
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'ai2e-balance',
          order: 50,
          inject: (sessionId) => {
            let directory;
            try {
              directory = ctx.get('modelDirectories')?.directoryFor(sessionId);
            } catch {
              directory = undefined;
            }
            let session;
            try {
              session = ctx.get('sessions')?.binding(sessionId)?.session;
            } catch {
              session = undefined;
            }
            return {
              t,
              session: session && typeof session.subscribe === 'function' ? session : undefined,
              directory: directory?.store,
              openInApp: (url) => {
                const sidebar = ctx.get('sidebarRight');
                if (!sidebar) throw new Error('in-app browser unavailable');
                sidebar.openTab('browser', { params: { url } });
              },
              openAccount: accountOpener(ctx),
              load: directory ? () => { directory.load().catch(() => {}); } : undefined,
            };
          },
        }, Balance));
      },
    };
    })();
    return {
      inject: [...new Set(['slots', 'locale', 'connection', ...Balance.inject])],
      // The balance and AI2E account page part (tests drive it directly).
      parts: { balance: Balance },
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'account: dictionaries');
        const t = ctx.locale.bind(NS);
        const listeners = new Set();
        let disposed = false, timer, generation = 0;
        // Plugin-local page cache (ui-kit/local-cache.js, A4A-2252). Only the three display fields (nickname, email, balance) are kept in
        // the browser; no grant, token or error detail. It seeds the name and balance shown before the first status reply; notify is the only
        // writer, and signing out clears it.
        const LocalCache = (function () {
const PREFIX = 'wb-cache';

function createLocalCache(options = {}) {
  const namespace = String(options.namespace || 'default');
  const version = Number.isInteger(options.version) ? options.version : 1;
  const maxBytes = Number.isFinite(options.maxBytes) ? options.maxBytes : 400000;
  const ttlMs = Number.isFinite(options.ttlMs) ? options.ttlMs : 60000;
  const expireMs = Number.isFinite(options.expireMs) ? options.expireMs : 7 * 24 * 3600 * 1000;
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const sanitize = typeof options.sanitize === 'function' ? options.sanitize : null;
  const memory = new Map();
  const listeners = new Map();
  const base = PREFIX + ':' + namespace + ':v' + version + ':';
  let watching = false;

  const storage = () => {
    if (options.storage !== undefined) return options.storage;
    try { return globalThis.localStorage || null; } catch (_error) { return null; }
  };
  const notify = (key) => {
    const set = listeners.get(key);
    if (!set) return;
    for (const fn of [...set]) { try { fn(); } catch (_error) { /* a subscriber must not break the writer */ } }
  };
  const load = (key) => {
    if (memory.has(key)) return memory.get(key);
    const store = storage();
    if (!store) return null;
    try {
      const raw = store.getItem(base + key);
      if (!raw) return null;
      const entry = JSON.parse(raw);
      if (!entry || entry.v !== version || !Number.isFinite(entry.at) || !('value' in entry)) { store.removeItem(base + key); return null; }
      entry.sig = JSON.stringify(entry.value);
      memory.set(key, entry);
      return entry;
    } catch (_error) { return null; }
  };
  const watch = () => {
    if (watching || typeof globalThis.addEventListener !== 'function') return;
    watching = true;
    // Another tab wrote this key: drop the memory copy so the next read sees it, and tell our subscribers.
    globalThis.addEventListener('storage', (event) => {
      if (!event || typeof event.key !== 'string' || !event.key.startsWith(base)) return;
      const key = event.key.slice(base.length);
      memory.delete(key);
      notify(key);
    });
  };

  function remove(key) {
    memory.delete(key);
    const store = storage();
    if (store) { try { store.removeItem(base + key); } catch (_error) { /* ignore */ } }
    notify(key);
  }
  function read(key) {
    const entry = load(key);
    if (!entry) return null;
    const age = now() - entry.at;
    if (age > expireMs) { remove(key); return null; }
    return { value: entry.value, at: entry.at, stale: age > ttlMs };
  }
  function write(key, value) {
    let kept;
    let sig;
    try { kept = sanitize ? sanitize(key, value) : value; sig = JSON.stringify(kept); } catch (_error) { return { ok: false, persisted: false, reason: 'unserializable' }; }
    if (sig === undefined) return { ok: false, persisted: false, reason: 'unserializable' };
    const previous = memory.get(key);
    const entry = { v: version, at: now(), value: JSON.parse(sig), sig };
    memory.set(key, entry);
    let persisted = false;
    let reason;
    const store = storage();
    if (!store) reason = 'no-storage';
    else if (sig.length > maxBytes) { reason = 'oversize'; try { store.removeItem(base + key); } catch (_error) { /* ignore */ } }
    else {
      try { store.setItem(base + key, JSON.stringify({ v: version, at: entry.at, value: entry.value })); persisted = true; } catch (_error) { reason = 'write-failed'; }
    }
    if (!previous || previous.sig !== sig) notify(key);
    return { ok: true, persisted, ...(reason ? { reason } : {}) };
  }
  function subscribe(key, fn) {
    watch();
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key).add(fn);
    return () => { const set = listeners.get(key); if (set) { set.delete(fn); if (!set.size) listeners.delete(key); } };
  }
  function clear() {
    const keys = new Set(memory.keys());
    const store = storage();
    if (store) {
      try { for (let i = store.length - 1; i >= 0; i--) { const name = store.key(i); if (name && name.startsWith(base)) keys.add(name.slice(base.length)); } } catch (_error) { /* ignore */ }
    }
    for (const key of keys) remove(key);
  }
  return { read, write, remove, subscribe, clear, namespace, version };
}

return { createLocalCache };
})();
        const profileCache = LocalCache.createLocalCache({ namespace: 'account', ttlMs: 30000, sanitize: (_key, value) => ({ nickname: value && value.nickname, email: value && value.email, balance: value && value.balance }) });
        const cachedProfile = () => { const hit = profileCache.read('profile'); return hit ? hit.value : undefined; };
        let snapshot = { connected: false, inFlight: false, busy: false, loaded: false, routes: { open: false }, profile: cachedProfile() };
        const notify = patch => {
          if (disposed) return;
          const nextSnapshot = { ...snapshot, ...patch };
          if (snapshot.identity !== nextSnapshot.identity ||
              (snapshot.connected && (!nextSnapshot.connected || !nextSnapshot.ai2eConnected)) ||
              (patch.profile && snapshot.profile && (patch.profile.email !== snapshot.profile.email || patch.profile.nickname !== snapshot.profile.nickname))) Balance.invalidateAccountViews();
          snapshot = nextSnapshot;
          if (snapshot.loaded && !snapshot.connected && !snapshot.error) profileCache.remove('profile');
          else if (snapshot.connected && snapshot.profile) profileCache.write('profile', snapshot.profile);
          listeners.forEach(f => f());
        };
        const requests = new Set();
        const requestLogout = () => { if (!snapshot.busy) notify({ logoutConfirm: true }); };
        const cancelLogout = () => notify({ logoutConfirm: false });
        const confirmLogout = () => {
          if (!snapshot.logoutConfirm || snapshot.busy) return;
          notify({ logoutConfirm: false });
          void run('logout');
        };
        let profileAttempted = false, retryAction = 'status', lastProfileAt = 0, startupRetries = 0;
        // Opening the menu re-fetches the ai2e profile, at most once per interval.
        const PROFILE_REFRESH_MS = 15000;
        async function invoke(action) {
          const controller = new AbortController();
          requests.add(controller);
          const timeout = setTimeout(() => controller.abort(), 30000);
          try {
            // Official Connection carrier, with the same envelope as generated Remote calls.
            const result = await ctx.connection.rpc.call('/api', REMOTE + action, { args: {} }, controller.signal);
            if (!result || !result.ok) throw new Error('Account transport unavailable');
            return publicState(result.value);
          } finally { clearTimeout(timeout); requests.delete(controller); }
        }
        // Model routes: list groups, then create a key and a route per checked group.
        async function call(action, args, signal) {
          const controller = new AbortController();
          const abort = () => controller.abort();
          signal?.addEventListener('abort', abort, { once: true });
          if (signal?.aborted) abort();
          requests.add(controller);
          // Creating keys and listing models can take a while for several groups.
          const timeout = setTimeout(() => controller.abort(), 120000);
          try {
            const result = await ctx.connection.rpc.call('/api', REMOTE + action, { args }, controller.signal);
            if (!result || !result.ok) throw new Error('Account transport unavailable');
            return result.value;
          } finally { clearTimeout(timeout); requests.delete(controller); signal?.removeEventListener('abort', abort); }
        }
        const setRoutes = patch => notify({ routes: { ...snapshot.routes, ...patch } });
        async function loadGroups(keepResults = false) {
          setRoutes({ open: true, loading: true, error: undefined, ...(keepResults ? {} : { results: undefined }) });
          try {
            const next = publicGroups(await call('modelGroups', {}));
            setRoutes({ loading: false, error: next.error, groups: next.groups, writable: next.writable, selected: [] });
          } catch (_) { setRoutes({ loading: false, error: 'NETWORK' }); }
        }
        function toggleGroup(id) {
          const selected = snapshot.routes.selected || [];
          setRoutes({ selected: selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id].slice(0, 10) });
        }
        async function addRoutes() {
          const groupIds = snapshot.routes.selected || [];
          if (!groupIds.length || snapshot.routes.adding) return;
          setRoutes({ adding: true, error: undefined, results: undefined });
          try {
            const next = publicResults(await call('addModelRoutes', { groupIds }));
            // Collapse the group list once routes are generated; the per-group results stay visible below.
            if (next.error) setRoutes({ adding: false, error: next.error, results: undefined });
            else setRoutes({ adding: false, open: false, loading: false, error: undefined, results: next.results, groups: undefined, selected: [] });
          } catch (_) { setRoutes({ adding: false, error: 'NETWORK' }); }
        }
        // Actions that change who is signed in. A reply from before one of these is discarded.
        const AUTH_ACTIONS = ['login', 'logout', 'cancel', 'authorizeAi2e'];
        let epoch = 0, profileTicket = 0;
        // Keep the newest ai2e profile, whatever order replies arrive in.
        function newerProfile(next) {
          if (!next.connected || !next.ai2eConnected) return next;
          const current = snapshot.profileUpdatedAt;
          if (current !== undefined && (next.profileUpdatedAt === undefined || next.profileUpdatedAt < current)) return { ...next, profile: snapshot.profile, profileUpdatedAt: current };
          return next;
        }
        // Authorization pages open in DSH's in-app browser. Only the window that started the sign-in opens one, once per link.
        let opensPages = false, openedUrl;
        const openInApp = url => {
          const sidebar = ctx.get('sidebarRight');
          if (!sidebar || typeof sidebar.openTab !== 'function') throw new Error('in-app browser unavailable');
          sidebar.openTab('browser', { params: { url } });
        };
        function openAuthorization(next) {
          if (!opensPages || !next.openInApp || next.authorizationUrl === openedUrl) return;
          openedUrl = next.authorizationUrl;
          // The Host opens the system browser when no conversation is on screen, when this DSH has no in-app browser, and
          // for the ai2e consent page outside the desktop app (it refuses to be framed).
          try { if (next.phase === 'ai2e' && !globalThis.dshDesktop?.browser) throw new Error('not frameable'); openInApp(openedUrl); } catch (_) { void invoke('openExternally').catch(() => {}); }
        }
        async function run(action, background = false, refreshProfile = false) {
          const ticket = ++generation;
          if (AUTH_ACTIONS.includes(action)) { epoch++; Balance.invalidateAccountViews(); notify({ logoutConfirm: false }); }
          const requestEpoch = epoch;
          clearTimeout(timer);
          const patch = { busy: !background, error: undefined, errorStage: undefined, errorHttpStatus: undefined, errorPhase: undefined };
          if (action === 'profile') { profileAttempted = true; lastProfileAt = Date.now(); profileTicket = ticket; patch.refreshing = true; }
          if (action === 'logout' || action === 'login') profileAttempted = false;
          if (AUTH_ACTIONS.includes(action)) opensPages = action === 'login' || action === 'authorizeAi2e';
          notify(patch);
          try {
            const next = await invoke(action);
            if (disposed || requestEpoch !== epoch) return;
            const done = action === 'profile' && ticket === profileTicket ? { refreshing: false } : {};
            if (ticket !== generation) {
              // Superseded by a later request: still keep a fresher balance from this reply.
              const fresher = next.connected && next.ai2eConnected && next.profileUpdatedAt !== undefined && next.profileUpdatedAt > (snapshot.profileUpdatedAt ?? -Infinity);
              if (fresher) notify({ profile: next.profile, profileUpdatedAt: next.profileUpdatedAt, ...done });
              else if (done.refreshing === false) notify(done);
              return;
            }
            if (next.error) {
              if (next.errorPhase === 'ai2e' && next.connected) retryAction = 'authorizeAi2e';
              else if (['LOGIN_REQUIRED', 'UNAUTHORIZED', 'INVALID_TOKEN', 'INVALID_GRANT'].includes(next.error)) retryAction = 'login';
              else if (action === 'logout' || action === 'cancel') retryAction = action;
              else if (next.inFlight) retryAction = 'status';
              else if (!next.connected) retryAction = 'login';
              else retryAction = next.errorStage === 'profile' || action === 'status' ? 'profile' : action;
            }
            if (!next.connected) profileAttempted = false;
            // Signing out or losing the ai2e grant closes the model-route panel.
            if (!next.ai2eConnected && snapshot.routes.open) next.routes = { open: false };
            notify({ ...newerProfile(next), busy: false, loaded: true, ...done });
            openAuthorization(next);
            // The link follows shortly after sign-in starts: ask again soon until it is there.
            if (next.inFlight) timer = setTimeout(() => { void run('status', true); }, opensPages && !next.authorizationUrl ? 400 : 1500);
            else if (next.connected && !next.error && (!profileAttempted || (refreshProfile && next.ai2eConnected && Date.now() - lastProfileAt >= PROFILE_REFRESH_MS))) void run('profile', true);
          } catch (_) {
            if (action === 'profile' && ticket === profileTicket) notify({ refreshing: false });
            // Right after installation the Client can load before the Host
            // service is reachable: keep retrying the first status quietly.
            if (ticket === generation && action === 'status' && !snapshot.loaded && startupRetries < 20) {
              startupRetries++;
              notify({ busy: false });
              timer = setTimeout(() => { void run('status', true); }, 1500);
              return;
            }
            if (ticket === generation) { retryAction = action; notify({ busy: false, loaded: true, error: 'NETWORK', errorStage: undefined, errorHttpStatus: undefined, errorPhase: undefined }); }
          }
        }
        // Opening the menu: fetch the balance directly when ai2e is authorized
        // (the reply carries the full status too), otherwise just read the status.
        function refreshOnOpen() {
          if (snapshot.busy || snapshot.inFlight) return;
          if (snapshot.connected && snapshot.ai2eConnected && Date.now() - lastProfileAt >= PROFILE_REFRESH_MS) void run('profile', true);
          else void run('status', false, true);
        }
        // First run: open the account menu once for someone who is not signed in. The Host keeps the marker and grants it
        // once per machine. Dialogs shown at startup go first: they would cover the menu, and closing them closes it.
        const GUIDE_CHECK_MS = 700;
        let guideTimer, guideClear = 0, launchers = 0, guideAsked = false;
        function guide() {
          clearTimeout(guideTimer);
          if (disposed || guideAsked || launchers === 0 || snapshot.connected || snapshot.inFlight) return;
          const ready = snapshot.loaded && !snapshot.busy && !snapshot.error && !document.querySelector('[aria-modal="true"]');
          guideClear = ready ? guideClear + 1 : 0;
          if (guideClear < 2) { guideTimer = setTimeout(guide, GUIDE_CHECK_MS); return; }
          guideAsked = true;
          void call('claimOnboarding', {}).then(reply => { if (reply?.show === true && !snapshot.connected && !snapshot.inFlight) notify({ guide: true }); }).catch(() => {});
        }
        function Launcher(props) {
          React.useSyncExternalStore(f => { listeners.add(f); return () => listeners.delete(f); }, () => snapshot, () => snapshot);
          React.useSyncExternalStore(f => ctx.locale.subscribe(f), () => ctx.locale.getSnapshot(), () => ctx.locale.getSnapshot());
          const [open, setOpen] = React.useState(false);
          const [position, setPosition] = React.useState({ left: 8, bottom: 64 });
          const root = React.useRef(null), trigger = React.useRef(null), panel = React.useRef(null);
          const panelId = React.useId();
          const dismiss = React.useCallback(() => { cancelLogout(); setOpen(false); trigger.current?.focus(); }, []);
          React.useEffect(() => { launchers++; guide(); return () => { launchers--; }; }, []);
          React.useEffect(() => { if (snapshot.guide) { notify({ guide: false }); setOpen(true); } }, [snapshot.guide]);
          React.useEffect(() => { if (!open || props.settingsOpen) cancelLogout(); if (props.settingsOpen) setOpen(false); }, [open, props.settingsOpen]);
          // Closing the account menu collapses the model-route section; an add in progress keeps running.
          React.useEffect(() => { if (!open && (snapshot.routes.open || snapshot.routes.results || snapshot.routes.error)) setRoutes({ open: false, loading: false, results: undefined, error: undefined, groups: undefined, selected: [] }); }, [open]);
          React.useEffect(() => {
            if (!open) return;
            const place = () => {
              const rect = trigger.current?.getBoundingClientRect();
              if (rect) setPosition({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 312)), bottom: Math.max(12, window.innerHeight - rect.top + 8) });
            };
            place();
            const focus = requestAnimationFrame(() => panel.current?.querySelector('button,a[href]')?.focus());
            const outside = e => { if (!root.current?.contains(e.target)) setOpen(false); };
            const key = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismiss(); } };
            document.addEventListener('pointerdown', outside);
            document.addEventListener('keydown', key, true);
            window.addEventListener('resize', place);
            window.addEventListener('scroll', place, true);
            return () => { cancelAnimationFrame(focus); document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key, true); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
          }, [open, dismiss]);
          const s = snapshot, p = s.profile || {}, r = s.routes || {};
          const errorText = c => t(Object.hasOwn(en, 'error.' + c) ? 'error.' + c : 'error.ACCOUNT_ERROR');
          const diagnostic = s.error ? [s.errorPhase, s.error, s.errorStage, s.errorHttpStatus === undefined ? undefined : 'HTTP ' + s.errorHttpStatus].filter(Boolean).join(' · ') : '';
          const ai2eStep = s.phase === 'ai2e';
          const name = p.nickname || p.email || t(s.connected ? 'account' : 'signedOut');
          const action = (label, fn, disabled) => h('button', { type: 'button', className: 'dsh-account-action', disabled: Boolean(disabled), onClick: fn }, t(label));
          const navigate = () => { setOpen(false); props.openSettings(); };
          const keys = e => {
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
            const items = Array.from(panel.current.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled)'));
            const i = items.indexOf(document.activeElement);
            const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
            items[next]?.focus(); e.preventDefault();
          };
          return h('div', { className: 'dsh-account', ref: root, onBlur: e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); } },
            h('button', { type: 'button', ref: trigger, className: 'dsh-account-trigger', title: t('menu'), 'aria-label': t('menu'), 'aria-expanded': open, 'aria-controls': open ? panelId : undefined, 'aria-haspopup': 'dialog', onClick: () => { setOpen(v => !v); if (!open) refreshOnOpen(); }, onKeyDown: e => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); if (!open) refreshOnOpen(); setOpen(true); } } },
              h('span', { className: 'dsh-account-avatar', 'aria-hidden': true }, s.connected ? Array.from(name)[0].toUpperCase() : h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 }, h('circle', { cx: 12, cy: 8, r: 3.5 }), h('path', { d: 'M5 21v-2a7 7 0 0 1 14 0v2' }))),
              props.wide && h('span', { className: 'dsh-account-summary' }, h('span', { className: 'dsh-account-name' }, name), s.inFlight && h('span', { className: 'dsh-account-caption' }, t(ai2eStep ? (s.authorizationUrl ? 'waitingAi2e' : 'connectingAi2e') : 'waiting'))), props.wide && h('span', { 'aria-hidden': true }, '⋯')),
            open && h('section', { id: panelId, ref: panel, role: 'dialog', 'aria-label': t('menu'), className: 'dsh-account-panel', style: position, onKeyDown: keys },
              h('div', { className: 'dsh-account-panel-header' }, h('strong', null, t('account')), h('button', { className: 'dsh-account-close', type: 'button', onClick: dismiss, 'aria-label': t('close') }, '×')),
              s.connected && h('div', { className: 'dsh-account-details' }, h('strong', null, name), h('dl', null, h('dt', null, t('email')), h('dd', null, p.email || t('unknown')), h('dt', null, t('balance')), h('dd', { 'aria-busy': s.refreshing ? 'true' : undefined }, s.refreshing ? h(React.Fragment, null, p.balance ?? '', h('span', { className: 'dsh-account-refreshing' }, (p.balance !== undefined ? ' · ' : '') + t('refreshing'))) : (p.balance ?? t('unknown'))))),
              h('div', { role: 'status', 'aria-live': 'polite' }, s.busy ? h('p', { className: 'dsh-account-note' }, t('loading')) : s.inFlight ? h('p', { className: 'dsh-account-note' }, t(ai2eStep ? (s.authorizationUrl ? 'waitingAi2e' : 'connectingAi2e') : 'waiting')) : null),
              s.error && h('div', { className: 'dsh-account-error', role: 'alert' }, t(Object.hasOwn(en, 'error.' + s.error) ? 'error.' + s.error : 'error.ACCOUNT_ERROR'), h('input', { className: 'dsh-account-diagnostic', type: 'text', readOnly: true, value: diagnostic, 'aria-label': t('diagnostic'), title: t('diagnosticHint'), onFocus: e => e.currentTarget.select(), onClick: e => e.currentTarget.select() }), s.error !== 'REVOCATION_FAILED' && action('retry', () => { if (retryAction === 'logout' && snapshot.connected) requestLogout(); else void run(retryAction); }, s.busy)),
              s.inFlight ? h(React.Fragment, null, h('p', { className: 'dsh-account-note' }, t(ai2eStep ? (s.authorizationUrl ? 'loginHintAi2e' : 'connectingAi2e') : 'loginHint')), s.authorizationUrl && h('a', { className: 'dsh-account-action', href: s.authorizationUrl, target: '_blank', rel: 'noopener noreferrer', onClick: ev => {
                // The ai2e consent page refuses to be framed, so outside the desktop app it keeps the new window.
                if (ev.metaKey || ev.ctrlKey || ev.shiftKey || (ai2eStep && !globalThis.dshDesktop?.browser)) return;
                try { openInApp(s.authorizationUrl); ev.preventDefault(); } catch (_) { /* follow the link */ }
              } }, t('authorize')), action('cancel', () => { void run('cancel'); }, s.busy))
                : s.connected ? h(React.Fragment, null,
                  !s.ai2eConnected && h('p', { className: 'dsh-account-note' }, t('ai2eHint')),
                  !s.ai2eConnected && action('authorizeAi2e', () => { void run('authorizeAi2e'); }, s.busy),
                  s.ai2eConnected && action('refresh', () => { void run('profile'); }, s.busy),
                  // The AI2E account page (keys, budgets, plans, usage) is a settings section; open it directly.
                  s.ai2eConnected && action('apiManage', () => { setOpen(false); openAi2ePage(); }, s.busy),
                  s.logoutConfirm ? h('div', { role: 'group', 'aria-label': t('signOutConfirm') },
                    h('p', { className: 'dsh-account-note' }, t('signOutConsequences')),
                    h('p', { className: 'dsh-account-note' }, t('signOutRetained')),
                    h('p', { className: 'dsh-account-note' }, t('signOutWebsite')),
                    action('signOutCancel', cancelLogout, s.busy),
                    action('signOutConfirm', confirmLogout, s.busy))
                    : action('signOut', requestLogout, s.busy))
                : h(React.Fragment, null, action('signIn', () => { void run('login'); }, s.busy), h('p', { className: 'dsh-account-note' }, t('secureHint'))),
              h('hr', { className: 'dsh-account-separator' }), action('settings', navigate, false)));
        }
        // "API management" opens the AI2E account page (a main page without a sidebar entry).
        const openAi2ePage = () => { try { ctx.get('layout')?.selectPanel(AI2E_PANEL); } catch (_error) { /* no layout service */ } };
        ctx.effect(() => {
          const style = document.createElement('style');
          style.dataset.dshAccount = 'true'; style.textContent = css; document.head.appendChild(style);
          void run('status');
          const refreshOnFocus = () => { if (!snapshot.busy && !snapshot.inFlight) void run('status', true); };
          window.addEventListener('focus', refreshOnFocus);
          return () => { disposed = true; generation++; clearTimeout(timer); clearTimeout(guideTimer); requests.forEach(c => c.abort()); requests.clear(); listeners.clear(); window.removeEventListener('focus', refreshOnFocus); style.remove(); };
        }, 'account: lifecycle');
        ctx.slots.inject('settings.launcher', () => ctx.slots.register({ name: 'settings.launcher', id: '@ai4a/account:launcher', priority: -100, locale: NS }, Launcher));
        // Settings → Models: a note under the provider list explaining the
        // "AI2E ·" routes. The footer is a list slot, so it never shadows
        // another plugin's provider-card extension (a keyed slot has one cell per key).
        function RouteNote() {
          React.useSyncExternalStore(f => { listeners.add(f); return () => listeners.delete(f); }, () => snapshot, () => snapshot);
          React.useSyncExternalStore(f => ctx.locale.subscribe(f), () => ctx.locale.getSnapshot(), () => ctx.locale.getSnapshot());
          if (!snapshot.connected || !snapshot.ai2eConnected) return null;
          return h('div', { className: 'dsh-account-route-mark' }, h('span', { className: 'dsh-account-route-tag' }, 'AI4A'), h('span', null, t('routeMark')));
        }
        ctx.slots.inject('settings.models.footer', () => ctx.slots.register({ name: 'settings.models.footer', id: '@ai4a/account:route-note', locale: NS }, RouteNote));
        // Component config page (ai2e → 包含的组件 → ai2e-auth → 配置): connection addresses.
        function ConnectionSettings() {
          React.useSyncExternalStore(f => ctx.locale.subscribe(f), () => ctx.locale.getSnapshot(), () => ctx.locale.getSnapshot());
          const [view, setView] = React.useState(null);
          const [form, setForm] = React.useState(null);
          const [busy, setBusy] = React.useState(false);
          const [msg, setMsg] = React.useState('');
          const pending = React.useRef(null);
          const [tone, setTone] = React.useState('');
          const say = (text, kind) => { setMsg(text); setTone(kind || ''); };
          const start = () => { pending.current?.abort(); const next = new AbortController(); pending.current = next; return next; };
          const project = next => ({ baseUrl: next.baseUrl, issuer: next.issuer, clientId: next.clientId, openBrowser: next.openBrowser !== false });
          const load = async () => {
            const request = start(); say(''); setBusy(true);
            try {
              const next = await call('connectionSettings', {}, request.signal);
              if (request.signal.aborted) return;
              if (!next || next.error) throw new Error('unavailable');
              setView(next); setForm(project(next));
            } catch (_) { if (!request.signal.aborted) say(t('cfg.unavailable'), 'error'); }
            finally { if (!request.signal.aborted) setBusy(false); }
          };
          React.useEffect(() => { void load(); return () => pending.current?.abort(); }, []);
          const saved = view ? project(view) : null;
          // The three text fields are drafts behind the save bar; the switch is not part of the draft, it saves at once.
          const dirty = Boolean(form && saved) && ['baseUrl', 'issuer', 'clientId'].some(key => form[key] !== saved[key]);
          async function commit(payload, keepDraft) {
            const request = start(); setBusy(true); say('');
            // A switch save keeps the unsaved text drafts; a save-bar save replaces the form with what the Host stored.
            const adopt = next => { setView(next); setForm(keepDraft ? { ...form, openBrowser: project(next).openBrowser } : project(next)); };
            try {
              const reply = await call('updateConnectionSettings', payload, request.signal);
              if (request.signal.aborted) return;
              if (!reply || reply.error) throw new Error('save failed');
              if (reply.saved === false) { adopt(reply); say(t('cfg.unchanged')); return; }
              // Saving restarts the component. If it remains mounted, verify readback.
              await new Promise(resolve => setTimeout(resolve, 1500));
              if (request.signal.aborted) return;
              const after = await call('connectionSettings', {}, request.signal);
              if (request.signal.aborted) return;
              if (!after || after.error) { say(t('cfg.check')); return; }
              adopt(after);
              say(JSON.stringify(project(after)) === JSON.stringify(project(reply)) ? t('cfg.saved') : t('cfg.check'));
            } catch (_) { if (!request.signal.aborted) say(t('cfg.failed'), 'error'); }
            finally { if (!request.signal.aborted) setBusy(false); }
          }
          const locked = !form || busy || !view?.editable;
          // Same rule as the Host (index.js saveSettings).
          const clientIdError = form ? WbValidate.validateField(form.clientId, { required: true, pattern: /^[A-Za-z0-9._~-]{4,200}$/ }) : null;
          const clientIdMessage = clientIdError && dirty ? WbValidate.validateMessage(clientIdError, t('cfg.save') === 'Save' ? 'en' : 'zh') : '';
          function save(e) {
            e.preventDefault();
            if (locked || !dirty || clientIdMessage) return;
            void commit({ ...project(form), openBrowser: saved.openBrowser }, false);
          }
          function toggle() {
            if (locked) return;
            void commit({ ...saved, openBrowser: !saved.openBrowser }, true);
          }
          const tip = key => h(WbTip, { text: t(key) });
          const field = (key, label, hint) => h('div', { className: 'wb-setting-row', 'data-invalid': String(key === 'clientId' && Boolean(clientIdMessage)) },
            h('div', { className: 'wb-setting-label' }, h('label', { htmlFor: 'dsh-account-cfg-' + key }, t(label)), tip(hint)),
            h('div', { className: 'wb-setting-control' },
              h('input', { className: 'wb-input', id: 'dsh-account-cfg-' + key, type: 'text', autoComplete: 'off', value: form ? form[key] : '', disabled: locked, spellCheck: false, onChange: e => { say(''); setForm({ ...form, [key]: e.target.value }); } }),
              key === 'clientId' ? h('span', { className: 'wb-setting-err', role: 'alert' }, clientIdMessage) : null));
          const loadFailed = !view && Boolean(msg);
          const status = msg || (view && !view.editable ? t('cfg.readonly') : '');
          // Retry, the status line and the save bar are always rendered (empty or disabled), so loading and errors do not move anything.
          return h('div', { className: 'dsh-account-cfg' },
            h('style', null, WB_CSS + WbSettings.WB_SETTINGS_CSS + CFG_CSS),
            h('form', { className: 'wb-settings', noValidate: true, onSubmit: save, 'aria-busy': busy },
              h('div', { className: 'wb-settings-head' }, h('span', { className: 'dsh-account-cfg-heading' }, t('meta.title'), tip('cfg.note')),
                loadFailed ? h('button', { type: 'button', className: 'wb-btn wb-btn-sm', disabled: busy, onClick: load }, t('retry')) : null),
              h('div', { className: 'wb-settings-body' }, h('section', { className: 'wb-setting-group' },
                field('baseUrl', 'cfg.baseUrl', 'cfg.baseUrlHint'), field('issuer', 'cfg.issuer', 'cfg.issuerHint'), field('clientId', 'cfg.clientId', 'cfg.clientIdHint'),
                h('div', { className: 'wb-setting-row' },
                  h('div', { className: 'wb-setting-label' }, t('cfg.openBrowser')),
                  h('div', { className: 'wb-setting-control' },
                    h('button', { type: 'button', className: 'wb-switch', role: 'switch', 'aria-label': t('cfg.openBrowser'), 'aria-checked': saved ? saved.openBrowser : true, disabled: locked, onClick: toggle }))))),
              h('div', { className: 'wb-settings-foot', 'data-dirty': String(dirty) },
                h('span', { className: 'wb-settings-foot-msg', role: 'status', 'aria-live': 'polite', 'data-tone': msg && tone ? tone : undefined, title: status || undefined }, status),
                h('button', { type: 'button', className: 'wb-btn', disabled: locked || !dirty, onClick: () => { say(''); setForm(saved); } }, t('cfg.undo')),
                h('button', { type: 'submit', className: 'wb-btn wb-btn-primary', disabled: locked || !dirty || Boolean(clientIdMessage) }, t(busy ? 'cfg.saving' : 'cfg.save')))));
        }
        const SettingsEntry = ({ view }) => view === 'summary' ? t('cfg.summary') : h(ConnectionSettings);
        SettingsIcons.registerSettingsIcon(ctx, '@ai4a/account', function SettingsIcon({ size = 20 } = {}) { return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('circle', { cx: 11, cy: 8, r: 3.5 }), h('path', { d: 'M4.5 20v-1a6.5 6.5 0 0 1 11.2-4.5M15.5 18.5l2 2 3.5-4' })); });
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: '@ai4a/account', order: 160, locale: NS,
          label: () => t('meta.title'),
        }, SettingsEntry));
        ctx.slots.inject('workbench.component.settings', () => ctx.slots.register({ name: 'workbench.component.settings', key: ROW_ID, locale: NS }, SettingsEntry));
        for (const bundle of BUNDLES) ctx.slots.inject('plugins.row.config', () => ctx.slots.register({ name: 'plugins.row.config', key: bundle + '#' + ROW_ID, locale: NS }, SettingsEntry));
        // Balance under the composer and the AI2E account page (the former ai2e-balance component).
        Balance.apply(ctx);
      },
    };
  },
});
