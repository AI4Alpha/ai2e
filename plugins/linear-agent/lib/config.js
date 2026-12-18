/**
 * 插件行配置（cordis.patch.yml）解析。Client ID / Secret 不在配置里：在页面填写，存 DSH 凭据。
 */
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import { toPortablePath } from './home-path.js'
import { DEFAULTS } from './coordinator.js'
import { defaultWorkflow } from './workflow.js'
import { DEFAULT_SCOPES, normalizeScopes } from './auth.js'
import { defaultRoot } from './store.js'
import { DEFAULT_INTERVAL_SECONDS, normalizeInterval } from './poller.js'
import { weeklyConfig } from './weekly.js'

const str = (value, fallback) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback)

/** 状态名列表：数组或逗号分隔字符串；去空、去重（不区分大小写）。 */
export function stateList(value, fallback) {
  if (value === undefined || value === null) return [...fallback]
  const list = Array.isArray(value) ? value : String(value).split(',')
  const out = []
  for (const item of list) {
    const name = String(item ?? '').trim()
    if (name !== '' && !out.some((n) => n.toLowerCase() === name.toLowerCase())) out.push(name)
  }
  return out
}

export function resolveConfig(raw, env = process.env) {
  const value = raw && typeof raw === 'object' ? raw : {}
  const root = str(value.root, defaultRoot(env))
  if (!isAbsolute(root)) throw new TypeError('linear-agent: config.root 必须是绝对路径')
  const projects = {}
  if (value.projects && typeof value.projects === 'object' && !Array.isArray(value.projects)) {
    for (const [key, path] of Object.entries(value.projects)) {
      const saved = typeof path === 'string' ? toPortablePath(path, homedir()) : null
      if (saved === null) throw new TypeError(`linear-agent: config.projects.${key} 必须是绝对路径，或相对主目录的路径（如 ~/Project/repo）`)
      projects[key] = saved
    }
  }
  // 状态流转默认值（按名称；兼容旧键），第一次拿到团队状态目录时解析成 id 保存，之后在页面编辑
  const workflow = defaultWorkflow(value)
  const methods = ['squash', 'merge', 'rebase']
  const mergeMethod = str(value.mergeMethod, DEFAULTS.mergeMethod)
  if (!methods.includes(mergeMethod)) throw new TypeError(`linear-agent: config.mergeMethod 只能是 ${methods.join(' / ')}`)
  return {
    root,
    enabled: value.enabled !== false,
    intervalSeconds: value.intervalSeconds === undefined ? DEFAULT_INTERVAL_SECONDS : normalizeInterval(value.intervalSeconds),
    scopes: value.scopes === undefined ? [...DEFAULT_SCOPES] : normalizeScopes(value.scopes),
    projects,
    workflow,
    githubCli: value.githubCli !== false,
    autoMerge: value.autoMerge !== false,
    mergeMethod,
    mergeBaseBranches: stateList(value.mergeBaseBranches, DEFAULTS.mergeBaseBranches),
    excludeLabels: stateList(value.excludeLabels, DEFAULTS.excludeLabels),
    maxContinuations: value.maxContinuations === undefined ? DEFAULTS.maxContinuations : Math.max(0, Math.min(10, Math.round(Number(value.maxContinuations) || 0))),
    workpadHeading: str(value.workpadHeading, DEFAULTS.workpadHeading),
    machineLabel: str(value.machineLabel, ''),
    // 项目周报默认设置（页面保存的优先）：{enabled, weekday: 1–7（周一–周日）}，发布时刻固定 UTC 00:00
    weeklyReport: weeklyConfig(value.weeklyReport),
  }
}
