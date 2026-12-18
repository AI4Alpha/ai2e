// 导出迁移包：按用户选择写 tar.gz，manifest.json 最后写入，记录每个成员的大小与 sha256。
import fs from 'node:fs'
import path from 'node:path'
import { assignSessions, dataGroups, profileInventory, pluginFiles, readWorkspaceStorage, sessionList, sourceInfo, workspaceFiles, workspaceList } from './inventory.js'
import { toPosixRel } from './paths.js'
import { DSH_NESTED } from './rules.js'
import { TarGzWriter } from './tar.js'
import { walkDir } from './walk.js'

export const FORMAT = 'dsh-environment-transfer'
export const FORMAT_VERSION = 1
const DIGEST = /sha256:([0-9a-f]{64})/g
const MAX_EXCLUDED = 5000

/** 规范化页面提交的导出选择。 */
export function normalizeSelection(input) {
  const s = input && typeof input === 'object' ? input : {}
  const ws = {}
  if (s.workspaces && typeof s.workspaces === 'object') {
    for (const [id, v] of Object.entries(s.workspaces)) {
      if (!v || typeof v !== 'object') continue
      const files = v.files === true
      const sessions = v.sessions === true
      if (files || sessions || v.register === true) ws[id] = { files, sessions }
    }
  }
  return {
    profile: s.profile === true,
    localPlugins: s.localPlugins === true,
    data: Array.isArray(s.data) ? [...new Set(s.data.filter((x) => typeof x === 'string'))] : [],
    workspaces: ws,
    unassignedSessions: s.unassignedSessions === true,
  }
}

export function isEmptySelection(sel) {
  return !sel.profile && !sel.localPlugins && sel.data.length === 0 && Object.keys(sel.workspaces).length === 0 && !sel.unassignedSessions
}

/** 包内会话成员名：只用安全字符，避免会话 id 中的特殊字符。 */
const sessionMember = (index) => 'sessions/' + String(index).padStart(6, '0') + '.jsonl'

/**
 * 写迁移包。env: {roots, persistence(), workspaceRegistry(), ...}；progress({phase, done, total, detail})。
 * 返回 {file, size, manifest}。
 */
