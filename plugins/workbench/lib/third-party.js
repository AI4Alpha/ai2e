// Fixed Web baseline only. No registry calls, profile config evaluation, or installer entry here.
import fs from 'node:fs'
import { join, relative, isAbsolute } from 'node:path'
import { createHash } from 'node:crypto'
import { maintenance, processPatches } from './maintenance.js'
import { ProfileError } from './profile.js'

export const BASELINE = JSON.parse(fs.readFileSync(new URL('../third-party-baseline.json', import.meta.url), 'utf8'))
const { PATCHES, hashes } = maintenance()
const present = path => { try { fs.lstatSync(path); return true } catch (error) { if (error.code === 'ENOENT') return false; throw error } }

export function thirdPartyPlan(profileDir, profile, { toolbox = false } = {}) {
  const packages = BASELINE.packages.filter(p => !p.optional || toolbox)
  const missing = [], reuse = []
  for (const p of packages) {
    const dir = join(profileDir, 'node_modules', p.name), manifest = join(dir, 'package.json')
    if (!present(dir)) {
      // A declared but unresolved different version is not permission to upgrade/downgrade.
      if (profile.deps[p.name] && profile.deps[p.name] !== p.source.spec) throw new ProfileError(p.name + ' 依赖声明不符合固定基线；未改动，请先人工处理。')
      missing.push(p)
      continue
    }
    let installed
    try { installed = JSON.parse(fs.readFileSync(manifest, 'utf8')) } catch { throw new ProfileError(p.name + ' 已安装包清单不可核对；未改动。') }
    if (installed.name !== p.name || installed.version !== p.version) throw new ProfileError(p.name + ' 已安装版本不符合固定基线 ' + p.version + '；不自动升级或降级。')
    // Reuse the installed version, including its existing dependency spelling and disabled selection.
    reuse.push(p)
  }
  const entries = packages.filter(p => !p.optional).map(p => {
    const entry = PATCHES.find(e => e.pkg === p.name && e.version === p.version)
    if (!entry) throw new ProfileError(p.name + ' 固定版本缺少维护补丁定义；未改动。')
    return entry
  })
  return { packages, missing, reuse, entries, args: missing.map(p => p.name + '@' + p.source.spec), bundles: missing.filter(p => !profile.deps[p.name] && !profile.bundles.includes(p.name)).map(p => p.name) }
}

export function checkThirdParty(profileDir, plan, { allowMissing = false, patches = processPatches } = {}) {
  const rows = patches({ roots: [profileDir], entries: plan.entries, mode: 'check' })
  for (const p of plan.packages) {
    if (allowMissing && plan.missing.some(x => x.name === p.name)) continue
    let installed
    try { installed = JSON.parse(fs.readFileSync(join(profileDir, 'node_modules', p.name, 'package.json'), 'utf8')) } catch { throw new ProfileError(p.name + ' 必需安装结果缺失；未就绪。') }
    if (installed.name !== p.name || installed.version !== p.version) throw new ProfileError(p.name + ' 安装结果不符合固定基线；未就绪。')
    if (p.optional) {
      const files = hashes[p.name + '@' + p.version]
      if (!files || !Object.entries(files).every(([file, h]) => {
        try { const digest = createHash('sha256').update(fs.readFileSync(join(profileDir, 'node_modules', p.name, file))).digest('hex'); return [h.sha256, h.patchedSha256, ...[h.previousPatchedSha256].flat()].includes(digest) } catch { return false }
      })) throw new ProfileError(p.name + ' 文件哈希未知；未改动。')
    }
  }
  for (const e of plan.entries) {
    if (allowMissing && plan.missing.some(p => p.name === e.pkg)) continue
    const row = rows.find(r => r.pkg === e.pkg)
    if (!row || !['applied', 'pending'].includes(row.state)) throw new ProfileError(e.pkg + ' 补丁版本或文件哈希未知；未改动，请人工核对。')
  }
  return rows
}

