// Patch status stays read-only; Worktree naming has a separate exact owner settings route.
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { processPatches } from './maintenance/apply.mjs';
import { installNaming, supportedNamingVersion } from './maintenance/worktree-naming.js';
import { readNamingSettings, worktreeSettingsRoute } from './maintenance/worktree-settings.js';

const SIDEBAR_SOURCES = Object.freeze({
  sidebar: '@deepseek-ai/dsh-client-ui-sidebar',
  account: '@deepseek-ai/dsh-client-ui-settings-account',
});

// web (rc.3, rc.5) and desktop (rc.4): the native sidebar plus the Workbench account component (@dsh-local/account, ours), which
// replaces the account entry. The component changes with this repository, so it is recognised by its module id and the
// adapter's exact panel-shape check (asserted by a test next to the component's source), never by its bytes. Keep the id
// equal to plugins/account/package.json (scripts/check.mjs enforces it). The native sidebar is third-party: its script
// hash is reported here and compared by the client against the reviewed pins in src/web-sidebar-dom.js.
export const WEB_COMPONENT_SOURCES = Object.freeze({
  sidebar: '@deepseek-ai/dsh-client-ui-sidebar',
  account: '@dsh-local/account',
});
export const WORKBENCH_ACCOUNT_MARK = 'workbench-component:@dsh-local/account';

