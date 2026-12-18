// Public maintenance contract; no implementation path or duplicated hash baseline.
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
export function maintenance() {
  const manifest = require.resolve('../../workbench-patches/package.json')
  return createRequire(manifest)('@dsh-local/workbench-patches/maintenance')
}
export function processPatches(options) { return maintenance().processPatches(options) }
