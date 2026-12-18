/**
 * 没有关联 PR 的完成交接（直接推送分支的仓库，如 workbench 的 develop）：Auto Review 下确认交接时列出的提交
 * 已经在远端分支上、GitHub 检查没有失败，再转 Done。
 * - prepare：交接时在 issue 工作目录里用本地 git 把提交解析成完整 SHA，读出 origin 对应的 GitHub 仓库与当前分支（不访问网络）；
 * - read：每轮用 gh api 只读查询提交是否已在远端分支（compare）与提交的 check runs。参数数组、无 shell、超时与输出上限，
 *   使用 gh 已配置的认证，不读取或打印令牌；失败时给出「未知」，保持 Auto Review 下一轮再试。
 * 判定（deliveryVerdict）：没有提交或全部已推送且检查成功 / 没有检查 → delivered（转 Done）；检查失败 → checks-failed（退回 Rework）；
 * 还没推送 → not-pushed；检查进行中 → pending；查不到 → unknown（后三种保持 Auto Review）。
 */
import { execFile as nodeExecFile } from 'node:child_process'

const SHA_RE = /^[0-9a-f]{7,40}$/i
const FULL_SHA_RE = /^[0-9a-f]{40}$/
const BRANCH_RE = /^[\w.][\w./-]*$/
const REMOTE_RE = /^(?:https:\/\/(?:[^@/\s]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i
const NAME_RE = /^[\w.-]+$/

/** origin 地址 → GitHub 仓库（只认 github.com）。 */
export function parseGithubRemote(url) {
  const m = REMOTE_RE.exec(String(url ?? '').trim())
  return m ? { owner: m[1], repo: m[2] } : null
}

/**
 * 交接时传入的提交号：去空、去重，必须是 7–40 位十六进制。
 * @returns {string[]}
 */
export function normalizeCommits(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new TypeError('commits 必须是提交号数组')
  const out = []
  for (const item of value) {
    const sha = String(item ?? '').trim().toLowerCase()
    if (sha === '') continue
    if (!SHA_RE.test(sha)) throw new TypeError(`提交号「${String(item).slice(0, 60)}」不是 7–40 位十六进制`)
    if (!out.includes(sha)) out.push(sha)
  }
  if (out.length > 50) throw new TypeError('commits 最多 50 个')
  return out
}

const NO_QUESTIONS = new Set(['', '无', '没有', '暂无', 'none', 'no', 'n/a', 'na', '-'])

/** 交接里「问题 / 待确认」是否真的有待负责人回答的内容。 */
export function hasOpenQuestions(questions) {
  const text = String(questions ?? '').trim().replace(/[。.!！]+$/u, '').trim().toLowerCase()
  return !NO_QUESTIONS.has(text)
}

const FAILED = new Set(['failure', 'failed', 'error', 'timed_out', 'cancelled', 'action_required', 'startup_failure'])
const PASSED = new Set(['success', 'neutral', 'skipped'])

/** check runs 的结论列表 → success（含没有检查）/ failure / pending。 */
export function checksFromRuns(results) {
  const list = (Array.isArray(results) ? results : []).map((r) => String(r ?? '').toLowerCase())
  if (list.some((r) => FAILED.has(r))) return 'failure'
  if (list.every((r) => PASSED.has(r))) return 'success'
  return 'pending'
}

const short = (sha) => String(sha).slice(0, 9)

/**
 * @param {{sha: string, contained: boolean|null, checks: 'success'|'failure'|'pending'|null}[]} results
 * @returns {{kind: 'delivered'|'checks-failed'|'not-pushed'|'pending'|'unknown', reason: string|null}}
 */
export function deliveryVerdict(results) {
  const list = Array.isArray(results) ? results : []
  const failed = list.filter((r) => r.contained === true && r.checks === 'failure')
  if (failed.length > 0) return { kind: 'checks-failed', reason: `提交 ${failed.map((r) => short(r.sha)).join('、')} 的检查失败` }
  if (list.some((r) => r.contained === false)) return { kind: 'not-pushed', reason: null }
  if (list.some((r) => r.contained !== true || r.checks === null)) return { kind: 'unknown', reason: null }
  if (list.some((r) => r.checks === 'pending')) return { kind: 'pending', reason: null }
  return { kind: 'delivered', reason: null }
}

function run(execFile, file, args, options) {
  return new Promise((resolve) => {
    execFile(file, args, { ...options, shell: false, windowsHide: true }, (error, stdout, stderr) => {
      resolve({ ok: !error, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), error })
    })
  })
}

/**
 * 本地 git + gh 只读查询。
 * @param {{execFile?: Function, git?: string, gh?: string, timeoutMs?: number, maxBuffer?: number, logger?: object}} [options]
 */
export function createGitDelivery({ execFile = nodeExecFile, git = 'git', gh = 'gh', timeoutMs = 15_000, maxBuffer = 1024 * 1024, logger = console } = {}) {
  const opts = { timeout: timeoutMs, maxBuffer }
  return {
    /**
     * 交接时调用：提交解析成完整 SHA；读 origin 的 GitHub 仓库与当前分支。提交不存在时抛错（让对话改正）。
     * @returns {Promise<{commits: string[], repo: {owner: string, repo: string}|null, branch: string|null}>}
     */
    async prepare(cwd, commits) {
      if (typeof cwd !== 'string' || cwd === '') throw new Error('issue 没有工作目录，无法确认提交')
      const full = []
      for (const sha of commits) {
        const res = await run(execFile, git, ['-C', cwd, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${sha}^{commit}`], opts)
        const value = res.stdout.trim()
        if (!res.ok || !FULL_SHA_RE.test(value)) throw new Error(`提交 ${sha} 在工作目录里不存在`)
        if (!full.includes(value)) full.push(value)
      }
      const remote = await run(execFile, git, ['-C', cwd, 'remote', 'get-url', 'origin'], opts)
      const head = await run(execFile, git, ['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], opts)
      const branch = head.ok ? head.stdout.trim() : ''
      return {
        commits: full,
        repo: remote.ok ? parseGithubRemote(remote.stdout) : null,
        branch: branch !== 'HEAD' && BRANCH_RE.test(branch) ? branch : null,
      }
    },

    /**
     * 每轮调用：提交是否已在远端分支、check runs 结论。查询失败的项给 null。
     * @returns {Promise<{sha: string, contained: boolean|null, checks: 'success'|'failure'|'pending'|null}>}
     */
    async read({ owner, repo, branch, sha }) {
      if (!NAME_RE.test(owner ?? '') || !NAME_RE.test(repo ?? '') || !BRANCH_RE.test(branch ?? '') || !FULL_SHA_RE.test(sha ?? '')) {
        return { sha, contained: null, checks: null }
      }
      const base = `repos/${owner}/${repo}`
      const cmp = await run(execFile, gh, ['api', `${base}/compare/${branch}...${sha}`, '--jq', '.status'], opts)
      let contained = null
      if (cmp.ok) {
        const status = cmp.stdout.trim()
        contained = status === 'identical' || status === 'behind' ? true : status === 'ahead' || status === 'diverged' ? false : null
      } else if (/HTTP 404|No commit found/i.test(cmp.stderr)) {
        contained = false
      } else {
        logger.warn?.(`linear-agent: gh 查询提交失败：${String(cmp.error?.message ?? cmp.stderr).slice(0, 200)}`)
      }
      if (contained !== true) return { sha, contained, checks: null }
      const runs = await run(execFile, gh, ['api', `${base}/commits/${sha}/check-runs?per_page=100`, '--jq', '[.check_runs[] | (.conclusion // .status)]'], opts)
      let checks = null
      if (runs.ok) {
        try {
          checks = checksFromRuns(JSON.parse(runs.stdout))
        } catch {
          checks = null
        }
      }
      return { sha, contained, checks }
    },
  }
}
