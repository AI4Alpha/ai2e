// 导入第一步：把迁移包解到私有暂存目录并校验。成员路径、类型、数量、总大小受限；
// 每个成员的大小与 sha256 必须与 manifest 一致，不允许缺失或多余成员。
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { FORMAT, FORMAT_VERSION } from './exporter.js'
import { joinInside, safeMemberName } from './paths.js'
import { readTarGz, TarError } from './tar.js'

export class StageError extends Error {
  constructor(message, code = 'invalid-package') {
    super(message)
    this.code = code
  }
}

const MAX_MANIFEST = 256 << 20
export const newId = () => randomBytes(10).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '').padEnd(16, '0').slice(0, 16)

async function freeBytes(dir) {
  try {
    const s = await fs.promises.statfs(dir)
    return Number(s.bavail) * Number(s.bsize)
  } catch {
    return Infinity
  }
}

/**
 * 解包并校验。返回 {id, dir, members, manifest}。失败时删除暂存目录。
 * dir/m/<成员> 存放成员文件。
 */
export async function stagePackage(file, { workDir, signal, progress = () => {}, maxBytes } = {}) {
  const st = await fs.promises.stat(file).catch(() => null)
  if (!st?.isFile()) throw new StageError('找不到迁移包文件', 'not-found')
  await fs.promises.mkdir(path.join(workDir, 'staging'), { recursive: true, mode: 0o700 })
  const id = newId()
  const dir = path.join(workDir, 'staging', id)
  const memberRoot = path.join(dir, 'm')
  await fs.promises.mkdir(memberRoot, { recursive: true, mode: 0o700 })
  const limit = Math.min(maxBytes ?? 256 * 2 ** 30, Math.max(0, (await freeBytes(workDir)) - 512 * 2 ** 20))
  const members = new Map()
  const pending = new Set()
  let done = 0
  try {
    await readTarGz(file, async ({ name, size }) => {
      const safe = safeMemberName(name)
      if (!safe) throw new StageError('迁移包含不安全的成员路径：' + JSON.stringify(name).slice(0, 200), 'unsafe-entry')
      if (members.has(safe) || pending.has(safe)) throw new StageError('迁移包含重复成员：' + safe, 'unsafe-entry')
      pending.add(safe)
      const dest = joinInside(memberRoot, safe)
      let fh
      try {
        await fs.promises.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 })
        // 排他创建：大小写不敏感的文件系统上，仅大小写不同的成员也会在这里被拒绝。
        fh = await fs.promises.open(dest, 'wx', 0o600)
      } catch (error) {
        if (error?.code === 'EEXIST' || error?.code === 'ENOTDIR' || error?.code === 'EISDIR') throw new StageError('迁移包含冲突的成员路径：' + safe, 'unsafe-entry')
        throw error
      }
      const hash = createHash('sha256')
      let written = 0
      return {
        async write(buf) { hash.update(buf); written += buf.length; await fh.write(buf) },
        async end() {
          await fh.close()
          members.set(safe, { size: written, sha256: hash.digest('hex') })
          done++
          if (done % 200 === 0) progress({ phase: 'extract', done })
        },
        async abort() { await fh.close().catch(() => {}) },
      }
    }, { maxBytes: limit, signal })
    const mf = members.get('manifest.json')
    if (!mf) throw new StageError('迁移包缺少 manifest.json')
    if (mf.size > MAX_MANIFEST) throw new StageError('manifest.json 过大')
    let manifest
    try { manifest = JSON.parse(await fs.promises.readFile(path.join(memberRoot, 'manifest.json'), 'utf8')) } catch { throw new StageError('manifest.json 不是合法 JSON') }
    validateManifest(manifest)
    for (const [name, meta] of Object.entries(manifest.files)) {
      const got = members.get(name)
      if (!got) throw new StageError('迁移包缺少成员：' + name)
      if (got.size !== meta.size || got.sha256 !== meta.sha256) throw new StageError('成员校验失败（大小或 sha256 不符）：' + name, 'checksum')
    }
    for (const name of members.keys()) {
      if (name !== 'manifest.json' && !Object.hasOwn(manifest.files, name)) throw new StageError('迁移包含 manifest 未登记的成员：' + name, 'unsafe-entry')
    }
    return { id, dir, memberRoot, manifest, packageSize: st.size }
  } catch (error) {
    await fs.promises.rm(dir, { recursive: true, force: true })
    if (error instanceof TarError) throw new StageError(error.message, error.code)
    throw error
  }
}

