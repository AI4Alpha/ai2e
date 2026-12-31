// 本机清单：插件机状态（profile 与本地插件）、插件数据分组、工作区、对话。导出页面与导出过程共用。
import fs from 'node:fs'
import path from 'node:path'
import { isWithin, toPosixRel } from './paths.js'
import { DSH_NESTED, DSH_TOP_LEVEL, excludeReason, HOME_DATA_ROOTS } from './rules.js'
import { gitFiles, gitInfo, sumSize, walkDir } from './walk.js'

const readJson = async (file) => {
  try { return JSON.parse(await fs.promises.readFile(file, 'utf8')) } catch { return null }
}
const exists = async (p) => { try { await fs.promises.lstat(p); return true } catch { return false } }

/** profile 依赖中的本地路径（link:/file:），解析为绝对路径。 */
export function localSpecPath(spec, profileDir, home) {
  if (typeof spec !== 'string') return null
  const m = /^(link|file):(.+)$/.exec(spec)
  if (!m) return null
  const raw = m[2].replace(/^~(?=$|[\\/])/, home)
  if (/\.(tgz|tar\.gz|tar)$/i.test(raw)) return null // 压缩包文件，不是目录
  return { protocol: m[1], dir: path.resolve(profileDir, raw) }
}

/** 插件包目录内要打包的文件：Git 仓库用跟踪 + 未忽略文件，否则遍历（排除 node_modules、.git 等）。 */
export async function pluginFiles(dir, opts = {}) {
  const viaGit = await gitFiles(dir, opts)
  if (viaGit) return viaGit
  return walkDir(dir, opts)
}

