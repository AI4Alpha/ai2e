import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ReviewBoard } from '../lib/service.js'
import { ModelSettings } from '../lib/model-settings.js'

export const OWNER = Object.freeze({ kind: 'user', userId: 'local', sessionId: null, device: 'test', via: 'remote', principal: 'owner' })
export const GUEST = Object.freeze({ kind: 'user', userId: 'local', sessionId: null, device: 'test', via: 'remote', principal: 'guest' })
export const AI = Object.freeze({ kind: 'ai', userId: null, sessionId: 's-alpha', device: 'host', via: 'tool', principal: null })

/** 可控时钟：每次读取前进 1 秒。 */
export function makeClock(start = Date.UTC(2026, 10, 20, 4, 0, 0)) {
  const state = { now: start }
  return { state, date: () => { state.now += 1000; return new Date(state.now) } }
}

/** 隔离夹具：临时 root（不碰 ~/.dsh）+ 两个工作区的 workspaceRegistry 替身。 */
export async function makeFixture(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'review-test-'))
  let board
  t.after(async () => { await board?.drainModelWork?.();await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) })
  const { workspaces: customWorkspaces, root: sharedRoot, ...boardOptions } = options
  const workspaces = customWorkspaces ?? [
    { id: 'ws-alpha', title: 'alpha', path: '/secret/alpha', sessionIds: ['s-alpha'] },
    { id: 'ws-beta', title: 'beta', path: '/secret/beta', sessionIds: ['s-beta'] },
  ]
  const registry = { list: () => workspaces.map((w) => ({ ...w })), initializeDefault: async () => workspaces[0] }
  const clock = makeClock()
  // 默认的定时扫描不启动（没有 start()），测试里需要时直接调用 board.scanner。
  board = new ReviewBoard({ root: sharedRoot ?? root, registry: () => registry, clock: clock.date, ...boardOptions })
  return { root: sharedRoot ?? root, registry, workspaces, clock, board }
}

export const COMMIT = Object.freeze({
  type: 'commit', title: 'fix: login', content: '工作区 alpha 的 1 个提交 fix: login（登录跳转修复）', reason: '提交会改变仓库历史，需要用户确认', summary: 'Fixes the login redirect.', evidence: 'diff --git …',
  action: { description: 'git commit', argv: ['git', 'commit', '-m', 'fix: login'], params: { branch: 'develop' } },
})

export async function rejects(promise, code) {
  try {
    await promise
  } catch (error) {
    if (code && error.code !== code) throw new Error('expected ' + code + ', got ' + error.code + ': ' + error.message)
    return error
  }
  throw new Error('expected rejection ' + (code ?? ''))
}

/**
 * 会话服务替身：记录新开的对话与投递；gone 里的会话投递时报 session-gone；fail 让所有投递失败（code 为错误码，可用 host.setFail 改）；
 * titles（会话 id → 标题）供 sessionTitle；exists 是 sessionExists 的结果（缺省按 gone 与已创建的对话判断）。
 */
export function makeSessionHost({ gone = new Set(), fail = null, titles = {}, exists = null } = {}) {
  const log = { created: [], delivered: [] }
  let n = 0
  let failure = fail
  const host = {
    log,
    setFail(code) { failure = code },
    async createSession({ workspaceId, title, model }) {
      n += 1
      const sessionId = 's-new-' + n
      log.created.push({ workspaceId, title, sessionId, ...(model ? { model } : {}) })
      return { sessionId }
    },
    async deliver(sessionId, text) {
      if (gone.has(sessionId)) throw Object.assign(new Error('gone'), { code: 'session-gone' })
      if (failure) throw Object.assign(new Error('fail'), { code: failure })
      log.delivered.push({ sessionId, text })
      return { messageId: 'm' + log.delivered.length }
    },
    async sessionTitle(sessionId) {
      if (titles === 'throw') throw new Error('no title')
      return titles[sessionId] ?? null
    },
    async sessionExists(sessionId) {
      if (exists) return exists(sessionId)
      return !gone.has(sessionId)
    },
  }
  return host
}

/** 真实 git 夹具（临时目录）：带上游的仓库、无上游的仓库、非 git 目录。 */
export function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_NOSYSTEM: '1' },
  })
}

export async function makeRepo(t, { upstream = true } = {}) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'review-git-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const work = join(dir, 'work')
  await mkdir(work)
  git(work, 'init', '-q', '-b', 'main')
  await writeFile(join(work, 'a.txt'), 'one\n')
  git(work, 'add', '-A')
  git(work, 'commit', '-q', '-m', 'initial')
  if (upstream) {
    git(dir, 'init', '-q', '--bare', '-b', 'main', 'origin.git')
    git(work, 'remote', 'add', 'origin', join(dir, 'origin.git'))
    git(work, 'push', '-q', '-u', 'origin', 'main')
  }
  return {
    dir, work,
    async commit(file, content, message) {
      await writeFile(join(work, file), content)
      git(work, 'add', '-A')
      git(work, 'commit', '-q', '-m', message)
      return git(work, 'rev-parse', 'HEAD').trim()
    },
    write: (file, content) => writeFile(join(work, file), content),
    git: (...args) => git(work, ...args),
  }
}

export async function makeDir(t, prefix = 'review-dir-') {
  const dir = await realpath(await mkdtemp(join(tmpdir(), prefix)))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

/** 等到条件成立（轮询，最多 ms 毫秒）。 */
export async function until(fn, ms = 3000) {
  const stop = Date.now() + ms
  for (;;) {
    const value = await fn()
    if (value) return value
    if (Date.now() > stop) throw new Error('until: timed out')
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
}

/** 模型设置已选齐的替身（不落盘）；overrides 里给 null 表示该项没选。 */
export function readyModels(overrides = {}) {
  const base = { reviewer: { provider: 'acme', model: 'small' }, describer: { provider: 'acme', model: 'small' }, session: { provider: 'acme', model: 'big' } }
  return new ModelSettings({ memory: { ...base, ...overrides } })
}

/** 宿主 llm 服务替身：listProviders / listModels（big 有三档等级、small 有两档，z1 没有等级）。 */
export const EFFORTS_BIG = [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' }]
export const EFFORTS_SMALL = [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }]
export function fakeLlm() {
  return {
    listProviders: () => [{ id: 'acme', name: 'Acme' }, { id: 'zeta', name: 'Zeta' }, { id: 'empty', name: 'Empty' }],
    listModels: async (id) => (id === 'acme'
      ? [{ id: 'small', name: 'Small', reasoning: { efforts: EFFORTS_SMALL, defaultEffort: 'low' } }, { id: 'big', name: 'Big', reasoning: { efforts: EFFORTS_BIG, defaultEffort: 'medium' } }]
      : id === 'zeta' ? [{ id: 'z1' }] : []),
  }
}