export async function exportPackage(env, selectionInput, { file, progress = () => {}, signal, now = new Date() } = {}) {
  const sel = normalizeSelection(selectionInput)
  if (isEmptySelection(sel)) throw Object.assign(new Error('没有选择要导出的内容'), { code: 'empty-selection' })
  const { roots } = env
  const files = {}
  const excluded = []
  const exclude = (category, p, reason) => { if (excluded.length < MAX_EXCLUDED) excluded.push({ category, path: p, reason }) }
  const manifest = {
    format: FORMAT, version: FORMAT_VERSION, kind: 'migration', createdAt: now.toISOString(),
    tool: { name: '@dsh-local/environment-transfer', version: env.toolVersion || null },
    source: sourceInfo(env),
    profile: null, localPlugins: null, data: null, workspaces: null, sessions: null, attachments: null,
    excluded, files,
  }
  await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const tar = new TarGzWriter(file)
  const add = async (member, abs) => { files[member] = await tar.addFile(member, abs) }
  const addBuf = async (member, buf) => { files[member] = await tar.addBuffer(member, buf) }
  try {
    // 插件机状态
    let profile = null
    if (sel.profile || sel.localPlugins) {
      progress({ phase: 'profile' })
      profile = await profileInventory(roots, { withFiles: false, signal })
      if (!profile.available) throw Object.assign(new Error('读取不到当前 profile'), { code: 'no-profile' })
    }
    if (sel.profile) {
      const walked = await walkDir(roots.profileDir, { signal })
      for (const e of walked.excluded) exclude('profile', e.rel, e.reason)
      for (const f of walked.files) await add('profile/' + f.rel, f.abs)
      manifest.profile = { dir: roots.profileDir, name: env.profileName || null, files: walked.files.map((f) => f.rel) }
    }
    if (sel.localPlugins) {
      const groups = []
      for (const g of profile.localGroups) {
        progress({ phase: 'local-plugins', detail: g.name })
        const plugins = []
        for (const p of g.plugins) {
          const entry = { name: p.name, packageName: p.packageName, version: p.version, spec: p.spec, protocol: p.protocol, dir: p.dir, rel: p.rel, dependencies: p.dependencies, nested: p.nested }
          if (!p.nested) {
            const listed = await pluginFiles(p.dir, { signal })
            for (const e of listed.excluded) exclude('local-plugins', toPosixRel(g.root, path.join(p.dir, ...e.rel.split('/'))), e.reason)
            if (listed.truncated) throw Object.assign(new Error('本地插件文件过多：' + p.dir), { code: 'too-many-files' })
            entry.files = []
            for (const f of listed.files) {
              const relFromRoot = p.rel === '.' ? f.rel : p.rel + '/' + f.rel
              await add('local-plugins/' + g.id + '/' + relFromRoot, f.abs)
              entry.files.push(relFromRoot)
            }
          }
          plugins.push(entry)
        }
        groups.push({ id: g.id, name: g.name, root: g.root, git: g.git, plugins })
      }
      manifest.localPlugins = { groups, unresolved: profile.unresolved }
    }
    // 插件数据
    if (sel.data.length) {
      const all = await dataGroups(roots, { withFiles: false, signal })
      const chosen = all.groups.filter((g) => sel.data.includes(g.id))
      const items = []
      for (const g of chosen) {
        progress({ phase: 'data', detail: g.label })
        const base = g.root === 'dsh' ? roots.dshHome : roots.home
        const abs = path.join(base, ...g.rel.split('/'))
        const st = await fs.promises.lstat(abs)
        const groupFiles = []
        if (st.isFile()) {
          await add('data/' + g.root + '/' + g.rel, abs)
          groupFiles.push(g.rel)
        } else {
          const prefix = g.rel.split('/')
          const w = await walkDir(abs, { skip: g.root === 'dsh' ? (segs) => DSH_NESTED[[...prefix, ...segs].join('/')] || null : null, signal })
          for (const e of w.excluded) exclude('data', g.root + '/' + g.rel + '/' + e.rel, e.reason)
          for (const f of w.files) {
            const rel = g.rel + '/' + f.rel
            await add('data/' + g.root + '/' + rel, f.abs)
            groupFiles.push(rel)
          }
        }
        items.push({ id: g.id, label: g.label, root: g.root, rel: g.rel, files: groupFiles })
      }
      manifest.data = { groups: items }
    }
    // 工作区与对话
    const wsIds = Object.keys(sel.workspaces)
    if (wsIds.length || sel.unassignedSessions) {
      const ws = await workspaceList(roots, env.workspaceRegistry?.())
      const storage = ws.storage || (await readWorkspaceStorage(roots.dshHome))
      const persistence = env.persistence?.()
      const wantSessions = sel.unassignedSessions || wsIds.some((id) => sel.workspaces[id].sessions)
      const sessions = wantSessions ? await sessionList(persistence) : []
      if (wantSessions && !sessions) throw Object.assign(new Error('会话存储不可用，无法导出对话'), { code: 'no-persistence' })
      const { byWs, unassigned } = assignSessions(sessions || [], ws.items)
      const items = []
      const sessionPick = []
      let index = 0
      for (const w of ws.items) {
        const want = sel.workspaces[w.id]
        if (!want) continue
        const item = { id: w.id, title: w.title, path: w.path, record: w.record, files: null, git: null, sessions: want.sessions }
        if (want.files) {
          progress({ phase: 'workspace', detail: w.title })
          const listed = await workspaceFiles(w.path, { signal, roots })
          if (listed.broad) throw Object.assign(new Error('工作区目录范围过大，不能打包文件：' + w.path), { code: 'workspace-too-broad' })
          if (listed.missing) throw Object.assign(new Error('工作区目录不存在：' + w.path), { code: 'workspace-missing' })
          if (listed.truncated) throw Object.assign(new Error('工作区文件过多：' + w.path), { code: 'too-many-files' })
          for (const e of listed.excluded) exclude('workspace', w.title + '/' + e.rel, e.reason)
          const prefix = 'workspaces/' + (++index)
          for (const f of listed.files) await add(prefix + '/' + f.rel, f.abs)
          item.files = { prefix, list: listed.files.map((f) => f.rel) }
          item.git = listed.git || null
        }
        if (want.sessions) for (const s of byWs.get(w.id) || []) sessionPick.push({ s, workspaceId: w.id })
        items.push(item)
      }
      if (sel.unassignedSessions) for (const s of unassigned) sessionPick.push({ s, workspaceId: null })
      manifest.workspaces = {
        unitVersion: storage?.unitVersion ?? null,
        global: storage ? { defaultWorkspaceId: storage.global.defaultWorkspaceId ?? null, workspaceIds: storage.global.workspaceIds || [] } : null,
        items,
      }
      // 对话：经 SessionPersistence 读取，每个会话一行头部 + 每事件一行。
      const archived = new Set(ws.archived)
      const pinned = new Set(ws.pinned)
      const digests = new Set()
      const sessionItems = []
      let n = 0
      for (const { s, workspaceId } of sessionPick) {
        signal?.throwIfAborted()
        progress({ phase: 'sessions', done: n, total: sessionPick.length })
        let handle
        let events
        try {
          handle = await persistence.open(s.id, 'read')
          events = (await handle.read()).events
        } catch (error) {
          exclude('sessions', s.id, 'unreadable')
          env.logger?.warn?.('environment-transfer: 读取会话失败 ' + s.id + ': ' + (error?.message || error))
          continue
        } finally {
          await handle?.close?.().catch(() => {})
        }
        const lines = [JSON.stringify(s.header)]
        const refs = new Set()
        for (const ev of events) {
          const line = JSON.stringify(ev)
          for (const m of line.matchAll(DIGEST)) refs.add(m[1])
          lines.push(line)
        }
        const member = sessionMember(++n)
        await addBuf(member, Buffer.from(lines.join('\n') + '\n', 'utf8'))
        for (const d of refs) digests.add(d)
        sessionItems.push({ id: s.id, member, cwd: s.cwd, workspaceId, version: s.header?.version ?? null, events: events.length, archived: archived.has(s.id), pinned: pinned.has(s.id), attachments: [...refs] })
      }
      manifest.sessions = { formatVersions: [...new Set(sessionItems.map((x) => x.version))], items: sessionItems }
      // 附件对象：按内容寻址，原路径复制。
      const attachmentFiles = []
      const attRoot = path.join(roots.dshHome, 'attachments', 'v1')
      for (const d of digests) {
        for (const kind of ['objects', 'file-objects']) {
          const abs = path.join(attRoot, kind, d.slice(0, 2), d)
          const st = await fs.promises.lstat(abs).catch(() => null)
          if (st?.isFile()) {
            const rel = kind + '/' + d.slice(0, 2) + '/' + d
            await add('attachments/' + rel, abs)
            attachmentFiles.push(rel)
          }
        }
        const namesDir = path.join(attRoot, 'files', d.slice(0, 2), d)
        const names = await fs.promises.readdir(namesDir, { withFileTypes: true }).catch(() => [])
        for (const ent of names) if (ent.isFile()) attachmentFiles.push('files/' + d.slice(0, 2) + '/' + d + '/' + ent.name)
      }
      manifest.attachments = { items: attachmentFiles }
    }
    progress({ phase: 'finish' })
    await addBuf('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'))
    await tar.finish()
  } catch (error) {
    await tar.abort()
    throw error
  }
  const st = await fs.promises.stat(file)
  return { file, size: st.size, manifest }
}
