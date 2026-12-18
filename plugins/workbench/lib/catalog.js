// 仓库插件清单：plugins/ 下每个声明了 dsh.component（组件，只经 Workbench 组合包加载）或 dsh.bundle（Workbench 自身）的目录 + catalog.json。
// 组件不声明 dsh.bundle：DSH 插件页把声明了 dsh.bundle 的 profile 依赖都列为独立插件包，组件会在两处重复出现。
export const manifestOf = (pkg) => (pkg && pkg.dsh ? pkg.dsh.component || pkg.dsh.bundle || null : null)
import fs from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PLUGIN_DIR = dirname(dirname(fileURLToPath(import.meta.url)))
export const PLUGINS_ROOT = dirname(PLUGIN_DIR)
export const CATALOG_FILE = join(PLUGIN_DIR, 'catalog.json')

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

export function loadCatalog(file = CATALOG_FILE) {
  const json = readJson(file)
  if (!json || typeof json.plugins !== 'object') throw new Error('catalog.json 缺少 plugins：' + file)
  return json.plugins
}

/**
 * @returns {Array<{id, name, version, dir, title: {zh, en}, optional, self, inCatalog, setup: {panel?: string, hint?: string}, pkg}>}
 * 按 catalog.json 中的顺序排列，未写入清单的插件排在最后（视为可选）。
 */
export function discoverPlugins({ root = PLUGINS_ROOT, catalog = loadCatalog() } = {}) {
  const found = []
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = join(root, entry.name)
    const pkg = readJson(join(dir, 'package.json'))
    if (!manifestOf(pkg) || typeof pkg.name !== 'string') continue
    const meta = (lang) => readJson(join(dir, 'locale', lang + '.json'))?.meta?.title
    const item = catalog[entry.name]
    found.push({
      id: entry.name,
      name: pkg.name,
      version: typeof pkg.version === 'string' ? pkg.version : null,
      dir,
      title: { zh: meta('zh') || entry.name, en: meta('en') || meta('zh') || entry.name },
      optional: item ? item.default === false : true,
      self: Boolean(item && item.self),
      inCatalog: Boolean(item),
      setup: item && item.setup ? { ...item.setup } : {},
      legacyNames: item?.legacyNames || [],
      // Row ids this component's single patch row used before a rename; profile overrides move to the current row.
      legacyRowIds: item?.legacyRowIds || [],
      // Bundles whose rows this component's patch overrides; Workbench must come after them.
      after: Array.isArray(item?.after) ? item.after.filter((name) => typeof name === 'string' && name) : [],
      pkg,
    })
  }
  const order = Object.keys(catalog)
  const rank = (p) => (order.includes(p.id) ? order.indexOf(p.id) : order.length)
  return found.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))
}

/** 插件目录是否完整（清单、导出目标、已提交的 client.js）。 */
export function missingFiles(plugin) {
  const files = new Set([].concat(manifestOf(plugin.pkg).patch))
  for (const [key, target] of Object.entries(plugin.pkg.exports || {})) {
    if (typeof target === 'string' && !key.includes('*') && !target.includes('*')) files.add(target)
  }
  return [...files].filter((file) => !fs.existsSync(join(plugin.dir, file)))
}
