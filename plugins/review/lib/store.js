/**
 * 审核单存储：<root>/<工作区目录>/<审核单 id>.json，每份审核单一个文件（含全部轮次）。
 * root 默认 $DSH_HOME/review（未设置时 ~/.dsh/review），与插件源码位置无关；工作区目录名取自 DSH 工作区的不可变 id。
 * 新建用独占创建（wx）做 ID 碰撞检测，碰撞时重新生成；修改在同一审核单上串行、原子替换。
 */
import { mkdir, open, readFile, readdir, rename, rm, writeFile, lstat, link, unlink } from 'node:fs/promises'
import { createHash, randomBytes } from 'node:crypto'
import { homedir, hostname } from 'node:os'
import { isAbsolute, join, resolve, relative } from 'node:path'
import { internal, invalid, notFound } from './errors.js'
import { isId, newId } from './ids.js'
import { isReview } from './model.js'
import { setTimeout as delay } from 'node:timers/promises'
import { AsyncLocalStorage } from 'node:async_hooks'

const LIST_CACHE_MS = 5000
const PROCESS_INSTANCE = randomBytes(16).toString('hex')
const MAX_CREATE_ATTEMPTS = 16
const ownerValid=o=>o && o.format==='workbench-review-lock@1' && Number.isSafeInteger(o.pid) && o.pid>0 && typeof o.host==='string' && o.host.length>0 && /^[a-f0-9]{32}$/.test(o.processInstance) && /^[a-f0-9]{32}$/.test(o.token) && typeof o.createdAt==='string' && Number.isFinite(Date.parse(o.createdAt))
const sameInode=(a,b)=>a.dev===b.dev&&a.ino===b.ino
async function lockSnapshot(path){try{const inode=await lstat(path);if(!inode.isDirectory()||inode.isSymbolicLink())return null;const owner=JSON.parse(await readFile(join(path,'owner.json'),'utf8'));return ownerValid(owner)?{inode,owner}:null}catch{return null}}
async function syncDir(path){const h=await open(path,'r');try{await h.sync()}finally{await h.close()}}
const SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/

export function defaultRoot(env = process.env) {
  const home = env.DSH_HOME && isAbsolute(env.DSH_HOME) ? env.DSH_HOME : join(homedir(), '.dsh')
  return join(home, 'review')
}

/** 工作区 id → 目录名：普通 id 原样使用，含路径分隔符等字符时用哈希，永不逃出 root。 */
export function workspaceSegment(workspaceId) {
  if (typeof workspaceId !== 'string' || workspaceId === '') throw invalid('缺少 workspaceId')
  if (SEGMENT_RE.test(workspaceId) && !workspaceId.includes('..')) return workspaceId
  return 'x-' + createHash('sha256').update(workspaceId).digest('hex').slice(0, 32)
}

/** 同一审核单的修改严格串行（同一进程内共享队列）。 */
const queues = new Map()
const workspaceLocks = new AsyncLocalStorage()
function runExclusive(key, task) {
  const previous = queues.get(key) ?? Promise.resolve()
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const tail = previous.then(() => gate)
  queues.set(key, tail)
  return previous.then(task).finally(() => {
    release()
    if (queues.get(key) === tail) queues.delete(key)
  })
}