// Hash the served revision, not the file on disk: the registry holds published bytes.
async function readSources(registry, supportedVersions, sources, fixed = {}) {
  try {
    const graph = registry?.graph();
    const version = graph?.release?.version;
    if (!Array.isArray(supportedVersions) || !supportedVersions.includes(version) || typeof registry.fetchBundle !== 'function') return null;
    const sourceHashes = {};
    const revisions = {};
    for (const [key, id] of Object.entries(sources)) {
      const rows = graph.entries.filter(row => row.id === id);
      if (rows.length !== 1 || typeof rows[0].rev !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(rows[0].rev)) return null;
      const { rev, url } = rows[0];
      const route = 'plugins/??' + id + '/client.js&rev=' + rev;
      if (url !== route) return null;
      // fetchBundle resolves this relative reference internally; no network or credentials.
      const response = await registry.fetchBundle(new Request('http://dsh.invalid/' + route));
      if (!response.ok) return null;
      const trailer = Buffer.from('//# sourceMappingURL=??' + id + '/client.js.map&rev=' + rev + '\n');
      const bytes = Buffer.from(await response.arrayBuffer());
      const end = bytes.length - trailer.length;
      if (end <= 0 || !bytes.subarray(end).equals(trailer)) return null;
      sourceHashes[key] = fixed[key] ?? createHash('sha256').update(bytes.subarray(0, end)).digest('hex');
      revisions[id] = rev;
    }
    return registry.graph() === graph ? { version, sourceHashes, revisions } : null;
  } catch {
    return null;
  }
}
export const readSidebarSources = registry => readSources(registry, ['0.2.1-rc.4'], SIDEBAR_SOURCES);
export const readWebSidebarSources = registry => readSources(registry, ['0.2.2-rc.5', '0.2.2-rc.3', '0.2.1-rc.4'], WEB_COMPONENT_SOURCES, { account: WORKBENCH_ACCOUNT_MARK });
export const name = 'workbench-patches';
export const inject = ['connection'];
export const Config = {
  '~standard': {
    version: 1,
    vendor: '@dsh-local/workbench-patches',
    validate(input) {
      const value = input ?? {};
      if (typeof value !== 'object' || Array.isArray(value)) return { issues: [{ message: 'config must be an object' }] };
      if (value.sidebarPreview !== undefined && typeof value.sidebarPreview !== 'boolean') return { issues: [{ message: 'sidebarPreview must be a boolean', path: ['sidebarPreview'] }] };
      if (value.worktreeNaming !== undefined && typeof value.worktreeNaming !== 'boolean') return { issues: [{ message: 'worktreeNaming must be a boolean', path: ['worktreeNaming'] }] };
      return { value };
    },
  },
};
export function readStatus(profile, inspect = processPatches) {
  const desktop = profile?.name === 'desktop' && typeof profile?.dir === 'string';
  return {
    ok: true, readOnly: true, supported: desktop,
    runtime: { title: 'workbench:DSH补丁', enabled: desktop, sidebar: null },
    patches: desktop ? inspect({ roots: [resolve(profile.dir)], mode: 'check' }).map(({ pkg, title, version, installed, state, files, reason }) => ({ pkg, title, version, installed, state, files, reason })) : [],
    command: 'node plugins/patches/apply.mjs --profile desktop',
    note: '停用组件不撤销已落盘补丁；修改请由用户在终端显式执行本地脚本。',
  };
}
// One exact route per Host process. Rows of this package and its legacy alias share
// ctx.root but receive distinct connection proxies, and a hot reload can re-import this
// module, so the registry lives on globalThis and is keyed by the shared root.
const ROUTES = Symbol.for('workbench-patches:status-route');
// Cordis 4.0.0-rc.12 replaced ctx.root with ctx[Context.root] (Symbol.for('cordis.root')); on newer hosts reading ctx.root throws.
const CORDIS_ROOT = Symbol.for('cordis.root');
export function rootKey(ctx) {
  try { const root = ctx[CORDIS_ROOT]; if (root) return root; } catch {}
  try { return ctx.root ?? ctx; } catch { return ctx; }
}
function routeStates() { return globalThis[ROUTES] ??= new WeakMap(); }
async function serve(state) {
  // Prefer the row that enables the sidebar preview; any row may hold the registration.
  const owner = state.owners.find(row => row.config.sidebarPreview === true) ?? state.owners[0];
  const status = readStatus(owner?.ctx.get?.('profileContext'));
  const registry = owner?.ctx.get?.('clientModules');
  const profileName = owner?.ctx.get?.('profileContext')?.name;
  if (status.supported && owner?.config.sidebarPreview === true) status.runtime.sidebar = await readSidebarSources(registry);
  // The Workbench-account variant has its own field and never claims desktop's `supported` (that also drives the feedback observer).
  // Desktop reaches it only when the official account module is absent, i.e. the Workbench account component replaced it.
  if (!status.runtime.sidebar && (profileName === 'web' || profileName === 'desktop') && owner?.config.sidebarPreview === true) status.runtime.webSidebar = await readWebSidebarSources(registry);
  return new Response(JSON.stringify(status), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
function claim(state) {
  if (state.holder || state.owners.length === 0) return;
  const owner = state.owners[0];
  try {
    const dispose = owner.ctx.connection.fetch.register({
      // The Host /api bridge answers 400 for a route without a body mode.
      path: '/api/workbench-patches', methods: ['GET'], requestBody: 'buffered',
      fetch: () => serve(state),
    });
    state.holder = owner;
    state.dispose = typeof dispose === 'function' ? dispose : undefined;

  } catch (error) {
    // Held by a registration this registry does not track (e.g. an older module copy).
    // Keep the component running; the next owner change retries.
    owner.ctx.logger?.warn?.('workbench-patches: status route unavailable: %s', error?.message ?? error);
  }
}
// Use a distinct lease so a legacy owner of /api/workbench-patches never
// blocks the settings route (and a settings conflict never affects status).
const SETTINGS_ROUTES = Symbol.for('workbench-patches:worktree-settings-route');
function claimSettings(state) {
  if (state.lease || !state.owners.length) return;
  const owner = state.owners[0];
  const activeOwner = () => state.owners.find(row => row.config.worktreeNaming !== false) ?? state.owners[0];
  const lease = { owner, active: false };
  try {
    lease.dispose = owner.ctx.connection.fetch.register(worktreeSettingsRoute({
      getLlm: () => activeOwner()?.getLlm(), getGlobalModel: () => activeOwner()?.getGlobalModel?.() ?? null, runtime: () => activeOwner()?.runtime(),
      available: () => lease.active,
    }));
    state.lease = lease;
    lease.active = true;
  } catch {
    owner.ctx.logger?.warn?.('workbench-patches: Worktree settings route unavailable');
  }
}
export function apply(ctx, config = {}) {
  const getVersion = () => ctx.get('clientModules')?.graph()?.release?.version;
  const getLlm = () => ctx.get('llm');
  const getGlobalModel = () => { try { return ctx.get('workbenchModelDefaults')?.read() ?? null; } catch { return null; } };
  let namingState = config?.worktreeNaming === false ? 'disabled' : 'unavailable';
  if (namingState !== 'disabled' && ctx.reflect?.accessor && ctx.on) {
    ctx.effect(() => {
      try {
        const stop = installNaming(ctx, { settings: readNamingSettings, getVersion, globalModel: getGlobalModel });
        namingState = 'ready';
        return async () => { namingState = 'unavailable'; await stop(); };
      } catch {
        ctx.logger?.warn?.('workbench-patches: Worktree naming unavailable');
      }
    }, 'workbench-patches: Forge Worktree naming');
  }
  ctx.effect(() => {
    const states = routeStates(), key = rootKey(ctx);
    let state = states.get(key);
    if (!state) states.set(key, state = { owners: [], holder: undefined, dispose: undefined });
    const owner = { ctx, config: config ?? {} };
    state.owners.push(owner);
    claim(state);
    return () => {
      state.owners = state.owners.filter(row => row !== owner);
      if (state.holder === owner) {
        const { dispose } = state;
        state.holder = undefined; state.dispose = undefined;
        dispose?.();
        claim(state);
      }
      if (state.owners.length === 0) states.delete(key);
    };
  }, 'workbench-patches: read-only status');
  if (ctx.reflect) ctx.effect(() => {
    const states = globalThis[SETTINGS_ROUTES] ??= new WeakMap();
    const key = rootKey(ctx);
    let state = states.get(key);
    if (!state) states.set(key, state = { owners: [], lease: undefined });
    const owner = { ctx, config: config ?? {}, getLlm, getGlobalModel, runtime: () => {
      if (namingState === 'disabled') return 'disabled';
      const version = getVersion();
      if (!version) return 'host-starting';
      if (!supportedNamingVersion(version)) return 'unsupported-host';
      if (namingState !== 'ready') return namingState;
      return ctx.get('forgePanel') ? 'ready' : 'forge-unavailable';
    } };
    state.owners.push(owner);
    claimSettings(state);
    return async () => {
      state.owners = state.owners.filter(row => row !== owner);
      const lease = state.lease;
      if (lease?.owner === owner) {
        // Reject stale callbacks immediately, but do not permit a new claim to
        // race the Host's asynchronous route removal.
        lease.active = false;
        try { await lease.dispose?.(); }
        finally { state.lease = undefined; claimSettings(state); }
      } else claimSettings(state);
      if (!state.lease && state.owners.length === 0) states.delete(key);
    };
  }, 'workbench-patches: Worktree settings route');
}