const isStr = (v) => typeof v === 'string' && v.length > 0
const isAbs = (v) => isStr(v) && path.isAbsolute(v)
const arr = (v) => (Array.isArray(v) ? v : null)

/** 结构校验：只校验后续步骤会使用的字段。 */
export function validateManifest(m) {
  const fail = (msg) => { throw new StageError('manifest 无效：' + msg) }
  if (!m || typeof m !== 'object') fail('不是对象')
  if (m.format !== FORMAT) fail('不是 DSH 环境迁移包')
  if (m.version !== FORMAT_VERSION) throw new StageError('迁移包格式版本 ' + m.version + ' 不受支持（本插件支持 ' + FORMAT_VERSION + '）', 'unsupported-version')
  if (m.kind !== 'migration' && m.kind !== 'rollback') fail('kind')
  if (!m.files || typeof m.files !== 'object' || Array.isArray(m.files)) fail('files')
  for (const [name, meta] of Object.entries(m.files)) {
    if (!safeMemberName(name) || name === 'manifest.json') fail('成员名 ' + name.slice(0, 200))
    if (!meta || !Number.isSafeInteger(meta.size) || meta.size < 0 || !/^[0-9a-f]{64}$/.test(meta.sha256)) fail('成员 ' + name)
  }
  if (!m.source || typeof m.source !== 'object' || !isAbs(m.source.home) || !isAbs(m.source.dshHome) || !isStr(m.source.platform)) fail('source')
  const has = (member) => Object.hasOwn(m.files, member)
  if (m.kind === 'rollback') {
    for (const r of arr(m.restore) || fail('restore')) {
      if (!r || !has(r.member) || !isAbs(r.dest)) fail('restore 条目')
    }
    if (m.created !== undefined && !arr(m.created)) fail('created')
    return m
  }
  if (m.profile) {
    for (const rel of arr(m.profile.files) || fail('profile.files')) if (!has('profile/' + rel)) fail('profile 成员 ' + rel)
  }
  if (m.localPlugins) {
    for (const g of arr(m.localPlugins.groups) || fail('localPlugins.groups')) {
      if (!/^g\d+$/.test(g?.id) || !isAbs(g.root) || !isStr(g.name)) fail('localPlugins 分组')
      for (const p of arr(g.plugins) || fail('localPlugins.plugins')) {
        if (!isStr(p?.name) || !isStr(p.rel) || !isAbs(p.dir)) fail('本地插件 ' + String(p?.name))
        if (p.rel !== '.' && !safeMemberName(p.rel)) fail('本地插件路径 ' + p.rel)
        for (const f of p.files || []) if (!has('local-plugins/' + g.id + '/' + f)) fail('本地插件成员 ' + f)
      }
    }
  }
  if (m.data) {
    for (const g of arr(m.data.groups) || fail('data.groups')) {
      if (!isStr(g?.id) || (g.root !== 'dsh' && g.root !== 'home') || !safeMemberName(g.rel)) fail('数据分组')
      for (const rel of arr(g.files) || fail('数据文件')) if (!has('data/' + g.root + '/' + rel) || !safeMemberName(rel)) fail('数据成员 ' + rel)
    }
  }
  if (m.workspaces) {
    for (const w of arr(m.workspaces.items) || fail('workspaces.items')) {
      if (!isStr(w?.id) || !isAbs(w.path)) fail('工作区')
      if (w.files) {
        if (!/^workspaces\/\d+$/.test(w.files.prefix)) fail('工作区前缀')
        for (const rel of arr(w.files.list) || fail('工作区文件')) if (!has(w.files.prefix + '/' + rel)) fail('工作区成员 ' + rel)
      }
    }
  }
  if (m.sessions) {
    for (const s of arr(m.sessions.items) || fail('sessions.items')) {
      if (!isStr(s?.id) || !has(s.member) || !/^sessions\/\d+\.jsonl$/.test(s.member)) fail('会话 ' + String(s?.id))
    }
  }
  if (m.attachments) {
    for (const rel of arr(m.attachments.items) || fail('attachments.items')) {
      if (!/^(objects|file-objects)\/[0-9a-f]{2}\/[0-9a-f]{64}$/.test(rel) && !/^files\/[0-9a-f]{2}\/[0-9a-f]{64}\/[^/]+$/.test(rel)) fail('附件路径 ' + rel)
      if (!rel.startsWith('files/') && !has('attachments/' + rel)) fail('附件成员 ' + rel)
      if (rel.startsWith('files/') && !safeMemberName(rel)) fail('附件名 ' + rel)
    }
  }
  return m
}

export async function discardStage(dir) {
  await fs.promises.rm(dir, { recursive: true, force: true })
}
