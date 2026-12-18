// Workbench 插件管理：本仓库插件的状态、安装、更新、重新加载、启用/停用、卸载、第三方补丁、备份与还原。
// 包操作优先走宿主 pluginManager 服务（installBundle link:、setBundleEnabled、removeBundle）；服务不可用时直接在 profile 目录
// 运行 pnpm 并改 dsh.profile.bundles。宿主没有备份/还原接口，备份与还原由本模块完成。只对本仓库的插件操作。
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { join } from 'node:path'
import { processPatches } from './maintenance.js'
import { discoverPlugins, missingFiles } from './catalog.js'
import { componentRows } from './components.js'
import { componentBackend, nativeSnapshot } from './native.js'
import { PROFILE_FILES, pluginState, readProfile, runPnpm, stamp, writeBundles } from './profile.js'

export const KEEP_BACKUPS = 20
const PLUGIN_OPS = new Set(['install', 'update', 'reload', 'enable', 'disable', 'uninstall'])
export const OPS = new Set([...PLUGIN_OPS, 'installAll', 'updateAll', 'applyPatches', 'restore'])
const SKIP_DIRS = new Set(['node_modules', 'test', 'docs', 'dev', 'scripts', 'src', '.git'])

const ERROR_TEXT = {
  'already-installed': '宿主认为该插件已安装，拒绝重复安装',
  'not-removable': '宿主不允许移除这个插件',
  'bundle-in-use': '插件正在使用中，宿主暂不允许移除',
  'stop-profile': '要移除它得先重启 DSH（宿主没有开启热重载）',
  'management-required': '这是宿主的管理组件，不能停用',
  'incompatible-version': '插件声明的 DSH 版本与当前 DSH 不兼容',
  'not-bundle': '不是 DSH 插件包（缺少 dsh.bundle）',
  'invalid-spec': '安装路径无效',
  'ambiguous-install': '安装结果无法确认',
  'unsupported-platform': '插件不支持当前平台',
}

/** 宿主 pluginManager 的失败对象 → 一句中文。 */
export function describeHostError(error) {
  if (!error) return '宿主没有说明失败原因'
  if (typeof error === 'string') return error
  if (error.code && ERROR_TEXT[error.code]) return ERROR_TEXT[error.code] + '（' + error.code + '）'
  if (typeof error.message === 'string' && error.message) return error.message.split('\n').slice(-6).join('\n')
  if (typeof error.diagnostic === 'string') return error.diagnostic
  return error.code ? String(error.code) : JSON.stringify(error).slice(0, 300)
}

/** 插件目录的指纹：运行时会读到的文件（排除测试、文档、源码与脚本目录）的路径、大小与修改时间。 */
export function fingerprint(dir) {
  const hash = createHash('sha1')
  const walk = (d, rel) => {
    let entries
    try {
      entries = fs.readdirSync(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isDirectory()) {
        if (!(rel === '' && SKIP_DIRS.has(e.name)) && e.name !== 'node_modules') walk(join(d, e.name), rel + e.name + '/')
      } else if (e.isFile()) {
        const st = fs.statSync(join(d, e.name))
        hash.update(rel + e.name + ':' + st.size + ':' + Math.round(st.mtimeMs) + '\n')
      }
    }
  }
  walk(dir, '')
  return hash.digest('hex')
}

/** 宿主 pluginManager 后端。 */
export function managerBackend(svc) {
  const settle = (r, what) => {
    if (!r || typeof r !== 'object') throw new Error(what + '：宿主没有返回结果')
    if (r.application === 'failed') throw new Error(describeHostError(r.error))
    if (r.application === 'cancelled') throw new Error(what + '已取消')
    return r.application === 'restart-required' ? { restart: r.restartReason || 'restart-required' } : {}
  }
  return {
    kind: 'manager',
    async install(p) {
      return settle(await svc.installBundle('link:' + p.dir, { requestId: randomUUID() }), '安装')
    },
    async remove(p) {
      return settle(await svc.removeBundle(p.name), '移除')
    },
    async setEnabled(p, enabled) {
      return settle(await svc.setBundleEnabled(p.name, enabled), enabled ? '启用' : '停用')
    },
    async reload(p) {
      const off = settle(await svc.setBundleEnabled(p.name, false), '停用')
      const on = settle(await svc.setBundleEnabled(p.name, true), '启用')
      return on.restart || off.restart ? { restart: on.restart || off.restart } : {}
    },
  }
}

