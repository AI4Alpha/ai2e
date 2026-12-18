// 找 pnpm 并运行：优先宿主 profileContext.packageManager 发布的调用，其次 PATH，再次 DSH 自带运行时。
// 参数数组、不经 shell、超时终止、输出截断。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'

const APP_RESOURCES = [
  '/Applications/DeepSeek Harness.app/Contents/Resources',
  join(homedir(), 'Applications', 'DeepSeek Harness.app', 'Contents', 'Resources'),
]
const OUTPUT_LIMIT = 4 << 20

const executable = (f) => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile() } catch { return false } }

export function fromHost(published) {
  if (!published || typeof published !== 'object') return null
  const { command, args, env } = published
  if (typeof command !== 'string' || !command.trim() || !Array.isArray(args) || args.some((a) => typeof a !== 'string')) return null
  const vars = {}
  if (env && typeof env === 'object') for (const [k, v] of Object.entries(env)) if (typeof v === 'string') vars[k] = v
  return { command: command.trim(), prefix: [...args], env: vars, source: 'host' }
}

export function findPnpm({ published = null, env = process.env, dshHome = null } = {}) {
  const host = fromHost(published)
  if (host) return host
  for (const dir of String(env.PATH || '').split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue
    const f = join(dir, process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm')
    if (executable(f)) return { command: f, prefix: [], source: 'path' }
  }
  const deps = [...APP_RESOURCES.map((r) => join(r, 'runtime', 'primary-runtime', 'dependencies')), ...(dshHome ? [join(dshHome, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies')] : [])]
  for (const d of deps) {
    const node = join(d, 'node', 'bin', 'node')
    const mjs = join(d, 'pnpm', 'dist', 'pnpm.mjs')
    if (executable(node) && fs.existsSync(mjs)) return { command: node, prefix: [mjs], nodeDir: dirname(node), source: 'bundled' }
  }
  return null
}

export function runPnpm(pnpm, args, cwd, { env = process.env, timeoutMs = 20 * 60_000, signal } = {}) {
  const childEnv = { ...env, ...(pnpm.env || {}) }
  if (pnpm.nodeDir) childEnv.PATH = pnpm.nodeDir + delimiter + (env.PATH || '')
  return new Promise((resolve) => {
    let out = ''
    let reason = ''
    let child
    try {
      child = spawn(pnpm.command, [...pnpm.prefix, ...args], { cwd, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], shell: false, windowsHide: true })
    } catch (e) {
      resolve({ ok: false, reason: e.message, tail: '' })
      return
    }
    const take = (c) => { if (out.length < OUTPUT_LIMIT) out += c.toString('utf8').slice(0, OUTPUT_LIMIT - out.length) }
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    const kill = (why) => {
      if (!reason) reason = why
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 5000).unref()
    }
    const timer = setTimeout(() => kill('超时'), timeoutMs)
    const onAbort = () => kill('已取消')
    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', (e) => { if (!reason) reason = e.message })
    child.on('close', (code) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (!reason && code !== 0) reason = '退出码 ' + code
      resolve({ ok: !reason, reason, tail: out.trim().split('\n').slice(-20).join('\n') })
    })
  })
}
