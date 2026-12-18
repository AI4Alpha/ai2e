import { mountSidebarDom, OWNER_SIDEBAR_HASH, supportsSidebarHashes, SUPPORTED_UI_VERSION } from './sidebar-dom.js';

const MODULE_IDS = ['@deepseek-ai/dsh-client-ui-sidebar', '@deepseek-ai/dsh-client-ui-settings-account'];

export function matchesSidebarSources(sources, manifest) {
  return sources?.version === SUPPORTED_UI_VERSION && manifest?.release?.version === sources.version
    && supportsSidebarHashes(sources.sourceHashes)
    && Array.isArray(manifest.modules) && MODULE_IDS.every(id => {
      const rows = manifest.modules.filter(row => row.id === id);
      return rows.length === 1 && typeof sources.revisions?.[id] === 'string' && !!sources.revisions[id] && rows[0].rev === sources.revisions[id];
    });
}

export function activateSidebar(ctx, sources, document, onStale) {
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