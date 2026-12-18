/**
 * issue ↔ 对话映射与获取状态的持久化：`<root>/state.json`（默认 $DSH_HOME/linear-agent，未设置时 ~/.dsh/linear-agent），
 * 原子写（临时文件 + rename），DSH 重启后仍在。不含任何令牌或 Secret。
 *
 * 结构：{version: 1, machineId, projects: {<项目 id 或名>: <绝对路径>}, issues: {<issueId>: IssueRecord}, poll: {...},
 *   workflows: {<teamId>: 状态流转配置（按状态 id，见 workflow.js）},
 *   weekly: {settings?: {enabled, weekday}, enabledAt?, projects: {<Linear 项目 id>: 周报记录（见 weekly.js）}}}
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { toPortablePath } from './home-path.js'
import { dirname, isAbsolute, join } from 'node:path'

export const STATE_VERSION = 1
const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'

/** 平台对象 ID 规则：16 位密码学随机的数字与小写字母。 */
export function newId(bytes = randomBytes) {
  const raw = bytes(16)
  let out = ''
  for (let i = 0; i < 16; i++) out += ID_ALPHABET[raw[i] % 36]
  return out
}

export function defaultRoot(env = process.env) {
  const home = env.DSH_HOME && isAbsolute(env.DSH_HOME) ? env.DSH_HOME : join(homedir(), '.dsh')
  return join(home, 'linear-agent')
}

export function emptyState(machineId = newId()) {
  return {
    version: STATE_VERSION,
    machineId,
    projects: {},
    issues: {},
    workflows: {},
    poll: { lastStartedAt: null, lastFinishedAt: null, lastSuccessAt: null, lastError: null, lastSummary: null },
  }
}

/** 读入时补齐缺失字段，丢弃形状不对的记录。 */
export function normalizeState(value) {
  const base = emptyState(typeof value?.machineId === 'string' && /^[0-9a-z]{16}$/.test(value.machineId) ? value.machineId : newId())
  if (!value || typeof value !== 'object') return base
  if (value.projects && typeof value.projects === 'object') {
    // 旧文件里的绝对路径读入时改成相对主目录的写法（下次保存落盘）；主目录之外的路径保持绝对
    for (const [key, path] of Object.entries(value.projects)) {
      // 空字符串是「已从插件配置移除」的标记，原样保留
      if (path === '') { base.projects[key] = ''; continue }
      const saved = typeof path === 'string' ? toPortablePath(path, homedir()) : null
      if (saved !== null) base.projects[key] = saved
    }
  }
  if (value.issues && typeof value.issues === 'object') {
    for (const [id, record] of Object.entries(value.issues)) {
      if (record && typeof record === 'object' && record.issueId === id) base.issues[id] = { seenCommentIds: [], pending: [], ...record }
    }
  }
  if (value.poll && typeof value.poll === 'object') base.poll = { ...base.poll, ...value.poll }
  if (value.merge && typeof value.merge === 'object') base.merge = value.merge
  if (value.weekly && typeof value.weekly === 'object' && !Array.isArray(value.weekly)) {
    base.weekly = { ...value.weekly, projects: value.weekly.projects && typeof value.weekly.projects === 'object' ? value.weekly.projects : {} }
  }
  if (value.workflows && typeof value.workflows === 'object') {
    for (const [teamId, wf] of Object.entries(value.workflows)) if (wf && typeof wf === 'object' && wf.transitions) base.workflows[teamId] = wf
  }
  return base
}

export class FileStateStore {
  constructor(root) {
    this.root = root
    this.file = join(root, 'state.json')
    this.state = null
    this.queue = Promise.resolve()
  }

  async readFresh() {
    try{return normalizeState(JSON.parse(await readFile(this.file,'utf8')))}catch(error){if(error.code==='ENOENT')return this.load();throw error}
  }
  async load() {
    if (this.state) return this.state
    let parsed
    try {
      parsed = JSON.parse(await readFile(this.file, 'utf8'))
    } catch (error) {
      if (error?.code !== 'ENOENT') throw new Error(`linear-agent: 状态文件无法读取：${error.message}`)
      parsed = undefined
    }
    this.state = normalizeState(parsed)
    if (parsed === undefined) await this.save()
    return this.state
  }

  /** 串行化写入；fn 直接修改 state。 */
  update(fn) {
    const run = this.queue.then(async () => {
      const state = await this.load()
      const result = await fn(state)
      await this.save()
      return result
    })
    this.queue = run.catch(() => {})
    return run
  }

  async save() {
    await mkdir(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`
    await writeFile(tmp, `${JSON.stringify(this.state, null, 2)}\n`, { mode: 0o600 })
    await rename(tmp, this.file)
  }
}

/** 测试用内存实现，接口同 FileStateStore。 */
export class MemoryStateStore {
  constructor(initial) {
    this.state = normalizeState(initial)
    this.saves = 0
    this.queue = Promise.resolve()
  }

  async readFresh() { return structuredClone(this.state) }
  async load() {
    return this.state
  }

  update(fn) {
    const run = this.queue.then(async () => {
      const result = await fn(this.state)
      this.saves += 1
      return result
    })
    this.queue = run.catch(() => {})
    return run
  }
}
