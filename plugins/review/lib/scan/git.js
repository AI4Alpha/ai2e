/**
 * 扫描用的 git 调用：参数数组、不经 shell、带超时与输出上限；只读，不 fetch、不访问网络。
 * - GIT_OPTIONAL_LOCKS=0：git status 不为刷新索引去抢锁，不干扰用户正在进行的 git 操作；
 * - GIT_TERMINAL_PROMPT=0、-c core.fsmonitor=false：不弹出认证提示，也不执行仓库配置里的 fsmonitor 钩子；
 * - 子进程只继承 PATH/HOME 等必要变量，不把整个环境交给 git。
 * 返回 { ok, code, stdout, stderr, truncated, timedOut, error }，从不抛异常。
 */
import { spawn } from 'node:child_process'

export const GIT_TIMEOUT_MS = 15_000
export const GIT_MAX_BYTES = 256 * 1024

const ENV_KEYS = ['PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'TMPDIR', 'TEMP', 'TMP']

export function gitEnv(source = process.env) {
  const env = { GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C' }
  for (const key of ENV_KEYS) if (typeof source[key] === 'string') env[key] = source[key]
  return env
}

const PREFIX = ['-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false']

/** 通用的只读子进程调用（git 与 gh 共用）：参数数组、不经 shell、超时与输出上限；从不抛异常。 */
export function createRunner({ command, prefix = [], env, timeoutMs, maxBytes, spawnFn = spawn }) {
  return function run(args, { cwd, timeoutMs: limit = timeoutMs } = {}) {
    return new Promise((resolve) => {
      let child
      try {
        child = spawnFn(command, [...prefix, ...args], { cwd, env, shell: false, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
      } catch (error) {
        resolve({ ok: false, code: null, stdout: '', stderr: '', truncated: false, timedOut: false, error: String(error?.code ?? 'spawn') })
        return
      }
      const out = []
      let size = 0
      let stderr = ''
      let truncated = false
      let timedOut = false
      let settled = false
      const finish = (result) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ stdout: Buffer.concat(out).toString('utf8'), stderr: stderr.slice(0, 2000), truncated, timedOut, error: null, ...result })
      }
      const timer = setTimeout(() => {
        timedOut = true
        child.kill('SIGKILL')
      }, Math.max(1, limit))
      child.stdout.on('data', (chunk) => {
        if (truncated) return
        const room = maxBytes - size
        if (chunk.length > room) {
          out.push(chunk.subarray(0, Math.max(0, room)))
          size = maxBytes
          truncated = true
          child.kill('SIGKILL')
        } else {
          out.push(chunk)
          size += chunk.length
        }
      })
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 2000) stderr += chunk.toString('utf8')
      })
      child.on('error', (error) => finish({ ok: false, code: null, error: String(error?.code ?? 'spawn') }))
      // A timer that fires after the process exits but before its streams close still counts: timedOut implies not ok.
      child.on('close', (code) => finish({ ok: !timedOut && (code === 0 || truncated), code }))
    })
  }
}

export function createGit({ timeoutMs = GIT_TIMEOUT_MS, maxBytes = GIT_MAX_BYTES, spawnFn = spawn, env = gitEnv() } = {}) {
  return createRunner({ command: 'git', prefix: PREFIX, env, timeoutMs, maxBytes, spawnFn })
}
