// 导入预览：根据暂存的迁移包、本机状态与用户选项，算出每个写入操作（新增/覆盖/相同/保留）、
// 冲突与阻断项。apply.js 只执行这里给出的操作。
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { localSpecPath, readWorkspaceStorage, sessionList, tooBroad } from './inventory.js'
import { isWithin, joinInside, PathMap, platformFamily, TEXT_REWRITE } from './paths.js'
import { DSH_TOP_LEVEL, DSH_NESTED } from './rules.js'
import { mergeWorkspaceRaw, workspaceStorageProblem } from './apply.js'

const exists = async (p) => { try { await fs.promises.lstat(p); return true } catch { return false } }
const isDir = async (p) => { try { return (await fs.promises.stat(p)).isDirectory() } catch { return false } }
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

async function fileSha(p) {
  const h = createHash('sha256')
  for await (const chunk of fs.createReadStream(p)) h.update(chunk)
  return h.digest('hex')
}

/** 目标文件与将写入内容比较：missing | same | differs | not-file。 */
export async function compareTarget(dest, { size, sha256: digest }) {
  const st = await fs.promises.lstat(dest).catch(() => null)
  if (!st) return 'missing'
  if (!st.isFile()) return 'not-file'
  if (st.size !== size) return 'differs'
  return (await fileSha(dest)) === digest ? 'same' : 'differs'
}

const member = (stage, name) => joinInside(stage.memberRoot, name)

/** 默认选项：包内有的类别全部选中，路径按主目录映射。 */
export async function defaultOptions(manifest, roots) {
  const base = baseMap(manifest, roots)
  const o = {
    categories: {
      profile: Boolean(manifest.profile),
      localPlugins: Boolean(manifest.localPlugins?.groups?.length),
      data: (manifest.data?.groups || []).map((g) => g.id),
      workspaces: (manifest.workspaces?.items || []).map((w) => w.id),
      workspaceFiles: (manifest.workspaces?.items || []).filter((w) => w.files).map((w) => w.id),
      sessions: Boolean(manifest.sessions?.items?.length),
    },
    workspaceTargets: {},
    localPluginTargets: {},
    overwriteData: true,
    overwriteWorkspaceFiles: false,
    installDependencies: true,
  }
  for (const w of manifest.workspaces?.items || []) o.workspaceTargets[w.id] = base.map(w.path)
  for (const g of manifest.localPlugins?.groups || []) {
    const mapped = base.map(g.root)
    o.localPluginTargets[g.id] = (await existingCheckout(g, mapped))
      ? { mode: 'existing', dir: mapped }
      : { mode: 'unpack', dir: await freeDir(path.join(roots.dshHome, 'local-plugins', safeName(g.name)), g) }
  }
  return o
}

const safeName = (s) => String(s).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '').slice(0, 64) || 'local'

/** 默认解包目录：不存在、为空，或是此前解包的同一组插件（再次导入时复用）。 */
async function freeDir(dir, group) {
  let candidate = dir
  for (let i = 2; i < 100; i++) {
    if (!(await exists(candidate))) return candidate
    if (await existingCheckout(group, candidate)) return candidate
    const entries = await fs.promises.readdir(candidate).catch(() => null)
    if (entries && entries.length === 0) return candidate
    candidate = dir + '-' + i
  }
  return candidate
}

/** 目标机已有源码检出：每个插件目录下的 package.json 包名一致。 */
async function existingCheckout(group, dir) {
  if (!(await isDir(dir))) return false
  for (const p of group.plugins) {
    if (p.nested) continue
    try {
      const pkg = JSON.parse(await fs.promises.readFile(path.join(dir, ...(p.rel === '.' ? [] : p.rel.split('/')), 'package.json'), 'utf8'))
      if (pkg.name !== (p.packageName || p.name)) return false
    } catch {
      return false
    }
  }
  return true
}

export function baseMap(manifest, roots) {
  const s = manifest.source
  const pairs = [{ from: s.home, to: roots.home }, { from: s.dshHome, to: roots.dshHome }]
  if (s.profileDir && roots.profileDir) pairs.push({ from: s.profileDir, to: roots.profileDir })
  return new PathMap(pairs)
}

