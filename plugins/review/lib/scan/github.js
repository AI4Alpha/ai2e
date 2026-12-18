/**
 * 未合并 PR 的只读检查（默认关闭，行配置 scan.githubPrs: true 才扫）。
 * 仓库规则不允许在未经授权时访问系统钥匙串，而 gh 的令牌可能存在钥匙串里，所以只在用户明确开启后才调用 gh，并且只读：
 * gh pr list --state open --author @me --json …（参数数组、不经 shell、20 秒超时、输出上限 1 MiB）。
 * 不读取、不打印、不保存令牌，也不把任何令牌放进命令行或环境（子进程环境只有必要变量，gh 自己用它已登录的凭据）。
 * gh 不可用、未登录、不是 GitHub 仓库、输出不是预期的 JSON：不抛异常，返回 skipped / gh-unavailable，调用方对失败的工作区退避 30 分钟。
 * 草稿 PR 不建审核单。一个工作区的所有 PR 合成一张申请（buildPrObject）：PR 有增减或新提交时同一张改版本；一个都不剩（合并、关闭）时由调用方撤销；列表被 --limit 截断时不撤销。
 */
import { createHash } from 'node:crypto'
import { createRunner } from './git.js'
import { cap, clean } from './inspect.js'
import { scanLead } from './describe.js'

export const GH_TIMEOUT_MS = 20_000
export const GH_MAX_BYTES = 1024 * 1024
export const GH_BACKOFF_MS = 30 * 60_000
export const PR_LIMIT = 20
export const PR_FIELDS = 'number,title,url,headRefName,headRefOid,isDraft,reviewDecision,mergeable,statusCheckRollup'
export const PR_ARGS = Object.freeze(['pr', 'list', '--state', 'open', '--author', '@me', '--json', PR_FIELDS, '--limit', String(PR_LIMIT)])
export const MERGE_METHOD_NOTE = '由用户在通过时的意见里指定，默认 squash'

