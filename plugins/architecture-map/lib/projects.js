// Which directories may be scanned: DSH workspaces (the left-sidebar project list), the requesting session's
// working directory, and projects already remembered for scheduling. The browser names a project only by key;
// the Host maps the key back to a path, so a client can never ask for an arbitrary directory to be read.
import { realpath, stat } from 'node:fs/promises';
import { projectKey } from './store.js';

const title = (path) => path.replace(/\/+$/, '').slice(path.replace(/\/+$/, '').lastIndexOf('/') + 1) || path;

async function canonical(path) {
  if (typeof path !== 'string' || !path.startsWith('/')) return null;
  try {
    const real = await realpath(path);
    return (await stat(real)).isDirectory() ? real : null;
  } catch {
    return null;
  }
}

/** Resolve a session's working directory through the Host services (live session first, then the session query). */
export async function sessionDirectory(services, sessionId) {
  if (typeof sessionId !== 'string' || !sessionId) return null;
  const { sessions, workingDirectory, sessionQuery, workspaceRegistry } = services;
  try {
    const session = sessions && typeof sessions.get === 'function' ? sessions.get(sessionId) : null;
    if (session && workingDirectory && typeof workingDirectory.get === 'function') return workingDirectory.get(session) || null;
    if (session && session.header && session.header.cwd) return session.header.cwd;
  } catch {
    // fall through to the query service
  }
  if (sessionQuery && typeof sessionQuery.observeSession === 'function') {
    let observation;
    try {
      observation = await sessionQuery.observeSession(sessionId);
      const values = observation && observation.projections && observation.projections.values;
      const cwd = (values && values.workingDirectory) || (observation && observation.header && observation.header.cwd);
      if (cwd) return cwd;
    } catch {
      // unknown session
    } finally {
      try {
        if (observation && typeof observation[Symbol.dispose] === 'function') observation[Symbol.dispose]();
      } catch {
        // ignore
      }
    }
  }
  try {
    if (workspaceRegistry && typeof workspaceRegistry.list === 'function') {
      const owner = workspaceRegistry.list().find((w) => (w.sessionIds || []).includes(sessionId));
      if (owner) return owner.path;
    }
  } catch {
    // registry unavailable
  }
  return null;
}

/**
 * List the projects this request may see, current session's directory first.
 * @returns {Promise<{ projects: { key: string, path: string, title: string, source: string[] }[], currentKey: string|null }>}
 */
export async function listProjects(services, settings, sessionId) {
  const byPath = new Map();
  const add = (path, name, source) => {
    if (!path) return;
    const existing = byPath.get(path);
    if (existing) {
      if (!existing.source.includes(source)) existing.source.push(source);
      if (source === 'workspace' && name) existing.title = name;
      return;
    }
    byPath.set(path, { key: projectKey(path), path, title: name || title(path), source: [source] });
  };
  let currentPath = null;
  const cwd = await canonical(await sessionDirectory(services, sessionId));
  if (cwd) {
    currentPath = cwd;
    add(cwd, '', 'session');
  }
  try {
    const registry = services.workspaceRegistry;
    if (registry && typeof registry.list === 'function') {
      for (const w of registry.list()) {
        const path = await canonical(w.path);
        if (path) add(path, w.title, 'workspace');
      }
    }
  } catch {
    // registry unavailable: session directory and remembered projects still work
  }
  for (const p of Object.values((settings && settings.projects) || {})) {
    const path = await canonical(p.path);
    if (path) add(path, p.title, 'remembered');
  }
  const projects = [...byPath.values()];
  return { projects, currentKey: currentPath ? projectKey(currentPath) : null };
}