/** 规范化页面提交的导入选项（以默认值为底）。 */
export function normalizeOptions(input, defaults) {
  const i = input && typeof input === 'object' ? input : {}
  const c = i.categories && typeof i.categories === 'object' ? i.categories : {}
  const pickList = (v, all) => (Array.isArray(v) ? all.filter((x) => v.includes(x)) : all)
  const out = {
    categories: {
      profile: typeof c.profile === 'boolean' ? c.profile && defaults.categories.profile : defaults.categories.profile,
      localPlugins: typeof c.localPlugins === 'boolean' ? c.localPlugins && defaults.categories.localPlugins : defaults.categories.localPlugins,
      data: pickList(c.data, defaults.categories.data),
      workspaces: pickList(c.workspaces, defaults.categories.workspaces),
      workspaceFiles: pickList(c.workspaceFiles, defaults.categories.workspaceFiles),
      sessions: typeof c.sessions === 'boolean' ? c.sessions && defaults.categories.sessions : defaults.categories.sessions,
    },
    workspaceTargets: { ...defaults.workspaceTargets },
    localPluginTargets: { ...defaults.localPluginTargets },
    overwriteData: typeof i.overwriteData === 'boolean' ? i.overwriteData : defaults.overwriteData,
    overwriteWorkspaceFiles: typeof i.overwriteWorkspaceFiles === 'boolean' ? i.overwriteWorkspaceFiles : defaults.overwriteWorkspaceFiles,
    installDependencies: typeof i.installDependencies === 'boolean' ? i.installDependencies : defaults.installDependencies,
  }
  // 工作区文件只在工作区本身选中时导入。
  out.categories.workspaceFiles = out.categories.workspaceFiles.filter((id) => out.categories.workspaces.includes(id))
  for (const [id, dir] of Object.entries(i.workspaceTargets || {})) {
    if (Object.hasOwn(out.workspaceTargets, id) && typeof dir === 'string' && dir.trim()) out.workspaceTargets[id] = path.resolve(dir.trim())
  }
  for (const [id, t] of Object.entries(i.localPluginTargets || {})) {
    if (!Object.hasOwn(out.localPluginTargets, id) || !t || typeof t !== 'object') continue
    const mode = t.mode === 'existing' ? 'existing' : 'unpack'
    const dir = typeof t.dir === 'string' && t.dir.trim() ? path.resolve(t.dir.trim()) : out.localPluginTargets[id].dir
    out.localPluginTargets[id] = { mode, dir }
  }
  return out
}

/** 完整路径映射：主目录 + 每个工作区 + 每个本地插件分组。 */
export function fullMap(manifest, roots, options) {
  const base = baseMap(manifest, roots)
  const pairs = [...base.pairs]
  for (const w of manifest.workspaces?.items || []) pairs.push({ from: w.path, to: options.workspaceTargets[w.id] ?? base.map(w.path) })
  for (const g of manifest.localPlugins?.groups || []) {
    const t = options.localPluginTargets[g.id]
    if (t && options.categories.localPlugins) pairs.push({ from: g.root, to: t.dir })
  }
  return new PathMap(pairs)
}

const RESERVED_DSH = new Set(Object.keys(DSH_TOP_LEVEL))

/**
 * 迁移包导入计划。返回 {ops, summary, blockers, warnings}；ops 仅在服务端保存。
 */
