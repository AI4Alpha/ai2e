// 路径工具：本机目录、迁移包成员路径校验、跨机器路径映射。
import { homedir } from 'node:os'
import path from 'node:path'

/** 本机相关目录。profileDir 来自宿主 profileContext.dir。 */
export function localRoots({ profileDir = null, env = process.env, home = homedir() } = {}) {
  const dshHome = profileDir ? path.resolve(profileDir, '..', '..') : path.resolve(env.DSH_HOME || path.join(home, '.dsh'))
  return {
    home: path.resolve(home),
    dshHome,
    profileDir: profileDir ? path.resolve(profileDir) : null,
    workDir: path.join(dshHome, 'environment-transfer'),
  }
}

export const platformFamily = (p = process.platform) => (p === 'win32' ? 'windows' : 'posix')

/**
 * 迁移包成员路径：相对 POSIX 路径，段非空、非 . / ..，不含反斜杠、NUL、冒号盘符，长度受限。
 * 返回规范后的路径，无效时返回 null。
 */
export function safeMemberName(name) {
  if (typeof name !== 'string' || name.length === 0 || Buffer.byteLength(name) > 4096) return null
  if (name.includes('\0') || name.includes('\\') || name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return null
  const segs = name.split('/')
  for (const s of segs) {
    if (s === '' || s === '.' || s === '..' || Buffer.byteLength(s) > 255) return null
    if (/[\x00-\x1f]/.test(s)) return null
  }
  return segs.join('/')
}

/** child 是否在 root 内（含相等）。两者均为绝对路径。 */
export function isWithin(root, child) {
  const rel = path.relative(root, child)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** 把相对 POSIX 成员路径接到本机目录下，并确认不越界。 */
export function joinInside(root, rel) {
  const safe = safeMemberName(rel)
  if (!safe) throw new Error('无效路径：' + rel)
  const out = path.join(root, ...safe.split('/'))
  if (!isWithin(root, out)) throw new Error('路径越界：' + rel)
  return out
}

const toPosixRel = (root, abs) => path.relative(root, abs).split(path.sep).join('/')
export { toPosixRel }

/**
 * 路径映射：[{from, to}] 按 from 长度从长到短匹配，只在路径边界替换。
 */
export class PathMap {
  constructor(pairs = []) {
    const seen = new Map()
    for (const p of pairs) {
      if (!p || typeof p.from !== 'string' || typeof p.to !== 'string' || !p.from || !p.to) continue
      const from = trimSep(p.from)
      const to = trimSep(p.to)
      if (!seen.has(from)) seen.set(from, to)
    }
    this.pairs = [...seen].map(([from, to]) => ({ from, to })).sort((a, b) => b.from.length - a.from.length)
  }

  /** 映射一个绝对路径；没有匹配时原样返回。 */
  map(p) {
    if (typeof p !== 'string') return p
    for (const { from, to } of this.pairs) {
      if (p === from) return to
      if (p.startsWith(from + '/') || p.startsWith(from + '\\')) return to + p.slice(from.length)
    }
    return p
  }

  /** 在文本中替换路径前缀，只在后面紧跟路径分隔符、引号、空白或结尾时替换。返回 {text, count}。 */
  rewriteText(text) {
    const active = this.pairs.filter((p) => p.from !== p.to)
    if (!active.length) return { text, count: 0 }
    // 一次扫描、最长优先，替换结果不会再被较短的前缀二次替换。
    const lookup = new Map(active.map((p) => [p.from, p.to]))
    const re = new RegExp('(' + active.map((p) => escapeRe(p.from)).join('|') + ')(?=[/\\\\"\'\\s,;:)\\]}]|$)', 'gm')
    let count = 0
    const out = text.replace(re, (m) => { count++; return lookup.get(m) })
    return { text: out, count }
  }
}

function trimSep(p) {
  return p.length > 1 ? p.replace(/[\\/]+$/, '') : p
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 允许按文本改写路径的文件。 */
export const TEXT_REWRITE = /\.(json|jsonc|ndjson|ya?ml|toml)$/i