/** 直接运行 pnpm 的后端（宿主服务不可用时）。 */
export function pnpmBackend({ profileDir, pnpm, sleep, reloadWaitMs, env }) {
  const need = () => {
    const invocation = pnpm()
    if (!invocation) throw new Error('找不到 pnpm：宿主没有发布 pnpm，PATH 与 DSH 应用里也没有')
    return invocation
  }
  const run = async (args) => {
    const r = await runPnpm(need(), args, profileDir, { env })
    if (!r.ok) throw new Error('pnpm ' + args[0] + ' 失败（' + r.reason + '）：' + r.tail)
  }
  const setEnabled = async (p, enabled) => {
    writeBundles(profileDir, (b) => (enabled ? (b.includes(p.name) ? b : b.concat(p.name)) : b.filter((n) => n !== p.name)))
    return {}
  }
  return {
    kind: 'pnpm',
    async install(p) {
      await run(['add', 'link:' + p.dir])
      return setEnabled(p, true)
    },
    async remove(p) {
      await setEnabled(p, false)
      await run(['remove', p.name])
      return {}
    },
    setEnabled,
    async reload(p) {
      const index = readProfile(profileDir).bundles.indexOf(p.name)
      await setEnabled(p, false)
      await sleep(reloadWaitMs)
      writeBundles(profileDir, (b) => {
        if (b.includes(p.name)) return b
        const next = [...b]
        next.splice(index < 0 ? next.length : Math.min(index, next.length), 0, p.name)
        return next
      })
      return {}
    },
  }
}

export class WorkbenchManager {
  /**
   * @param {object} o
   * @param {string|null} o.profileDir profile 目录（宿主 profileContext.dir）；没有时只能显示错误
   * @param {string} [o.profileName]
   * @param {string} o.dataDir 备份与上次结果的保存目录（~/.dsh/workbench）
   * @param {() => object|undefined} [o.pluginManager] 宿主 pluginManager 服务
   * @param {() => object|null} [o.pnpm] pnpm 调用（宿主发布的或本机找到的）
   * @param {string} [o.pluginsRoot] 仓库 plugins/ 目录
   * @param {object} [o.catalog] catalog.json 的 plugins
   */
  constructor(o) {
    this.profileDir = o.profileDir || null
    this.profileName = o.profileName || null
    this.dataDir = o.dataDir
    this.lookupManager = o.pluginManager || (() => undefined)
    this.pnpm = o.pnpm || (() => null)
    this.discover = () => discoverPlugins({ ...(o.pluginsRoot ? { root: o.pluginsRoot } : {}), ...(o.catalog ? { catalog: o.catalog } : {}) })
    this.now = o.now || (() => new Date())
    this.sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.reloadWaitMs = o.reloadWaitMs ?? 3000
    this.hmr = o.hmr || (() => null)
    this.env = o.env || process.env
    this.logger = o.logger || console
    this.patches = o.patches || processPatches
    this.baseline = new Map()
    this.busy = null
    this.patchCache = null
  }

  backend() {
    const svc = this.lookupManager()
    if (this.profileDir && readProfile(this.profileDir).json.dsh.profile.workbenchComposition === 1) {
      return svc?.listPlugins && svc?.setPluginEnabled ? componentBackend(svc) : null
    }
    if (svc && typeof svc.installBundle === 'function' && typeof svc.removeBundle === 'function' && typeof svc.setBundleEnabled === 'function') return managerBackend(svc)
    if (this.pnpm()) return pnpmBackend({ profileDir: this.profileDir, pnpm: this.pnpm, sleep: this.sleep, reloadWaitMs: this.reloadWaitMs, env: this.env })
    return null
  }

  // ---------- 状态 ----------

  rows(plugins = this.discover()) {
    const profile = readProfile(this.profileDir)
    return plugins.map((p) => this.row(p, profile))
  }