export async function planMigration(stage, env, options) {
  const { manifest } = stage
  const { roots } = env
  const blockers = []
  const warnings = []
  const ops = []
  const map = fullMap(manifest, roots, options)
  const summary = { kind: 'migration', source: manifest.source, createdAt: manifest.createdAt, mappings: map.pairs, categories: {} }
  if (platformFamily(manifest.source.platform) !== platformFamily()) {
    blockers.push('迁移包来自 ' + manifest.source.platform + '，不支持迁移到 ' + process.platform + '（路径格式不同）')
  }
  const add = (op) => { ops.push(op); return op }

  async function fileOp(category, memberName, dest, { rewrite = false, policy = 'overwrite', transform = null } = {}) {
    const meta = manifest.files[memberName]
    let content = null
    let digest = meta.sha256
    let size = meta.size
    let rewrites = 0
    if (transform || (rewrite && TEXT_REWRITE.test(dest))) {
      const raw = await fs.promises.readFile(member(stage, memberName), 'utf8')
      let text = raw
      if (transform) text = transform(text)
      if (rewrite) { const r = map.rewriteText(text); text = r.text; rewrites = r.count }
      if (text !== raw) {
        content = Buffer.from(text, 'utf8')
        digest = sha256(content)
        size = content.length
      }
    }
    const state = await compareTarget(dest, { size, sha256: digest })
    let action
    if (state === 'missing') action = 'create'
    else if (state === 'same') action = 'same'
    else if (state === 'not-file') action = 'blocked'
    else action = policy === 'overwrite' ? 'overwrite' : policy === 'keep' ? 'keep' : 'conflict'
    return add({ type: 'file', category, member: memberName, dest, action, content, size, sha256: digest, exec: Boolean(meta.exec), rewrites })
  }

  // 本地插件
  const lp = []
  if (options.categories.localPlugins) {
    for (const g of manifest.localPlugins.groups) {
      const t = options.localPluginTargets[g.id]
      const item = { id: g.id, name: g.name, from: g.root, mode: t.mode, dir: t.dir, plugins: g.plugins.map((p) => p.name), create: 0, same: 0, conflict: 0 }
      if (!path.isAbsolute(t.dir)) blockers.push('本地插件目录必须是绝对路径：' + t.dir)
      else if (t.mode === 'existing') {
        if (!(await existingCheckout(g, t.dir))) blockers.push('「' + g.name + '」：' + t.dir + ' 下找不到对应的插件包（包名需一致）')
      } else {
        for (const p of g.plugins) {
          for (const rel of p.files || []) {
            const op = await fileOp('local-plugins', 'local-plugins/' + g.id + '/' + rel, joinInside(t.dir, rel), { policy: 'conflict' })
            if (op.action === 'create') item.create++
            else if (op.action === 'same') item.same++
            else item.conflict++
          }
        }
        if (item.conflict) blockers.push('「' + g.name + '」解包目录 ' + t.dir + ' 中有 ' + item.conflict + ' 个文件与迁移包不同；请换一个目录，或改用目标机已有源码')
      }
      lp.push(item)
    }
  }
  summary.categories.localPlugins = lp

  // 插件数据
  const data = []
  for (const g of manifest.data?.groups || []) {
    if (!options.categories.data.includes(g.id)) continue
    const top = g.rel.split('/')[0]
    if (g.root === 'dsh' && (RESERVED_DSH.has(top) || DSH_NESTED[g.rel] || Object.keys(DSH_NESTED).some((k) => g.rel.startsWith(k + '/')))) {
      blockers.push('迁移包中的数据分组指向保留位置：' + g.rel)
      continue
    }
    if (g.root === 'home' && !g.rel.startsWith('.')) {
      blockers.push('迁移包中的数据分组指向主目录的非隐藏目录：' + g.rel)
      continue
    }
    const base = g.root === 'dsh' ? roots.dshHome : roots.home
    const item = { id: g.id, label: g.label, create: 0, overwrite: 0, same: 0, keep: 0, rewrites: 0 }
    for (const rel of g.files) {
      if (!rel.startsWith(g.rel + '/') && rel !== g.rel) { blockers.push('数据文件不在所属分组内：' + rel); continue }
      if (g.root === 'dsh' && Object.keys(DSH_NESTED).some((k) => rel === k || rel.startsWith(k + '/'))) { blockers.push('数据文件指向保留位置：' + rel); continue }
      const op = await fileOp('data', 'data/' + g.root + '/' + rel, joinInside(base, rel), { rewrite: true, policy: options.overwriteData ? 'overwrite' : 'keep' })
      item[op.action === 'blocked' ? 'keep' : op.action]++
      if (op.action === 'blocked') warnings.push('目标位置不是普通文件，跳过：' + op.dest)
      item.rewrites += op.rewrites ? 1 : 0
    }
    data.push(item)
  }
  summary.categories.data = data

  // 工作区
  const wsOut = []
  const persistence = env.persistence?.()
  const registry = env.workspaceRegistry?.()
  const targetStorage = await readWorkspaceStorage(roots.dshHome)
  const live = (registry?.list ? registry.list() : Object.entries(targetStorage?.records || {}).map(([id, r]) => ({ id, path: r.path }))).filter((x) => typeof x.path === 'string')
  const registryMode = manifest.workspaces?.unitVersion != null && targetStorage?.unitVersion === manifest.workspaces.unitVersion ? 'storage' : 'api'
  const wsTargets = new Map()
  for (const w of manifest.workspaces?.items || []) {
    if (!options.categories.workspaces.includes(w.id)) continue
    const target = options.workspaceTargets[w.id]
    const item = { id: w.id, title: w.title, from: w.path, to: target, registry: 'new', files: null }
    if (!path.isAbsolute(target)) { blockers.push('工作区「' + w.title + '」目标路径必须是绝对路径'); continue }
    if (tooBroad(target, roots)) { blockers.push('工作区「' + w.title + '」目标路径范围过大：' + target); continue }
    const byId = live.find((x) => String(x.id) === w.id)
    const byPath = live.find((x) => path.resolve(x.path) === target)
    if (byId) item.registry = 'existing-id'
    else if (byPath) { item.registry = 'existing-path'; item.targetId = String(byPath.id) }
    if (byId && path.resolve(byId.path) !== target) warnings.push('工作区「' + w.title + '」在本机已登记于 ' + byId.path + '，保留本机路径登记；文件仍写入 ' + target)
    if (item.registry === 'new' && registryMode === 'api') warnings.push('工作区「' + w.title + '」将以新的 ID 登记（本机工作区存储版本不同），按工作区 ID 保存的插件数据不会自动关联')
    if (item.registry === 'existing-path') warnings.push('工作区「' + w.title + '」的目标目录已登记为本机另一个工作区，对话将归入本机工作区，按原工作区 ID 保存的插件数据不会自动关联')
    if (w.files && options.categories.workspaceFiles.includes(w.id)) {
      item.files = { create: 0, overwrite: 0, same: 0, keep: 0 }
      for (const rel of w.files.list) {
        const op = await fileOp('workspace', w.files.prefix + '/' + rel, joinInside(target, rel), { policy: options.overwriteWorkspaceFiles ? 'overwrite' : 'keep' })
        item.files[op.action === 'blocked' ? 'keep' : op.action]++
      }
    } else if (!(await isDir(target))) {
      warnings.push('工作区「' + w.title + '」目标目录不存在，导入时会创建空目录：' + target)
    }
    wsTargets.set(w.id, { item, target, record: w.record })
    wsOut.push(item)
  }
  if (wsTargets.size && registryMode === 'api' && !registry) blockers.push('本机工作区服务不可用，无法登记工作区；可取消勾选工作区后只导入其他内容')
  const registryItems = [...wsTargets.values()].map(({ item, target, record }) => ({ id: item.id, title: item.title, target, registry: item.registry, targetId: item.targetId || null, record }))
  if (wsTargets.size) add({ type: 'registry', mode: registryMode, items: registryItems })
  if (wsTargets.size && registryMode === 'storage') {
    // 试算合并结果：格式不符会让宿主工作区注册表整体加载失败，预览阶段就阻断。
    const raw = JSON.parse(await fs.promises.readFile(targetStorage.file, 'utf8'))
    const sessionsFor = (id) => (manifest.sessions?.items || []).filter((s) => s.workspaceId === id && options.categories.sessions)
    const problem = workspaceStorageProblem(mergeWorkspaceRaw(raw, registryItems, sessionsFor))
    if (problem) blockers.push('合并后的工作区登记格式不符（' + problem + '），请检查本机工作区存储')
  }
  summary.categories.workspaces = wsOut
  summary.registryMode = registryMode

  // 对话与附件
  let sessionsSummary = null
  if (options.categories.sessions) {
    if (!persistence) blockers.push('本机会话存储不可用，无法导入对话')
    const existing = new Set(((await sessionList(persistence).catch(() => null)) || []).map((s) => s.id))
    sessionsSummary = { create: 0, existing: 0, attachments: { create: 0, existing: 0 }, unassigned: 0 }
    for (const s of manifest.sessions.items) {
      const cwd = s.cwd ? map.map(s.cwd) : null
      const ws = s.workspaceId ? wsTargets.get(s.workspaceId) : null
      // 本机已有同 ID 会话：不写入，但仍参与工作区归属。
      const already = existing.has(s.id)
      add({ type: 'session', id: s.id, member: s.member, cwd, workspaceId: ws ? s.workspaceId : null, archived: Boolean(s.archived), pinned: Boolean(s.pinned), existing: already })
      if (already) { sessionsSummary.existing++; continue }
      if (!ws) sessionsSummary.unassigned++
      sessionsSummary.create++
    }
    const attRoot = path.join(roots.dshHome, 'attachments', 'v1')
    for (const rel of manifest.attachments?.items || []) {
      const dest = joinInside(attRoot, rel)
      if (await exists(dest)) { sessionsSummary.attachments.existing++; continue }
      sessionsSummary.attachments.create++
      if (rel.startsWith('files/')) {
        const [, pre, d] = rel.split('/')
        add({ type: 'attachment-link', dest, target: path.join(attRoot, 'file-objects', pre, d), digest: d })
      } else {
        add({ type: 'attachment', member: 'attachments/' + rel, dest, digest: rel.split('/')[2], size: manifest.files['attachments/' + rel].size })
      }
    }
  }
  summary.categories.sessions = sessionsSummary

  // profile（最后写，随后安装依赖）
  let profileSummary = null
  if (options.categories.profile) {
    if (!roots.profileDir) blockers.push('读取不到本机 profile 目录')
    else {
      const current = await readJsonSafe(path.join(roots.profileDir, 'package.json'))
      const srcPkg = JSON.parse(await fs.promises.readFile(member(stage, 'profile/package.json'), 'utf8').catch(() => '{}'))
      const transformPkg = profilePackageTransform(manifest, roots, map)
      const nextPkg = JSON.parse(transformPkg(JSON.stringify(srcPkg)))
      profileSummary = { dir: roots.profileDir, files: { create: 0, overwrite: 0, same: 0 }, ...diffProfile(current, nextPkg), missingLocal: [] }
      for (const [name, spec] of Object.entries(nextPkg.dependencies || {})) {
        const local = localSpecPath(spec, roots.profileDir, roots.home)
        if (!local) continue
        const willExist = (options.categories.localPlugins && (manifest.localPlugins?.groups || []).some((g) => isWithin(options.localPluginTargets[g.id]?.dir || '/nonexistent', local.dir))) || (await isDir(local.dir))
        if (!willExist) profileSummary.missingLocal.push({ name, dir: local.dir })
      }
      if (profileSummary.missingLocal.length) warnings.push(profileSummary.missingLocal.length + ' 个本地插件在本机不存在（' + profileSummary.missingLocal.map((x) => x.name).join('、') + '），安装依赖会失败；请同时导入本地插件或先准备源码')
      for (const rel of manifest.profile.files) {
        // package.json 只改写本地插件依赖；其他文本文件做路径前缀替换。
        const op = await fileOp('profile', 'profile/' + rel, joinInside(roots.profileDir, rel), rel === 'package.json' ? { transform: transformPkg } : { rewrite: true })
        profileSummary.files[op.action === 'blocked' ? 'same' : op.action]++
      }
      if (options.installDependencies) {
        const pnpm = env.pnpm?.()
        if (!pnpm) warnings.push('找不到 pnpm，导入后需要在 profile 目录手动运行 pnpm install')
        add({ type: 'install', dir: roots.profileDir, available: Boolean(pnpm) })
      }
      for (const g of manifest.localPlugins?.groups || []) {
        if (!options.categories.localPlugins || options.localPluginTargets[g.id].mode !== 'unpack') continue
        for (const p of g.plugins) if (!p.nested && p.dependencies?.length && options.installDependencies) add({ type: 'install', dir: p.rel === '.' ? options.localPluginTargets[g.id].dir : joinInside(options.localPluginTargets[g.id].dir, p.rel), available: Boolean(env.pnpm?.()), plugin: p.name, ignoreWorkspace: true })
      }
    }
  }
  summary.categories.profile = profileSummary

  const files = ops.filter((o) => o.type === 'file')
  summary.totals = {
    create: files.filter((o) => o.action === 'create').length,
    overwrite: files.filter((o) => o.action === 'overwrite').length,
    same: files.filter((o) => o.action === 'same').length,
    keep: files.filter((o) => o.action === 'keep').length,
    conflict: files.filter((o) => o.action === 'conflict').length,
  }
  summary.overwrites = files.filter((o) => o.action === 'overwrite').slice(0, 300).map((o) => o.dest)
  summary.blockers = blockers
  summary.warnings = warnings
  summary.restartRequired = true
  return { ops, summary, blockers, warnings, options }
}

