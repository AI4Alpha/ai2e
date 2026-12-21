// DSH profile 操作（无依赖）：找 pnpm、运行 pnpm（参数数组、无 shell、超时与输出上限）、读 profile 清单、
// 判断插件的链接与登记状态、备份、只改 dsh.profile.bundles。供引导脚本 bootstrap.mjs 与 Host 的回退路径使用。
// 不读取、不写入任何凭据。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'

export const DEFAULT_APP_RESOURCES = [
  '/Applications/DeepSeek Harness.app/Contents/Resources',
  join(homedir(), 'Applications', 'DeepSeek Harness.app', 'Contents', 'Resources'),
]
const BUNDLED_NODE = ['node', 'bin', 'node']
const BUNDLED_PNPM = ['pnpm', 'dist', 'pnpm.mjs']
export const PNPM_TIMEOUT_MS = 10 * 60_000
const OUTPUT_LIMIT = 8 * 1024 * 1024

export class ProfileError extends Error {
  constructor(message, recovery) {
    super(message)
    this.recovery = recovery
  }
}

const isExecutable = (file) => {
  try {
    fs.accessSync(file, fs.constants.X_OK)
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

/**
 * 依次找：explicit（--pnpm）、PATH 上的 pnpm、DSH 应用自带（Resources/runtime/primary-runtime）、
 * DSH 数据目录中的运行时（<dshHome>/dsh-runtimes/dsh-primary-runtime）。自带的 pnpm 用同一处自带的 node 运行。
 * @returns {{command: string, prefix: string[], source: string, display: string, nodeDir?: string, env?: object} | null}
 */
export function findPnpm({ explicit = null, env = process.env, dshHome, appResources = DEFAULT_APP_RESOURCES } = {}) {
  if (explicit) {
    const file = resolve(explicit)
    if (!fs.existsSync(file)) throw new ProfileError('--pnpm 指定的文件不存在：' + file)
    if (/\.(mjs|cjs|js)$/.test(file)) return { command: process.execPath, prefix: [file], source: '--pnpm（用当前 node 运行）', display: file }
    return { command: file, prefix: [], source: '--pnpm', display: file }
  }
  for (const dir of String(env.PATH || '').split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue
    const file = join(dir, process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm')
    if (isExecutable(file)) return { command: file, prefix: [], source: 'PATH', display: file }
  }
  const bundled = [
    ...appResources.map((res) => ({ deps: join(res, 'runtime', 'primary-runtime', 'dependencies'), source: 'DSH 应用自带' })),
    ...(dshHome ? [{ deps: join(dshHome, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies'), source: 'DSH 运行时（' + dshHome + '）' }] : []),
  ]
  for (const { deps, source } of bundled) {
    const node = join(deps, ...BUNDLED_NODE)
    const mjs = join(deps, ...BUNDLED_PNPM)
    if (isExecutable(node) && fs.existsSync(mjs)) return { command: node, prefix: [mjs], source, display: node + ' ' + mjs, nodeDir: dirname(node) }
  }
  return null
}

/** 宿主在 profileContext.packageManager 发布的 pnpm 调用（{command, args, env}），逐字段校验，不合格返回 null。 */
export function pnpmFromHost(published) {
  if (!published || typeof published !== 'object' || Array.isArray(published)) return null
  const { command, args, env } = published
  if (typeof command !== 'string' || command.trim() === '') return null
  if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) return null
  const vars = {}
  if (env && typeof env === 'object' && !Array.isArray(env)) for (const [k, v] of Object.entries(env)) if (typeof v === 'string') vars[k] = v
  return { command: command.trim(), prefix: [...args], env: vars, source: 'DSH 宿主', display: command.trim() }
}

/**
 * 运行一条 pnpm 命令：参数数组、不经 shell、超时后终止、输出超过上限截断。
 * @returns {Promise<{ok: boolean, reason: string, tail: string}>}
 */
export function runPnpm(pnpm, args, cwd, { env = process.env, timeoutMs = PNPM_TIMEOUT_MS } = {}) {
  const childEnv = { ...env, ...(pnpm.env || {}) }
  if (pnpm.nodeDir) childEnv.PATH = pnpm.nodeDir + delimiter + (env.PATH || '')
  return new Promise((done) => {
    let output = ''
    let reason = ''
    let child
    try {
      child = spawn(pnpm.command, [...pnpm.prefix, ...args], { cwd, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], shell: false })
    } catch (error) {
      done({ ok: false, reason: error.message, tail: '' })
      return
    }
    const take = (chunk) => {
      if (output.length < OUTPUT_LIMIT) output += chunk.toString('utf8').slice(0, OUTPUT_LIMIT - output.length)
    }
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    const timer = setTimeout(() => {
      reason = '超时（' + Math.round(timeoutMs / 60000) + ' 分钟）'
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 5000).unref()
    }, timeoutMs)
    child.on('error', (error) => {
      if (!reason) reason = error.message
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      if (!reason && code !== 0) reason = '退出码 ' + code + (signal ? '（' + signal + '）' : '')
      done({ ok: !reason, reason, tail: output.trim().split('\n').slice(-15).join('\n') })
    })
  })
}

export function readProfile(profileDir) {
  const file = join(profileDir, 'package.json')
  const text = fs.readFileSync(file, 'utf8')
  let json
  try {
    json = JSON.parse(text)
  } catch (e) {
    throw new ProfileError('profile package.json 不是合法 JSON；未输出原文。')
  }
  const bundles = json?.dsh?.profile?.bundles
  if (!Array.isArray(bundles)) throw new ProfileError(file + ' 没有 dsh.profile.bundles，不像 DSH profile')
  return { file, text, json, bundles, deps: json.dependencies || {} }
}

const realpath = (p) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return null
  }
}

/** 插件在 profile 中的状态：依赖写法、是否指向本仓库目录、node_modules 链接是否正确、是否在插件列表。 */
export function pluginState(profileDir, profile, plugin) {
  const spec = profile.deps[plugin.name]
  const target = typeof spec === 'string' && /^(link|file):/.test(spec) ? resolve(profileDir, spec.replace(/^(link|file):/, '').replace(/^~(?=$|[\\/])/, homedir())) : null
  const pluginReal = realpath(plugin.dir)
  const specMatches = Boolean(target) && (target === plugin.dir || realpath(target) === pluginReal)
  const linkDir = join(profileDir, 'node_modules', ...plugin.name.split('/'))
  const linked = realpath(linkDir) === pluginReal
  return { spec: spec ?? null, target, specMatches, linked, inBundles: profile.bundles.includes(plugin.name), linkDir }
}

const pad = (n) => String(n).padStart(2, '0')
export const stamp = (d) => d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds())

export const PROFILE_FILES = ['package.json', 'pnpm-lock.yaml', 'cordis.patch.yml']

/** package.json（与 pnpm-lock.yaml，若有）复制为 <名称>.bak-<时间戳>，权限与原文件相同。 */
export function backupBeside(profileDir, date) {
  const made = []
  for (const name of PROFILE_FILES) {
    const src = join(profileDir, name)
    if (!fs.existsSync(src)) continue
    let dest = src + '.bak-' + stamp(date)
    for (let n = 2; fs.existsSync(dest); n++) dest = src + '.bak-' + stamp(date) + '-' + n
    fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL)
    fs.chmodSync(dest, 0o600)
    made.push(dest)
  }
  return made
}

/** 只改 dsh.profile.bundles，保留缩进、结尾换行与权限；临时文件 + rename 原子替换。 */
export function writeBundles(profileDir, update) {
  const profile = readProfile(profileDir)
  const next = update([...profile.bundles])
  profile.json.dsh.profile.bundles = next
  const indent = (profile.text.match(/^\{\r?\n([ \t]+)"/) || [])[1] || 2
  const out = JSON.stringify(profile.json, null, indent) + (profile.text.endsWith('\n') ? '\n' : '')
  const tmp = profile.file + '.tmp-' + process.pid
  fs.writeFileSync(tmp, out, { mode: fs.statSync(profile.file).mode & 0o777 })
  fs.renameSync(tmp, profile.file)
  return next
}

/** DSH 数据目录：显式参数 → $DSH_HOME → ~/.dsh。 */
export const dshHomeOf = (explicit, env = process.env) => resolve(explicit || env.DSH_HOME || join(homedir(), '.dsh'))
