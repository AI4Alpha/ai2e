import { createDomJournal } from './navigation.js';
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
export const WEB_OWNER_SIDEBAR_HASH = 'f4131dc820ed3c4ffcce4a90040ee689207eca9a40922592bc6b18edbbc73fd2';
export const WEB_ACCOUNT_MODULE_ID = '@dsh-local/account';
export const WORKBENCH_ACCOUNT_MARK = 'workbench-component:' + WEB_ACCOUNT_MODULE_ID;
export const WEB_SOURCE_PROFILES = Object.freeze({
  // rc.5 host: the sidebar is the rc.3 Workbench owner build (the stock rc.5 sidebar is not reviewed and is refused).
  '0.2.2-rc.5': Object.freeze({ sidebar: Object.freeze([WEB_OWNER_SIDEBAR_HASH]), account: Object.freeze([WORKBENCH_ACCOUNT_MARK]) }),
  '0.2.2-rc.3': Object.freeze({ sidebar: Object.freeze(['301a6f64473236589323616ffa17112e347fe2b18348a936ad011e1b29450152', WEB_OWNER_SIDEBAR_HASH]), account: Object.freeze([WORKBENCH_ACCOUNT_MARK]) }),
  '0.2.1-rc.4': Object.freeze({ sidebar: Object.freeze(['8472b314b0025065659e2b0522f38439bb3a71ac071a76497a5e0d87128640f7', '318f2442d7cceb9a66cb426f09f310b57495304a025313b14c0144d833cea13c']), account: Object.freeze([WORKBENCH_ACCOUNT_MARK]) }),
});
export const WEB_SUPPORTED_UI_VERSIONS = Object.freeze(Object.keys(WEB_SOURCE_PROFILES));
/** Versions whose native sidebar script is not pinned yet; a release must have none (scripts/check-release.mjs). */
export const unpinnedWebSidebarVersions = (profiles = WEB_SOURCE_PROFILES) => Object.keys(profiles).filter(version => !Array.isArray(profiles[version].sidebar) || profiles[version].sidebar.length === 0);
export function supportsWebSidebarHashes(hashes, version, profiles = WEB_SOURCE_PROFILES) {
  if (typeof version !== 'string' || !Object.hasOwn(profiles, version)) return false;
  const reviewed = profiles[version];
  return (reviewed.sidebar === null || reviewed.sidebar.includes(hashes?.sidebar)) && reviewed.account.includes(hashes?.account);
}
export function mountWebSidebarDom({ document, version, sourceHashes, entries, mainIds, labels, openPlugins, canOpenPlugins, toolbox, subscribe, isCurrent = () => true, onDiagnostic = () => {} }) {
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