function readJsonSafe(file) {
  return fs.promises.readFile(file, 'utf8').then((t) => JSON.parse(t)).catch(() => null)
}

/** profile package.json：本地插件 spec 改写为映射后的绝对路径。 */
export function profilePackageTransform(manifest, roots, map) {
  return (text) => {
    const pkg = JSON.parse(text)
    const deps = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {}
    for (const [name, spec] of Object.entries(deps)) {
      const local = localSpecPath(spec, manifest.source.profileDir || roots.profileDir, manifest.source.home)
      if (!local) continue
      deps[name] = local.protocol + ':' + map.map(local.dir)
    }
    return JSON.stringify(pkg, null, 2) + '\n'
  }
}

function diffProfile(current, next) {
  const cd = current?.dependencies || {}
  const nd = next?.dependencies || {}
  const cb = current?.dsh?.profile?.bundles || []
  const nb = next?.dsh?.profile?.bundles || []
  return {
    dependencies: {
      added: Object.keys(nd).filter((k) => !(k in cd)),
      removed: Object.keys(cd).filter((k) => !(k in nd)),
      changed: Object.keys(nd).filter((k) => k in cd && cd[k] !== nd[k]),
    },
    bundles: { added: nb.filter((b) => !cb.includes(b)), removed: cb.filter((b) => !nb.includes(b)) },
  }
}

