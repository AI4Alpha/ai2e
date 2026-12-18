// 迁移服务：单任务槽、暂存包、导出文件管理，以及 HTTP 路由处理（NDJSON 进度 + 结果行）。
import fs from 'node:fs'
import { hostname } from 'node:os'
import path from 'node:path'
import { applyPlan } from './apply.js'
import { exportPackage, normalizeSelection } from './exporter.js'
import { buildInventory } from './inventory.js'
import { defaultOptions, normalizeOptions, planMigration, planRollback } from './plan.js'
import { discardStage, newId, stagePackage, StageError } from './stage.js'

export const ROUTE = '/api/environment-transfer'
const EXPORT_NAME = /^[A-Za-z0-9._-]{1,200}\.tar\.gz$/
const STAGE_TTL = 24 * 3600_000

export class BusyError extends Error {
  constructor() { super('已有迁移任务在运行'); this.code = 'busy' }
}

const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-')
const safeHost = (h) => String(h || 'dsh').replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'dsh'

export class TransferService {
  constructor(env) {
    this.env = env
    this.active = null
    this.stages = new Map()
    this.last = null
    this.disposed = false
  }

  get dirs() {
    const w = this.env.roots.workDir
    return { work: w, exports: path.join(w, 'exports'), incoming: path.join(w, 'incoming'), rollback: path.join(w, 'rollback') }
  }

  claim(kind) {
    if (this.disposed) throw Object.assign(new Error('组件已卸载'), { code: 'disposed' })
    if (this.active) throw new BusyError()
    const controller = new AbortController()
    this.active = { kind, controller, startedAt: Date.now() }
    return { signal: controller.signal, release: () => { this.active = null } }
  }

  async dispose() {
    this.disposed = true
    this.active?.controller.abort()
    for (const s of this.stages.values()) await discardStage(s.dir).catch(() => {})
    this.stages.clear()
  }

  /** 清理上次运行留下的暂存目录与未完成上传。 */
  async sweep(now = Date.now()) {
    for (const sub of ['staging', 'incoming']) {
      const dir = path.join(this.dirs.work, sub)
      const names = await fs.promises.readdir(dir).catch(() => [])
      for (const n of names) {
        const p = path.join(dir, n)
        const st = await fs.promises.lstat(p).catch(() => null)
        if (st && now - st.mtimeMs > STAGE_TTL && ![...this.stages.values()].some((s) => s.dir === p)) await fs.promises.rm(p, { recursive: true, force: true })
      }
    }
  }

  async state() {
    const exportsList = await this.listFiles(this.dirs.exports)
    const rollbacks = await this.listFiles(this.dirs.rollback)
    return {
      ok: true,
      busy: this.active ? { kind: this.active.kind, startedAt: this.active.startedAt } : null,
      roots: { dshHome: this.env.roots.dshHome, profileDir: this.env.roots.profileDir, workDir: this.dirs.work },
      exports: exportsList, rollbacks,
      stages: [...this.stages.values()].map((s) => ({ id: s.id, kind: s.manifest.kind, createdAt: s.manifest.createdAt, source: s.manifest.source })),
      last: this.last,
    }
  }

  async listFiles(dir) {
    const names = await fs.promises.readdir(dir).catch(() => [])
    const out = []
    for (const name of names) {
      if (!EXPORT_NAME.test(name)) continue
      const st = await fs.promises.stat(path.join(dir, name)).catch(() => null)
      if (st?.isFile()) out.push({ name, file: path.join(dir, name), size: st.size, mtime: st.mtime.toISOString() })
    }
    return out.sort((a, b) => (a.mtime < b.mtime ? 1 : -1)).slice(0, 20)
  }

  async inventory() {
    const claim = this.claim('inventory')
    try {
      return { ok: true, inventory: await buildInventory(this.env, { signal: claim.signal }) }
    } finally {
      claim.release()
    }
  }

  async runExport(selection, progress) {
    const claim = this.claim('export')
    try {
      await fs.promises.mkdir(this.dirs.exports, { recursive: true, mode: 0o700 })
      const name = 'dsh-environment-' + safeHost(this.env.hostname || hostname()) + '-' + stamp() + '.tar.gz'
      const file = path.join(this.dirs.exports, name)
      const r = await exportPackage(this.env, normalizeSelection(selection), { file, progress, signal: claim.signal })
      const counts = {
        profileFiles: r.manifest.profile?.files.length || 0,
        localPlugins: (r.manifest.localPlugins?.groups || []).reduce((n, g) => n + g.plugins.length, 0),
        dataGroups: r.manifest.data?.groups.length || 0,
        workspaces: r.manifest.workspaces?.items.length || 0,
        sessions: r.manifest.sessions?.items.length || 0,
        attachments: r.manifest.attachments?.items.length || 0,
        excluded: r.manifest.excluded.length,
      }
      this.last = { kind: 'export', at: new Date().toISOString(), name, size: r.size }
      return { name, file, size: r.size, counts, excluded: r.manifest.excluded.slice(0, 200) }
    } finally {
      claim.release()
    }
  }