  row(p, profile) {
    const s = pluginState(this.profileDir, profile, p)
    const reasons = []
    let state
    if (!s.spec && !s.inBundles) state = 'missing'
    else {
      if (s.spec && !s.specMatches) reasons.push('elsewhere')
      else if (s.spec && !s.linked) reasons.push('broken')
      else if (!s.spec) reasons.push('no-dependency')
      if (reasons.length) state = 'outdated'
      else if (!s.inBundles) state = 'disabled'
      else state = 'installed'
    }
    if (state === 'installed') {
      const fp = fingerprint(p.dir)
      const base = this.baseline.get(p.name)
      if (base === undefined) this.baseline.set(p.name, fp)
      else if (base !== fp) {
        reasons.push('changed')
        state = 'outdated'
      }
    }
    let installedVersion = null
    if (s.spec) {
      try {
        installedVersion = JSON.parse(fs.readFileSync(join(s.linkDir, 'package.json'), 'utf8')).version ?? null
      } catch {
        installedVersion = null
      }
    }
    const actions = []
    if (!p.self) {
      if (state === 'missing') actions.push('install')
      if (state === 'outdated') actions.push('update')
      if (state === 'disabled') actions.push('enable')
      if (s.inBundles && s.specMatches && s.linked) actions.push('reload', 'disable')
      if (s.specMatches || (!s.spec && s.inBundles)) actions.push('uninstall')
    }
    return {
      id: p.id, name: p.name, title: p.title, optional: p.optional, self: p.self, inCatalog: p.inCatalog, setup: p.setup,
      state, reasons, repoVersion: p.version, installedVersion,
      linkedTo: s.spec && !s.specMatches ? s.spec : null, actions,
      missingFiles: missingFiles(p),
    }
  }

  patchStatus(force = false) {
    const at = Date.now()
    if (!force && this.patchCache && at - this.patchCache.at < 30_000) return this.patchCache.items
    let items
    try {
      items = this.patches({ roots: [this.profileDir], mode: 'check' }).map((r) => ({ pkg: r.pkg, version: r.version, state: r.state, installed: r.installed ?? null }))
    } catch (error) {
      items = [{ pkg: '-', version: '-', state: 'error', error: String(error.message || error) }]
    }
    this.patchCache = { at, items }
    return items
  }

  status() {
    const base = {
      ok: true,
      profile: { name: this.profileName, dir: this.profileDir },
      busy: this.busy,
      last: this.readLast(),
      backups: this.listBackups().slice(0, 5),
    }
    if (!this.profileDir || !fs.existsSync(join(this.profileDir, 'package.json'))) {
      return { ...base, mode: 'unavailable', error: { code: 'no-profile', message: '找不到当前 profile（宿主没有提供 profileContext）' }, plugins: [], patches: [] }
    }
    const backend = this.backend()
    let plugins
    try {
      plugins = this.rows()
    } catch (error) {
      return { ...base, mode: backend ? backend.kind : 'unavailable', error: { code: 'profile', message: String(error.message || error) }, plugins: [], patches: [] }
    }
    const installable = plugins.filter((r) => !r.optional && !r.self && r.state === 'missing').map((r) => r.id)
    const updatable = plugins.filter((r) => r.state === 'outdated' && !r.self).map((r) => r.id)
    return {
      ...base,
      mode: backend ? backend.kind : 'unavailable',
      hmr: this.hmr(),
      plugins,
      patches: this.patchStatus(),
      counts: { installable: installable.length, updatable: updatable.length },
    }
  }

  async nativeStatus() {
    const status = this.status()
    try {
      const native = await nativeSnapshot(this.lookupManager())
      status.native = native
      if (!native.available) for (const p of status.plugins) if (p.state === 'installed' || p.state === 'disabled') p.state = 'unverified'
      if (native.available) for (const p of status.plugins) {
        const declared = this.discover().find((x) => x.id === p.id)
        if (!declared.inCatalog) continue
        const expected = componentRows(declared)
        const rows = expected.map((r) => native.rows.find((n) => n.rowId === r.rowId))
        p.components = rows.filter(Boolean)
        if (!expected.length) { p.state = native.selected ? 'configuration' : 'disabled'; continue }
        if (rows.some((r) => !r || r.enabled === null)) p.state = 'unavailable'
        else if (rows.some((r) => r.fiberPhase === 'failed')) p.state = 'failed'
        else if (rows.every((r) => !r.enabled)) p.state = 'disabled'
        else if (rows.some((r) => !r.enabled)) p.state = 'partial'
        else p.state = 'installed'
      }
    } catch { status.native = { available: false, rows: [], error: '宿主组件状态读取失败' } }
    return status
  }

  // ---------- 备份 ----------

  backupsDir() {
    return join(this.dataDir, 'backups')
  }