async function writeAtomic(path, value) {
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

export class ReviewStore {
  /** @param {{root?: string, generateId?: () => string}} options generateId 仅供测试注入（制造碰撞）。 */
  constructor({ root = defaultRoot(), generateId = newId, lockWaitMs = 5000, probePid = pid => process.kill(pid,0) } = {}) {
    this.root = root
    this.generateId = generateId
    this.lockWaitMs = lockWaitMs
    this.listCache = new Map()
    this.writeGeneration = 0
    this.probePid = probePid
  }

  dir(workspaceId) {
    return join(this.root, workspaceSegment(workspaceId))
  }

  file(workspaceId, id) {
    if (!isId(id)) throw invalid('审核单 id 格式无效')
    return join(this.dir(workspaceId), id + '.json')
  }

  /** Ownership-aware cross-process lock; only proven dead same-host owners are quarantined. */
  workspaceExclusive(workspaceId, task) {
    return this.#exclusive(workspaceId, async () => { try { return await task() } finally { this.writeGeneration++; this.listCache.delete(workspaceId) } })
  }
  #exclusive(workspaceId, task) {
    const dir=this.dir(workspaceId),inherited=workspaceLocks.getStore()
    if (inherited?.dir === dir && inherited.active) return task()
    return runExclusive(dir + ':slots', async () => {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const lock = join(dir, '.slots.lock'), guard = join(dir, '.slots.guard')
      const deadline = Date.now() + this.lockWaitMs
      const critical = async fn => {
        const guardDeadline=Date.now()+this.lockWaitMs
        for (;;) {
          try { await mkdir(guard,{mode:0o700});break } catch(error) {
            if(error.code!=='EEXIST')throw error
            if(Date.now()>=guardDeadline)throw internal('审核锁正被检查，稍后重试',{reason:'SLOT_GUARD_LOCKED'})
            await delay(10)
          }
        }
        const own=await lstat(guard)
        try{return await fn()}finally{try{const current=await lstat(guard);if(sameInode(own,current))await rm(guard,{recursive:true,force:false})}catch(error){if(error.code!=='ENOENT')throw error}}
      }
      let ownership
      for (;;) {
        ownership=await critical(async()=>{
          try {
            await mkdir(lock,{mode:0o700})
            const inode=await lstat(lock),owner={format:'workbench-review-lock@1',pid:process.pid,host:hostname(),processInstance:PROCESS_INSTANCE,token:randomBytes(16).toString('hex'),createdAt:new Date().toISOString()}
            const handle=await open(join(lock,'owner.json'),'wx',0o600)
            try{await handle.writeFile(JSON.stringify(owner)+'\n','utf8');await handle.sync()}finally{await handle.close()}
            await syncDir(lock);await syncDir(dir)
            return {inode,owner}
          } catch(error) {if(error.code!=='EEXIST')throw error}
          const observed=await lockSnapshot(lock)
          if(!observed||observed.owner.host!==hostname())return null
          try{this.probePid(observed.owner.pid);return null}catch(error){if(error.code!=='ESRCH')return null}
          const current=await lockSnapshot(lock)
          if(!current||!sameInode(current.inode,observed.inode)||current.owner.token!==observed.owner.token||current.owner.processInstance!==observed.owner.processInstance)return null
          await rename(lock,join(dir,'.slots.lock.orphan-'+observed.owner.token+'-'+randomBytes(6).toString('hex')))
          await syncDir(dir)
          return null
        })
        if(ownership)break
        if(Date.now()>=deadline)throw internal('审核对象正在更新，稍后重试',{reason:'SLOT_LOCKED'})
        await delay(10)
      }
      const token = { dir, active: true }
      try { return await workspaceLocks.run(token, task) } finally {
        token.active=false
        await critical(async()=>{
          const current=await lockSnapshot(lock)
          if(!current||!sameInode(current.inode,ownership.inode)||current.owner.token!==ownership.owner.token||current.owner.processInstance!==PROCESS_INSTANCE)return
          const released=join(dir,'.slots.lock.release-'+ownership.owner.token)
          await rename(lock,released);await syncDir(dir)
          await rm(released,{recursive:true,force:false})
        })
      }
    })
  }

  /** 新建：build(id) 返回审核单；id 与已有文件冲突时换一个再试。 */
  create(workspaceId, build) { return this.workspaceExclusive(workspaceId, () => this.createLocked(workspaceId, build)) }

  async createLocked(workspaceId, build) {
    const dir = this.dir(workspaceId)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    for (let attempt = 0; attempt < MAX_CREATE_ATTEMPTS; attempt += 1) {
      const id = this.generateId()
      if (!isId(id)) throw internal('生成的审核单 id 不符合规则')
      const review = build(id)
      try {await this.safeArchivePath(this.purgedFile(workspaceId,id));await lstat(this.purgedFile(workspaceId,id));continue}catch(error){if(error.code!=='ENOENT')throw error}
      try {await this.safeArchivePath(this.archiveFile(workspaceId,id));await lstat(this.archiveFile(workspaceId,id));continue}catch(error){if(error.code!=='ENOENT')throw error}
      try {
        await writeFile(join(dir, id + '.json'), JSON.stringify(review, null, 2) + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o600 })
        return review
      } catch (error) {
        if (error && error.code === 'EEXIST') continue
        throw error
      }
    }
    throw internal('多次生成的审核单 id 都已存在')
  }

  purgedFile(workspaceId,id) { if(!isId(id))throw invalid('审核单 id 格式无效');return join(this.root,'_purged',workspaceSegment(workspaceId),id) }
  async listArchived(workspaceId) {
    const dir=join(this.root,'_archive',workspaceSegment(workspaceId));await this.safeArchivePath(dir)
    let names;try{names=await readdir(dir)}catch(error){if(error.code==='ENOENT')return [];throw error}
    const rows=[]
    for(const name of names){const id=name.endsWith('.json')?name.slice(0,-5):'';if(!isId(id))continue
      try{const path=this.archiveFile(workspaceId,id);await this.safeArchivePath(path);const stat=await lstat(path);if(!stat.isFile()||stat.isSymbolicLink())continue;const value=JSON.parse(await readFile(path,'utf8'));if(isReview(value,id)&&value.workspaceId===workspaceId)rows.push({...value,archived:true})}catch{}
    }
    return rows
  }
  async purgeRecord(workspaceId,id,{expected,eligible,verify}={}) {
    return this.workspaceExclusive(workspaceId,async()=>{
      const path=this.archiveFile(workspaceId,id),active=this.file(workspaceId,id),marker=this.purgedFile(workspaceId,id)
      await this.safeArchivePath(path);await this.safeArchivePath(active);await this.safeArchivePath(marker)
      const activeAbsent=async()=>{try{await lstat(active);return false}catch(error){if(error.code==='ENOENT')return true;throw error}}
      if(!(await activeAbsent()))return false
      const initial=await lstat(path);if(!initial.isFile()||initial.isSymbolicLink()||initial.nlink!==1)return false
      const original=await readFile(path,'utf8'),value=JSON.parse(original)
      if(!isReview(value,id)||value.workspaceId!==workspaceId)return false
      const snapshot={...value,archived:true}
      if(JSON.stringify(snapshot)!==JSON.stringify(expected)||typeof eligible!=='function'||!(await eligible(snapshot))||(verify&&!(await verify())))return false
      const reservedDir=join(this.root,'_purged',workspaceSegment(workspaceId))
      await mkdir(reservedDir,{recursive:true,mode:0o700});await this.safeArchivePath(marker)
      try{const handle=await open(marker,'wx',0o600);try{await handle.sync()}finally{await handle.close()}}catch(error){if(error.code!=='EEXIST')throw error;const existing=await lstat(marker);if(!existing.isFile()||existing.isSymbolicLink()||existing.size!==0)throw invalid('删除 ID 保留标记冲突')}
      await syncDir(reservedDir);await syncDir(join(this.root,'_purged'));await syncDir(this.root)
      if(verify&&!(await verify()))return false
      if(!(await activeAbsent()))return false
      const current=await lstat(path)
      if(!current.isFile()||current.isSymbolicLink()||current.nlink!==1||!sameInode(initial,current)||original!==await readFile(path,'utf8'))return false
      // Recheck activity after durable marker creation and final filesystem reads.
      if(!(await eligible(snapshot)))return false
      if(verify&&!(await verify()))return false
      if(!(await activeAbsent()))return false
      const final=await lstat(path)
      if(!final.isFile()||final.isSymbolicLink()||final.nlink!==1||!sameInode(initial,final)||original!==await readFile(path,'utf8'))return false
      await unlink(path);await syncDir(join(this.root,'_archive',workspaceSegment(workspaceId)));return true
    })
  }
  archiveFile(workspaceId,id) { if(!isId(id))throw invalid('审核单 id 格式无效');return join(this.root,'_archive',workspaceSegment(workspaceId),id+'.json') }
  async safeArchivePath(path) {
    const root=resolve(this.root),rel=relative(root,resolve(path));if(rel.startsWith('..')||isAbsolute(rel))throw invalid('归档路径超出审核根目录');const parts=['',...rel.split('/').filter(Boolean)];let current=root
    for(const part of parts){current=join(current,part);try{const stat=await lstat(current);if(stat.isSymbolicLink())throw invalid('归档路径不允许符号链接')}catch(error){if(error.code==='ENOENT')continue;throw error}}
  }
  async archiveRecord(workspaceId,id,{expected,eligible,verify}={}) {
    return this.workspaceExclusive(workspaceId,async()=>{
      const source=this.file(workspaceId,id),target=this.archiveFile(workspaceId,id)
      await this.safeArchivePath(source);await this.safeArchivePath(target)
      const current=await this.get(workspaceId,id,{activeOnly:true})
      if(JSON.stringify(current)!==JSON.stringify(expected)||typeof eligible!=='function'||!(await eligible(current))||(verify&&!(await verify())))return false
      await mkdir(join(this.root,'_archive',workspaceSegment(workspaceId)),{recursive:true,mode:0o700})
      await this.safeArchivePath(target)
      const inode=await lstat(source)
      if(!inode.isFile()||inode.isSymbolicLink())throw invalid('审核单不是普通文件')
      let createdLink=false
      try{await link(source,target);createdLink=true}catch(error){if(error.code!=='EEXIST')throw error;const archived=await lstat(target);if(!sameInode(inode,archived))throw invalid('归档目标已存在，不覆盖')}
      const again=await lstat(source),stored=await lstat(target)
      if(!sameInode(inode,again)||!sameInode(inode,stored))throw invalid('归档对象已变化')
      // Persist the archive directory and newly created parent links before removing the source entry.
      await syncDir(join(this.root,'_archive',workspaceSegment(workspaceId)));await syncDir(join(this.root,'_archive'));await syncDir(this.root)
      if(verify&&!(await verify())){if(createdLink){const own=await lstat(target);if(sameInode(own,inode)){await unlink(target);await syncDir(join(this.root,'_archive',workspaceSegment(workspaceId)))}}return false}
      await unlink(source);await syncDir(this.dir(workspaceId));return true
    })
  }
  async get(workspaceId, id, {activeOnly=false}={}) {
    let text,archived=false
    try {
      text = await readFile(this.file(workspaceId, id), 'utf8')
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        if(activeOnly)throw notFound('审核单不存在或已归档，仅可读取历史', { reviewId: id })
        const target=this.archiveFile(workspaceId,id);await this.safeArchivePath(target)
        try{text=await readFile(target,'utf8');archived=true}catch(other){if(other.code==='ENOENT')throw notFound('审核单不存在', {reviewId:id});throw other}
      } else throw error
    }
    let value
    try {
      value = JSON.parse(text)
    } catch {
      throw internal('审核单文件已损坏', { reviewId: id })
    }
    if (!isReview(value, id) || value.workspaceId !== workspaceId) throw internal('审核单文件已损坏', { reviewId: id })
    return archived?{...value,archived:true}:value
  }

  /** 读出、交给 mutate(review) 得到新版本、原子写回；mutate 抛错则不写。 */
  update(workspaceId, id, mutate) {
    const path = this.file(workspaceId, id)
    return this.workspaceExclusive(workspaceId, () => runExclusive(path, async () => {
      const next = await mutate(await this.get(workspaceId, id, {activeOnly:true}))
      await writeAtomic(path, next)
      return next
    }))
  }

  /** 一个工作区的全部审核单（损坏的文件跳过），最近更新在前。 */
  /**
   * Parsed records are cached per workspace for a few seconds and dropped by every in-process write (update, create, archive, purge).
   * A cache hit saves one open/read/parse per record (hundreds per poll, seconds on a busy host). Writes by another process show up
   * after at most LIST_CACHE_MS; decisions and lifecycle code read through get()/update(), which never use the cache.
   * { fresh: true } bypasses it.
   */
  async list(workspaceId, { fresh = false } = {}) {
    const hit = !fresh && this.listCache.get(workspaceId)
    if (hit && Date.now() - hit.at < LIST_CACHE_MS) return hit.rows.slice()
    const generation = this.writeGeneration
    const rows = await this.#listUncached(workspaceId)
    if (generation === this.writeGeneration) this.listCache.set(workspaceId, { at: Date.now(), rows })
    return rows.slice()
  }

  async #listUncached(workspaceId) {
    let names
    try {
      names = await readdir(this.dir(workspaceId))
    } catch (error) {
      if (error && error.code === 'ENOENT') return []
      throw error
    }
    const ids = names.filter(name => name.endsWith('.json') && isId(name.slice(0, -'.json'.length))).map(name => name.slice(0, -'.json'.length))
    const out = []
    // Read in parallel batches: the host's file I/O has high per-call latency, so sequential reads of hundreds of records cost seconds.
    for (let i = 0; i < ids.length; i += 24) {
      const batch = await Promise.all(ids.slice(i, i + 24).map(id => this.get(workspaceId, id, {activeOnly:true}).catch(() => null)))
      for (const review of batch) if (review) out.push(review)
    }
    return out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
  }
}
