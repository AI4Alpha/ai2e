// 执行导入计划。顺序：先写回滚包（目标上会被覆盖的文件 + 工作区存储），再写本地插件、插件数据、
// 工作区文件、附件、对话（SessionPersistence）、工作区登记，最后写 profile 并安装依赖。
// 任一步失败即停止，返回已完成的部分与回滚包位置。
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { FORMAT, FORMAT_VERSION } from './exporter.js'
import { readWorkspaceStorage } from './inventory.js'
import { joinInside } from './paths.js'
import { runPnpm } from './pnpm.js'
import { TarGzWriter } from './tar.js'

const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-')

/** 原子写：同目录临时文件 → fsync → rename。 */
export async function writeAtomic(dest, data, { mode = 0o644 } = {}) {
  await fs.promises.mkdir(path.dirname(dest), { recursive: true })
  const tmp = path.join(path.dirname(dest), '.' + path.basename(dest).slice(0, 80) + '.et-' + randomBytes(6).toString('hex') + '.tmp')
  const fh = await fs.promises.open(tmp, 'wx', mode)
  try {
    if (typeof data === 'string' || Buffer.isBuffer(data)) await fh.writeFile(data)
    else {
      for await (const chunk of fs.createReadStream(data.file)) await fh.write(chunk)
    }
    await fh.sync()
  } catch (e) {
    await fh.close().catch(() => {})
    await fs.promises.rm(tmp, { force: true })
    throw e
  }
  await fh.close()
  try {
    await fs.promises.rename(tmp, dest)
  } catch (e) {
    await fs.promises.rm(tmp, { force: true })
    throw e
  }
  await fs.promises.chmod(dest, mode).catch(() => {})
}

async function fileSha(p) {
  const h = createHash('sha256')
  for await (const c of fs.createReadStream(p)) h.update(c)
  return h.digest('hex')
}

const modeFor = (op, roots) => {
  if (op.exec) return 0o755
  if (op.category === 'data' || op.category === 'profile' || (op.category === 'rollback' && op.dest.startsWith(roots.dshHome))) return 0o600
  return 0o644
}

/**
 * 执行。plan 来自 planMigration/planRollback；stage 为暂存包。
 * 返回结果对象（不抛出业务错误；异常转为 failed）。
 */