// Refuse external symlinks / shared hardlinks before maintenance writes. Profile-local pnpm links are allowed.
export function assertPatchScope(profileDir, entries) {
  if (!entries.length) return
  const profile = fs.realpathSync(profileDir), root = fs.realpathSync(join(profileDir, 'node_modules'))
  const inside = path => { const rel = relative(profile, fs.realpathSync(path)); return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) }
  if (!inside(root)) throw new ProfileError('node_modules 不在独占 profile 范围；未改动。')
  for (const e of entries) {
    const dir = join(profileDir, 'node_modules', e.pkg), rel = relative(root, fs.realpathSync(dir))
    if (!rel || rel.startsWith('..') || isAbsolute(rel) || !fs.statSync(dir).isDirectory()) throw new ProfileError(e.pkg + ' 补丁包目录不在独占 profile 范围；未改动。')
    const storage = join(profileDir, 'node_modules', e.pkg, '.workbench-patches-backups')
    if (present(storage) && (fs.lstatSync(storage).isSymbolicLink() || !inside(storage))) throw new ProfileError(e.pkg + ' 补丁备份不在独占 profile 范围；未改动。')
  }
  for (const e of entries) for (const file of e.files) {
    const path = join(profileDir, 'node_modules', e.pkg, file)
    const rel = relative(root, fs.realpathSync(path)), stat = fs.statSync(path)
    if (rel.startsWith('..') || isAbsolute(rel) || !stat.isFile() || stat.nlink !== 1) throw new ProfileError(e.pkg + ' 补丁目标不在独占 profile 范围；未改动。')
  }
}

// Record only files owned by the selected maintenance definitions, not private profile config.
export function patchSnapshot(profileDir, entries) {
  return entries.flatMap(e => e.files.map(file => {
    const path = join(profileDir, 'node_modules', e.pkg, file)
    return { path, bytes: fs.readFileSync(path) }
  }))
}

// 默认随装清单：任意 profile，只补缺失包；已装包（任何版本）、已有依赖声明、选择与禁用覆盖一律不动，不应用补丁。
export const DEFAULTS = [...BASELINE.packages.filter(p => p.default), ...(BASELINE.defaults || [])]

// 随宿主发布的官方包没有固定版本：取 profile 内已装 @deepseek-ai/dsh-* 包的唯一版本；不唯一或没有则不猜。
export function hostVersion(profileDir) {
  const scope = join(profileDir, 'node_modules', '@deepseek-ai'), versions = new Set()
  let names = []
  try { names = fs.readdirSync(scope) } catch { return null }
  for (const name of names) {
    if (!name.startsWith('dsh-')) continue
    try { const v = JSON.parse(fs.readFileSync(join(scope, name, 'package.json'), 'utf8')).version; if (typeof v === 'string' && /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(v)) versions.add(v) } catch {}
  }
  return versions.size === 1 ? [...versions][0] : null
}

export function defaultPlan(profileDir, profile, { exclude = [] } = {}) {
  const missing = [], reuse = [], skipped = []
  for (const p of DEFAULTS) {
    if (exclude.includes(p.name)) continue
    if (present(join(profileDir, 'node_modules', p.name))) { reuse.push(p); continue }
    // 已声明但未安装：交给包管理器按原声明还原，不改写声明，也不替用户选中。
    if (profile.deps[p.name]) { skipped.push({ name: p.name, reason: '已有依赖声明' }); continue }
    if (p.source.type !== 'host') { missing.push({ ...p, spec: p.source.spec }); continue }
    const version = hostVersion(profileDir)
    if (version) missing.push({ ...p, version, spec: version })
    else skipped.push({ name: p.name, reason: '无法确定宿主版本，请在 DSH 插件页启用' })
  }
  return { missing, reuse, skipped, args: missing.map(p => p.name + '@' + p.spec), bundles: missing.filter(p => !profile.bundles.includes(p.name)).map(p => p.name) }
}

export function checkDefaults(profileDir, plan, deps) {
  for (const p of plan.missing) {
    let installed
    try { installed = JSON.parse(fs.readFileSync(join(profileDir, 'node_modules', p.name, 'package.json'), 'utf8')) } catch { throw new ProfileError(p.name + ' 安装结果缺失；未就绪。') }
    if (installed.name !== p.name || installed.version !== p.version) throw new ProfileError(p.name + ' 安装结果不符合固定版本 ' + p.version + '；未就绪。')
    if (deps[p.name] !== p.spec) throw new ProfileError(p.name + ' 依赖未精确固定；未就绪。')
  }
}