/** 回滚包导入计划：把备份文件写回原位置；只允许主目录、DSH 数据目录与 profile 目录内的路径。 */
export async function planRollback(stage, env) {
  const { manifest } = stage
  const { roots } = env
  const blockers = []
  const ops = []
  const allowed = [roots.home, roots.dshHome, roots.profileDir].filter(Boolean)
  let create = 0
  let overwrite = 0
  let same = 0
  for (const r of manifest.restore) {
    const dest = path.resolve(r.dest)
    if (dest !== r.dest || !allowed.some((root) => isWithin(root, dest)) || tooBroad(dest, roots)) { blockers.push('回滚目标不在允许范围内：' + r.dest); continue }
    const meta = manifest.files[r.member]
    const state = await compareTarget(dest, meta)
    if (state === 'not-file') { blockers.push('回滚目标不是普通文件：' + dest); continue }
    const action = state === 'missing' ? 'create' : state === 'same' ? 'same' : 'overwrite'
    if (action === 'create') create++
    else if (action === 'same') same++
    else overwrite++
    ops.push({ type: 'file', category: 'rollback', member: r.member, dest, action, content: null, size: meta.size, sha256: meta.sha256, exec: Boolean(meta.exec) })
  }
  // 恢复了 profile 清单时需要按旧清单重新安装依赖。
  if (roots.profileDir && ops.some((o) => o.dest === path.join(roots.profileDir, 'package.json') && o.action !== 'same')) {
    ops.push({ type: 'install', dir: roots.profileDir, available: Boolean(env.pnpm?.()) })
  }
  const summary = {
    kind: 'rollback', source: manifest.source, createdAt: manifest.createdAt,
    totals: { create, overwrite, same, keep: 0, conflict: 0 },
    restore: ops.filter((o) => o.type === 'file').map((o) => o.dest).slice(0, 300),
    install: ops.some((o) => o.type === 'install'),
    blockers, warnings: [], restartRequired: true,
  }
  return { ops, summary, blockers, warnings: [], options: null }
}