  listBackups() {
    const dir = this.backupsDir()
    if (!fs.existsSync(dir)) return []
    const out = []
    for (const id of fs.readdirSync(dir)) {
      try {
        out.push(JSON.parse(fs.readFileSync(join(dir, id, 'meta.json'), 'utf8')))
      } catch {
        // 不完整的备份不列出
      }
    }
    return out.sort((a, b) => String(b.id).localeCompare(String(a.id)))
  }

  backup(op, target) {
    const date = this.now()
    let id = stamp(date)
    for (let n = 2; fs.existsSync(join(this.backupsDir(), id)); n++) id = stamp(date) + '-' + n
    const dir = join(this.backupsDir(), id)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const files = []
    for (const name of PROFILE_FILES) {
      const src = join(this.profileDir, name)
      if (!fs.existsSync(src)) continue
      fs.copyFileSync(src, join(dir, name))
      fs.chmodSync(join(dir, name), 0o600)
      files.push(name)
    }
    const meta = { id, time: date.toISOString(), op, target: target ?? null, profile: this.profileName, profileDir: this.profileDir, files }
    fs.writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n', { mode: 0o600 })
    for (const old of this.listBackups().slice(KEEP_BACKUPS)) fs.rmSync(join(this.backupsDir(), old.id), { recursive: true, force: true })
    return meta
  }

  // ---------- 上次结果 ----------

  readLast() {
    try {
      return JSON.parse(fs.readFileSync(join(this.dataDir, 'last.json'), 'utf8'))
    } catch {
      return null
    }
  }