export async function applyPlan(stage, plan, env, { progress = () => {}, signal, now = new Date() } = {}) {
  const { roots } = env
  const result = {
    ok: false, kind: stage.manifest.kind, written: 0, skipped: 0, rollback: null,
    sessions: { created: 0, failed: [] }, attachments: 0, workspaces: { registered: 0, mode: null, failed: [] },
    install: [], failed: null, restartRequired: true, warnings: [...(plan.warnings || [])],
  }
  const created = []
  const sessionsCreated = []
  const fileOps = plan.ops.filter((o) => o.type === 'file' && (o.action === 'create' || o.action === 'overwrite'))
  result.skipped = plan.ops.filter((o) => o.type === 'file').length - fileOps.length
  const registryOp = plan.ops.find((o) => o.type === 'registry')
  let rollbackWriter = null
  try {
    // 1. 回滚包
    progress({ phase: 'rollback' })
    const rollbackDir = path.join(roots.dshHome, 'environment-transfer', 'rollback')
    await fs.promises.mkdir(rollbackDir, { recursive: true, mode: 0o700 })
    const rollbackFile = path.join(rollbackDir, 'rollback-' + stamp(now) + '-' + randomBytes(3).toString('hex') + '.tar.gz')
    rollbackWriter = new TarGzWriter(rollbackFile)
    const restore = []
    const files = {}
    let n = 0
    const backup = async (dest) => {
      const member = 'rollback/' + String(++n).padStart(6, '0')
      files[member] = await rollbackWriter.addFile(member, dest)
      restore.push({ member, dest })
    }
    for (const op of fileOps) if (op.action === 'overwrite') await backup(op.dest)
    if (registryOp?.mode === 'storage') {
      const storageFile = path.join(roots.dshHome, 'storages', 'workspace.json')
      if (fs.existsSync(storageFile)) await backup(storageFile)
    }
    const rollbackManifest = {
      format: FORMAT, version: FORMAT_VERSION, kind: 'rollback', createdAt: now.toISOString(),
      source: { platform: process.platform, home: roots.home, dshHome: roots.dshHome, profileDir: roots.profileDir },
      importOf: { createdAt: stage.manifest.createdAt, source: stage.manifest.source },
      restore, created, sessionsCreated, files,
    }
    // 先写清单占位：回滚包在任何写入前完成，created/sessionsCreated 另存为旁注文件。
    await rollbackWriter.addBuffer('manifest.json', Buffer.from(JSON.stringify({ ...rollbackManifest, created: [], sessionsCreated: [] }, null, 2)))
    await rollbackWriter.finish()
    rollbackWriter = null
    result.rollback = { file: rollbackFile, files: restore.length }
    const notesFile = rollbackFile.replace(/\.tar\.gz$/, '.created.json')

    // 2. 文件
    const order = ['local-plugins', 'data', 'workspace', 'rollback', 'profile']
    const sorted = [...fileOps].sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category))
    const writeFiles = async (category) => {
      const list = sorted.filter((o) => o.category === category)
      let i = 0
      for (const op of list) {
        signal?.throwIfAborted()
        if (++i % 100 === 0) progress({ phase: 'files', category, done: i, total: list.length })
        const src = joinInside(stage.memberRoot, op.member)
        await writeAtomic(op.dest, op.content ?? { file: src }, { mode: modeFor(op, roots) })
        if (!op.content && (await fileSha(op.dest)) !== op.sha256) throw new Error('写入后校验失败：' + op.dest)
        if (op.action === 'create') created.push(op.dest)
        result.written++
      }
    }
    await writeFiles('local-plugins')
    await writeFiles('data')
    await writeFiles('workspace')
    await writeFiles('rollback')

    // 3. 附件（内容寻址，校验摘要后排他写入）
    for (const op of plan.ops.filter((o) => o.type === 'attachment')) {
      signal?.throwIfAborted()
      const src = joinInside(stage.memberRoot, op.member)
      if ((await fileSha(src)) !== op.digest) { result.warnings.push('附件摘要与文件名不符，已跳过：' + op.digest); continue }
      if (fs.existsSync(op.dest)) continue
      await writeAtomic(op.dest, { file: src }, { mode: 0o444 })
      created.push(op.dest)
      result.attachments++
    }
    for (const op of plan.ops.filter((o) => o.type === 'attachment-link')) {
      if (fs.existsSync(op.dest) || !fs.existsSync(op.target)) continue
      await fs.promises.mkdir(path.dirname(op.dest), { recursive: true })
      try { await fs.promises.link(op.target, op.dest) } catch { await fs.promises.copyFile(op.target, op.dest, fs.constants.COPYFILE_EXCL) }
      created.push(op.dest)
    }

    // 4. 对话
    const sessionOps = plan.ops.filter((o) => o.type === 'session')
    const persistence = env.persistence?.()
    const cache = env.projectionCache?.()
    const present = new Set(sessionOps.filter((o) => o.existing).map((o) => o.id))
    let si = 0
    for (const op of sessionOps) {
      if (op.existing) continue
      signal?.throwIfAborted()
      progress({ phase: 'sessions', done: si++, total: sessionOps.length })
      try {
        const text = await fs.promises.readFile(joinInside(stage.memberRoot, op.member), 'utf8')
        const lines = text.split('\n').filter(Boolean)
        const header = { ...JSON.parse(lines[0]) }
        if (String(header.id) !== op.id) throw new Error('会话头与清单不符')
        if (op.cwd) header.cwd = op.cwd
        const events = lines.slice(1).map((l) => JSON.parse(l))
        const handle = await persistence.create(header, { signal })
        try {
          if (events.length) await handle.append(events)
          await handle.flush()
        } finally {
          await handle.close()
        }
        try { cache?.coldSnapshot?.(header, 0, events) } catch {}
        sessionsCreated.push(op.id)
        present.add(op.id)
        result.sessions.created++
      } catch (error) {
        result.sessions.failed.push({ id: op.id, message: String(error?.message || error).slice(0, 300) })
      }
    }

    // 5. 工作区登记
    if (registryOp) {
      progress({ phase: 'workspaces' })
      result.workspaces.mode = registryOp.mode
      const sessionsFor = (id) => sessionOps.filter((o) => o.workspaceId === id && present.has(o.id))
      for (const w of registryOp.items) await fs.promises.mkdir(w.target, { recursive: true })
      if (registryOp.mode === 'storage') {
        await mergeWorkspaceStorage(roots.dshHome, registryOp.items, sessionsFor, now)
        result.workspaces.registered = registryOp.items.length
      } else {
        const registry = env.workspaceRegistry?.()
        for (const w of registryOp.items) {
          try {
            const ws = (await registry.resolveByPath?.(w.target)) || (await registry.create(w.target, w.title))
            for (const s of sessionsFor(w.id)) {
              await ws.attachSession(s.id)
              if (s.archived) await registry.archiveSession?.(s.id).catch(() => {})
              if (s.pinned) await registry.pinSession?.(s.id).catch(() => {})
            }
            result.workspaces.registered++
          } catch (error) {
            result.workspaces.failed.push({ id: w.id, message: String(error?.message || error).slice(0, 300) })
          }
        }
      }
    }

    // 6. profile 与依赖安装
    await writeFiles('profile')
    for (const op of plan.ops.filter((o) => o.type === 'install')) {
      signal?.throwIfAborted()
      progress({ phase: 'install', detail: op.plugin || 'profile' })
      const pnpm = env.pnpm?.()
      if (!pnpm) { result.install.push({ dir: op.dir, ok: false, reason: '找不到 pnpm', command: 'pnpm install' }); continue }
      const args = ['install', ...(op.ignoreWorkspace ? ['--ignore-workspace'] : [])]
      const r = await runPnpm(pnpm, args, op.dir, { signal })
      result.install.push({ dir: op.dir, ok: r.ok, reason: r.reason, tail: r.ok ? '' : r.tail, command: 'pnpm ' + args.join(' ') })
    }
    await fs.promises.writeFile(notesFile, JSON.stringify({ created, sessionsCreated }, null, 2), { mode: 0o600 }).catch(() => {})
    result.rollback.created = notesFile
    result.ok = result.sessions.failed.length === 0 && result.workspaces.failed.length === 0 && result.install.every((i) => i.ok)
    return result
  } catch (error) {
    if (rollbackWriter) await rollbackWriter.abort().catch(() => {})
    result.failed = { message: String(error?.message || error).slice(0, 500), code: error?.code || null }
    if (result.rollback) {
      const notesFile = result.rollback.file.replace(/\.tar\.gz$/, '.created.json')
      await fs.promises.writeFile(notesFile, JSON.stringify({ created, sessionsCreated }, null, 2), { mode: 0o600 }).catch(() => {})
      result.rollback.created = notesFile
    }
    return result
  } finally {
    result.createdFiles = created.length
  }
}

