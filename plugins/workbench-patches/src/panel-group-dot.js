import { createDomJournal, PANEL_GROUP } from './navigation.js';
// The "面板 / Panels" group of the Workbench owner sidebar (web rc.3, desktop rc.4) is a menu button: the panels inside it only
// render their icons, and so their dots, while the menu is open. A panel with something new publishes the tone of its dot through the
// 'workbenchPanelDots' service (set(panelId, tone | null)); this adapter shows the highest tone of the group's panels as one dot on the
// group's own glyph. It reads nothing from the panels' DOM and only adds one element it owns next to the glyph, removed on dispose.
// Tones and their order are the panels' own: red beats yellow beats blue beats green.
const TONE_RANK = Object.freeze({ red: 4, yellow: 3, blue: 2, green: 1 });
const TONE_COLOR = Object.freeze({ red: 'var(--dsw-alias-state-error-primary)', yellow: 'var(--dsw-alias-state-warn-primary)', blue: 'var(--dsw-alias-state-business-primary)', green: 'var(--dsw-alias-state-success-primary)' });
const GROUP_LABELS = new Set(['面板', 'Panels']);
export const worstPanelTone = tones => tones.reduce((best, tone) => (TONE_RANK[tone] > (TONE_RANK[best] ?? 0) ? tone : best), '');
export function createPanelDots() {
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
export function mountPanelGroupDot({ document, dots, groupIds = PANEL_GROUP }) {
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
