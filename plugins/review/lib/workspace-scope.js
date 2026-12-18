// Host-side workspace identity of a conversation, for the per-workspace conversation tab (A4A-2195).
// Identity comes only from DSH's public `ctx.workspaceRegistry` service (@deepseek-ai/dsh-workspace):
// - the owning Workspace is the registry entry whose `sessionIds` account the session; its immutable `id` is the identity
//   (titles and paths are labels and are never used as identity);
// - the default Workspace is the registry's durable first-use identity. The registry exposes it only through
//   `initializeDefault(resolveDirectory)`, which returns the recorded Workspace without calling the resolver; it calls the
//   resolver only when automatic creation is still eligible (no Workspace and no Session at all). The resolver here always
//   rejects, and the registry rejects before creating any directory or record, so this lookup never writes.
// When the registry has no recorded default (or its registration was removed), unassigned data belongs to no Workspace tab.

export class WorkspaceScopeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'WorkspaceScopeError';
    this.code = code;
  }
}

const READ_ONLY_PROBE = () => Promise.reject(new WorkspaceScopeError('workspace/probe', 'read-only default workspace lookup'));

function idOf(workspace) {
  const id = workspace && workspace.id !== undefined && workspace.id !== null ? String(workspace.id) : '';
  return id && id.trim() === id ? id : '';
}

/** The registry's recorded first-use Workspace id, or null. Never creates a Workspace or directory. */
export async function defaultWorkspaceId(registry) {
  if (!registry || typeof registry.initializeDefault !== 'function') return null;
  try {
    return idOf(await registry.initializeDefault(READ_ONLY_PROBE)) || null;
  } catch {
    return null;
  }
}

/**
 * Resolve the Workspace scope of one session: { workspaceId, defaultWorkspaceId, isDefault, path }.
 * path is the Workspace directory as the registry records it (Host-only; never sent to the browser).
 * @throws {WorkspaceScopeError} workspace/invalid for a malformed session id, workspace/unavailable without the registry,
 *   workspace/unresolved when no Workspace accounts the session.
 */
export async function resolveWorkspaceScope(registry, sessionId) {
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 200 || sessionId.trim() !== sessionId) {
    throw new WorkspaceScopeError('workspace/invalid', 'invalid session id');
  }
  if (!registry || typeof registry.list !== 'function') throw new WorkspaceScopeError('workspace/unavailable', 'workspace registry is unavailable');
  let owner;
  try {
    owner = registry.list().find((w) => Array.isArray(w.sessionIds) && w.sessionIds.map(String).includes(sessionId));
  } catch {
    throw new WorkspaceScopeError('workspace/unavailable', 'workspace registry is unavailable');
  }
  const workspaceId = idOf(owner);
  if (!workspaceId) throw new WorkspaceScopeError('workspace/unresolved', 'this conversation belongs to no workspace');
  const fallback = await defaultWorkspaceId(registry);
  return { workspaceId, defaultWorkspaceId: fallback, isDefault: workspaceId === fallback, path: typeof owner.path === 'string' ? owner.path : null };
}