/** 按原 ID 合并写入工作区存储（storage-json 的 workspace unit），保留本机已有记录与其他字段。 */
export async function mergeWorkspaceStorage(dshHome, items, sessionsFor, now = new Date()) {
  const current = await readWorkspaceStorage(dshHome)
  const file = path.join(dshHome, 'storages', 'workspace.json')
  const raw = current ? JSON.parse(await fs.promises.readFile(file, 'utf8')) : null
  if (!raw) throw new Error('本机工作区存储不可读')
  // Version 3 compares and stores physical directories.
  const physical = await Promise.all(items.map(async (w) => ({ ...w, target: await fs.promises.realpath(w.target).catch(() => w.target) })))
  mergeWorkspaceRaw(raw, raw.unit?.version >= 3 ? physical : items, sessionsFor, now)
  const problem = workspaceStorageProblem(raw)
  if (problem) throw new Error('合并后的工作区存储不符合格式（' + problem + '），未写入')
  await writeAtomic(file, JSON.stringify(raw, null, 2), { mode: 0o600 })
}

/** 纯函数：把导入的工作区与会话归属合并进 workspace unit 原始数据（就地修改并返回）。 */
export function mergeWorkspaceRaw(raw, items, sessionsFor, now = new Date()) {
  const records = raw.tables.workspaces
  const g = raw.global || (raw.global = {})
  const ids = Array.isArray(g.workspaceIds) ? g.workspaceIds : (g.workspaceIds = [])
  const archived = new Set(g.archivedSessionIds || [])
  const pinned = new Set(g.pinnedSessionIds || [])
  const iso = now.toISOString()
  for (const w of items) {
    const sessions = sessionsFor(w.id)
    const targetId = w.registry === 'existing-path' ? w.targetId : w.id
    const rec = records[targetId]
    const sessionIds = sessions.map((s) => s.id)
    // 注册表要求一个会话只归属一个工作区：先从其他记录移除。
    for (const [id, other] of Object.entries(records)) {
      if (id !== targetId && Array.isArray(other.sessionIds)) other.sessionIds = other.sessionIds.filter((s) => !sessionIds.includes(s))
    }
    if (rec) {
      rec.sessionIds = [...new Set([...sessionIds, ...(rec.sessionIds || [])])]
      rec.updatedAt = iso
    } else {
      const title = w.title || path.basename(w.target)
      const createdAt = w.record?.createdAt || iso
      if (raw.unit.version >= 3) {
        // A workspace owns its environment, so an imported one gets a new environment with only the mapped directory.
        const environmentId = randomUUID()
        const environments = raw.tables.environments || (raw.tables.environments = {})
        environments[environmentId] = { resources: [{ kind: 'dir', path: w.target }], createdAt: iso, updatedAt: iso }
        records[targetId] = { title, defaultEnvironmentId: environmentId, sessionIds, createdAt, updatedAt: iso }
      } else {
        records[targetId] = { ...(w.record && typeof w.record === 'object' ? w.record : {}), path: w.target, title, sessionIds, createdAt, updatedAt: iso }
      }
      if (!ids.includes(targetId)) ids.push(targetId)
    }
    for (const s of sessions) {
      if (s.archived) archived.add(s.id)
      if (s.pinned) pinned.add(s.id)
    }
  }
  // 归档与置顶互斥：归档的会话不保留置顶。
  for (const id of archived) pinned.delete(id)
  g.archivedSessionIds = [...archived]
  g.pinnedSessionIds = [...pinned]
  if (typeof g.initialized !== 'boolean') g.initialized = true
  return raw
}

