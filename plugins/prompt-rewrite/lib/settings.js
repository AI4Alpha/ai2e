// 设置文件：~/.dsh/prompt-rewrite/settings.json（DSH_HOME 可改根目录）。
// 文件存在时以文件为准，否则用组件行 config（cordis.patch.yml）里的默认值。
import fs from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { normalizeConfig } from './rewrite.js'

export function settingsFile(env = process.env) {
  const home = env.DSH_HOME && isAbsolute(env.DSH_HOME) ? env.DSH_HOME : join(homedir(), '.dsh')
  return join(home, 'prompt-rewrite', 'settings.json')
}

/** 读设置文件：不存在返回 null；内容不合法时抛出（调用方回退到 config）。 */
export function readSettings(file) {
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch (error) {
    if (error && error.code === 'ENOENT') return null
    throw error
  }
  return normalizeConfig(JSON.parse(text))
}

/** 校验后原子写入（权限 600），返回规范化后的设置。 */
export function writeSettings(file, input) {
  const value = normalizeConfig(input)
  fs.mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    fs.renameSync(tmp, file)
  } catch (error) {
    try { fs.rmSync(tmp, { force: true }) } catch {}
    throw error
  }
  return value
}

export function removeSettings(file) {
  fs.rmSync(file, { force: true })
}
