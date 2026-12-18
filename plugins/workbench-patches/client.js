// Maintained client source; build.mjs also emits the legacy package entry.
window.__ModuleLoader__.load({
  id: '@dsh-local/workbench-patches',
  factory(require) {
    const React = require('react'), h = React.createElement;
    // Compare-before-restore: never overwrite a newer React/user write.
    function createDomJournal() {
      const records = new Map();
      function write(el, key, value) {
        let fields = records.get(el); if (!fields) { fields = new Map(); records.set(el, fields); }
        const current = el.getAttribute(key), prior = fields.get(key);
        if (!prior || current !== prior.last) fields.set(key, { before: current, last: value });
        else prior.last = value;
        if (current === value) return;
        if (value === null) el.removeAttribute(key); else el.setAttribute(key, value);
      }
      function writeStyle(el, key, value) {
        let fields = records.get(el); if (!fields) { fields = new Map(); records.set(el, fields); }
        const field = 'style:' + key, current = el.style.getPropertyValue(key), prior = fields.get(field);
        if (!prior || current !== prior.last) fields.set(field, { before: current, last: value, priority: el.style.getPropertyPriority(key) }); else prior.last = value;
        if (current !== value) el.style.setProperty(key, value);
      }
      function restore(el) {
        const fields = records.get(el); if (!fields) return;
        for (const [key, { before, last, priority }] of fields) {
          if (key.startsWith('style:')) { const property = key.slice(6); if (el.style.getPropertyValue(property) === last) { if (!before) el.style.removeProperty(property); else el.style.setProperty(property, before, priority); } }
          else if (el.getAttribute(key) === last) { if (before === null) el.removeAttribute(key); else el.setAttribute(key, before); }
        }
        records.delete(el);
      }
      return { write, writeStyle, restore, elements: () => [...records.keys()], dispose() { for (const el of [...records.keys()]) restore(el); } };
    }
    // Capability read model: stable identity only. Labels never merge different IDs.
    const PANEL_GROUP = ['@dsh-local/experiment-board:board', '@dsh-local/config-board:board', '@dsh-local/monitor-panel:page', '@dsh-local/connector:page'];
    const PANEL_ORDER = ['@dsh-local/workflow:page', 'mnemon', 'schedules', '@dsh-local/linear-agent:page'];
    function normalizeNavigation({ entries = [], mainIds = [] } = {}) {
      const main = new Set(mainIds), byId = new Map(), conflicts = new Set();
      for (const row of entries) {
        if (!row || typeof row.id !== 'string' || typeof row.label !== 'string' || !main.has(row.id)) continue;
        const prior = byId.get(row.id);
        if (prior && prior.label !== row.label) conflicts.add(row.id);
        else if (!prior) byId.set(row.id, { id: row.id, label: row.label });
      }
      for (const id of conflicts) byId.delete(id);
      const project = ids => ids.flatMap(id => byId.has(id) ? [byId.get(id)] : []);
      return { panels: project(PANEL_GROUP), rows: project(PANEL_ORDER), conflicts: [...conflicts], available: [...byId.keys()] };
    }

    // Version-locked rc.4 DOM compatibility adapter.
    // Never reparent host nodes, inspect React internals, or synthesize clicks on host controls.
    const SUPPORTED_UI_VERSION = '0.2.1-rc.4';
    const SOURCE_HASHES = Object.freeze({ sidebar: '8472b314b0025065659e2b0522f38439bb3a71ac071a76497a5e0d87128640f7', account: '8b261b68391724d621b955281195530280b005183d9c867c8236b614fdb574bf' });
    // SHA-256 of the reviewed rc.4 owner bridge's published script, excluding the registry trailer.
    const OWNER_SIDEBAR_HASH = '318f2442d7cceb9a66cb426f09f310b57495304a025313b14c0144d833cea13c';
    function supportsSidebarHashes(hashes) {
      return hashes?.account === SOURCE_HASHES.account && [SOURCE_HASHES.sidebar, OWNER_SIDEBAR_HASH].includes(hashes?.sidebar);
    }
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
    function mountSidebarDom({ document, version, sourceHashes, entries, mainIds, hasMoreActions = () => false, selectPanel, activePanel, openPlugins, canOpenPlugins, ownerActions, toolbox, hideFeedback = true, accountLabels, accountPortals = new WeakMap(), labels = { panels: "面板", plugins: "插件", toolbox: "工具箱", bookmarks: "收藏" }, subscribe, isCurrent = () => true, onDiagnostic = () => {} }) {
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


    const MODULE_IDS = ['@deepseek-ai/dsh-client-ui-sidebar', '@deepseek-ai/dsh-client-ui-settings-account'];

    function matchesSidebarSources(sources, manifest) {
      return sources?.version === SUPPORTED_UI_VERSION && manifest?.release?.version === sources.version
        && supportsSidebarHashes(sources.sourceHashes)
        && Array.isArray(manifest.modules) && MODULE_IDS.every(id => {
          const rows = manifest.modules.filter(row => row.id === id);
          return rows.length === 1 && typeof sources.revisions?.[id] === 'string' && !!sources.revisions[id] && rows[0].rev === sources.revisions[id];
        });
    }

    function activateSidebar(ctx, sources, document, onStale) {
      const { slots } = ctx;
      const modules = ctx.get?.('modules');
      const locale = ctx.get?.('locale');
      const layout = ctx.get?.('layout');
      const synchronization = modules?.entries?.state;
      const releaseChange = modules?.entries?.releaseChange;
      // Revision mismatches are handled by reconcile: the page may still be syncing a hot graph change.
      if (!sources || typeof layout?.selectPanel !== 'function' || typeof locale?.bind !== 'function'
        || typeof synchronization?.getSnapshot !== 'function' || typeof synchronization?.subscribe !== 'function') return;
      // Only a release change is remembered for the page: hot graph changes are re-verified.
      // v2: pages that ran the earlier adapter keep a permanently revoked v1 record.
      const key = Symbol.for('workbench-patches:sidebar-sync@2');
      const record = document[key] ??= { revoked: false };
      let adapter, staleManifest = null;
      // A verified native portal may survive a graph reconcile. Carry only exact
      // DOM identities across adapters within this activation, not across toggles.
      const accountPortals = new WeakMap();
      const settled = () => {
        const state = synchronization.getSnapshot();
        return state?.syncing === false && Array.isArray(state.failures)
          && !state.failures.some(failure => !failure?.id || failure.id === 'graph' || MODULE_IDS.includes(failure.id));
      };
      const current = () => !record.revoked && settled() && releaseChange?.getSnapshot?.() == null && matchesSidebarSources(sources, modules.manifest);
      const t = locale.bind('settings.account');
      const navigation = () => ctx.get?.('pluginNavigation');
      const toolboxNavigation = () => ctx.get?.('toolboxNavigation');
      const ownerService = 'workbenchSidebarActions';
      const ownerEnabled = sources.sourceHashes.sidebar === OWNER_SIDEBAR_HASH;
      const owner = () => {
        const service = ctx.get?.(ownerService);
        return typeof service?.open === 'function' && typeof service?.publish === 'function' ? service : null;
      };
      const mount = () => {
        let published = null;
        let anchor = null;
        const ownerActions = ownerEnabled ? {
          available: () => owner() !== null,
          publish(next) {
            const provider = next ? owner() : null;
            if (provider !== published) published?.publish(null);
            if (provider && (provider !== published || next !== anchor)) provider.publish(next);
            published = provider;
            anchor = next;
          },
          open(trigger, close, win) {
            const provider = owner();
            if (!provider || provider !== published || trigger !== anchor) return;
            close();
            win.requestAnimationFrame(() => {
              if (current() && trigger === anchor && published === provider && owner() === provider && trigger.isConnected) provider.open(trigger);
            });
          },
        } : undefined;
        return mountSidebarDom({
          document, version: sources.version, sourceHashes: sources.sourceHashes, isCurrent: current, hideFeedback: false,
          entries: () => slots.entriesOfSlot('sidebar.panellist').flatMap(({ options }) => {
            const label = typeof options.label === 'function' ? options.label() : options.label;
            return typeof options.id === 'string' ? [{ id: options.id, label: label ?? options.id }] : [];
          }),
          hasMoreActions: () => slots.entriesOfSlot('sidebar.panellist.actions').length > 0,
          mainIds: () => slots.entriesOfSlot('main').flatMap(({ options }) => typeof options.key === 'string' ? [options.key] : []),
          selectPanel: id => layout.selectPanel(id),
          activePanel: () => layout.panelInfo?.getSnapshot()?.activePanelId,
          canOpenPlugins: () => typeof navigation()?.openList === 'function',
          openPlugins: () => navigation()?.openList?.(),
          toolbox: {
            available: () => typeof toolboxNavigation()?.open === 'function',
            open: () => {
              const provider = toolboxNavigation();
              return typeof provider?.open === 'function' && provider.open() === true;
            },
          },
          ownerActions,
          accountPortals,
          accountLabels: () => ({ settings: t('settings'), contact: t('contactUs'), signin: t('signIn'), signout: t('signOut') }),
          subscribe(listener) {
            const cleanups = [];
            const release = () => {
              while (cleanups.length) {
                const cleanup = cleanups.pop();
                // A broken unsubscribe must not retain the other registrations.
                try { cleanup?.(); } catch { /* Continue the rollback. */ }
              }
            };
            try {
              for (const name of ['sidebar.panellist', 'sidebar.panellist.actions', 'main']) cleanups.push(slots.subscribe(name, listener));
              cleanups.push(locale.subscribe?.(listener));
              cleanups.push(layout.panelInfo?.subscribe(listener));
              // Capability changes can occur without changing slots, layout or DOM.
              for (const name of ['toolboxNavigation', 'pluginNavigation', ...(ownerEnabled ? [ownerService] : [])]) {
                const fiber = ctx.inject?.([name], scope => {
                  scope.effect(() => {
                    listener();
                    return listener;
                  }, 'workbench sidebar: ' + name);
                });
                if (fiber) cleanups.push(() => { void Promise.resolve(fiber.dispose()).catch(() => {}); });
              }
            } catch (error) {
              release();
              throw error;
            }
            return release;
          },
        });
      };
      const reconcile = () => {
        if (!current()) { adapter?.dispose(); adapter = undefined; }
        else if (!adapter) adapter = mount();
        // A settled hot graph change can publish new revisions: ask once per manifest for a fresh status.
        if (!record.revoked && !adapter && settled() && modules.manifest !== staleManifest
          && !matchesSidebarSources(sources, modules.manifest)) {
          staleManifest = modules.manifest;
          if (typeof onStale === 'function') queueMicrotask(onStale);
        }
      };
      const reconcileRelease = () => {
        // Dismissing the release notification is not evidence of compatibility.
        if (releaseChange?.getSnapshot?.() != null) record.revoked = true;
        reconcile();
      };
      const unsubscribe = synchronization.subscribe(reconcile);
      let unsubscribeRelease;
      try {
        unsubscribeRelease = releaseChange?.subscribe?.(reconcileRelease);
        reconcileRelease();
      } catch (error) {
        try { unsubscribe?.(); } finally { unsubscribeRelease?.(); }
        throw error;
      }
      return () => {
        try { unsubscribe?.(); } finally {
          try { unsubscribeRelease?.(); } finally { adapter?.dispose(); }
        }
      };
    }

    // Version-locked adapter for a native DSH sidebar plus the Workbench account component's panel (web: 0.2.2-rc.3 and 0.2.2-rc.5,
    // desktop: 0.2.1-rc.4, where the official account module is disabled by that component).
    // Moves the Plugins row and the Toolbox footer button into the account panel. Host nodes are never
    // reparented and no host control is clicked; hidden rows are restored byte-for-byte on dispose.
    // What is checked, and why:
    //  - account: the Workbench component (@dsh-local/account, ours) is recognised by its module id and WORKBENCH_ACCOUNT_MARK,
    //    never by its bytes: it changes with this repository. The panel shape that readPanel checks is asserted next to its source.
    //  - sidebar: the native DSH sidebar is third-party code, so each supported DSH version lists the SHA-256 of its reviewed
    //    published script (registry trailer excluded; rc.4 also accepts the Workbench owner build of it). `sidebar: null` means
    //    "supported on develop, not yet pinned"; `npm run check:release` fails until every version is pinned, which is the
    //    review step of a release: measure the served script on a real host, verify the adapter there, then record the hash.
    // Published script of the rc.3 Workbench owner sidebar (maintenance/sidebar-owner-web.mjs): the served bytes of its client.js.
    const WEB_OWNER_SIDEBAR_HASH = 'f4131dc820ed3c4ffcce4a90040ee689207eca9a40922592bc6b18edbbc73fd2';
    const WEB_ACCOUNT_MODULE_ID = '@dsh-local/account';
    const WORKBENCH_ACCOUNT_MARK = 'workbench-component:' + WEB_ACCOUNT_MODULE_ID;
    const WEB_SOURCE_PROFILES = Object.freeze({
      // rc.5 host: the sidebar is the rc.3 Workbench owner build (the stock rc.5 sidebar is not reviewed and is refused).
      '0.2.2-rc.5': Object.freeze({ sidebar: Object.freeze([WEB_OWNER_SIDEBAR_HASH]), account: Object.freeze([WORKBENCH_ACCOUNT_MARK]) }),
      '0.2.2-rc.3': Object.freeze({ sidebar: Object.freeze(['301a6f64473236589323616ffa17112e347fe2b18348a936ad011e1b29450152', WEB_OWNER_SIDEBAR_HASH]), account: Object.freeze([WORKBENCH_ACCOUNT_MARK]) }),
      '0.2.1-rc.4': Object.freeze({ sidebar: Object.freeze(['8472b314b0025065659e2b0522f38439bb3a71ac071a76497a5e0d87128640f7', '318f2442d7cceb9a66cb426f09f310b57495304a025313b14c0144d833cea13c']), account: Object.freeze([WORKBENCH_ACCOUNT_MARK]) }),
    });
    const WEB_SUPPORTED_UI_VERSIONS = Object.freeze(Object.keys(WEB_SOURCE_PROFILES));
    /** Versions whose native sidebar script is not pinned yet; a release must have none (scripts/check-release.mjs). */
    const unpinnedWebSidebarVersions = (profiles = WEB_SOURCE_PROFILES) => Object.keys(profiles).filter(version => !Array.isArray(profiles[version].sidebar) || profiles[version].sidebar.length === 0);
    function supportsWebSidebarHashes(hashes, version, profiles = WEB_SOURCE_PROFILES) {
      if (typeof version !== 'string' || !Object.hasOwn(profiles, version)) return false;
      const reviewed = profiles[version];
      return (reviewed.sidebar === null || reviewed.sidebar.includes(hashes?.sidebar)) && reviewed.account.includes(hashes?.account);
    }
    function mountWebSidebarDom({ document, version, sourceHashes, entries, mainIds, labels, openPlugins, canOpenPlugins, toolbox, subscribe, isCurrent = () => true, onDiagnostic = () => {} }) {
      if (!supportsWebSidebarHashes(sourceHashes, version)) { onDiagnostic('unsupported-ui-source'); return { supported: false, dispose() {} }; }
      const win = document.defaultView;
      const journal = createDomJournal(), owned = new Set();
      let gone = false, queued = false, rejected = null, wrapper = null, signature = '';
      const hide = el => journal.writeStyle(el, 'display', 'none');
      const pluginsAvailable = () => typeof openPlugins === 'function' && mainIds().includes('plugins') && (canOpenPlugins?.() ?? true);
      const toolboxAvailable = () => typeof toolbox?.open === 'function' && toolbox.available?.() === true;
      function onlyAccount() {
        const roots = document.querySelectorAll('.dsh-account');
        if (roots.length !== 1) return null;
        const triggers = roots[0].querySelectorAll(':scope > button.dsh-account-trigger');
        return triggers.length === 1 && triggers[0].getAttribute('aria-haspopup') === 'dialog' ? triggers[0] : null;
      }
      // The open panel is the only place the entries are offered, so it must be the exact reviewed shape:
      // header, native account rows, one separator, the Settings row last.
      function readPanel(anchor) {
        if (anchor.getAttribute('aria-expanded') !== 'true' || !anchor.parentElement) return null;
        const panels = anchor.parentElement.querySelectorAll(':scope > section.dsh-account-panel');
        if (panels.length !== 1) return null;
        const panel = panels[0];
        if (panel.getAttribute('role') !== 'dialog' || !panel.getAttribute('id') || panel.getAttribute('id') !== anchor.getAttribute('aria-controls')) return null;
        const kids = [...panel.children].filter(el => !owned.has(el));
        const header = kids[0], rule = kids[kids.length - 2], settings = kids[kids.length - 1];
        if (!header?.classList.contains('dsh-account-panel-header') || rule?.tagName !== 'HR' || !rule.classList.contains('dsh-account-separator')
          || settings?.tagName !== 'BUTTON' || !settings.classList.contains('dsh-account-action')) return null;
        return { panel, settings };
      }
      function pluginsRow() {
        const navs = document.querySelectorAll('nav[class*="_panelList"]');
        if (navs.length !== 1) return null;
        const list = entries(), mine = list.filter(row => row.id === 'plugins');
        // Bind the localized row to the registry identity; an ambiguous label is never touched.
        if (mine.length !== 1 || list.some(row => row.id !== 'plugins' && row.label === mine[0].label)) return null;
        // rc.3 wraps every row in an entry element; rc.4 renders the row button directly in the nav.
        const buttons = [...navs[0].querySelectorAll('button[aria-label]')].filter(button => button.getAttribute('aria-label') === mine[0].label
          && (button.parentElement === navs[0] || button.parentElement?.parentElement === navs[0]));
        if (buttons.length !== 1) return null;
        return buttons[0].parentElement === navs[0] ? buttons[0] : buttons[0].parentElement;
      }
      function toolboxButton() {
        const buttons = [...document.querySelectorAll('button.dsh-mcp-footer-action')].filter(button => button.parentElement?.getAttribute('data-slot') === 'sidebar.footer.action');
        return buttons.length === 1 ? buttons[0] : null;
      }
      // dsh-bookmarks exposes no open API; its own footer toggle is the action (same as the rc.4 account adapter).
      function bookmarksButton() {
        const buttons = [...document.querySelectorAll('button.dshbm_footerAction')].filter(button => button.parentElement?.getAttribute('data-slot') === 'sidebar.footer.action');
        return buttons.length === 1 ? buttons[0] : null;
      }
      const bookmarksAvailable = () => bookmarksButton() !== null;
      function bookmarksLabel(text) {
        if (typeof text.bookmarks === 'string' && text.bookmarks) return text.bookmarks;
        return /^zh/i.test(String(document.documentElement?.lang ?? '')) ? '收藏' : 'Bookmarks';
      }
      function removeWrapper() {
        if (wrapper) { owned.delete(wrapper); wrapper.remove(); }
        wrapper = null; signature = '';
      }
      const offered = () => {
        const text = labels();
        return [...(pluginsAvailable() ? [['plugins', text.plugins]] : []), ...(bookmarksAvailable() ? [['bookmarks', bookmarksLabel(text)]] : []), ...(toolboxAvailable() ? [['toolbox', text.toolbox]] : [])];
      };
      function updateMenu(anchor) {
        if (!anchor || anchor.getAttribute('aria-expanded') !== 'true') { removeWrapper(); return; }
        const read = readPanel(anchor);
        if (!read) { removeWrapper(); rejected = anchor; onDiagnostic('unsupported-account-menu'); return; }
        rejected = null;
        const { panel, settings } = read, items = offered();
        const next = JSON.stringify(items);
        if (!items.length) { removeWrapper(); return; }
        if (wrapper && wrapper.parentElement === panel && wrapper.nextElementSibling === settings && next === signature) return;
        removeWrapper();
        signature = next;
        wrapper = document.createElement('div');
        owned.add(wrapper);
        wrapper.setAttribute('data-workbench-menu-actions', '');
        wrapper.style.setProperty('display', 'contents');
        for (const [id, text] of items) {
          const button = document.createElement('button');
          button.setAttribute('type', 'button');
          button.className = settings.className;
          button.setAttribute('data-workbench-action', id);
          button.textContent = text;
          button.addEventListener('click', () => {
            const current = onlyAccount(), again = current && readPanel(current);
            if (gone || !isCurrent() || !button.isConnected || !again || again.panel !== panel) return;
            if (id === 'plugins' ? !pluginsAvailable() : id === 'bookmarks' ? !bookmarksAvailable() : !toolboxAvailable()) return;
            // The account plugin closes its panel on Escape; open the target after it has settled.
            document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            win.requestAnimationFrame(() => {
              if (gone || !isCurrent()) return;
              if (id === 'plugins') openPlugins(); else if (id === 'bookmarks') bookmarksButton()?.click(); else toolbox.open();
            });
          });
          wrapper.append(button);
        }
        // Before Settings: a node React does not know sits next to one it keeps for the panel's lifetime.
        panel.insertBefore(wrapper, settings);
      }
      function updateRows(anchor) {
        const active = anchor !== null && rejected !== anchor;
        const keep = new Set();
        const row = pluginsRow(), button = toolboxButton(), marks = bookmarksButton();
        if (row && active && pluginsAvailable()) { hide(row); keep.add(row); }
        if (button && active && toolboxAvailable()) { hide(button); keep.add(button); }
        // The floating launcher duplicates the account-panel entry and covers page content.
        if (active && toolboxAvailable()) for (const fab of document.querySelectorAll('button.dsh-mcp-fab')) { hide(fab); keep.add(fab); }
        if (marks && active) { hide(marks); keep.add(marks); }
        // The footer strip around hidden actions would keep its height: hide it too while none of its children shows.
        for (const wrap of new Set([button, marks].filter(Boolean).map(el => el.parentElement))) {
          if ([...wrap.children].every(child => child.style.getPropertyValue('display') === 'none')) { journal.writeStyle(wrap, 'display', 'none'); keep.add(wrap); }
        }
        for (const el of journal.elements()) if (!keep.has(el)) journal.restore(el);
      }
      function refresh() {
        queued = false;
        if (gone) return;
        try {
          if (!isCurrent()) { removeWrapper(); journal.dispose(); return; }
          for (const el of journal.elements()) if (!el.isConnected) journal.restore(el);
          const anchor = onlyAccount();
          if (rejected && rejected !== anchor) rejected = null;
          updateMenu(anchor);
          updateRows(anchor);
        } catch {
          dispose();
          onDiagnostic('sidebar-refresh-failed');
        }
      }
      function schedule() { if (gone || queued) return; queued = true; queueMicrotask(refresh); }
      const observer = new win.MutationObserver(schedule);
      let unsubscribe;
      function dispose() {
        if (gone) return;
        gone = true;
        observer.disconnect();
        removeWrapper();
        journal.dispose();
        unsubscribe?.();
      }
      try {
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'aria-label', 'aria-controls', 'class'] });
        unsubscribe = subscribe?.(schedule);
        refresh();
      } catch {
        dispose();
        onDiagnostic('sidebar-mount-failed');
      }
      return { supported: !gone, refresh, dispose };
    }


    const SIDEBAR_MODULE_ID = '@deepseek-ai/dsh-client-ui-sidebar';
    const WEB_MODULE_IDS = [SIDEBAR_MODULE_ID, WEB_ACCOUNT_MODULE_ID];
    const moduleIds = sources => WEB_MODULE_IDS.every(id => Object.hasOwn(sources?.revisions ?? {}, id)) ? WEB_MODULE_IDS : [];

    // Why the adapter does not mount, or null when everything matches. The reason is only a diagnostic; the adapter never
    // reads or writes the page while a reason exists.
    //   module-missing   the host did not report both the sidebar and the account component
    //   version          the DSH release is not one this adapter supports (or the page and the report disagree)
    //   fingerprint      the sidebar script is not one of the reviewed (pinned) ones for that release
    //   module-revision  a module was updated after the report was taken; a page refresh re-reads it
    function webSidebarMismatch(sources, manifest) {
      const ids = moduleIds(sources);
      if (ids.length !== 2) return 'module-missing';
      if (!WEB_SUPPORTED_UI_VERSIONS.includes(sources?.version) || manifest?.release?.version !== sources.version) return 'version';
      if (!supportsWebSidebarHashes(sources.sourceHashes, sources.version)) return 'fingerprint';
      const revisionsMatch = Array.isArray(manifest.modules) && ids.every(id => {
        const rows = manifest.modules.filter(row => row.id === id);
        return rows.length === 1 && typeof sources.revisions?.[id] === 'string' && !!sources.revisions[id] && rows[0].rev === sources.revisions[id];
      });
      return revisionsMatch ? null : 'module-revision';
    }

    const matchesWebSidebarSources = (sources, manifest) => webSidebarMismatch(sources, manifest) === null;

    function activateWebSidebar(ctx, sources, document, onStale) {
      const { slots } = ctx;
      const modules = ctx.get?.('modules');
      const locale = ctx.get?.('locale');
      const layout = ctx.get?.('layout');
      const synchronization = modules?.entries?.state;
      const releaseChange = modules?.entries?.releaseChange;
      if (!sources || !slots || typeof synchronization?.getSnapshot !== 'function' || typeof synchronization?.subscribe !== 'function') return;
      // A release change is remembered for the page; hot graph changes are re-verified.
      const key = Symbol.for('workbench-patches:web-sidebar-sync@1');
      const record = document[key] ??= { revoked: false };
      let adapter, staleManifest = null;
      const settled = () => {
        const state = synchronization.getSnapshot();
        return state?.syncing === false && Array.isArray(state.failures)
          && !state.failures.some(failure => !failure?.id || failure.id === 'graph' || moduleIds(sources).includes(failure.id));
      };
      const current = () => !record.revoked && settled() && releaseChange?.getSnapshot?.() == null && matchesWebSidebarSources(sources, modules.manifest);
      const navigation = () => ctx.get?.('pluginNavigation');
      const toolboxNavigation = () => ctx.get?.('toolboxNavigation');
      const resolve = label => typeof label === 'function' ? label() : label;
      const rows = (name, id) => slots.entriesOfSlot(name).filter(({ options }) => options?.id === id);
      const mount = () => mountWebSidebarDom({
        document, version: sources.version, sourceHashes: sources.sourceHashes, isCurrent: current,
        entries: () => slots.entriesOfSlot('sidebar.panellist').flatMap(({ options }) => {
          const label = resolve(options.label);
          return typeof options.id === 'string' ? [{ id: options.id, label: label ?? options.id }] : [];
        }),
        mainIds: () => slots.entriesOfSlot('main').flatMap(({ options }) => typeof options.key === 'string' ? [options.key] : []),
        // The labels the host and the toolbox already show, in the current language.
        labels: () => ({
          plugins: resolve(rows('sidebar.panellist', 'plugins')[0]?.options.label) ?? '插件',
          toolbox: resolve(rows('sidebar.footer.action', 'mcp-manager')[0]?.options.label) ?? '工具箱',
        }),
        canOpenPlugins: () => typeof navigation()?.openList === 'function',
        openPlugins: () => navigation()?.openList?.(),
        toolbox: {
          available: () => typeof toolboxNavigation()?.open === 'function',
          open: () => {
            const provider = toolboxNavigation();
            return typeof provider?.open === 'function' && provider.open() === true;
          },
        },
        subscribe(listener) {
          const cleanups = [];
          const release = () => {
            while (cleanups.length) {
              const cleanup = cleanups.pop();
              try { cleanup?.(); } catch { /* Continue the rollback. */ }
            }
          };
          try {
            for (const name of ['sidebar.panellist', 'sidebar.footer.action', 'main']) cleanups.push(slots.subscribe(name, listener));
            cleanups.push(locale?.subscribe?.(listener));
            cleanups.push(layout?.panelInfo?.subscribe(listener));
            // Capability changes can occur without changing slots, layout or DOM.
            for (const name of ['toolboxNavigation', 'pluginNavigation']) {
              const fiber = ctx.inject?.([name], scope => {
                scope.effect(() => {
                  listener();
                  return listener;
                }, 'workbench web sidebar: ' + name);
              });
              if (fiber) cleanups.push(() => { void Promise.resolve(fiber.dispose()).catch(() => {}); });
            }
          } catch (error) {
            release();
            throw error;
          }
          return release;
        },
      });
      // One console line per distinct reason, so a silently inactive adapter can still be explained.
      const reported = new Set();
      const explain = () => {
        if (record.revoked || !settled()) return;
        const reason = webSidebarMismatch(sources, modules.manifest);
        if (!reason || reported.has(reason)) return;
        reported.add(reason);
        console.warn('[workbench-patches] sidebar adapter not mounted (' + reason + '), DSH ' + (modules.manifest?.release?.version ?? 'unknown'));
      };
      const reconcile = () => {
        if (!current()) { adapter?.dispose(); adapter = undefined; explain(); }
        else if (!adapter) adapter = mount();
        if (!record.revoked && !adapter && settled() && modules.manifest !== staleManifest
          && !matchesWebSidebarSources(sources, modules.manifest)) {
          staleManifest = modules.manifest;
          if (typeof onStale === 'function') queueMicrotask(onStale);
        }
      };
      const reconcileRelease = () => {
        if (releaseChange?.getSnapshot?.() != null) record.revoked = true;
        reconcile();
      };
      const unsubscribe = synchronization.subscribe(reconcile);
      let unsubscribeRelease;
      try {
        unsubscribeRelease = releaseChange?.subscribe?.(reconcileRelease);
        reconcileRelease();
      } catch (error) {
        try { unsubscribe?.(); } finally { unsubscribeRelease?.(); }
        throw error;
      }
      return () => {
        try { unsubscribe?.(); } finally {
          try { unsubscribeRelease?.(); } finally { adapter?.dispose(); }
        }
      };
    }

    // The "面板 / Panels" group of the Workbench owner sidebar (web rc.3, desktop rc.4) is a menu button: the panels inside it only
    // render their icons, and so their dots, while the menu is open. A panel with something new publishes the tone of its dot through the
    // 'workbenchPanelDots' service (set(panelId, tone | null)); this adapter shows the highest tone of the group's panels as one dot on the
    // group's own glyph. It reads nothing from the panels' DOM and only adds one element it owns next to the glyph, removed on dispose.
    // Tones and their order are the panels' own: red beats yellow beats blue beats green.
    const TONE_RANK = Object.freeze({ red: 4, yellow: 3, blue: 2, green: 1 });
    const TONE_COLOR = Object.freeze({ red: 'var(--dsw-alias-state-error-primary)', yellow: 'var(--dsw-alias-state-warn-primary)', blue: 'var(--dsw-alias-state-business-primary)', green: 'var(--dsw-alias-state-success-primary)' });
    const GROUP_LABELS = new Set(['面板', 'Panels']);
    const worstPanelTone = tones => tones.reduce((best, tone) => (TONE_RANK[tone] > (TONE_RANK[best] ?? 0) ? tone : best), '');
    function createPanelDots() {
      const tones = new Map(), listeners = new Set();
      const notify = () => { for (const listener of [...listeners]) { try { listener(); } catch { /* one listener must not stop the others */ } } };
      return {
        // tone: one of red | yellow | blue | green, or null / '' for none; anything else counts as none.
        set(id, tone) {
          const next = Object.hasOwn(TONE_RANK, tone) ? tone : '';
          if (typeof id !== 'string' || !id || (tones.get(id) ?? '') === next) return;
          if (next) tones.set(id, next); else tones.delete(id);
          notify();
        },
        get: id => tones.get(id) ?? '',
        worst: ids => worstPanelTone(ids.map(id => tones.get(id) ?? '')),
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      };
    }
    function mountPanelGroupDot({ document, dots, groupIds = PANEL_GROUP }) {
      const win = document.defaultView;
      if (!win?.MutationObserver) return { dispose() {} };
      const journal = createDomJournal();
      let gone = false, queued = false, dot = null;
      const zh = () => /^zh/i.test(String(document.documentElement?.lang ?? ''));
      function groupGlyph() {
        const rows = [...document.querySelectorAll('nav[class*="_panelList"] button[aria-haspopup="menu"]')].filter(button => GROUP_LABELS.has(button.getAttribute('aria-label')));
        if (rows.length !== 1) return null;
        const glyph = rows[0].querySelector(':scope > span[aria-hidden="true"]');
        return glyph ?? null;
      }
      function removeDot() {
        if (dot) dot.remove();
        dot = null;
      }
      function refresh() {
        queued = false;
        if (gone) return;
        const tone = dots.worst(groupIds), glyph = groupGlyph();
        if (!tone || !glyph) { removeDot(); for (const el of journal.elements()) journal.restore(el); return; }
        if (dot && dot.parentElement !== glyph) removeDot();
        if (!dot) {
          dot = document.createElement('span');
          dot.setAttribute('data-workbench-panel-group-dot', '');
          dot.setAttribute('role', 'img');
          dot.style.cssText = 'position:absolute;right:-3px;bottom:-3px;width:7px;height:7px;border-radius:50%;pointer-events:none';
          glyph.append(dot);
        }
        // The dot sits on the glyph's corner, like the dots on the panels' own icons.
        journal.writeStyle(glyph, 'position', 'relative');
        // Write only what changed: this observer also watches aria-label, and a same-value write still queues a mutation record.
        const label = zh() ? '面板里有新的提示' : 'New activity in panels';
        if (dot.getAttribute('data-tone') !== tone) { dot.setAttribute('data-tone', tone); dot.style.setProperty('background', TONE_COLOR[tone]); }
        if (dot.getAttribute('aria-label') !== label) dot.setAttribute('aria-label', label);
      }
      const schedule = () => { if (gone || queued) return; queued = true; queueMicrotask(refresh); };
      const observer = new win.MutationObserver(schedule);
      const unsubscribe = dots.subscribe(schedule);
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label', 'aria-haspopup'] });
      refresh();
      return {
        refresh,
        dispose() {
          if (gone) return;
          gone = true;
          observer.disconnect();
          unsubscribe();
          removeDot();
          journal.dispose();
        },
      };
    }

    // Compatibility adapter: desktop 0.2.1-rc.4 official Switch, verified in
    // dsh-web-frontend index-Jtzf36XE.css and index--TtJvO-i.js.
    // Public ThemeRuntime.overrideTokens exists, but ON uses shared brand-primary.
    // Overriding it recolors unrelated controls. Unknown future classes stay untouched.
    const SWITCH_SELECTOR = 'button._switch_1ik0f_5[role="switch"]';
    const SWITCH_THEME_CSS = `
    ${SWITCH_SELECTOR} {
      --dsw-alias-brand-primary: #16803c;
      --dsw-alias-border-l3: #767676;
      --dsw-alias-label-primary-foreground: #ffffff;
      --dsw-alias-switch-thumb: #ffffff;
    }
    ${SWITCH_SELECTOR}[aria-checked="true"],
    ${SWITCH_SELECTOR}[aria-checked="true"]:is(:hover,:active,:focus-visible) {background:#16803c}
    ${SWITCH_SELECTOR}[aria-checked="false"],
    ${SWITCH_SELECTOR}[aria-checked="false"]:is(:hover,:active,:focus-visible) {background:#767676}
    ${SWITCH_SELECTOR}:disabled {opacity:.45;cursor:default}
    ${SWITCH_SELECTOR}:focus-visible {outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
    @media (forced-colors:active) {
      ${SWITCH_SELECTOR} {forced-color-adjust:auto}
    }
    `;
    function mountSwitchTheme(document) {
      if (typeof document.head?.append !== "function" || typeof document.createElement !== "function") return () => {};
      const sheet = document.createElement("style");
      sheet.setAttribute("data-workbench-patches", "official-switch-theme");
      sheet.textContent = SWITCH_THEME_CSS;
      document.head.append(sheet);
      return () => sheet.remove();
    }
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

    // 下划线页签：role=tablist / tab，方向键、Home、End 切换并移动焦点。面板由调用方渲染。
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

    const WorktreeSelect = createWbSelect(React);
    const WorktreeTabs = createWbTabs(React);
    // The shared wb-settings frame (plugins/ui-kit) draws the page; only tweaks under this plugin's own root live here.
    const patchSettingsCss = `
    [data-workbench-patches-settings] {max-width:680px;min-width:0;container-type:inline-size}
    [data-workbench-patches-settings] .wb-patch-follow {display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-height:28px}
    [data-workbench-patches-settings] .wb-patch-notice {min-height:54px}
    [data-workbench-patches-settings] .wb-patch-notice[data-tone=info] {color:var(--dsw-alias-label-secondary)}
    [data-workbench-patches-settings] .wb-patch-title {display:inline-flex;align-items:center;gap:6px;min-width:0}
    .wb-patch-maintenance {display:grid;gap:4px;padding:10px 16px;min-width:0}
    .wb-patch-maintenance ul {list-style:none;margin:0;padding-inline-start:12px}
    .wb-patch-maintenance li {margin-block:4px}
    .wb-patch-maintenance p {margin:0;min-height:20px}
    .wb-patch-maintenance pre {margin:0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5;font-size:12px}
    .wb-patch-badge {font-size:12px;font-weight:400;opacity:.75}
    .wb-patch-pick-row{display:block;padding:14px 0 8px}
    .wb-patch-pick{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1.4fr) minmax(0,.8fr);gap:8px}
    .wb-patch-pick .wb-select-root{width:100%}
    .wb-patch-follow-row{font-size:12px;font-weight:400;color:var(--dsw-alias-label-secondary)}
    `;
    function SettingsPatchIcon({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M8 17V7m0 7a8 8 0 0 1 8-8' }),
        ...[[8,5],[8,19],[18,6]].map(([cx,cy]) => h('circle', { key: cx + ':' + cy, cx, cy, r: 2 })));
    }
    const namingDefaults = { provider: '', model: '', level: '', followGlobal: false };
    const worktreePath = '/api/workbench-patches/worktree-naming';
    const namingSet = (item, items) => items.some(({ id }) => id === item);
    const isChinese = () => /^zh/i.test(document.documentElement?.lang || '');
    const namingCopy = {
      title: ['Worktree 命名模型', 'Worktree naming model'], provider: ['提供方', 'Provider'], model: ['模型', 'Model'], level: ['推理强度', 'Reasoning effort'],
      session: ['跟随当前对话', 'Follow current conversation'], follow: ['跟随全局默认模型', 'Follow Workbench default model'], globalNow: ['当前全局默认：', 'Current default: '],
      'global-unset': ['尚未设置全局默认模型，Worktree 将使用原生名称。请在「插件 → Workbench」设置，或取消勾选并在这里单独选择。', 'No Workbench default model is set, so Worktrees use native names. Set one in Plugins → Workbench, or clear this option and choose a model here.'], lowest: ['最低可用', 'Lowest available'], choose: ['请选择', 'Select'],
      tabNaming: ['命名模型', 'Naming model'], tabMaintenance: ['补丁维护', 'Patch maintenance'], settings: ['Workbench补丁', 'Workbench patches'], undo: ['撤销', 'Undo'],
      save: ['保存', 'Save'], reset: ['恢复默认', 'Restore defaults'], retry: ['重试', 'Retry'], saved: ['已保存', 'Saved'],
      loading: ['正在读取…', 'Loading…'], gone: ['（不可用）', ' (unavailable)'], empty: ['此提供方没有可用的文本模型。', 'This provider has no available text models.'],
      'auth-required': ['会话认证已失效。重新打开已登录的 DSH 页面后再试。', 'Your session expired. Reopen the authenticated DSH page.'],
      forbidden: ['仅主机所有者可修改此设置。请使用所有者会话。', 'Only the Host owner can change this setting. Use the owner session.'],
      'route-missing': ['命名设置尚未加载。请在「插件 → Workbench」启用或重新加载「Workbench 补丁」，然后刷新页面。', 'Naming settings are not loaded. Enable or reload Workbench Patches in Plugins → Workbench, then refresh.'],
      'component-unavailable': ['Workbench 补丁正在重新加载，请稍后重试。', 'Workbench Patches is reloading. Retry shortly.'],
      'llm-unavailable': ['模型服务未就绪；可以恢复默认设置。', 'Model service is unavailable. You can still restore defaults.'],
      'providers-failed': ['未能读取提供方。请重试。', 'Providers could not be loaded. Retry.'],
      'no-providers': ['请先在「设置 → 模型」启用至少一个提供方，然后重试。', 'Enable a provider in Settings → Models, then retry.'],
      'models-failed': ['未能读取此提供方的模型。可更换提供方或重试。', 'Models could not be loaded. Choose another provider or retry.'],
      'levels-failed': ['未能读取推理强度；仍可使用最低可用强度。', 'Reasoning efforts could not be loaded. The lowest effort is still available.'],
      'invalid-route': ['所选提供方或模型已不可用。请重新选择或恢复默认。', 'This provider or model is no longer available. Choose again or restore defaults.'],
      'invalid-level': ['所选强度已不可用。请重新选择。', 'This effort is no longer available. Choose again.'],
      'invalid-settings': ['请先完成提供方与模型选择。', 'Complete the provider and model selection.'],
      'storage-failed': ['设置未写入。请检查本机 Workbench 设置目录的写入权限。', 'Settings were not saved. Check permissions for the local Workbench settings directory.'],
      'request-failed': ['无法连接命名设置。请重试。', 'Naming settings could not be reached. Retry.'],
      'unsupported-host': ['此 DSH 版本暂不支持自动命名；Worktree 仍使用原生名称。', 'This DSH version uses native Worktree names.'],
      'forge-unavailable': ['请在「插件」启用 Forge；启用前不会应用命名设置。', 'Enable Forge in Plugins to apply these naming settings.'],
      'host-starting': ['宿主仍在加载。加载完成后重试。', 'The Host is starting. Retry after it finishes.'],
      unavailable: ['自动命名未能加载。请重新加载 Workbench 补丁。', 'Automatic naming did not load. Reload Workbench Patches.'],
      disabled: ['自动命名已关闭；Worktree 仍使用原生名称。', 'Automatic naming is disabled. Worktrees use native names.'],
    };
    const namingText = key => namingCopy[key]?.[isChinese() ? 0 : 1] ?? '';

    async function requestWorktreeSettings(query, init) {
      const transport = globalThis.__DSH_TRANSPORT__;
      const send = transport?.fetch ? transport.fetch.bind(transport) : globalThis.fetch.bind(globalThis);
      try {
        const response = await send(worktreePath + (query ? '?' + new URLSearchParams(query) : ''), { credentials: 'same-origin', ...init });
        if (response.status === 401) throw new Error('auth-required');
        if (response.status === 403) throw new Error('forbidden');
        if (response.status === 404 || response.status === 405) throw new Error('route-missing');
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error === 'unavailable' ? 'component-unavailable' : data?.error);
        if (!data || (!data.settings && !Array.isArray(data.models) && !Array.isArray(data.levels))) throw new Error('route-missing');
        return data;
      } catch (error) {
        if (init?.signal?.aborted) throw error;
        throw new Error(Object.hasOwn(namingCopy, error?.message) ? error.message : 'request-failed');
      }
    }

    function useNamingLookup(key, query, valueKey, revision) {
      const [state, update] = React.useState(null);
      React.useEffect(() => {
        if (!key) return;
        const controller = new AbortController();
        requestWorktreeSettings(query, { signal: controller.signal }).then(data => {
          if (!controller.signal.aborted) update({ key, revision, items: data[valueKey] });
        }).catch(error => { if (!controller.signal.aborted) update({ key, revision, items: [], error: error.message }); });
        return () => controller.abort();
      }, [key, revision]);
      return state?.key === key && state?.revision === revision ? state : null;
    }

    function WorktreeNamingSettings({ head, hidden, extra, panelId, labelledBy }) {
      const [data, setData] = React.useState(null), [draft, setDraft] = React.useState(namingDefaults);
      const [saving, setSaving] = React.useState(false), [status, setStatus] = React.useState('');
      const [refresh, setRefresh] = React.useState(0), [loading, setLoading] = React.useState(false);
      const saveRequest = React.useRef(null);
      const { provider, model, level } = draft;
      const providers = data?.providers ?? [];
      const validProvider = Boolean(provider && namingSet(provider, providers));
      const models = useNamingLookup(validProvider ? provider : '', { provider }, 'models', refresh);
      const validModel = Boolean(model && namingSet(model, models?.items ?? []));
      const levels = useNamingLookup(validModel ? JSON.stringify([provider, model]) : '', { provider, model }, 'levels', refresh);
      React.useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        requestWorktreeSettings(null, { signal: controller.signal }).then(value => {
          if (controller.signal.aborted) return;
          if (refresh === 0 || !data) setDraft({ ...namingDefaults, ...value.settings });
          setData(value);
          setStatus('');
        }).catch(error => { if (!controller.signal.aborted) setStatus(error.message); })
          .finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
      }, [refresh]);
      React.useEffect(() => () => saveRequest.current?.abort(), []);
      const change = next => { setStatus(''); setDraft(next); };
      const follow = Boolean(draft.followGlobal);
      const dirty = data && (provider !== data.settings.provider || model !== data.settings.model || level !== data.settings.level || follow !== Boolean(data.settings.followGlobal));
      const valid = follow || !provider || validModel && (!level || namingSet(level, levels?.items ?? []));
      async function save(event) {
        event.preventDefault();
        if (saveRequest.current || !valid || !dirty || loading) return;
        const controller = new AbortController();
        saveRequest.current = controller;
        setStatus(''); setSaving(true);
        try {
          const value = await requestWorktreeSettings(null, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(draft), signal: controller.signal });
          if (!controller.signal.aborted) { setData(prev => ({ ...prev, ...value })); setStatus('saved'); }
        } catch (error) { if (!controller.signal.aborted) setStatus(error.message); }
        finally { saveRequest.current = null; if (!controller.signal.aborted) setSaving(false); }
      }
      const catalogIssue = data && (data.catalog !== 'ready' ? data.catalog : !providers.length ? 'no-providers' : '');
      const stale = (models && model && !validModel) || (!follow && provider && !validProvider && !catalogIssue);
      const globalUnset = follow && data && !data.globalModel ? 'global-unset' : '';
      const notice = status || globalUnset || (follow ? '' : catalogIssue) || models?.error || (stale ? 'invalid-route' : '') || levels?.error ||
        (models?.items.length === 0 ? 'empty' : '') || (data?.runtime === 'ready' ? '' : data?.runtime);
      const canRetry = notice && !['saved', 'invalid-settings', 'invalid-route', 'invalid-level', 'storage-failed', 'unsupported-host', 'disabled', 'empty', 'forbidden', 'auth-required'].includes(notice);
      const controlsLocked = saving || !data;
      const fieldsLocked = controlsLocked || follow;
      const options = (value, items, placeholder, defaults) => {
        const list = items.map(({ id, name }) => ({ value: id, label: name || id }));
        if (defaults) list.unshift({ value: '', label: namingText(placeholder) });
        if (value && !namingSet(value, items)) list.push({ value, label: value + namingText('gone'), disabled: true });
        return list;
      };
      const globalOf = { provider: data?.globalModel?.provider, model: data?.globalModel?.model, level: data?.globalModel?.level };
      const pick = (label, value, items, placeholder, disabled, onChange, defaults = false) => {
        const shown = follow ? (globalOf[label] || '') : value;
        const list = follow ? (shown ? [{ value: shown, label: shown }] : []) : options(value, items, placeholder, defaults);
        return h(WorktreeSelect, { key: label, className: 'wb-patch-pick-' + label, 'aria-label': namingText(label), value: shown, options: list, placeholder: namingText(placeholder), disabled, onChange });
      };
      const noticeTone = !notice || notice === 'saved' || notice === 'empty' || (!status && notice === data?.runtime) ? 'info' : undefined;
      // One form owns the whole frame: the tab head and the save bar never move, the body is the only scroll area, and the
      // notice line, the retry slot and both groups are always rendered so loading, failure and retry shift nothing.
      return h('form', { className: 'wb-settings', 'data-worktree-naming-settings': true, 'aria-label': namingText('title'), noValidate: true, onSubmit: save },
        head,
        h('div', { className: 'wb-settings-body', id: panelId, role: 'tabpanel', 'aria-labelledby': labelledBy },
          h('section', { className: 'wb-setting-group', hidden },
            h('div', { className: 'wb-setting-title' }, h('span', null, namingText('title')),
              h('label', { className: 'wb-switch-row wb-patch-follow-row' }, h('span', null, namingText('follow')),
                h('button', { type: 'button', role: 'switch', className: 'wb-switch', 'aria-checked': follow, 'aria-label': namingText('follow'), 'data-worktree-follow-global': true, disabled: controlsLocked, onClick: () => change(follow ? namingDefaults : { followGlobal: true }) }))),
            h('div', { className: 'wb-setting-row wb-patch-pick-row' },
              h('div', { className: 'wb-patch-pick' },
                pick('provider', provider, providers, 'session', fieldsLocked || !providers.length, value => change({ provider: value, model: '', level: '', followGlobal: false }), true),
                pick('model', model, models?.items ?? [], validProvider && !models ? 'loading' : 'choose', fieldsLocked || !models?.items.length, value => change({ provider, model: value, level: '', followGlobal: false })),
                pick('level', level, levels?.items ?? [], validModel && !levels ? 'loading' : 'lowest', fieldsLocked || !(levels?.items.length || level), value => change({ provider, model, level: value, followGlobal: false }), true)),
              h('span', { role: 'status', className: 'wb-setting-err wb-patch-notice', 'data-tone': noticeTone }, namingText(notice)))),
          extra),
        h('div', { className: 'wb-settings-foot', 'data-dirty': String(Boolean(dirty)) },
          h('button', { type: 'button', className: 'wb-btn wb-btn-ghost', 'data-keep': 'true', disabled: loading || saving, hidden: !canRetry, onClick: () => { setStatus(''); setRefresh(n => n + 1); } }, namingText('retry')),
          h('button', { type: 'button', className: 'wb-btn', disabled: controlsLocked || !dirty, onClick: () => change({ ...namingDefaults, ...data.settings }) }, namingText('undo')),
          h('button', { type: 'submit', className: 'wb-btn wb-btn-primary', disabled: saving || loading || !valid || !dirty, 'aria-busy': saving }, namingText('save'))));
    }

    const PATCH_TABS = ['naming', 'maintenance'];
    function PatchSettings() {
      const [status, setStatus] = React.useState(null), [failed, setFailed] = React.useState(false), [tab, setTab] = React.useState(PATCH_TABS[0]);
      React.useEffect(() => {
        const control = new AbortController();
        read(control.signal).then(value => { if (!control.signal.aborted) setStatus(value); })
          .catch(() => { if (!control.signal.aborted) setFailed(true); });
        return () => control.abort();
      }, []);
      const zh = isChinese();
      const head = h('div', { className: 'wb-settings-head' },
        h(WorktreeTabs, { items: PATCH_TABS.map(id => ({ id, label: namingText(id === 'naming' ? 'tabNaming' : 'tabMaintenance') })), value: tab, onChange: setTab, label: namingText('settings'), idPrefix: 'wb-patch-settings' }));
      const maintenance = h('section', { className: 'wb-setting-group', hidden: tab !== 'maintenance' },
        h('div', { className: 'wb-setting-title' }, h('span', { className: 'wb-patch-title' }, namingText('tabMaintenance'),
          zh && status?.supported && status.note ? h('span', { className: 'wb-tip', tabIndex: 0, 'data-tip': status.note, 'aria-label': status.note }, '?') : null)),
        h('div', { className: 'wb-patch-maintenance' },
          h('p', { role: 'status' }, failed ? (zh ? '暂时无法读取补丁状态。' : 'Patch status unavailable.') : status && !status.supported ? (zh ? '当前宿主不使用本地补丁维护。' : 'This Host does not use local patch maintenance.') : ''),
          status?.supported ? h(React.Fragment, null,
            h('ul', null, ...status.patches.map(row => h('li', { key: row.pkg },
              h('details', { className: 'wb-disclosure' }, h('summary', null, row.title, h('span', { className: 'wb-patch-badge' }, zh ? STATES[row.state] || row.state : row.state)),
                row.files ? h('ul', null, ...row.files.map(file => h('li', { key: file.file }, file.file + ' · ' + file.state))) : null)))),
            h('pre', null, status.command + ' --check\n' + status.command + '\n' + status.command + ' --revert')) : null));
      return h('section', { 'data-workbench-patches-settings': true },
        h('style', null, WB_CSS + WB_TABS_CSS + WB_SETTINGS_CSS + patchSettingsCss),
        h(WorktreeNamingSettings, { head, hidden: tab !== 'naming', extra: maintenance, panelId: 'wb-patch-settings-panel', labelledBy: 'wb-patch-settings-tab-' + tab }));
    }
    const ROW = '@dsh-local/hide-contact-feedback:main';
    const LABELS = new Set(['意见反馈', 'Feedback', 'フィードバック', 'Comentarios', 'Commentaires', 'Rückmeldung', 'Обратная связь', 'Comentários']);
    // dsh-session-log-export menu.feedback copy (rc.4).
    const HEADER_LABELS = new Set(['反馈', 'Feedback', 'フィードバック', 'Comentarios', 'Commentaires', 'Rückmeldung', 'Обратная связь', 'Comentários']);
    const KEY = Symbol.for('workbench-patches:feedback-observer');
    function acquire() {
      if (window[KEY]) { window[KEY].users++; return release; }
      const journal = createDomJournal();
      const scan = () => {
        const kept = new Set();
        const anchors = document.querySelectorAll('button.hjANda_trigger[data-signed-out][aria-haspopup="menu"][aria-expanded="true"]');
        // The account menu is portalled. Match its native row structure and
        // glyphs as well as the localized copy, not arbitrary menu labels.
        const matches = [];
        if (anchors.length === 1) for (const menu of document.querySelectorAll('[role="menu"][data-menu-material]')) {
          const rows = [...menu.querySelectorAll('button[role="menuitem"]')].filter(row => !row.closest('[data-workbench-menu-actions]'));
          const [settings, button, auth] = rows;
          const viewport = settings?.parentElement?.parentElement;
          if (rows.length !== 3 || viewport?.getAttribute('role') !== 'presentation' || rows.some(row => row.parentElement?.parentElement !== viewport)
            || !settings.querySelector('svg[data-icon="dsw-icon-settings-outline-medium"]')
            || !button.querySelector('svg[data-icon="dsw-icon-paper-plane-outline-medium"]')
            || (anchors[0].getAttribute('data-signed-out') === 'true' && !auth.querySelector('svg[data-icon="dsw-icon-user-outline-medium"]'))
            || !LABELS.has((button.textContent || '').trim())) continue;
          matches.push(button);
        }
        // The conversation header's More menu (dsh-session-log-export): download + feedback rows.
        for (const menu of document.querySelectorAll('[role="menu"]')) {
          const rows = [...menu.querySelectorAll('button[role="menuitem"]')];
          const download = rows.filter(row => row.querySelector('svg[data-icon="dsw-icon-download-outline-regular"]'));
          const feedback = rows.filter(row => row.querySelector('svg[data-icon="dsw-icon-paper-plane-outline-regular"]') && HEADER_LABELS.has((row.textContent || '').trim()));
          if (download.length !== 1 || feedback.length !== 1 || rows.length > 4) continue;
          const [row] = feedback;
          kept.add(row);
          journal.writeStyle(row, 'display', 'none'); journal.write(row, 'disabled', ''); journal.write(row, 'tabindex', '-1');
          const wrap = row.parentElement;
          if (wrap && wrap.getAttribute('role') !== 'menu' && wrap.childElementCount === 1) { kept.add(wrap); journal.writeStyle(wrap, 'display', 'none'); }
        }
        if (matches.length === 1) {
          const [button] = matches;
          kept.add(button);
          journal.writeStyle(button, 'display', 'none');
          journal.write(button, 'disabled', '');
          journal.write(button, 'tabindex', '-1');
          const wrap = button.parentElement;
          if (wrap && wrap.getAttribute('role') !== 'menu' && wrap.childElementCount === 1) {
            kept.add(wrap);
            journal.writeStyle(wrap, 'display', 'none');
          }
        }
        for (const el of journal.elements()) if (!kept.has(el)) journal.restore(el);
      };
      // Apply at mutation delivery, before the next paint or user input.
      // Journal writes are idempotent, including the observer’s own mutations.
      const observer = new MutationObserver(scan);
      observer.observe(document.body, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['role', 'disabled', 'tabindex', 'style', 'aria-expanded', 'aria-haspopup', 'data-signed-out', 'data-menu-material', 'data-icon', 'class'] });
      window[KEY] = { users: 1, stop() { observer.disconnect(); journal.dispose(); } };
      scan(); return release;
    }
    function release() { const state = window[KEY]; if (state && --state.users === 0) { state.stop(); delete window[KEY]; } }
    const STATES = { applied: '已应用', pending: '未应用', 'not-installed': '未安装', 'version-mismatch': '版本不符', conflict: '哈希冲突', partial: '部分应用', failed: '检查失败' };
    // Same carrier selection as dsh-client-connection; Desktop supplies authenticated IPC fetch.
    async function read(signal) {
      const carrier = globalThis.__DSH_TRANSPORT__;
      const send = carrier?.fetch ? carrier.fetch.bind(carrier) : globalThis.fetch.bind(globalThis);
      const response = await send('api/workbench-patches', { method: 'GET', ...(signal ? { signal } : {}) });
      if (!response.ok) throw Error('读取失败');
      return response.json();
    }
    function Settings() {
      const [status, setStatus] = React.useState(null), [error, setError] = React.useState('');
      React.useEffect(() => { let disposed = false; read().then(s => { if (!disposed) setStatus(s); }).catch(() => { if (!disposed) setError('读取失败；请确认Workbench补丁组件已启用。'); }); return () => { disposed = true; }; }, []);
      return h('section', { 'data-workbench-patches-settings': true },
        h('div', { role: 'status', style: { minHeight: 20 } }, error),
        status ? h(React.Fragment, null,
          h('details', { open: true }, h('summary', null, 'workbench:DSH补丁'), h('p', null, status.supported ? '意见反馈入口隐藏：随Workbench补丁运行时启停。' : '仅desktop支持运行时适配。')),
          ...status.patches.map(row => h('details', { key: row.pkg }, h('summary', null, row.title + ' · ' + (STATES[row.state] || row.state)), h('p', null, row.pkg + ' · 目标 ' + row.version + (row.installed ? ' · 已装 ' + row.installed : '')), row.files ? h('ul', null, ...row.files.map(file => h('li', { key: file.file }, file.file + ' · ' + file.state))) : null)),
          h('p', null, status.note),
          h('pre', { style: { whiteSpace: 'pre-wrap' } }, status.command + ' --check\n' + status.command + '\n' + status.command + ' --revert')) : null);
    }
    return { inject: ['slots'], apply(ctx) {
      ctx.effect(() => {
        const retryDelays = [250, 1000, 3000];
        let gone = false, dispose, pending, retryTimer, revision = 0;
        // Panels publish the tone of their entry dot here; the "面板" group shows the highest one on its own glyph.
        const panelDots = createPanelDots();
        const unprovideDots = ctx.reflect?.provide?.('workbenchPanelDots', panelDots);
        const groupDot = mountPanelGroupDot({ document, dots: panelDots });
        const disposeSwitchTheme = mountSwitchTheme(document);
        let disposeSidebar;
        // The right sidebar's start page lives in a clipped (overflow:hidden) tab body with no scroll of its own, so once more cards
        // are registered the first and last ones are cut off. The page marks itself with data-sidebar-right-guide (a host attribute,
        // not a generated class): make that element the scroll container, centred only while everything fits.
        const guideSheet = typeof document.head?.append === 'function' && typeof document.createElement === 'function' ? document.createElement('style') : null;
        if (guideSheet) {
          guideSheet.textContent = 'div[data-sidebar-right-guide]{flex:1 1 auto;min-height:0;max-height:100%;overflow-y:auto;overscroll-behavior:contain;justify-content:center;justify-content:safe center}';
          guideSheet.setAttribute?.('data-workbench-patches', 'right-sidebar-start-scroll');
          document.head.append(guideSheet);
        }
        const stopSidebar = () => { disposeSidebar?.(); disposeSidebar = undefined; };
        const cancelRetry = () => { if (retryTimer !== undefined) clearTimeout(retryTimer); retryTimer = undefined; };
        const refresh = (attempt = 0) => {
          if (gone) return;
          cancelRetry();
          pending?.abort();
          const controller = new AbortController(), current = ++revision;
          pending = controller;
          read(controller.signal).then(status => {
            if (gone || current !== revision) return;
            if (status.supported && !dispose) dispose = acquire();
            else if (!status.supported && dispose) { dispose(); dispose = undefined; }
            stopSidebar();
            if (status.supported === true && status.runtime?.sidebar) disposeSidebar = activateSidebar(ctx, status.runtime.sidebar, document, () => { if (!gone && current === revision) refresh(); });
            else if (status.runtime?.webSidebar) disposeSidebar = activateWebSidebar(ctx, status.runtime.webSidebar, document, () => { if (!gone && current === revision) refresh(); });
          }).catch(error => {
            if (gone || current !== revision || error?.name === 'AbortError') return;
            if (attempt === 0) console.warn('workbench-patches: status unavailable; retrying');
            if (attempt < retryDelays.length) retryTimer = setTimeout(() => {
              if (!gone && current === revision) refresh(attempt + 1);
            }, retryDelays[attempt]);
          });
        };
        const stop = ctx.on?.('connection/reset', () => {
          // The next status may describe a different Host. Release the sidebar
          // lease now, but keep the separately owned feedback observer alive.
          stopSidebar();
          refresh();
        });
        refresh();
        return () => {
          gone = true; revision++; cancelRetry(); pending?.abort(); stop?.();
          stopSidebar();
          groupDot.dispose();
          disposeSwitchTheme();
          unprovideDots?.();
          guideSheet?.remove();
          dispose?.();
        };
      }, 'workbench-patches: shared feedback observer');
      const SettingsEntry = ({ view }) => view === 'summary' ? null : h(PatchSettings);
      for (const key of ['@dsh-local/workbench#' + ROW, '@dsh-local/workbench-patches#' + ROW]) ctx.slots.inject('plugins.row.config', () => ctx.slots.register({ name: 'plugins.row.config', key }, SettingsEntry));
      ctx.slots.inject('workbench.component.settings', () => ctx.slots.register({ name: 'workbench.component.settings', key: ROW }, SettingsEntry));
      ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: '@dsh-local/workbench-patches', order: 190, label: () => /^zh/i.test(document.documentElement?.lang || '') ? 'Workbench补丁' : 'Workbench patches' }, SettingsEntry));
      SettingsIcons.registerSettingsIcon(ctx, '@dsh-local/workbench-patches', SettingsPatchIcon);
    } };
  },
});
