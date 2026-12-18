// 文件枚举：目录遍历（不跟随符号链接）与 Git 工作区文件列表（参数数组、无 shell、超时、输出上限）。
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { excludeReason, MAX_FILE_BYTES, workspaceExcludeReason } from './rules.js'

/**
 * 遍历 root 下的普通文件。返回 {files:[{rel, abs, size}], excluded:[{rel, reason}], truncated}。
 * rel 为 POSIX 相对路径。skip(relSegments, isDir) 可返回额外排除原因。
 */
export async function walkDir(root, { skip = null, rules = excludeReason, maxFiles = 500_000, maxFileBytes = MAX_FILE_BYTES, signal } = {}) {
  const files = []
  const excluded = []
  let truncated = false
  async function visit(dir, segs) {
    signal?.throwIfAborted()
    let entries
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true })
    } catch {
      if (segs.length) excluded.push({ rel: segs.join('/'), reason: 'unreadable' })
      return
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const ent of entries) {
      if (truncated) return
      const s = [...segs, ent.name]
      const rel = s.join('/')
      const abs = path.join(dir, ent.name)
      if (ent.isSymbolicLink()) { excluded.push({ rel, reason: 'symlink' }); continue }
      const isDir = ent.isDirectory()
      const reason = (skip && skip(s, isDir)) || rules(s, { dir: isDir })
      if (reason) { excluded.push({ rel, reason }); continue }
      if (isDir) { await visit(abs, s); continue }
      if (!ent.isFile()) { excluded.push({ rel, reason: 'special' }); continue }
      let st
      try { st = await fs.promises.lstat(abs) } catch { excluded.push({ rel, reason: 'unreadable' }); continue }
      if (st.size > maxFileBytes) { excluded.push({ rel, reason: 'too-large', size: st.size }); continue }
      if (files.length >= maxFiles) { truncated = true; return }
      files.push({ rel, abs, size: st.size })
    }
  }
  await visit(root, [])
  return { files, excluded, truncated }
}

export function run(cmd, args, { cwd, timeoutMs = 60_000, maxBuffer = 256 << 20 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout: timeoutMs, maxBuffer, encoding: 'buffer', shell: false, windowsHide: true }, (error, stdout, stderr) => {
      resolve({ ok: !error, stdout: stdout || Buffer.alloc(0), stderr: String(stderr || ''), error })
    })
  })
}

/** Git 仓库信息；不是仓库或 git 不可用时返回 null。 */
export async function gitInfo(dir) {
  const top = await run('git', ['rev-parse', '--show-toplevel'], { cwd: dir, timeoutMs: 10_000 })
  if (!top.ok) return null
  const root = top.stdout.toString('utf8').trim()
  const q = async (args) => {
    const r = await run('git', args, { cwd: dir, timeoutMs: 10_000 })
    return r.ok ? r.stdout.toString('utf8').trim() : null
  }
  const [commit, branch, remote, status] = await Promise.all([
    q(['rev-parse', 'HEAD']),
    q(['rev-parse', '--abbrev-ref', 'HEAD']),
    q(['config', '--get', 'remote.origin.url']),
    q(['status', '--porcelain', '--untracked-files=no']),
  ])
  return { root, commit, branch, remote: remote ? stripUrlCredentials(remote) : null, dirty: status ? status.length > 0 : false }
}

/** 去掉 URL 中的用户信息，避免把令牌写进迁移包。 */
export function stripUrlCredentials(url) {
  return String(url).replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, '$1')
}

/**
 * Git 工作区中“跟踪的文件 + 未被忽略的未跟踪文件”，限定在 dir 内。
 * 返回与 walkDir 相同的结构；git 不可用时返回 null。
 */
export async function gitFiles(dir, { maxFiles = 500_000, maxFileBytes = MAX_FILE_BYTES, signal } = {}) {
  const r = await run('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--deduplicate', '--', '.'], { cwd: dir, timeoutMs: 120_000 })
  if (!r.ok) return null
  const names = r.stdout.toString('utf8').split('\0').filter(Boolean)
  const files = []
  const excluded = []
  let truncated = false
  for (const rel of names) {
    signal?.throwIfAborted()
    const segs = rel.split('/')
    const reason = workspaceExcludeReason(segs, { fromGit: true })
    if (reason) { excluded.push({ rel, reason }); continue }
    const abs = path.join(dir, ...segs)
    let st
    try { st = await fs.promises.lstat(abs) } catch { continue } // 已删除但未提交
    if (st.isSymbolicLink()) { excluded.push({ rel, reason: 'symlink' }); continue }
    if (!st.isFile()) { if (!st.isDirectory()) excluded.push({ rel, reason: 'special' }); continue }
    if (st.size > maxFileBytes) { excluded.push({ rel, reason: 'too-large', size: st.size }); continue }
    if (files.length >= maxFiles) { truncated = true; break }
    files.push({ rel, abs, size: st.size })
  }
  return { files, excluded, truncated }
}

export const sumSize = (files) => files.reduce((n, f) => n + f.size, 0)