const ENV_KEYS = ['PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'TMPDIR', 'TEMP', 'TMP', 'XDG_CONFIG_HOME', 'GH_CONFIG_DIR', 'APPDATA']

/** 子进程环境：只含必要变量，不转发 GH_TOKEN、GITHUB_TOKEN 等任何令牌；关闭交互提示。 */
export function ghEnv(source = process.env) {
  const env = { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_SPINNER_DISABLED: '1', GH_PAGER: 'cat', NO_COLOR: '1', LC_ALL: 'C' }
  for (const key of ENV_KEYS) if (typeof source[key] === 'string') env[key] = source[key]
  return env
}

export function createGh({ timeoutMs = GH_TIMEOUT_MS, maxBytes = GH_MAX_BYTES, spawnFn, env = ghEnv() } = {}) {
  return createRunner({ command: 'gh', prefix: [], env, timeoutMs, maxBytes, ...(spawnFn ? { spawnFn } : {}) })
}

const sha = (text) => createHash('sha256').update(text).digest('hex').slice(0, 10)

/** https://github.com/owner/repo/pull/12 → 'owner/repo'；认不出时用 URL 摘要。 */
export function repoOf(url) {
  const match = /^https?:\/\/[^/]+\/([^/]+)\/([^/]+)\/pull\/\d+/i.exec(String(url ?? ''))
  return match ? clean(match[1] + '/' + match[2], 120) : 'url-' + sha(String(url ?? ''))
}

const PASS = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED'])
const FAIL = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR'])

/** statusCheckRollup → { pass, fail, pending, failed: [名称] }。CheckRun 看 status/conclusion，StatusContext 看 state。 */
export function summarizeChecks(rollup) {
  const out = { pass: 0, fail: 0, pending: 0, failed: [] }
  for (const item of Array.isArray(rollup) ? rollup : []) {
    if (!item || typeof item !== 'object') continue
    const verdict = String(item.conclusion || item.state || '').toUpperCase()
    const done = item.status === undefined || String(item.status).toUpperCase() === 'COMPLETED'
    if (done && PASS.has(verdict)) out.pass += 1
    else if (done && FAIL.has(verdict)) { out.fail += 1; out.failed.push(clean(item.name || item.context || '未命名检查', 80)) }
    else out.pending += 1
  }
  return out
}

export function describeChecks(checks) {
  const total = checks.pass + checks.fail + checks.pending
  return total === 0 ? '没有检查' : '检查：通过 ' + checks.pass + '、失败 ' + checks.fail + '、进行中 ' + checks.pending
}

const DECISIONS = { APPROVED: '已批准', CHANGES_REQUESTED: '要求修改', REVIEW_REQUIRED: '待评审' }
const MERGEABLE = { MERGEABLE: '可合并', CONFLICTING: '有冲突', UNKNOWN: '合并状态未知' }

const MAX_SHOWN_PRS = 5
const prLine = (pr) => '#' + pr.number + '「' + pr.title + '」（' + pr.repo + '，分支 ' + pr.branch + '，提交 ' + pr.oid.slice(0, 7) + '；' + describeChecks(pr.checks) + '，' + pr.decision + '，' + pr.mergeable + '）'

/**
 * 一个工作区的所有未合并非草稿 PR 合成一张申请（key 为 pr:all:<各 PR 编号与 head 的哈希>：有 PR 新增、合并、关闭或有新提交时 key 变，
 * 在同一张申请上改版本；一个都不剩时撤销）。
 */
export function buildPrObject(list, lead) {
  const prs = list.slice().sort((x, y) => x.number - y.number)
  const hash = sha(prs.map((pr) => pr.repo + '#' + pr.number + ':' + pr.oid).join('\n'))
  const first = prs[0]
  const failed = prs.flatMap((pr) => pr.checks.failed.slice(0, 5).map((name) => '#' + pr.number + ' ' + name))
  const methods = '合并方式不预设，' + MERGE_METHOD_NOTE + '；不绕过未通过的检查'
  return {
    type: 'pr_merge',
    key: 'pr:all:' + hash,
    title: prs.length === 1 ? '合并 PR #' + first.number + '：' + first.title : '合并 ' + prs.length + ' 个 PR：' + prs.slice(0, 3).map((pr) => '#' + pr.number).join('、') + (prs.length > 3 ? ' 等' : ''),
    summary: prs.length === 1
      ? [first.repo + ' 的 PR #' + first.number + '「' + first.title + '」', '分支：' + first.branch + '（' + first.oid.slice(0, 7) + '），非草稿', describeChecks(first.checks), '评审：' + first.decision, first.mergeable, ...(first.url ? ['链接：' + first.url] : [])].join('；') + '。'
      : '你名下有 ' + prs.length + ' 个未合并的非草稿 PR：' + prs.map(prLine).join('；') + '。',
    evidence: failed.length > 0 ? '失败的检查：\n' + failed.slice(0, 10).join('\n') : '',
    content: cap(prs.length === 1
      ? first.repo + ' 的 PR #' + first.number + '「' + first.title + '」（分支 ' + first.branch + '，提交 ' + first.oid.slice(0, 7) + '）的合并；' + describeChecks(first.checks) + '，' + first.decision + '。'
      : '共 ' + prs.length + ' 个未合并 PR：' + prs.slice(0, MAX_SHOWN_PRS).map(prLine).join('；') + (prs.length > MAX_SHOWN_PRS ? '；…另有 ' + (prs.length - MAX_SHOWN_PRS) + ' 个' : '')),
    reason: lead + '发现你名下有' + (prs.length === 1 ? '这个' : ' ' + prs.length + ' 个') + '未合并的非草稿 PR；合并会改变目标分支，需要你确认后再由 AI 执行。',
    related: prs.slice(0, 10).map((pr) => ({ kind: 'pr', label: pr.repo + '#' + pr.number, ...(pr.url ? { url: pr.url } : {}) })),
    action: prs.length === 1
      ? { description: '合并该 PR：在该工作区的仓库里用 gh 合并 ' + first.repo + '#' + first.number + '；' + methods + '。', params: { pr: first.number, repo: first.repo, method: MERGE_METHOD_NOTE } }
      : { description: '合并这 ' + prs.length + ' 个 PR（逐个在该工作区的仓库里用 gh 合并，按编号顺序）；' + methods + '；用户通过时可在意见里排除其中某些。', params: { prs: prs.slice(0, 20).map((pr) => pr.repo + '#' + pr.number).join(', '), count: prs.length, method: MERGE_METHOD_NOTE } },
  }
}

/**
 * @param {(args: string[], options?: object) => Promise<{ok: boolean, stdout: string, truncated: boolean}>} gh
 * @returns {Promise<{status: 'ok'|'skipped', reason?: string, checked: string[], notes: Record<string, string>, objects: object[]}>}
 */
export async function inspectPrs(gh, workspace, { scannedAt = Date.now() } = {}) {
  const none = { checked: [], notes: {}, objects: [] }
  if (typeof workspace.path !== 'string' || workspace.path === '') return { ...none, status: 'skipped', reason: 'gh-unavailable', notes: { prs: 'gh-unavailable' } }
  const result = await gh([...PR_ARGS], { cwd: workspace.path })
  let list = null
  if (result.ok && !result.truncated) {
    try {
      list = JSON.parse(result.stdout)
    } catch {
      list = null
    }
  }
  if (!Array.isArray(list)) return { ...none, status: 'skipped', reason: 'gh-unavailable', notes: { prs: 'gh-unavailable' } }
  const prs = []
  for (const pr of list) {
    if (!pr || typeof pr !== 'object' || pr.isDraft === true) continue
    const number = pr.number
    const oid = typeof pr.headRefOid === 'string' ? pr.headRefOid.trim().toLowerCase() : ''
    if (!Number.isInteger(number) || number <= 0 || !/^[0-9a-f]{7,64}$/.test(oid) || typeof pr.title !== 'string') continue
    const url = typeof pr.url === 'string' && /^https?:\/\/\S+$/i.test(pr.url) ? pr.url.slice(0, 500) : ''
    prs.push({
      number, oid, url, repo: repoOf(pr.url), title: clean(pr.title, 100), branch: clean(pr.headRefName, 120),
      checks: summarizeChecks(pr.statusCheckRollup),
      decision: DECISIONS[pr.reviewDecision] ?? (pr.reviewDecision ? clean(pr.reviewDecision, 40) : '无评审结论'),
      mergeable: MERGEABLE[pr.mergeable] ?? '合并状态未知',
    })
  }
  const objects = prs.length > 0 ? [buildPrObject(prs, scanLead(workspace, scannedAt))] : []
  // 列表被 --limit 截断时不知道有没有更多：不把「不在列表里」当成已合并，所以不声明检查过。
  const complete = list.length < PR_LIMIT
  return { status: 'ok', checked: complete ? ['pr_merge'] : [], notes: complete ? {} : { prs: 'limit-reached' }, objects }
}