  exportFile(name) {
    if (typeof name !== 'string' || !EXPORT_NAME.test(name)) return null
    for (const dir of [this.dirs.exports, this.dirs.rollback]) {
      const p = path.join(dir, name)
      if (fs.existsSync(p)) return p
    }
    return null
  }

  /** 解包并生成默认预览。remove=true 时校验后删除来源文件（上传的临时文件）。 */
  async stage(file, { progress, remove = false, claim: outer = null } = {}) {
    const claim = outer || this.claim('stage')
    try {
      const staged = await stagePackage(file, { workDir: this.dirs.work, signal: claim.signal, progress })
      const record = { ...staged, file: remove ? null : file }
      this.stages.set(staged.id, record)
      for (const [id, s] of this.stages) if (id !== staged.id) { this.stages.delete(id); await discardStage(s.dir).catch(() => {}) }
      return await this.previewOf(record, null)
    } finally {
      if (remove) await fs.promises.rm(file, { force: true }).catch(() => {})
      if (!outer) claim.release()
    }
  }

  async previewOf(record, optionsInput) {
    const { manifest } = record
    if (manifest.kind === 'rollback') {
      const plan = await planRollback(record, this.env)
      record.plan = plan
      return { stageId: record.id, kind: 'rollback', options: null, summary: plan.summary }
    }
    const defaults = record.defaults || (record.defaults = await defaultOptions(manifest, this.env.roots))
    const options = normalizeOptions(optionsInput, defaults)
    const plan = await planMigration(record, this.env, options)
    record.plan = plan
    return { stageId: record.id, kind: 'migration', options, defaults, summary: plan.summary, manifest: manifestView(manifest) }
  }

  async preview(stageId, options) {
    const record = this.stages.get(stageId)
    if (!record) throw new StageError('迁移包已失效，请重新选择', 'stage-missing')
    const claim = this.claim('preview')
    try {
      return await this.previewOf(record, options)
    } finally {
      claim.release()
    }
  }

  async apply(stageId, options, progress) {
    const record = this.stages.get(stageId)
    if (!record) throw new StageError('迁移包已失效，请重新选择', 'stage-missing')
    const claim = this.claim('apply')
    try {
      // 用最新本机状态重新计算，再执行；有阻断项时不写任何内容。
      const preview = await this.previewOf(record, options)
      if (preview.summary.blockers.length) return { ok: false, blocked: true, summary: preview.summary }
      const result = await applyPlan(record, record.plan, this.env, { progress, signal: claim.signal })
      this.last = { kind: record.manifest.kind === 'rollback' ? 'rollback' : 'import', at: new Date().toISOString(), ok: result.ok, rollback: result.rollback?.file || null }
      if (!result.failed) {
        this.stages.delete(stageId)
        await discardStage(record.dir).catch(() => {})
      }
      return { ok: result.ok, result }
    } finally {
      claim.release()
    }
  }

  async discard(stageId) {
    const record = this.stages.get(stageId)
    if (!record) return { ok: true }
    this.stages.delete(stageId)
    await discardStage(record.dir)
    return { ok: true }
  }

  async incomingFile() {
    await fs.promises.mkdir(this.dirs.incoming, { recursive: true, mode: 0o700 })
    return path.join(this.dirs.incoming, newId() + '.tar.gz')
  }
}

/** 页面展示用的包内容摘要（不含文件列表）。 */
export function manifestView(m) {
  return {
    createdAt: m.createdAt, source: m.source,
    profile: m.profile ? { files: m.profile.files.length } : null,
    localPlugins: m.localPlugins ? m.localPlugins.groups.map((g) => ({ id: g.id, name: g.name, root: g.root, git: g.git || null, plugins: g.plugins.map((p) => ({ name: p.name, rel: p.rel, version: p.version, files: (p.files || []).length })) })) : null,
    data: m.data ? m.data.groups.map((g) => ({ id: g.id, label: g.label, files: g.files.length })) : null,
    workspaces: m.workspaces ? m.workspaces.items.map((w) => ({ id: w.id, title: w.title, path: w.path, files: w.files ? w.files.list.length : 0, git: w.git || null })) : null,
    sessions: m.sessions ? { count: m.sessions.items.length, formatVersions: m.sessions.formatVersions || [] } : null,
    attachments: m.attachments ? m.attachments.items.length : 0,
    excluded: (m.excluded || []).length,
  }
}
