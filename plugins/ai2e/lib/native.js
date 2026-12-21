// Public DSH pluginManager adapter: row identities come only from listPlugins.
import { componentRows, SELF } from './components.js'
export async function nativeSnapshot(svc) {
  if (!svc?.listBundles || !svc?.listPlugins) return { available: false, rows: [] }
  const [bundles, plugins] = await Promise.all([svc.listBundles(), svc.listPlugins()])
  const bundle = bundles.find((b) => b.name === SELF)
  return {
    available: true, selected: bundle?.enabled ?? false, overrides: bundle?.overrides ?? [],
    rows: (bundle?.rows || []).map((r) => {
      const live = plugins.find((p) => p.entryId === r.entryId)
      return { rowId: r.rowId, moduleName: r.moduleName, entryId: r.entryId ?? null,
        enabled: live?.enabled ?? null, disabled: live ? !live.enabled : null,
        fiberPhase: live?.fiberPhase ?? null, manageable: Boolean(live && !live.readOnlyReason) }
    }),
  }
}
export function componentBackend(svc) {
  const rowsFor = async (p) => {
    const all = await svc.listPlugins()
    return componentRows(p).map((r) => {
      const matches = all.filter((x) => x.patchId === r.rowId && x.moduleName === r.moduleName)
      if (matches.length !== 1 || matches[0].readOnlyReason) throw new Error('组件不可唯一定位或只读：' + r.rowId)
      return matches[0]
    })
  }
  const set = async (rows, enabled) => {
    let restart
    for (const row of rows) {
      const r = await svc.setPluginEnabled(row.entryId, enabled)
      if (r.application === 'failed' || r.application === 'cancelled' || r.application === 'overridden') throw new Error('组件开关未生效：' + row.moduleName)
      if (r.application === 'restart-required') restart = r.restartReason || 'no-hmr'
    }
    return restart ? { restart } : {}
  }
  return {
    kind: 'manager',
    setEnabled: async (p, enabled) => set(await rowsFor(p), enabled),
    async reload(p) {
      const active = (await rowsFor(p)).filter((r) => r.enabled)
      if (!active.length) throw new Error('组件没有启用，不能重新加载')
      const off = await set(active, false)
      try { const on = await set(active, true); return on.restart ? on : off }
      catch (error) { throw new Error('重新启用失败，请在 DSH 插件详情恢复组件开关') }
    },
    async install() { throw new Error('请运行 bootstrap 链接完整组合包，不独立插入子包') },
    async remove(p) { return set(await rowsFor(p), false) },
  }
}
