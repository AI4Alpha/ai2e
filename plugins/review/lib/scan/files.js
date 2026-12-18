/**
 * 扫描共享目录（<root>/_scan/）里的小文件工具：原子写（临时文件 + rename）与容错读 JSON。
 * 扫描状态和请求标记都是可重建的小缓存：文件不存在或损坏都按「没有」处理，不因此报错。
 */
import { randomBytes } from 'node:crypto'
import { open, readFile, rename, rm } from 'node:fs/promises'

export async function writeJsonAtomic(path, value) {
  const tmp = path + '.tmp-' + randomBytes(6).toString('hex')
  try {
    const handle = await open(tmp, 'wx', 0o600)
    try {
      await handle.writeFile(JSON.stringify(value, null, 2) + '\n', 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(tmp, path)
  } catch (error) {
    await rm(tmp, { force: true })
    throw error
  }
}

export async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}
