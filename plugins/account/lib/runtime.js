// Modules this component uses but does not ship. Workbench links components
// with `link:`, which installs no dependencies of their own, so they are
// resolved from the running DSH installation first and from the repository
// (tests, standalone checks) last.
import { createRequire } from 'node:module'
import path from 'node:path'

/** Files inside the DSH installation that `createRequire` can resolve from, most specific first. */
export function runtimeAnchors() {
  return [
    process.env.DSH_INSTALL_DIR && path.join(process.env.DSH_INSTALL_DIR, 'package.json'),
    process.resourcesPath && path.join(process.resourcesPath, 'app.asar', 'dsh', 'package.json'),
    process.argv?.[1],
    import.meta.url,
  ].filter(value => typeof value === 'string' && value.length > 0)
}

/** `require` a CommonJS package from the DSH runtime, falling back to normal resolution from this file. */
export function requireFromRuntime(specifier) {
  let lastError
  for (const anchor of runtimeAnchors()) {
    try { return createRequire(anchor)(specifier) } catch (error) { lastError = error }
  }
  throw lastError ?? new Error(`Cannot resolve ${specifier}`)
}
