// Build-time shared adapter. Native icon slot on newer hosts; narrowly scoped rc.4 fallback.
// Legacy host source: ui-settings-general SettingsPanel/navIcon, 0.2.1-rc.4.
const LEGACY_VERSION = '0.2.1-rc.4';
const DIALOG = '[data-shortcut-modal="settings"][role="dialog"][aria-modal="true"]';
const ROW = 'nav._77Pn0W_nav > div._77Pn0W_navList > button._77Pn0W_navCell[type="button"]';

// Existing business glyphs are pure React SVG components. Materialize only this inert
// SVG subset (never HTML, innerHTML, event handlers, URLs or React-owned nodes).
export function settingsSvg(document, Icon, size = 16) {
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

export function mountLegacySettingsIcon(ctx, id, Icon, document, version) {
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

export function registerSettingsIcon(ctx, id, Icon) {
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
