import { mountWebSidebarDom, supportsWebSidebarHashes, WEB_ACCOUNT_MODULE_ID, WEB_SUPPORTED_UI_VERSIONS } from './web-sidebar-dom.js';

const SIDEBAR_MODULE_ID = '@deepseek-ai/dsh-client-ui-sidebar';
const WEB_MODULE_IDS = [SIDEBAR_MODULE_ID, WEB_ACCOUNT_MODULE_ID];
const moduleIds = sources => WEB_MODULE_IDS.every(id => Object.hasOwn(sources?.revisions ?? {}, id)) ? WEB_MODULE_IDS : [];

// Why the adapter does not mount, or null when everything matches. The reason is only a diagnostic; the adapter never
// reads or writes the page while a reason exists.
//   module-missing   the host did not report both the sidebar and the account component
//   version          the DSH release is not one this adapter supports (or the page and the report disagree)
//   fingerprint      the sidebar script is not one of the reviewed (pinned) ones for that release
//   module-revision  a module was updated after the report was taken; a page refresh re-reads it
export function webSidebarMismatch(sources, manifest) {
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

export const matchesWebSidebarSources = (sources, manifest) => webSidebarMismatch(sources, manifest) === null;

export function activateWebSidebar(ctx, sources, document, onStale) {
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
