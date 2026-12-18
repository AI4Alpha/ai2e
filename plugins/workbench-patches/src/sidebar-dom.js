// Version-locked rc.4 DOM compatibility adapter.
// Never reparent host nodes, inspect React internals, or synthesize clicks on host controls.
export const SUPPORTED_UI_VERSION = '0.2.1-rc.4';
export const SOURCE_HASHES = Object.freeze({ sidebar: '8472b314b0025065659e2b0522f38439bb3a71ac071a76497a5e0d87128640f7', account: '8b261b68391724d621b955281195530280b005183d9c867c8236b614fdb574bf' });
// SHA-256 of the reviewed rc.4 owner bridge's published script, excluding the registry trailer.
export const OWNER_SIDEBAR_HASH = '318f2442d7cceb9a66cb426f09f310b57495304a025313b14c0144d833cea13c';
export function supportsSidebarHashes(hashes) {
  return hashes?.account === SOURCE_HASHES.account && [SOURCE_HASHES.sidebar, OWNER_SIDEBAR_HASH].includes(hashes?.sidebar);
}
import { createDomJournal, normalizeNavigation } from './navigation.js';
const TRIGGER = 'button.hjANda_trigger[data-signed-out][aria-haspopup="menu"]';
const NAV = 'nav.kB3qhq_panelList';
const ROOT = '.kB3qhq_root';
const isCollapsed = nav => nav.closest(ROOT)?.classList.contains('kB3qhq_collapsed') === true;
const PANEL_ROW = 'button.kB3qhq_panelRow';
function menuLabel(button) {
  const label = button.cloneNode(true);
  for (const decoration of label.querySelectorAll('[aria-hidden="true"]')) decoration.remove();
  return label.textContent.trim();
}
export function mountSidebarDom({ document, version, sourceHashes, entries, mainIds, hasMoreActions = () => false, selectPanel, activePanel, openPlugins, canOpenPlugins, ownerActions, toolbox, hideFeedback = true, accountLabels, accountPortals = new WeakMap(), labels = { panels: "面板", plugins: "插件", toolbox: "工具箱", bookmarks: "收藏" }, subscribe, isCurrent = () => true, onDiagnostic = () => {} }) {
  if (version !== SUPPORTED_UI_VERSION || !supportsSidebarHashes(sourceHashes)) { onDiagnostic('unsupported-ui-source'); return { supported: false, dispose() {} }; }
  const win = document.defaultView;
  let gone = false, queued = false, selectedAnchor = null, beforeOpen = new Set(), currentNav = null, currentAnchor = null, verifiedAccount = null, rejectedAccount = null;
  const journal = createDomJournal(), owned = new Set(), menuState = new Map(), disclosure = new WeakMap();
  const style = (el, key, value) => journal.writeStyle(el, key.replace(/[A-Z]/g, c => '-'+c.toLowerCase()), value);
  const restore = el => journal.restore(el);
  const hide = el => { style(el, 'display', 'none'); if (el.tagName === 'BUTTON') { journal.write(el, 'disabled', ''); journal.write(el, 'tabindex', '-1'); } };
  const own = el => { owned.add(el); return el; };
  const makeButton = (label, action) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.addEventListener('click', action); return b; };
  function removeOwned(el) { if (el && owned.delete(el)) el.remove(); }
  function resetNav(nav) { if (!nav) return; for (const el of journal.elements()) if (el === nav || nav.contains(el)) restore(el); removeOwned(nav.querySelector(':scope > [data-workbench-panels]')); }
  function onlyNav() {
    const navs = document.querySelectorAll(NAV);
    return navs.length === 1 ? navs[0] : null;
  }
  function readNav(nav) {
    const currentEntries = entries(), currentMainIds = mainIds();
    const projection = normalizeNavigation({ entries: currentEntries, mainIds: currentMainIds });
    if (projection.conflicts.length) return { diagnostic: 'conflicting-panel-identity' };
    const rows = nav.querySelectorAll(':scope > '+PANEL_ROW);
    const registry = [...new Map(currentEntries.map(e => [e.id, e])).values()];
    const lookup = new Map();
    for (const e of registry) { const list = lookup.get(e.label) || []; list.push(e.id); lookup.set(e.label, list); }
    const bound = [];
    for (const row of rows) {
      const ids = lookup.get(row.getAttribute('aria-label')) || [];
      if (ids.length > 1) return { diagnostic: 'ambiguous-panel-label' };
      if (ids.length === 1) bound.push([row, ids[0]]);
      else if (row.getAttribute('aria-haspopup') !== 'menu') return { diagnostic: 'unrecognized-panel-row' };
    }
    // The slot ledger includes unpinned panels. Project only rows the owner
    // actually mounted, so a third-party pin action still controls visibility.
    const visibleIds = new Set(bound.map(([, id]) => id));
    return {
      projection: { panels: projection.panels.filter(({ id }) => visibleIds.has(id)), rows: projection.rows.filter(({ id }) => visibleIds.has(id)) },
      registry, bound, currentMainIds, visibleIds,
    };
  }
  function onlyAccount() {
    const anchors = document.querySelectorAll(TRIGGER);
    return anchors.length === 1 ? anchors[0] : null;
  }
  function pluginsAvailable(ids = mainIds()) {
    return ownerActions?.available() === true || (typeof openPlugins === 'function' && ids.includes('plugins') && (canOpenPlugins?.() ?? true));
  }
  function updateNav() {
    // The reviewed owner sidebar renders the panel group and order natively.
    if (ownerActions) { if (currentNav) { resetNav(currentNav); currentNav = null; } return; }
    const nav = onlyNav();
    if (currentNav !== nav) { resetNav(currentNav); currentNav = nav; }
    if (!nav) return;
    const { projection, registry, bound, currentMainIds, visibleIds, diagnostic } = readNav(nav);
    if (diagnostic) { resetNav(nav); onDiagnostic(diagnostic); return; }
    const group = projection.panels, orderedRows = projection.rows;
    const projectedIds = new Set([...group, ...orderedRows].map(({id}) => id));
    // The account source is hash-verified, so its menu carries the Plugins row from the
    // first paint; only a menu that failed verification keeps the native row visible.
    const account = onlyAccount();
    const replacePlugins = account !== null && account === currentAnchor && rejectedAccount !== account && pluginsAvailable(currentMainIds);
    if (isCollapsed(nav)) {
      const group = nav.querySelector(':scope > [data-workbench-panels] details');
      if (group) disclosure.set(nav, group.open);
      // Keep the owner’s glyphs, tooltips and actions in the narrow native rail.
      resetNav(nav);
      if (replacePlugins) for (const [row, id] of bound) if (id === 'plugins') hide(row);
      return;
    }
    for (const [row, id] of bound) {
      if (id === 'plugins' ? replacePlugins : projectedIds.has(id)) hide(row);
      else restore(row); // Unknown third-party navigation is not ours to hide.
    }
    // Menu actions are live slot entries, not necessarily represented by a panel ID.
    // Plugin browse/create actions stay reachable from the Plugins page; keep the
    // launcher only while it is the sole route to an unpinned panel.
    const preserveMore = registry.some(({id}) => id !== 'plugins' && !visibleIds.has(id));
    for (const wrapper of nav.querySelectorAll(':scope > span.kB3qhq_moreAnchor')) {
      const buttons = wrapper.querySelectorAll('button.kB3qhq_panelRow[aria-haspopup="menu"]');
      if (buttons.length === 1) { if (preserveMore) { restore(buttons[0]); restore(wrapper); } else { hide(buttons[0]); hide(wrapper); } }
      else { resetNav(nav); onDiagnostic('unsupported-more-launcher'); return; }
    }
    style(nav, 'display', 'flex'); style(nav, 'flexDirection', 'column');
    let container = nav.querySelector(':scope > [data-workbench-panels]');
    if (!group.length && !orderedRows.length) { removeOwned(container); return; }
    if (!container) {
      container = own(document.createElement('div')); container.dataset.workbenchPanels = ''; nav.insertBefore(container, nav.firstChild);
    }
    // Our own container is inserted before host rows; DOM and visual focus order agree.
    const activeId = activePanel?.();
    const signature = JSON.stringify([group, orderedRows, labels.panels]);
    for (const button of container.querySelectorAll('[data-panel-id]')) {
      if (button.dataset.panelId === activeId) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    if (container.dataset.signature === signature) return;
    container.dataset.signature = signature;
    const wasOpen = container.querySelector('details')?.open ?? disclosure.get(nav);
    const hadFocus = container.contains(document.activeElement);
    const focusId = hadFocus ? document.activeElement.dataset.panelId : undefined;
    container.replaceChildren();
    const rowButton = e => {
      const b = makeButton(e.label, () => {
        if (!gone && b.isConnected && nav.contains(b) && isCurrent() && onlyNav() === nav && !isCollapsed(nav)) {
          // A slot update can invalidate a visible button before the next DOM refresh.
          const { projection: current } = readNav(nav);
          if (current && [...current.panels, ...current.rows].some(row => row.id === e.id && row.label === e.label)) {
            selectPanel(e.id);
            return;
          }
        }
        schedule();
      });
      b.dataset.panelId = e.id;
      if (e.id === activeId) b.setAttribute('aria-current', 'page');
      return b;
    };
    if (group.length) { const details = document.createElement('details'); details.open = Boolean(wasOpen); const summary = document.createElement('summary'); summary.textContent = labels.panels; details.append(summary,...group.map(rowButton)); container.append(details); }
    container.append(...orderedRows.map(rowButton));
    if (hadFocus) ([...container.querySelectorAll("[data-panel-id]")].find(b => b.dataset.panelId === focusId) ?? container.querySelector("summary,button"))?.focus();
  }
  const getAccountLabels = () => typeof accountLabels === 'function' ? accountLabels() : accountLabels;
  function accountCandidates(anchor) {
    const known = accountPortals.get(anchor);
    return [...document.querySelectorAll('[role="menu"]')].filter(menu => menu === known || menuState.has(menu) || (selectedAnchor === anchor && !beforeOpen.has(menu)));
  }
  function readAccountMenu(anchor, menu) {
    const translated = getAccountLabels();
    if (!translated || !menu.isConnected || anchor?.getAttribute('aria-expanded') !== 'true') return;
    const buttons = [...menu.querySelectorAll('button[role="menuitem"]')].filter(b => !b.closest('[data-workbench-menu-actions]'));
    const signedOut = anchor.getAttribute('data-signed-out') === 'true';
    const expected = [translated.settings, translated.contact, signedOut ? translated.signin : translated.signout];
    if (buttons.length !== 3 || buttons.some((button, i) => menuLabel(button) !== expected[i])) return;
    const [settings, contact, auth] = buttons;
    const viewport = settings.parentElement?.parentElement;
    if (viewport?.getAttribute('role') === 'presentation' && buttons.every(b => b.parentElement?.parentElement === viewport)) return { settings, contact, auth, viewport };
  }
  function updateAccount() {
    const anchor = getAccountLabels() ? onlyAccount() : null;
    if (currentAnchor !== anchor) {
      verifiedAccount = null;
      if (currentAnchor) restore(currentAnchor);
      for (const [menu, state] of menuState) resetMenu(menu, state);
      currentAnchor = anchor;
    }
    if (!anchor) return;
    journal.write(anchor, 'data-workbench-account', '');
    for (const [menu, state] of menuState) if (!menu.isConnected || anchor.getAttribute('aria-expanded') !== 'true') resetMenu(menu, state);
    if (anchor.getAttribute('aria-expanded') !== 'true') {
      accountPortals.delete(anchor);
      return;
    }
    verifiedAccount = null;
    const candidates = accountCandidates(anchor);
    if (candidates.length !== 1) { for (const [menu, state] of menuState) resetMenu(menu, state); return; }
    for (const menu of candidates) {
      const prior = menuState.get(menu);
      const match = readAccountMenu(anchor, menu);
      if (!match) { if (prior) resetMenu(menu, prior); rejectedAccount = anchor; onDiagnostic('unsupported-account-menu'); continue; }
      rejectedAccount = null;
      const { settings, contact, auth, viewport } = match;
      accountPortals.set(anchor, menu);
      verifiedAccount = anchor;
      // Original controls and their callbacks stay at their exact React-owned parent.
      if (hideFeedback) { hide(contact); hide(contact.parentElement); }
      style(viewport, 'display', 'flex'); style(viewport, 'flexDirection', 'column');
      style(settings.parentElement, 'order', '1'); style(auth.parentElement, 'order', '0');
      if (prior && prior.ordered[0] === auth && prior.ordered[1] === settings && prior.custom.isConnected) continue;
      if (prior) { resetMenu(menu, prior); if (hideFeedback) { hide(contact); hide(contact.parentElement); } style(viewport, 'display', 'flex'); style(viewport, 'flexDirection', 'column'); style(settings.parentElement, 'order', '1'); style(auth.parentElement, 'order', '0'); }
      const custom = own(document.createElement('div')); custom.dataset.workbenchMenuActions = ''; custom.style.order = '2';
      const projected = [];
      if (openPlugins || ownerActions) projected.push(['plugins', labels.plugins, () => pluginsAvailable(), openPlugins]);
      projected.push(['bookmarks', labels.bookmarks, () => bookmarksToggle() !== null, () => bookmarksToggle()?.click()]);
      if (typeof toolbox?.open === 'function' && typeof toolbox?.available === 'function') projected.push(['toolbox', labels.toolbox, toolbox.available, toolbox.open]);
      const iconClass = settings.querySelector(':scope > span:first-child')?.className || '';
      const labelClass = settings.querySelector(':scope > span:nth-child(2)')?.className || '';
      for (const [id, label, available, action] of projected) {
        const button = makeButton('', () => {
          if (gone || !button.isConnected || !isCurrent() || onlyAccount() !== anchor || !available()) return;
          const candidates = accountCandidates(anchor);
          if (candidates.length !== 1 || candidates[0] !== menu || readAccountMenu(anchor, menu)?.viewport !== viewport) return;
          // The Toolbox provider can revoke a previously advertised action.
          // Leave the account menu open unless the native overlay accepted it.
          if (id === 'toolbox' && action() !== true) return;
          menu.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          // Plugins opens the plugin page itself; Bookmarks opens its center.
          if (id === 'plugins') { if (typeof openPlugins === 'function' && canOpenPlugins?.() !== false) openPlugins(); else selectPanel('plugins'); }
          else if (id === 'bookmarks') win.requestAnimationFrame(() => { if (!gone) action(); });
        });
        const icon = document.createElement('span'); icon.className = iconClass; icon.append(menuIcon(id));
        const text = document.createElement('span'); text.className = labelClass; text.textContent = label;
        button.append(icon, text);
        button.dataset.workbenchAction = id; button.className = settings.className; button.setAttribute('role', 'menuitem'); custom.append(button);
      }
      viewport.append(custom);
      // The native menu positions itself for its original rows and re-measures a frame later,
      // so the first paint would sit too low and then jump. Keep it invisible until it settles.
      style(menu, 'visibility', 'hidden');
      let lastBottom = null;
      const reveal = (frame = 0) => {
        if (gone || !menu.isConnected || menuState.get(menu)?.custom !== custom) return;
        const bottom = Math.round(menu.getBoundingClientRect().bottom), top = anchor.getBoundingClientRect().top;
        if (bottom <= top + 1 || (frame >= 2 && bottom === lastBottom) || frame >= 12) { journal.restore(menu); return; }
        lastBottom = bottom;
        win.requestAnimationFrame(() => reveal(frame + 1));
      };
      win.requestAnimationFrame(() => reveal());
      const ordered = [auth, settings, ...custom.querySelectorAll('button')];
      let movedFocus = false;
      const keyboard = e => {
        if (!['ArrowDown','ArrowUp','Home','End'].includes(e.key) || !isCurrent() || onlyAccount() !== anchor) return;
        const candidates = accountCandidates(anchor);
        if (candidates.length !== 1 || candidates[0] !== menu || readAccountMenu(anchor, menu)?.viewport !== viewport) return;
        const visible = ordered.filter(b => b.isConnected && !b.disabled && b.getClientRects().length);
        if (!visible.length) return;
        const current = visible.indexOf(document.activeElement);
        const at = e.key === 'Home' || (current < 0 && e.key === 'ArrowDown') ? 0
          : e.key === 'End' || current < 0 ? visible.length - 1
            : (current + (e.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length;
        movedFocus = true;
        e.preventDefault(); e.stopImmediatePropagation(); visible[at].focus();
      };
      menu.addEventListener('keydown', keyboard, true);
      // The trigger may retain focus until the native portal finishes opening.
      anchor.addEventListener('keydown', keyboard, true);
      menuState.set(menu, { anchor, custom, keyboard, ordered, host: [...(hideFeedback ? [contact, contact.parentElement] : []), viewport, settings.parentElement, auth.parentElement, menu] });
      win.requestAnimationFrame(() => {
        if (!gone && !movedFocus && menuState.get(menu)?.keyboard === keyboard && document.activeElement === settings && !auth.disabled) auth.focus();
      });
    }
    // Optional capabilities may disappear while their menu is open.
    for (const [menu, state] of menuState) {
      if (!menu.isConnected) { resetMenu(menu, state); continue; }
      const focused = document.activeElement;
      const focusIndex = state.ordered.indexOf(focused);
      for (const b of state.custom.querySelectorAll('button')) {
        const action = b.dataset.workbenchAction;
        const valid = action === 'plugins' ? pluginsAvailable() : action === 'bookmarks' ? bookmarksToggle() !== null : toolbox?.available?.() === true;
        b.hidden = !valid; b.disabled = !valid;
      }
      if (focusIndex >= 0 && state.custom.contains(focused) && focused.disabled) {
        // A disabled row can send focus to the document. Keep keyboard navigation
        // in the menu, but do not move focus when another control already took it.
        if (document.activeElement !== focused && document.activeElement !== document.body) continue;
        const candidates = [...state.ordered.slice(0, focusIndex).reverse(), ...state.ordered.slice(focusIndex + 1)];
        (candidates.find(b => b.isConnected && !b.disabled && b.getClientRects().length) ?? state.anchor).focus();
      }
    }
  }
  const SVG = 'http://www.w3.org/2000/svg';
  // Native sprite symbols (same set the account menu uses); Toolbox reuses its own footer glyph.
  function spriteIcon(name, size = 16) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('width', String(size)); svg.setAttribute('height', String(size)); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('data-icon', name);
    const use = document.createElementNS(SVG, 'use'); use.setAttribute('href', '#' + name); svg.append(use);
    return svg;
  }
  function menuIcon(id) {
    if (id === 'toolbox') {
      const own = document.querySelector('button.dsh-mcp-footer-action svg');
      if (own) { const copy = own.cloneNode(true); copy.setAttribute('width', '16'); copy.setAttribute('height', '16'); copy.setAttribute('aria-hidden', 'true'); return copy; }
      return spriteIcon('dsw-icon-cordis-plugin-outline-medium');
    }
    return spriteIcon(id === 'plugins' ? 'dsw-icon-plugin-pinwheel-outline-medium' : 'dsw-icon-archive-outline-medium');
  }
  // Default avatar for the signed-out account row; a signed-in row keeps the real avatar.
  let avatar = null;
  function updateAvatar(account) {
    if (avatar && (!account || avatar.parentElement !== account)) { removeOwned(avatar); avatar = null; }
    if (!account || avatar) return;
    avatar = own(document.createElement('span')); avatar.dataset.workbenchAvatar = '';
    avatar.append(spriteIcon('dsw-icon-user-outline-medium', 14));
    account.append(avatar);
  }
  // Footer launchers move into the account menu once that menu carries them.
  const FOOTER_TOOLBOX = '[data-slot="sidebar.footer.action"] > button.dsh-mcp-footer-action';
  // dsh-bookmarks 0.1.5 exposes no open API; its own (hidden, still enabled) toggle is the action.
  const FOOTER_BOOKMARKS = '[data-slot="sidebar.footer.action"] > button.dshbm_footerAction';
  const bookmarksToggle = () => { const list = document.querySelectorAll(FOOTER_BOOKMARKS); return list.length === 1 ? list[0] : null; };
  function updateFooter() {
    const account = onlyAccount();
    const moved = account !== null && account === currentAnchor && rejectedAccount !== account && toolbox?.available?.() === true;
    updateAvatar(account);
    const bookmarksMoved = account !== null && account === currentAnchor && rejectedAccount !== account;
    const wraps = new Set();
    for (const button of document.querySelectorAll(FOOTER_TOOLBOX)) { wraps.add(button.parentElement); if (moved) hide(button); else restore(button); }
    // The floating launcher duplicates the account-menu entry and covers page content.
    for (const button of document.querySelectorAll('button.dsh-mcp-fab')) { if (moved) hide(button); else restore(button); }
    for (const button of document.querySelectorAll(FOOTER_BOOKMARKS)) { wraps.add(button.parentElement); if (bookmarksMoved) style(button, 'display', 'none'); else restore(button); }
    for (const wrap of wraps) {
      const visible = [...wrap.children].some(child => child.style.display !== 'none');
      if (visible) restore(wrap); else style(wrap, 'display', 'none');
    }
  }
  function resetMenu(menu, state) { menu.removeEventListener('keydown', state.keyboard, true); state.anchor.removeEventListener('keydown', state.keyboard, true); state.custom.remove(); owned.delete(state.custom); state.host.forEach(restore); menuState.delete(menu); }
  function refresh() {
    queued = false;
    if (gone) return;
    try {
      if (!isCurrent()) { resetNav(currentNav); for (const [menu,state] of menuState) resetMenu(menu,state); journal.dispose(); ownerActions?.publish(null); return; }
      for (const el of journal.elements()) if (!el.isConnected) restore(el);
      updateAccount(); updateNav(); updateFooter();
      // Publish the hash-verified trigger from the first paint so the owner moves Plugins at once;
      // a menu that fails verification withdraws it.
      const account = onlyAccount();
      ownerActions?.publish(account !== null && account === currentAnchor && rejectedAccount !== account ? account : null);
    } catch {
      dispose();
      onDiagnostic('sidebar-refresh-failed');
    }
  }
  function schedule() { if (gone || queued) return; queued = true; queueMicrotask(refresh); }
  const click = e => {
    const anchor = e.target.closest?.(TRIGGER);
    if (anchor?.getAttribute('aria-expanded') === 'false') { selectedAnchor = anchor; beforeOpen = new Set(document.querySelectorAll('[role="menu"]')); }
    schedule();
  };
  const observer = new win.MutationObserver(records => {
    if (records.some(record => record.attributeName !== 'class' || record.target.matches(ROOT))) schedule();
  });
  let unsubscribe;
  function dispose() {
    if (gone) return;
    gone = true;
    observer.disconnect();
    document.removeEventListener('click', click, true);
    for (const [menu, state] of menuState) resetMenu(menu, state);
    journal.dispose();
    for (const el of owned) el.remove();
    owned.clear();
    try { ownerActions?.publish(null); } finally { unsubscribe?.(); }
  }
  try {
    document.addEventListener('click', click, true);
    observer.observe(document.body,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['aria-expanded','aria-label','data-signed-out','role','class']});
    unsubscribe = subscribe?.(schedule);
    const sheet = own(document.createElement('style'));
    sheet.textContent = '[data-workbench-account]{justify-content:space-between!important}[data-workbench-account]>*:not([data-workbench-avatar]){display:none!important}[data-workbench-account][data-signed-out="false"]>[data-workbench-avatar]{display:none!important}[data-workbench-account][data-signed-out="false"]>span:first-child{display:inline-flex!important}[data-workbench-avatar]{order:-1;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;background:var(--dsw-alias-bg-skeleton);color:var(--dsw-alias-label-secondary)}[data-workbench-account]::after{content:"⋯";font-size:22px}[data-workbench-account][data-collapsed="true"] [data-workbench-avatar]{width:18px;height:18px}[data-workbench-account][data-collapsed="true"]::after{font-size:18px}[data-workbench-panels]{padding:8px 12px}[data-workbench-panels] summary{cursor:pointer}[data-workbench-panels] button{display:block;width:100%;padding:8px;text-align:left;border:0;background:transparent;color:inherit}[data-workbench-menu-actions]>button{width:100%}[data-workbench-menu-actions]>button[hidden]{display:none!important}'; document.head.append(sheet);
    refresh();
  } catch {
    dispose();
    onDiagnostic('sidebar-mount-failed');
  }
  return { supported: !gone, refresh, dispose };
}
