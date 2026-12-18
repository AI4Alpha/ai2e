// 图片长边上限：设置的读写校验，以及对内置附件存储规范化策略的覆盖与恢复。
import fs from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { randomBytes } from 'node:crypto'

/** Anthropic Vision：单次请求超过 20 张图时每边最多 2000 像素。 */
export const DEFAULT_MAX = 2000
export const MIN_MAX = 512
/** 不超过 20 张图时每边上限 8000 像素；再大没有意义。 */
export const MAX_MAX = 8000

export function settingsFile(env = process.env) {
  const home = env.DSH_HOME && isAbsolute(env.DSH_HOME) ? env.DSH_HOME : join(homedir(), '.dsh')
  return join(home, 'image-limits', 'settings.json')
}

export class LimitError extends Error {}

/** 合法上限：整数，MIN_MAX–MAX_MAX。 */
export function validateMax(v) {
  const n = typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : v
  if (!Number.isSafeInteger(n) || n < MIN_MAX || n > MAX_MAX) throw new LimitError('长边上限应为 ' + MIN_MAX + '–' + MAX_MAX + ' 的整数像素')
  return n
}

/** 已保存的上限；文件不存在或内容无效时用 fallback。 */
export function readMax(file, fallback = DEFAULT_MAX) {
  try {
    const st = fs.lstatSync(file)
    if (!st.isFile() || st.size > 4096) return fallback
    return validateMax(JSON.parse(fs.readFileSync(file, 'utf8')).maxDimension)
  } catch {
    return fallback
  }
}

/** 原子写入（目录 700，文件 600）。 */
export function writeMax(file, value) {
  const n = validateMax(value)
  const dir = dirname(file)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (fs.lstatSync(dir).isSymbolicLink()) throw new LimitError('设置目录不可用')
  const tmp = file + '.' + randomBytes(6).toString('hex') + '.tmp'
  try {
    fs.writeFileSync(tmp, JSON.stringify({ maxDimension: n }, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    fs.renameSync(tmp, file)
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    throw e
  }
  return n
}

/**
 * 覆盖附件存储的规范化长边上限。DSH 没有公开的设置接口，这里替换 LocalAttachmentStore 实例上的
 * normalizationPolicy（冻结对象，每次入库时读取）；没有该字段时返回 null，不做任何改动。
 * @returns {{ set(n): boolean, restore(): void, current(): number|null, original: number|null } | null}
 */
export function policyHandle(store) {
  const original = store && store.normalizationPolicy
  if (!original || typeof original !== 'object' || !Number.isFinite(original.maxDimension)) return null
  let mine = null
  return {
    original: original.maxDimension,
    current: () => (store.normalizationPolicy && Number.isFinite(store.normalizationPolicy.maxDimension) ? store.normalizationPolicy.maxDimension : null),
    set(n) {
      mine = Object.freeze({ ...original, maxDimension: n })
      store.normalizationPolicy = mine
      return store.normalizationPolicy === mine
    },
    restore() {
      // 只撤销自己的改动：期间被别的代码换掉的策略不覆盖。
      if (mine && store.normalizationPolicy === mine) store.normalizationPolicy = original
      mine = null
    },
  }
}

/**
 * 请求阶段的长边限制：把发给模型的图片目标 {width,height,maxBytes} 的长边压到 cap 以内，等比缩小。
 * DSH 的请求投影只按总像素预算缩小，不看单边；已入库的旧图（长宽比极端的长截图）按面积缩小后长边仍可能
 * 超过 Anthropic 多图请求的单边上限。未超出时原样返回同一个对象。
 */
export function clampRequestTarget(target, cap) {
  if (!target || !Number.isFinite(target.width) || !Number.isFinite(target.height) || !Number.isFinite(cap) || cap < 1) return target
  const long = Math.max(target.width, target.height)
  if (long <= cap) return target
  const scale = cap / long
  return { ...target, width: Math.max(1, Math.floor(target.width * scale)), height: Math.max(1, Math.floor(target.height * scale)) }
}

/**
 * 包装附件存储的 readImageRequest（模型线路读取请求用图的唯一入口），按 getCap() 压长边；
 * 不改写已存的附件，缓存的请求图按目标尺寸区分。存储没有该方法时返回 null，不做任何改动。
 * 停用时只撤销自己的包装：期间被别的代码换掉的方法不覆盖。
 * @returns {{ install(): boolean, restore(): void, active(): boolean } | null}
 */
export function requestHandle(store, getCap) {
  if (!store || typeof store.readImageRequest !== 'function') return null
  const hadOwn = Object.prototype.hasOwnProperty.call(store, 'readImageRequest')
  const original = store.readImageRequest
  let mine = null
  return {
    install() {
      if (mine) return true
      mine = function readImageRequest(ref, target, signal) {
        return original.call(this, ref, clampRequestTarget(target, getCap()), signal)
      }
      store.readImageRequest = mine
      return store.readImageRequest === mine
    },
    restore() {
      if (mine && store.readImageRequest === mine) {
        if (hadOwn) store.readImageRequest = original
        else delete store.readImageRequest
      }
      mine = null
    },
    active: () => Boolean(mine && store.readImageRequest === mine),
  }
}