  writeLast(result) {
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 })
    fs.writeFileSync(join(this.dataDir, 'last.json'), JSON.stringify(result, null, 2) + '\n', { mode: 0o600 })
  }

  // ---------- 操作 ----------

  /** 后台开始一个操作，立即返回；进度看 status().busy，结果看 status().last。 */
  start(op, args = {}) {
    const check = this.validate(op, args)
    if (check) return { ok: false, error: check }
    const promise = this.run(op, args)
    promise.catch((error) => this.logger.warn?.('workbench: ' + op + ' 失败：' + String(error?.message ?? error)))
    return { ok: true, started: { op, target: args.id ?? args.backupId ?? null } }
  }

  validate(op, args) {
    if (!OPS.has(op)) return { code: 'invalid-op', message: '未知操作 ' + op }
    if (this.busy) return { code: 'busy', message: '正在执行另一个操作' }
    if (!this.profileDir) return { code: 'no-profile', message: '找不到当前 profile' }
    if (op === 'restore' && !this.listBackups().some((b) => b.id === args.backupId)) return { code: 'no-backup', message: '没有这个备份' }
    if (PLUGIN_OPS.has(op)) {
      const p = this.discover().find((x) => x.id === args.id)
      if (!p) return { code: 'unknown-plugin', message: '本仓库没有插件 ' + args.id }
      if (p.self) return { code: 'self', message: 'Workbench 不能在自己的页面里修改自己' }
    }
    if (op !== 'applyPatches' && op !== 'restore' && !this.backend()) return { code: 'no-backend', message: '宿主插件管理服务不可用，也找不到 pnpm' }
    return null
  }

  async run(op, args = {}) {
    const check = this.validate(op, args)
    if (check) throw Object.assign(new Error(check.message), { code: check.code })
    const startedAt = this.now().toISOString()
    this.busy = { op, target: args.id ?? args.backupId ?? null, startedAt, current: null }
    const result = { op, target: this.busy.target, startedAt, finishedAt: null, ok: true, items: [], backupId: null, restart: false }
    try {
      await null // 让 start() 先返回：页面看到的总是「进行中」再到结果
      if (op === 'applyPatches') {
        this.applyPatches(result)
      } else if (op === 'restore') {
        await this.restore(args.backupId, result)
      } else {
        const plugins = this.discover()
        const rows = this.rows(plugins)
        const byId = new Map(plugins.map((p) => [p.id, p]))
        let jobs
        if (op === 'installAll') jobs = rows.filter((r) => !r.optional && !r.self && r.state === 'missing').map((r) => ['install', r.id])
        else if (op === 'updateAll') jobs = rows.filter((r) => !r.self && r.state === 'outdated').map((r) => ['update', r.id])
        else jobs = [[op, args.id]]
        const pending = op === 'installAll' ? this.patchStatus(true).some((x) => x.state === 'pending') : false
        if (jobs.length) {
          result.backupId = this.backup(op, args.id ?? null).id
          const backend = this.backend()
          for (const [action, id] of jobs) {
            this.busy.current = id
            const p = byId.get(id)
            try {
              const r = await this.perform(backend, action, p, rows.find((x) => x.id === id))
              if (r.restart) result.restart = true
              result.items.push({ id, action, ok: true, message: r.message || null })
            } catch (error) {
              result.ok = false
              result.items.push({ id, action, ok: false, message: String(error?.message ?? error).slice(0, 1200) })
            }
          }
        }
        if (pending) this.applyPatches(result)
      }
    } catch (error) {
      result.ok = false
      result.items.push({ id: null, action: op, ok: false, message: String(error?.message ?? error).slice(0, 1200) })
    } finally {
      result.finishedAt = this.now().toISOString()
      this.patchCache = null
      this.busy = null
      try {
        this.writeLast(result)
      } catch (error) {
        this.logger.warn?.('workbench: 写入上次结果失败：' + error.message)
      }
    }
    return result
  }

  async perform(backend, action, p, row) {
    const s = pluginState(this.profileDir, readProfile(this.profileDir), p)
    if (readProfile(this.profileDir).json.dsh.profile.workbenchComposition === 1) {
      if (action === 'enable') return backend.setEnabled(p, true)
      if (action === 'disable' || action === 'uninstall') return backend.setEnabled(p, false)
      if (action === 'reload' || action === 'update') return backend.reload(p)
      throw new Error('请运行 bootstrap 安装完整组合包')
    }
    const relink = async () => {
      if (s.spec) await backend.remove(p)
      return backend.install(p)
    }
    let r = {}
    switch (action) {
      case 'install':
      case 'update':
        if (s.spec && !s.specMatches) r = await relink()
        else if (s.spec && !s.linked) r = await relink()
        else if (!s.spec) r = await backend.install(p)
        else if (!s.inBundles) r = await backend.setEnabled(p, true)
        else if (row && row.reasons.includes('changed')) r = await backend.reload(p)
        else return { message: '已是最新' }
        break
      case 'reload':
        if (!s.inBundles) throw new Error('插件没有启用，不能重新加载')
        r = await backend.reload(p)
        break
      case 'enable':
        r = await backend.setEnabled(p, true)
        break
      case 'disable':
        r = await backend.setEnabled(p, false)
        break
      case 'uninstall':
        if (s.spec && !s.specMatches) throw new Error('不是本仓库的链接（' + s.spec + '），未处理')
        r = s.spec ? await backend.remove(p) : await backend.setEnabled(p, false)
        break
      default:
        throw new Error('未知操作 ' + action)
    }
    this.baseline.set(p.name, fingerprint(p.dir))
    return r
  }

  applyPatches(result) {
    for (const r of this.patches({ roots: [this.profileDir], mode: 'apply' })) {
      const ok = !['failed', 'error'].includes(r.state)
      if (!ok) result.ok = false
      if (r.state === 'done') result.restart = true
      result.items.push({ id: r.pkg, action: 'patch', ok, message: r.state })
    }
  }

  async restore(backupId, result) {
    const meta = this.listBackups().find((b) => b.id === backupId)
    result.backupId = this.backup('restore', backupId).id
    const dir = join(this.backupsDir(), meta.id)
    for (const name of PROFILE_FILES) {
      const dest = join(this.profileDir, name)
      const src = join(dir, name)
      if (meta.files.includes(name)) {
        const tmp = dest + '.tmp-' + process.pid
        fs.copyFileSync(src, tmp)
        if (fs.existsSync(dest)) fs.chmodSync(tmp, fs.statSync(dest).mode & 0o777)
        fs.renameSync(tmp, dest)
      } else if (fs.existsSync(dest)) fs.rmSync(dest)
    }
    const pnpm = this.pnpm()
    if (!pnpm) throw new Error('已还原 package.json，但找不到 pnpm，未能重建链接；请重启 DSH 或在 profile 目录运行 pnpm install')
    const r = await runPnpm(pnpm, ['install'], this.profileDir, { env: this.env })
    if (!r.ok) throw new Error('已还原 package.json，pnpm install 失败（' + r.reason + '）：' + r.tail)
    this.baseline.clear()
    result.items.push({ id: backupId, action: 'restore', ok: true, message: null })
  }
}
