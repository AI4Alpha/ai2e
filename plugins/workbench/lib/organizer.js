// 预置 dsh-sidebar-organizer 的默认布局。宿主文档在 $DSH_HOME/storages/dsh-sidebar-organizer/layout.json；
// organizer 的窗口在「本窗口没被拖动过」且宿主已有这份文件时直接采用它。只在文件不存在时创建，绝不覆盖用户已有布局。
import fs from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DOC_VERSION = 1
export const DEFAULT_LAYOUT_FILE = join(dirname(dirname(fileURLToPath(import.meta.url))), 'default-layout.json')
export const layoutFileOf = (dshHome) => join(dshHome, 'storages', 'dsh-sidebar-organizer', 'layout.json')

export function loadDefaultLayout(file = DEFAULT_LAYOUT_FILE) {
  const layout = JSON.parse(fs.readFileSync(file, 'utf8')).layout
  if (!layout || typeof layout.scopes !== 'object') throw new Error('default-layout.json 缺少 layout.scopes')
  return layout
}

/** @returns {'created'|'exists'|'would-create'} */
export function seedLayout(dshHome, { dryRun = false, file = DEFAULT_LAYOUT_FILE, now = Date.now } = {}) {
  const target = layoutFileOf(dshHome)
  if (fs.existsSync(target)) return 'exists'
  if (dryRun) return 'would-create'
  fs.mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
  const doc = JSON.stringify({ version: DOC_VERSION, updatedAt: now(), layout: loadDefaultLayout(file) }, null, 2) + '\n'
  try {
    fs.writeFileSync(target, doc, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code === 'EEXIST') return 'exists'
    throw error
  }
  return 'created'
}
