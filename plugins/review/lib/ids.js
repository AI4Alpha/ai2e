/**
 * 业务对象 ID（平台统一规则）：16 个密码学随机字符，取自数字与字母，统一小写。
 * 碰撞检测由持久化时的独占创建负责（见 store.js）。
 */
import { randomBytes } from 'node:crypto'

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'
export const ID_RE = /^[0-9a-z]{16}$/

export function newId() {
  // 拒绝采样：只用 0..251 的字节，避免取模偏差（252 = 36 × 7）
  let out = ''
  while (out.length < 16) {
    for (const byte of randomBytes(32)) {
      if (byte < 252) out += ALPHABET[byte % 36]
      if (out.length === 16) break
    }
  }
  return out
}

export function isId(value) {
  return typeof value === 'string' && ID_RE.test(value)
}
