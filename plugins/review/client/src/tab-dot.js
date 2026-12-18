// Status dot on a conversation view tab (Linear A4A-2187). Identical code to plugins/experiment-board/lib/tab-dot.js
// (packages stay independent; test/tab-dot.test.js asserts the two bodies match). CommonJS for client/build.mjs.
// A tone is 'red' | 'yellow' | 'green' | 'blue', or '' for no dot.

const TAB_DOT_ATTR = 'data-workbench-tab-dot';
const TAB_DOT_STYLE_ATTR = 'data-workbench-tab-dot-style';
const TAB_DOT_CSS = '[data-workbench-tab-dot]{display:inline-block;width:7px;height:7px;margin-left:3px;border-radius:50%;vertical-align:top;margin-top:4.5px;margin-top:calc((1lh - 7px) / 2);background:var(--dsw-alias-state-business-primary,#247bbf)}'
  + '[data-workbench-tab-dot][data-tone="red"]{background:var(--dsw-alias-state-error-primary)}'
  + '[data-workbench-tab-dot][data-tone="yellow"]{background:var(--dsw-alias-state-warn-primary)}'
  + '[data-workbench-tab-dot][data-tone="green"]{background:var(--dsw-alias-state-success-primary)}'
  + '[data-workbench-tab-dot][data-tone="blue"]{background:var(--dsw-alias-state-business-primary)}';

/** The innermost element that holds the tab's label text (the tab itself when it has no element children). */
function labelHost(tab) {
  let node = tab;
  for (;;) {
    const child = Array.from(node.children).find((c) => !c.hasAttribute(TAB_DOT_ATTR) && (c.textContent || '').trim() !== '');
    if (!child) return node;
    node = child;
  }
}

/**
 * Show, change or remove the dot on the conversation tab whose text is exactly `label`. Idempotent: nothing is written
 * when the tab already carries the right dot, so a MutationObserver can call it freely. Returns whether the tab exists.
 */
function renderTabDot(doc, label, tone, description) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return false;
  if (tone && !doc.querySelector('style[' + TAB_DOT_STYLE_ATTR + ']')) {
    const style = doc.createElement('style');
    style.setAttribute(TAB_DOT_STYLE_ATTR, '');
    style.textContent = TAB_DOT_CSS;
    (doc.head || doc.documentElement).appendChild(style);
  }
  let found = false;
  for (const tab of doc.querySelectorAll('[data-conversation-tabs] [role="tab"]')) {
    // The dot has no text of its own, so the tab text is exactly the view label.
    if ((tab.textContent || '').trim() !== label) continue;
    found = true;
    const dot = tab.querySelector('[' + TAB_DOT_ATTR + ']');
    if (!tone) {
      if (dot) dot.remove();
      continue;
    }
    const next = dot || doc.createElement('span');
    if (next.getAttribute('data-tone') !== tone) next.setAttribute('data-tone', tone);
    if (next.getAttribute('aria-label') !== description) next.setAttribute('aria-label', description);
    if (!dot) {
      next.setAttribute(TAB_DOT_ATTR, '');
      next.setAttribute('role', 'img');
    }
    // Right after the label text, inside the element that holds it, so it follows the text however the tab lays out its children.
    const host = labelHost(tab);
    if (next.parentElement !== host) host.appendChild(next);
  }
  return found;
}

/** Last time the user looked at a panel's view for one workspace, in epoch milliseconds, or null. */
function readSeen(storage, key) {
  try {
    const value = Number(storage && storage.getItem(key));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch (_error) {
    return null;
  }
}

function writeSeen(storage, key, ms) {
  try {
    if (storage) storage.setItem(key, String(ms));
  } catch (_error) {
    // storage may be unavailable or full; the dot then simply reappears on the next load
  }
}

/**
 * Keeps the dot of one panel's tab up to date for the current conversation.
 * `label` is the tab text or a function returning it (the language can change). poll(sessionId) resolves { workspaceId, tone(seenMs) } (tone may be async; '' when nothing to show) or null when the conversation
 * has no workspace. Looking at the view (setViewing(true)) counts everything so far as seen; a first sight of a
 * workspace also starts from "seen", so history alone never lights a dot.
 */
function createTabDotController({ doc, storage, panel, label, describe, poll, now = Date.now }) {
  let session = null;
  let viewing = false;
  let workspace = null;
  let lastResult = null;
  let lastSeen = 0;
  let tone = '';
  let generation = 0;
  let disposed = false;
  let queued = false;
  let observer = null;
  const keyOf = (id) => 'workbench.tabDot.' + panel + ':' + id;
  const labelOf = () => (typeof label === 'function' ? label() : label);
  const apply = () => renderTabDot(doc, labelOf(), tone, tone ? describe(tone) : '');
  const reapply = () => {
    if (queued || disposed) return;
    if (!tone && !doc.querySelector('[' + TAB_DOT_ATTR + ']')) return;
    queued = true;
    Promise.resolve().then(() => {
      queued = false;
      if (!disposed) apply();
    });
  };
  const Observer = doc && doc.defaultView && doc.defaultView.MutationObserver;
  if (Observer && doc.body) {
    observer = new Observer(reapply);
    observer.observe(doc.body, { childList: true, subtree: true });
  }
  async function tick() {
    const id = session;
    if (!id || disposed) return;
    const g = generation;
    let result;
    try {
      result = await poll(id);
    } catch (_error) {
      return;
    }
    if (disposed || g !== generation || id !== session) return;
    if (!result || typeof result.workspaceId !== 'string' || !result.workspaceId) {
      workspace = null;
      lastResult = null;
      tone = '';
      apply();
      return;
    }
    workspace = result.workspaceId;
    let seen = readSeen(storage, keyOf(workspace));
    if (seen === null || viewing) {
      seen = now();
      writeSeen(storage, keyOf(workspace), seen);
    }
    lastResult = result;
    lastSeen = seen;
    let next;
    try {
      next = (await result.tone(seen)) || '';
    } catch (_error) {
      return;
    }
    if (disposed || g !== generation || id !== session) return;
    tone = next;
    apply();
  }
  // Re-read the tone from the last poll without asking the Host again: for a source that changes on its own (the experiment dots), so a click on an experiment clears the tab dot at once.
  async function retone() {
    if (disposed || !workspace || !lastResult) return;
    const g = generation;
    const id = session;
    let next;
    try {
      next = (await lastResult.tone(lastSeen)) || '';
    } catch (_error) {
      return;
    }
    if (disposed || g !== generation || id !== session) return;
    tone = next;
    apply();
  }
  return {
    tick,
    retone,
    setSession(id) {
      if (id === session) return;
      session = id;
      generation += 1;
      workspace = null;
      lastResult = null;
      tone = '';
      apply();
      tick();
    },
    clearSession(id) {
      if (id !== session) return;
      session = null;
      generation += 1;
      workspace = null;
      lastResult = null;
      tone = '';
      apply();
    },
    setViewing(next) {
      if (next === viewing) return;
      viewing = next;
      if (next) tick();
      else if (workspace) writeSeen(storage, keyOf(workspace), now());
    },
    dispose() {
      disposed = true;
      generation += 1;
      if (observer) observer.disconnect();
      tone = '';
      renderTabDot(doc, labelOf(), '', '');
    },
  };
}

module.exports = { TAB_DOT_ATTR, TAB_DOT_STYLE_ATTR, TAB_DOT_CSS, renderTabDot, readSeen, writeSeen, createTabDotController };