/** profile 状态与本地插件分组。 */
export async function profileInventory({ profileDir, home }, { withFiles = true, signal } = {}) {
  if (!profileDir) return { available: false, reason: 'no-profile' }
  const pkg = await readJson(path.join(profileDir, 'package.json'))
  if (!pkg) return { available: false, reason: 'no-package', dir: profileDir }
  const walked = await walkDir(profileDir, { signal })
  const deps = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {}
  const bundles = Array.isArray(pkg?.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles : []
  const groups = new Map()
  const unresolved = []
  for (const [name, spec] of Object.entries(deps)) {
    const local = localSpecPath(spec, profileDir, home)
    if (!local) continue
    const ppkg = await readJson(path.join(local.dir, 'package.json'))
    if (!ppkg) { unresolved.push({ name, spec, dir: local.dir, reason: 'missing' }); continue }
    const git = await gitInfo(local.dir)
    const root = git ? git.root : path.dirname(local.dir)
    const key = root
    if (!groups.has(key)) groups.set(key, { root, name: path.basename(root) || 'local', git, plugins: [] })
    groups.get(key).plugins.push({
      name, spec, protocol: local.protocol, dir: local.dir, rel: toPosixRel(root, local.dir) || '.',
      version: typeof ppkg.version === 'string' ? ppkg.version : null,
      packageName: typeof ppkg.name === 'string' ? ppkg.name : null,
      dependencies: Object.keys(ppkg.dependencies || {}),
    })
  }
  const localGroups = []
  let i = 0
  for (const g of groups.values()) {
    g.id = 'g' + (++i)
    g.plugins.sort((a, b) => a.rel.localeCompare(b.rel))
    // 嵌套的插件目录只打包外层一次。
    g.plugins = g.plugins.map((p) => ({ ...p, nested: g.plugins.some((o) => o !== p && o.dir !== p.dir && isWithin(o.dir, p.dir)) }))
    if (withFiles) {
      let size = 0
      let files = 0
      for (const p of g.plugins) {
        if (p.nested) continue
        const f = await pluginFiles(p.dir, { signal })
        p.size = sumSize(f.files)
        p.files = f.files.length
        size += p.size
        files += p.files
      }
      g.size = size
      g.files = files
    }
    localGroups.push(g)
  }
  return {
    available: true,
    dir: profileDir,
    files: walked.files.map((f) => ({ rel: f.rel, size: f.size })),
    excluded: walked.excluded,
    size: sumSize(walked.files),
    bundles: bundles.length,
    dependencies: Object.keys(deps).length,
    localGroups,
    unresolved,
  }
}

/** 插件数据分组：~/.dsh 顶层（storages 逐项），以及主目录下的 .workbench、.mnemon。 */
export async function dataGroups({ dshHome, home }, { withFiles = true, signal } = {}) {
  const groups = []
  const excluded = []
  let top = []
  // A directory that cannot be read is listed as excluded ('unreadable') instead of looking like an empty one; a missing one is normal.
  const unreadable = (error, where) => { if (error?.code !== 'ENOENT') excluded.push({ path: where, reason: 'unreadable' }) }
  try { top = await fs.promises.readdir(dshHome, { withFileTypes: true }) } catch (error) { unreadable(error, '~/.dsh') }
  top.sort((a, b) => a.name.localeCompare(b.name))
  const nestedSkip = (prefix) => (segs) => {
    const rel = [...prefix, ...segs].join('/')
    return DSH_NESTED[rel] || null
  }
  const addGroup = async (id, label, root, absRoot, relRoot) => {
    const st = await fs.promises.lstat(absRoot).catch(() => null)
    if (!st || st.isSymbolicLink()) return
    const prefix = relRoot.split('/')
    if (st.isFile()) {
      const reason = excludeReason([prefix[prefix.length - 1]])
      if (reason) { excluded.push({ path: (root === 'dsh' ? '~/.dsh/' : '~/') + relRoot, reason }); return }
      groups.push({ id, label, root, rel: relRoot, size: st.size, files: 1 })
      return
    }
    if (!st.isDirectory()) return
    const g = { id, label, root, rel: relRoot }
    if (withFiles) {
      const w = await walkDir(absRoot, { skip: root === 'dsh' ? nestedSkip(prefix) : null, signal })
      g.size = sumSize(w.files)
      g.files = w.files.length
      for (const e of w.excluded) excluded.push({ path: (root === 'dsh' ? '~/.dsh/' : '~/') + relRoot + '/' + e.rel, reason: e.reason })
      if (g.files === 0) return
    }
    groups.push(g)
  }
  for (const ent of top) {
    const fixed = DSH_TOP_LEVEL[ent.name]
    if (fixed) {
      if (!fixed.startsWith('category:') && fixed !== 'self') excluded.push({ path: '~/.dsh/' + ent.name, reason: fixed })
      continue
    }
    if (ent.name === 'storages' && ent.isDirectory()) {
      let kids = []
      try { kids = await fs.promises.readdir(path.join(dshHome, 'storages'), { withFileTypes: true }) } catch (error) { unreadable(error, '~/.dsh/storages') }
      kids.sort((a, b) => a.name.localeCompare(b.name))
      for (const k of kids) {
        const rel = 'storages/' + k.name
        const nested = DSH_NESTED[rel]
        if (nested) {
          if (!nested.startsWith('category:')) excluded.push({ path: '~/.dsh/' + rel, reason: nested })
          continue
        }
        await addGroup('dsh/' + rel, rel, 'dsh', path.join(dshHome, 'storages', k.name), rel)
      }
      continue
    }
    const reason = excludeReason([ent.name], { dir: ent.isDirectory() })
    if (reason) { excluded.push({ path: '~/.dsh/' + ent.name, reason }); continue }
    await addGroup('dsh/' + ent.name, ent.name, 'dsh', path.join(dshHome, ent.name), ent.name)
  }
  for (const name of HOME_DATA_ROOTS) {
    const abs = path.join(home, name)
    if (await exists(abs)) await addGroup('home/' + name, '~/' + name, 'home', abs, name)
  }
  return { groups, excluded }
}

/** 工作区登记的原始存储（storage-json 的 workspace unit）。 */
export async function readWorkspaceStorage(dshHome) {
  const file = path.join(dshHome, 'storages', 'workspace.json')
  const raw = await readJson(file)
  if (!raw || raw.unit?.name !== 'workspace' || typeof raw.tables?.workspaces !== 'object') return null
  // From version 3 a record names an environment; the first directory of that environment is the workspace's directory.
  const environments = raw.tables.environments || {}
  const records = {}
  for (const [id, r] of Object.entries(raw.tables.workspaces || {})) {
    const dir = typeof r?.path === 'string' ? r.path : environments[r?.defaultEnvironmentId]?.resources?.[0]?.path
    records[id] = { ...r, path: dir }
  }
  return { file, unitVersion: raw.unit.version, global: raw.global || {}, records }
}

/** 工作区列表：优先宿主 workspaceRegistry，补充存储中的原始记录。 */
export async function workspaceList({ dshHome }, registry) {
  const storage = await readWorkspaceStorage(dshHome)
  const out = []
  if (registry && typeof registry.list === 'function') {
    for (const w of registry.list()) {
      out.push({ id: String(w.id), title: w.title, path: w.path, sessionIds: [...(w.sessionIds || [])], record: storage?.records?.[w.id] || null })
    }
  } else if (storage) {
    for (const [id, r] of Object.entries(storage.records)) out.push({ id, title: r.title, path: r.path, sessionIds: [...(r.sessionIds || [])], record: r })
  }
  const archived = registry?.archivedSessionIds ? [...registry.archivedSessionIds] : [...(storage?.global?.archivedSessionIds || [])]
  const usable = out.filter((w) => typeof w.path === 'string' && w.path)
  const pinned = registry?.pinnedSessionIds ? [...registry.pinnedSessionIds] : [...(storage?.global?.pinnedSessionIds || [])]
  return { items: usable, storage, archived, pinned }
}

/** 已存储会话的头部快照。 */
export async function sessionList(persistence) {
  if (!persistence || typeof persistence.list !== 'function') return null
  const snaps = await persistence.list()
  return snaps.map((s) => ({
    id: String(s.header?.id ?? s.id),
    cwd: typeof s.header?.cwd === 'string' ? s.header.cwd : null,
    header: s.header,
    eventCount: typeof s.eventCount === 'number' ? s.eventCount : null,
    sizeBytes: typeof s.sizeBytes === 'number' ? s.sizeBytes : null,
    formatStatus: s.formatStatus ?? null,
  }))
}

/** 会话归属：cwd 落在哪个工作区目录内（取最长匹配）。 */
export function assignSessions(sessions, workspaces) {
  const byWs = new Map(workspaces.map((w) => [w.id, []]))
  const unassigned = []
  const sorted = [...workspaces].sort((a, b) => b.path.length - a.path.length)
  for (const s of sessions) {
    const ws = s.cwd ? sorted.find((w) => isWithin(w.path, s.cwd)) : null
    if (ws) byWs.get(ws.id).push(s)
    else unassigned.push(s)
  }
  return { byWs, unassigned }
}

/** 不能整体打包的工作区目录：文件系统根、主目录或其上级、包含 DSH 数据目录。 */
export function tooBroad(dir, roots) {
  const d = path.resolve(dir)
  return d === path.parse(d).root || isWithin(d, roots.home) || isWithin(d, roots.dshHome)
}

/** 工作区文件：Git 仓库用跟踪 + 未忽略文件，否则遍历。 */
export async function workspaceFiles(dir, opts = {}) {
  if (!(await exists(dir))) return { files: [], excluded: [], truncated: false, missing: true }
  if (opts.roots && tooBroad(dir, opts.roots)) return { files: [], excluded: [], truncated: false, broad: true }
  const git = await gitInfo(dir)
  const listed = git ? await gitFiles(dir, opts) : null
  const res = listed || (await walkDir(dir, opts))
  return { ...res, git }
}

/** 页面用的完整清单。 */
export async function buildInventory(env, { signal } = {}) {
  const { roots } = env
  const [profile, data, ws, sessions] = await Promise.all([
    profileInventory(roots, { signal }),
    dataGroups(roots, { signal }),
    workspaceList(roots, env.workspaceRegistry?.()),
    sessionList(env.persistence?.()).catch((e) => ({ error: String(e?.message || e) })),
  ])
  const sessionItems = Array.isArray(sessions) ? sessions : []
  const { byWs, unassigned } = assignSessions(sessionItems, ws.items)
  const workspaces = []
  for (const w of ws.items) {
    const files = await workspaceFiles(w.path, { signal, roots })
    const list = byWs.get(w.id) || []
    workspaces.push({
      id: w.id, title: w.title, path: w.path, exists: !files.missing, broad: Boolean(files.broad), git: files.git || null,
      size: sumSize(files.files), files: files.files.length, truncated: files.truncated,
      excludedSecrets: files.excluded.filter((e) => e.reason === 'secret').map((e) => e.rel).slice(0, 50),
      sessions: list.length, sessionBytes: list.reduce((n, s) => n + (s.sizeBytes || 0), 0),
    })
  }
  return {
    source: sourceInfo(env),
    profile,
    data: data.groups,
    workspaces,
    sessions: Array.isArray(sessions)
      ? { available: true, total: sessionItems.length, unassigned: unassigned.length, unassignedBytes: unassigned.reduce((n, s) => n + (s.sizeBytes || 0), 0) }
      : { available: false, reason: sessions?.error || 'no-persistence' },
    workspaceStorage: ws.storage ? { unitVersion: ws.storage.unitVersion } : null,
    excluded: [...data.excluded, ...(profile.excluded || []).map((e) => ({ path: 'profile/' + e.rel, reason: e.reason }))],
  }
}

export function sourceInfo(env) {
  const { roots } = env
  return {
    platform: process.platform,
    hostname: env.hostname || null,
    home: roots.home,
    dshHome: roots.dshHome,
    profileDir: roots.profileDir,
    profileName: env.profileName || null,
    dshVersion: env.dshVersion || null,
  }
}