/**
 * 按 DSH workspace unit v2 / v3 的持久化格式检查（字段类型、会话唯一归属、归档与置顶互斥）。
 * 格式不符的文件会让宿主工作区注册表整体加载失败，所以写入前必须通过。
 */
export function workspaceStorageProblem(raw) {
  const strs = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string')
  const g = raw?.global
  if (raw?.unit?.name !== 'workspace' || ![2, 3].includes(raw.unit.version)) return 'unit'
  if (!g || typeof g.initialized !== 'boolean' || !strs(g.workspaceIds)) return 'global'
  if (g.defaultWorkspaceId !== undefined && typeof g.defaultWorkspaceId !== 'string') return 'defaultWorkspaceId'
  if ((g.archivedSessionIds !== undefined && !strs(g.archivedSessionIds)) || (g.pinnedSessionIds !== undefined && !strs(g.pinnedSessionIds))) return 'session sets'
  if ((g.pinnedSessionIds || []).some((id) => (g.archivedSessionIds || []).includes(id))) return 'pinned ∩ archived'
  const records = raw.tables?.workspaces
  if (!records || typeof records !== 'object') return 'tables'
  const environments = raw.tables.environments
  if (raw.unit.version === 3 && (!environments || typeof environments !== 'object')) return 'environments'
  const environmentOwner = new Set()
  const owner = new Map()
  for (const [id, r] of Object.entries(records)) {
    if (!r || typeof r.title !== 'string' || !strs(r.sessionIds) || typeof r.createdAt !== 'string' || typeof r.updatedAt !== 'string') return 'record ' + id
    // DSH rewrites version 2 records in a version 3 file at startup, so both forms may be present.
    if (typeof r.path !== 'string') {
      const resources = raw.unit.version === 3 ? environments[r.defaultEnvironmentId]?.resources : null
      if (!Array.isArray(resources) || !resources.length || !resources.every((x) => x?.kind === 'dir' && typeof x.path === 'string')) return 'environment of ' + id
      if (environmentOwner.has(r.defaultEnvironmentId)) return 'environment ' + r.defaultEnvironmentId + ' owned twice'
      environmentOwner.add(r.defaultEnvironmentId)
    }
    for (const s of r.sessionIds) { if (owner.has(s)) return 'session ' + s + ' owned twice'; owner.set(s, id) }
  }
  for (const id of g.workspaceIds) if (!records[id]) return 'order ' + id
  return null
}
