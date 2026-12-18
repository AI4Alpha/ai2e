import { FULL_REPO } from './full-repo.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { componentRows } from '../lib/components.js'
import { discoverPlugins } from '../lib/catalog.js'
import { componentBackend, nativeSnapshot } from '../lib/native.js'
import { WorkbenchManager } from '../lib/manager.js'
import { statusForTool } from '../index.js'
import { makeHome, readPkg, writePkg } from './helpers.mjs'
const plugins = discoverPlugins().filter((p) => p.inCatalog)
function service() {
  const rows = plugins.flatMap(componentRows)
  const live = rows.map((r, i) => ({ entryId: 'loader-' + i, patchId: r.rowId, moduleName: r.moduleName, enabled: !r.moduleName.includes('ai2e') && !r.moduleName.includes('hide-contact'), fiberPhase: 'active' }))
  const log = []
  return { live, log, async listPlugins() { return live }, async listBundles() { return [{ name: '@dsh-local/workbench', enabled: true, rows: rows.map((r, i) => ({ ...r, entryId: 'loader-' + i })) }] },
    async setPluginEnabled(id, enabled) { log.push([id, enabled]); live.find((r) => r.entryId === id).enabled = enabled; return { changed: true, application: 'applied' } },
    setBundleEnabled() { throw new Error('must not select child bundle') }, installBundle() { throw new Error('must not install child bundle') } }
}
test('public native adapter uses Loader entry IDs and config-board two-row enable/disable', FULL_REPO, async () => {
  const svc = service(), backend = componentBackend(svc), p = plugins.find((p) => p.id === 'config-board')
  await backend.setEnabled(p, false)
  assert.equal(svc.log.length, 2)
  assert.ok(svc.log.every(([id]) => id.startsWith('loader-')))
  assert.ok(svc.live.filter((r) => r.moduleName.startsWith(p.name)).every((r) => !r.enabled))
  await backend.setEnabled(p, true)
  assert.ok(svc.live.filter((r) => r.moduleName.startsWith(p.name)).every((r) => r.enabled))
  svc.live.find((r) => r.patchId === 'config-board-remote').enabled = false
  svc.log.length = 0
  await backend.reload(p)
  assert.equal(svc.log.length, 2, 'reload only touches previously active row')
  assert.equal(svc.live.find((r) => r.patchId === 'config-board-remote').enabled, false)
})
test('read-only native tool projection lists actual 20 rows and partial, failed, disabled state', FULL_REPO, async (t) => {
  const h = makeHome(); t.after(() => fs.rmSync(h.home, { recursive: true, force: true }))
  const svc = service(), p = readPkg(h.dir)
  p.dsh.profile.workbenchComposition = 1; p.dsh.profile.bundles.push('@dsh-local/workbench'); writePkg(h.dir, p)
  svc.live.find((r) => r.patchId === 'config-board-remote').enabled = false
  svc.live.find((r) => r.moduleName.includes('experiment-board')).fiberPhase = 'failed'
  const m = new WorkbenchManager({ profileDir: h.dir, dataDir: join(h.home, 'wb'), pluginManager: () => svc, patches: () => [] })
  const status = await m.nativeStatus(), tool = statusForTool(status)
  assert.equal(tool.native.rows.length, 20)
  assert.equal(tool.plugins.find((p) => p.id === 'config-board').state, 'partial')
  assert.equal(tool.plugins.find((p) => p.id === 'experiment-board').state, 'failed')
  assert.deepEqual(svc.log, [], 'status is read-only')
  assert.ok(!JSON.stringify(tool).includes('config":'))
})
test('unaddressable or duplicate identities and overridden API results fail honestly', FULL_REPO, async () => {
  const svc = service(), p = plugins.find((p) => p.id === 'config-board')
  svc.live.push({ ...svc.live.find((r) => r.patchId === 'config-board') })
  await assert.rejects(componentBackend(svc).setEnabled(p, false), /不可唯一定位/)
  svc.live.pop()
  svc.setPluginEnabled = async () => ({ application: 'overridden' })
  await assert.rejects(componentBackend(svc).setEnabled(p, false), /未生效/)
  assert.deepEqual(await nativeSnapshot(null), { available: false, rows: [] })
})
