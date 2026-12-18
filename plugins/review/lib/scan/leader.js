/**
 * 扫描领导者选举：同一台机器上可能同时跑 web 与 desktop（共享 ~/.dsh）以及多个实例，定时扫描只需要一个进程做。
 * 锁文件 <dir>/leader.lock 记录 { instanceId, pid, host, heartbeatAt, intervalMs }：
 * - 获取：先把完整内容写进临时文件，再 link 成 leader.lock（原子独占创建，不会让别人读到写了一半的锁）；已存在则看是否过期；
 * - 过期：心跳超过 3 个间隔，或同机且持有者进程已不存在；
 * - 接管：确认锁没有变过后，用 rename 把自己的锁原子地换上去，稍等片刻再读回确认自己是最终的持有者；读回不是自己就让位；
 * - 续约：持有者每隔 间隔/3 重写心跳，每次动手前都先读回确认锁还是自己的（睡眠恢复后发现被接管就立刻让位）；
 * - 释放：正常退出时同步删除自己的锁（只删 instanceId 是自己的）。
 * 保证：锁文件任何时刻只有一个内容，所有「领导者」每次心跳与每次扫描前都对照它，所以接管竞争最多造成一个心跳周期内的重复扫描
 * （扫描是只读的，重复无害），之后只剩一个。时钟、目录、进程探测、等待都可注入，便于测试。
 */
import { randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import { readFileSync, unlinkSync } from 'node:fs'
import { link, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const LOCK_FILE = 'leader.lock'
export const LOCK_FORMAT = 'workbench-review-leader@1'
export const STALE_INTERVALS = 3

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

export function parseLock(text) {
  let value
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (!value || typeof value !== 'object' || value.format !== LOCK_FORMAT) return null
  if (typeof value.instanceId !== 'string' || !value.instanceId || !Number.isInteger(value.pid) || typeof value.host !== 'string' || typeof value.heartbeatAt !== 'string') return null
  return value
}

/**
 * 锁是否可被接管（纯函数）。lock 为 null 表示文件存在但内容无法解析，此时只能凭文件修改时间判断。
 * @param {object|null} lock
 * @param {{now: number, mtimeMs?: number, intervalMs: number, host: string, pid: number, isPidAlive: (pid: number) => boolean}} env
 */
export function isLockStale(lock, { now, mtimeMs, intervalMs, host, pid, isPidAlive }) {
  if (!lock) return Number.isFinite(mtimeMs) && now - mtimeMs > STALE_INTERVALS * intervalMs
  const beat = Date.parse(lock.heartbeatAt)
  const lease = Number.isFinite(lock.intervalMs) && lock.intervalMs > 0 ? lock.intervalMs : intervalMs
  if (!Number.isFinite(beat) || now - beat > STALE_INTERVALS * lease) return true
  // 同机且进程已不在：不必等心跳过期。同一进程里换了实例（插件重载）视为存活，由心跳判断。
  if (lock.host === host && lock.pid !== pid && !isPidAlive(lock.pid)) return true
  return false
}

export class LeaderLock {
  /**
   * @param {{dir: string, instanceId: string, intervalMs: number, pid?: number, host?: string, now?: () => number,
   *   isPidAlive?: (pid: number) => boolean, settleMs?: number, sleep?: (ms: number) => Promise<void>}} options
   */
  constructor({ dir, instanceId, intervalMs, pid = process.pid, host = hostname(), now = Date.now, isPidAlive = pidAlive, settleMs = 50, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    this.dir = dir
    this.path = join(dir, LOCK_FILE)
    this.instanceId = instanceId
    this.intervalMs = intervalMs
    this.pid = pid
    this.host = host
    this.now = now
    this.isPidAlive = isPidAlive
    this.settleMs = settleMs
    this.sleep = sleep
    this.leader = false
    this.lastBeat = 0
  }

  record() {
    return { format: LOCK_FORMAT, instanceId: this.instanceId, pid: this.pid, host: this.host, heartbeatAt: new Date(this.now()).toISOString(), intervalMs: this.intervalMs }
  }

  async read() {
    try {
      const [text, info] = await Promise.all([readFile(this.path, 'utf8'), stat(this.path)])
      return { exists: true, lock: parseLock(text), mtimeMs: info.mtimeMs }
    } catch (error) {
      if (error?.code === 'ENOENT') return { exists: false, lock: null }
      throw error
    }
  }

  async #tmp() {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const path = join(this.dir, '.leader.' + randomBytes(6).toString('hex') + '.tmp')
    await writeFile(path, JSON.stringify(this.record()) + '\n', { flag: 'wx', mode: 0o600 })
    return path
  }

  /** 原子独占创建：link 临时文件（内容完整）；文件系统不支持 link 时退回 open wx。 */
  async #createExclusive(tmp) {
    try {
      await link(tmp, this.path)
      return true
    } catch (error) {
      if (error?.code === 'EEXIST') return false
      if (!['EPERM', 'ENOSYS', 'EXDEV', 'ENOTSUP', 'EOPNOTSUPP'].includes(error?.code)) throw error
    }
    try {
      await writeFile(this.path, JSON.stringify(this.record()) + '\n', { flag: 'wx', mode: 0o600 })
      return true
    } catch (error) {
      if (error?.code === 'EEXIST') return false
      throw error
    }
  }

  async tryAcquire() {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const tmp = await this.#tmp()
      let consumed = false
      try {
        if (await this.#createExclusive(tmp)) return this.#become()
        const current = await this.read()
        if (!current.exists) continue // 刚被删：再来一次
        if (current.lock?.instanceId === this.instanceId) return this.#become()
        const env = { now: this.now(), mtimeMs: current.mtimeMs, intervalMs: this.intervalMs, host: this.host, pid: this.pid, isPidAlive: this.isPidAlive }
        if (!isLockStale(current.lock, env)) {
          this.leader = false
          return false
        }
        // 接管：动手前再确认锁还是刚才判定为过期的那一份，然后 rename 原子替换，等一下再读回确认。
        const again = await this.read()
        if (!again.exists || again.lock?.instanceId !== current.lock?.instanceId || again.lock?.heartbeatAt !== current.lock?.heartbeatAt || again.mtimeMs !== current.mtimeMs) {
          this.leader = false
          return false
        }
        await rename(tmp, this.path)
        consumed = true
        await this.sleep(this.settleMs)
        const back = await this.read()
        if (back.lock?.instanceId === this.instanceId) return this.#become()
        this.leader = false
        return false
      } finally {
        if (!consumed) await unlink(tmp).catch(() => {})
      }
    }
    this.leader = false
    return false
  }

  #become() {
    this.leader = true
    this.lastBeat = this.now()
    return true
  }

  /** 读回确认锁还是自己的；不是就让位。 */
  async verify() {
    if (!this.leader) return false
    const current = await this.read()
    if (current.lock?.instanceId !== this.instanceId) {
      this.leader = false
      return false
    }
    return true
  }

  async heartbeat() {
    if (!(await this.verify())) return false
    const tmp = await this.#tmp()
    try {
      await rename(tmp, this.path)
    } catch (error) {
      await unlink(tmp).catch(() => {})
      throw error
    }
    this.lastBeat = this.now()
    return true
  }

  /** 每个周期调用一次：领导者续约（到点才重写心跳），其他实例看能否接管。返回当前是否为领导者。 */
  async ensure() {
    if (this.leader) {
      if (this.now() - this.lastBeat >= this.intervalMs / 3) return this.heartbeat()
      return this.verify()
    }
    return this.tryAcquire()
  }

  /** 同步释放（供 ctx.effect 清理函数使用）：只删自己的锁。 */
  release() {
    const was = this.leader
    this.leader = false
    try {
      const lock = parseLock(readFileSync(this.path, 'utf8'))
      if (lock?.instanceId === this.instanceId) unlinkSync(this.path)
    } catch {
      // 锁不存在或已被别人接管：没有要释放的
    }
    return was
  }

  /** 当前锁的持有情况（只读，不改变状态）：{ held: 'self'|'other'|'none', fresh }。 */
  async holder() {
    const current = await this.read()
    if (!current.exists) return { held: 'none' }
    if (current.lock?.instanceId === this.instanceId) return { held: 'self' }
    const stale = isLockStale(current.lock, { now: this.now(), mtimeMs: current.mtimeMs, intervalMs: this.intervalMs, host: this.host, pid: this.pid, isPidAlive: this.isPidAlive })
    return { held: stale ? 'none' : 'other' }
  }
}
