/**
 * 仓库层面的只读信息：工作树清单、仓库身份（顶层目录与公共 git 目录，用来识别「同一个仓库」与工作区自己）、上次 fetch 时间。
 * 路径只在本进程内用来比较与读取，从不写进审核单或扫描状态；对外只出现工作树的目录名。
 */
import { realpath, stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { clean, sha } from './text.js'

export const MAX_WORKTREES = 20

/** git worktree list --porcelain → [{ path, branch: 'refs/heads/x'|null, detached, bare, prunable, locked }]。 */
export function parseWorktrees(text) {
  const entries = []
  let current = null
  for (const line of String(text).split('\n')) {
    if (line === '') { current = null; continue }
    const space = line.indexOf(' ')
    const key = space < 0 ? line : line.slice(0, space)
    const value = space < 0 ? '' : line.slice(space + 1)
    if (key === 'worktree') {
      current = { path: value, branch: null, detached: false, bare: false, prunable: false, locked: false }
      entries.push(current)
    } else if (current) {
      if (key === 'branch') current.branch = value
      else if (key === 'detached') current.detached = true
      else if (key === 'bare') current.bare = true
      else if (key === 'prunable') current.prunable = true
      else if (key === 'locked') current.locked = true
    }
  }
  return entries
}

/** 目录名作为标签（也进 key，所以不含冒号、斜杠与控制字符）；同名的在后面加路径哈希的前 4 位区分（稳定，不暴露路径）。 */
export function assignLabels(entries) {
  const names = entries.map((entry) => clean(basename(entry.path), 60).replace(/[:/\\\s]+/g, '_') || 'worktree')
  return entries.map((entry, index) => (names.filter((name) => name === names[index]).length > 1 ? names[index] + '~' + sha(entry.path).slice(0, 4) : names[index]))
}

const real = async (path, realpathFn = realpath) => {
  try {
    return await realpathFn(path)
  } catch {
    return null
  }
}

/** 工作区所在仓库的身份：top = 工作树顶层目录，common = 公共 git 目录（同一仓库的所有工作树相同）；读不到则为 null。 */
export async function repoIdentity(run, cwd, { realpathFn = realpath } = {}) {
  const out = await run(['rev-parse', '--show-toplevel', '--git-common-dir'])
  if (!out.ok) return { top: null, common: null, commonPath: null }
  const [top, common] = out.stdout.split('\n').map((line) => line.trim())
  const commonPath = common ? resolve(cwd, common) : null
  return { top: top ? await real(top, realpathFn) : null, common: commonPath ? await real(commonPath, realpathFn) : null, commonPath }
}

/** .git/FETCH_HEAD 的修改时间（毫秒）：上次 fetch 的时间；读不到返回 null。 */
export async function lastFetchTime(commonPath, { statFn = stat } = {}) {
  if (!commonPath) return null
  try {
    const info = await statFn(resolve(commonPath, 'FETCH_HEAD'))
    return Number.isFinite(info.mtimeMs) ? info.mtimeMs : null
  } catch {
    return null
  }
}

export const realPathOf = real
