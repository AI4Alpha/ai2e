// Which project a conversation is in. Members of one project usually have different local paths,
// so the key comes from the Git remote (origin, else the first remote): host/owner/repo, lower-case,
// without credentials, scheme or `.git`. Without a remote the key comes from the local repository
// (or directory) path, so the project memory is effectively personal to this machine.
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

const exists = async (path) => { try { await stat(path); return true } catch { return false } }

/** Find the Git directory for `start`: { root, gitDir, commonDir } or null. Handles worktrees (`.git` file). */
export async function findGit(start) {
  let dir = resolve(start)
  for (;;) {
    const dotGit = join(dir, '.git')
    let info = null
    try { info = await stat(dotGit) } catch { /* keep walking */ }
    if (info?.isDirectory()) return { root: dir, gitDir: dotGit, commonDir: dotGit }
    if (info?.isFile()) {
      const text = await readFile(dotGit, 'utf8').catch(() => '')
      const match = /^gitdir:\s*(.+)$/m.exec(text)
      if (match) {
        const gitDir = resolve(dir, match[1].trim())
        let commonDir = gitDir
        const common = (await readFile(join(gitDir, 'commondir'), 'utf8').catch(() => '')).trim()
        if (common) commonDir = resolve(gitDir, common)
        return { root: dir, gitDir, commonDir }
      }
    }
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/** Remote URLs from a Git config text: { name: url }. */
export function parseRemotes(text) {
  const remotes = {}
  let current = null
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim()
    const section = /^\[\s*remote\s+"([^"]+)"\s*\]$/.exec(line)
    if (section) { current = section[1]; continue }
    if (line.startsWith('[')) { current = null; continue }
    const url = current && /^url\s*=\s*(.+)$/.exec(line)
    if (url && !(current in remotes)) remotes[current] = url[1].trim()
  }
  return remotes
}

/** git@github.com:Owner/Repo.git, https://user@github.com/owner/repo, ssh://git@host:22/o/r -> github.com/owner/repo */
export function normalizeRemote(url) {
  let text = String(url ?? '').trim()
  if (!text) return ''
  const scp = /^(?:[^@/]+@)?([^:/]+):(?!\/)(.+)$/.exec(text)
  let host, path
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) { host = scp[1]; path = scp[2] }
  else {
    try { const u = new URL(text); host = u.hostname; path = u.pathname } catch { return '' }
  }
  path = path.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')
  if (!host || !path) return ''
  return (host + '/' + path).toLowerCase()
}

const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16)

/**
 * @param {string} directory absolute working directory of the conversation
 * @returns {Promise<{ key: string, label: string, source: 'remote' | 'path', identity: string } | null>}
 */
export async function projectOf(directory) {
  if (typeof directory !== 'string' || !isAbsolute(directory) || !await exists(directory)) return null
  const git = await findGit(directory)
  if (git) {
    const config = await readFile(join(git.commonDir, 'config'), 'utf8').catch(() => '')
    const remotes = parseRemotes(config)
    const url = remotes.origin ?? Object.values(remotes)[0]
    const remote = normalizeRemote(url)
    if (remote) return { key: hash('remote:' + remote), label: remote.slice(remote.lastIndexOf('/') + 1), source: 'remote', identity: remote }
    const root = git.commonDir.endsWith('/.git') ? dirname(git.commonDir) : git.root
    return { key: hash('path:' + root), label: basename(root), source: 'path', identity: root }
  }
  const root = resolve(directory)
  return { key: hash('path:' + root), label: basename(root) || root, source: 'path', identity: root }
}
