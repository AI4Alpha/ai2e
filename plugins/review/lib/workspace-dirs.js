// Workspace directories across DSH versions. Before 0.4 a registry Workspace has `path`; from 0.4 it owns an environment
// instead, and its directory is that environment's main directory (`registry.environments.mainDirectory(id)`).
// Each component carries its own copy of this file, because components are packaged separately.

/** The Workspace's directory, or undefined when the registry cannot tell. */
export function workspaceDirectory(registry, workspace) {
  if (typeof workspace?.path === 'string') return workspace.path
  try {
    const dir = registry.environments.mainDirectory(workspace.defaultEnvironmentId)
    return typeof dir === 'string' && dir ? dir : undefined
  } catch {
    return undefined
  }
}

/** The registry with `list()` entries that always carry `path`; every other member is the registry's own. */
export function withWorkspacePaths(registry) {
  if (!registry || typeof registry.list !== 'function') return registry
  const view = (w) => {
    if (!w || typeof w.path === 'string' || w.defaultEnvironmentId === undefined) return w
    return { id: w.id, title: w.title, sessionIds: w.sessionIds, defaultEnvironmentId: w.defaultEnvironmentId, path: workspaceDirectory(registry, w) }
  }
  return new Proxy({}, {
    has: (_target, key) => key in registry,
    get(_target, key) {
      if (key === 'list') return (...args) => registry.list(...args).map(view)
      const value = registry[key]
      return typeof value === 'function' ? value.bind(registry) : value
    },
  })
}
