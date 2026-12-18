/**
 * 关联 PR：从 issue 的 attachments 识别 GitHub PR，判断 Auto Review 通道下一步。
 * - 状态来源优先 Linear attachment 的 metadata（GitHub 集成写入；官方 schema 说明键随集成而定，缺失的键视为不可用）；
 * - metadata 给不出结论时，可用 gh CLI 只读查询（createGhPrReader：参数数组、无 shell、超时与输出上限）。
 * 判定（prVerdict）：merged → prMerged；closed / checks-failed / changes-requested / conflict → prNeedsChanges；
 * ready（检查全部通过、没有要求修改、mergeable 且合并状态不是 blocked / behind / dirty）→ prReady；pending / unknown → 保持。
 * Merging 阶段用 createGhPrReader().merge 合并（gh pr merge，参数数组、无 shell、超时与输出上限）。
 */
import { execFile as nodeExecFile } from 'node:child_process'

const PR_RE = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)(?:[/?#].*)?$/i

export function parsePullRequestUrl(url) {
  const m = PR_RE.exec(String(url ?? '').trim())
  return m ? { owner: m[1], repo: m[2], number: Number(m[3]), url: `https://github.com/${m[1]}/${m[2]}/pull/${m[3]}` } : null
}

const lower = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : null)

/**
 * attachment metadata → 规范化的 PR 信息（只取能确定的字段）。
 * @returns {{state: 'open'|'merged'|'closed'|'draft'|null, reviewDecision: string|null, checks: string|null, mergeable: string|null}}
 */
export function prFromMetadata(metadata) {
  const m = metadata && typeof metadata === 'object' ? metadata : {}
  let state = lower(m.status) ?? lower(m.state)
  if (m.merged === true || m.mergedAt || m.merged_at) state = 'merged'
  if (m.draft === true && (state === null || state === 'open')) state = 'draft'
  if (!['open', 'merged', 'closed', 'draft'].includes(state)) state = null
  return {
    state,
    reviewDecision: lower(m.reviewDecision) ?? lower(m.review_decision),
    checks: lower(m.checksStatus) ?? lower(m.checks_status) ?? lower(m.ciStatus),
    mergeable: lower(m.mergeable) ?? lower(m.mergeableState) ?? lower(m.mergeable_state),
  }
}

/** issue 的关联 PR（去重）。 */
export function pullRequestsOf(attachments) {
  const out = []
  for (const a of attachments ?? []) {
    const pr = parsePullRequestUrl(a?.url)
    if (!pr || out.some((p) => p.url === pr.url)) continue
    out.push({ ...pr, ...prFromMetadata(a.metadata) })
  }
  return out
}

/** gh mergeStateStatus 里还不能合并的状态（等 update-branch、评审或检查） */
const NOT_READY_MERGE_STATES = ['blocked', 'behind', 'dirty', 'draft', 'unknown']

const FAILED_CHECKS = new Set(['failure', 'failed', 'error', 'timed_out', 'cancelled', 'action_required', 'startup_failure'])

/** gh pr view --json 的结果 → 规范化 PR 信息。 */
export function prFromGh(json) {
  const j = json && typeof json === 'object' ? json : {}
  const state = j.state === 'MERGED' ? 'merged' : j.state === 'CLOSED' ? 'closed' : j.isDraft ? 'draft' : j.state === 'OPEN' ? 'open' : null
  const rollup = Array.isArray(j.statusCheckRollup) ? j.statusCheckRollup : []
  const results = rollup.map((c) => lower(c?.conclusion) || lower(c?.state) || lower(c?.status))
  let checks = null
  if (results.some((r) => FAILED_CHECKS.has(r))) checks = 'failure'
  else if (results.length > 0 && results.every((r) => ['success', 'neutral', 'skipped'].includes(r))) checks = 'success'
  else if (results.length > 0) checks = 'pending'
  const mergeState = lower(j.mergeStateStatus)
  return {
    state,
    reviewDecision: lower(j.reviewDecision),
    checks,
    mergeable: lower(j.mergeable) === 'conflicting' || mergeState === 'dirty' ? 'conflicting' : lower(j.mergeable),
    mergeState,
    baseRef: typeof j.baseRefName === 'string' ? j.baseRefName : null,
    headOid: typeof j.headRefOid === 'string' ? j.headRefOid : null,
    mergeCommit: typeof j.mergeCommit?.oid === 'string' ? j.mergeCommit.oid : null,
  }
}

/** 合并两份信息：后者（gh）有值时覆盖前者（metadata）。 */
export function mergePrInfo(a, b) {
  const out = { ...(a ?? {}) }
  for (const [k, v] of Object.entries(b ?? {})) if (v !== null && v !== undefined && v !== '') out[k] = v
  return out
}

/**
 * Auto Review 下一步。
 * @returns {{kind: 'merged'|'closed'|'checks-failed'|'changes-requested'|'conflict'|'pending'|'approved'|'unknown', reason: string|null}}
 */
export function prVerdict(info) {
  const i = info ?? {}
  if (i.state === 'merged') return { kind: 'merged', reason: null }
  if (i.state === 'closed') return { kind: 'closed', reason: 'PR 已关闭且未合并' }
  if (i.checks === 'failure') return { kind: 'checks-failed', reason: 'PR 检查失败' }
  if (i.reviewDecision === 'changes_requested') return { kind: 'changes-requested', reason: 'PR 评审要求修改' }
  if (i.mergeable === 'conflicting') return { kind: 'conflict', reason: 'PR 与目标分支有冲突' }
  if (i.state === 'open' && i.checks === 'success' && i.mergeable === 'mergeable' && !['review_required'].includes(i.reviewDecision) && !NOT_READY_MERGE_STATES.includes(i.mergeState)) {
    return { kind: 'ready', reason: null }
  }
  if (i.state === null && i.checks === null && i.reviewDecision === null) return { kind: 'unknown', reason: null }
  return { kind: 'pending', reason: null }
}

/** metadata 是否已足够下结论（已合并 / 已关闭 / 有检查或评审结果）。 */
export function metadataDecisive(info) {
  return Boolean(info && (info.state === 'merged' || info.state === 'closed' || info.checks || info.reviewDecision))
}

export const GH_FIELDS = 'state,isDraft,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,baseRefName,headRefOid,mergeCommit'
export const MERGE_TIMEOUT_MS = 60_000

/** gh pr merge 失败输出 → 原因类别：conflict / checks 走 prNeedsChanges，permission / other 走 needsHuman。 */
export function classifyMergeError(text) {
  const t = String(text ?? '')
  if (/conflict|not mergeable|dirty/i.test(t)) return 'conflict'
  if (/check|status|failing|required status/i.test(t)) return 'checks'
  if (/permission|forbidden|403|not authorized|resource not accessible|protected branch|review/i.test(t)) return 'permission'
  return 'other'
}

/**
 * gh CLI 只读查询：gh pr view <url> --json …（参数数组、无 shell、超时 15 秒、输出上限 1 MB）。
 * 使用 gh 已配置的认证；不读取或打印令牌。gh 不可用或失败时返回 null（保持 Auto Review，下一轮再试）。
 */
export function createGhPrReader({ execFile = nodeExecFile, gh = 'gh', timeoutMs = 15_000, maxBuffer = 1024 * 1024, logger = console } = {}) {
  return {
    /**
     * gh pr merge <url> --<method> [--match-head-commit <oid>]：只合并合并前确认过的提交。
     * @returns {Promise<{ok: true} | {ok: false, kind: string, message: string}>}
     */
    merge(url, { method = 'squash', headOid = null } = {}) {
      const pr = parsePullRequestUrl(url)
      if (!pr) return Promise.resolve({ ok: false, kind: 'other', message: '不是 GitHub PR 地址' })
      if (!['squash', 'merge', 'rebase'].includes(method)) return Promise.resolve({ ok: false, kind: 'other', message: `不支持的合并方式 ${method}` })
      const args = ['pr', 'merge', pr.url, `--${method}`]
      if (headOid && /^[0-9a-f]{40}$/i.test(headOid)) args.push('--match-head-commit', headOid)
      return new Promise((resolve) => {
        execFile(gh, args, { timeout: MERGE_TIMEOUT_MS, maxBuffer, shell: false, windowsHide: true }, (error, _stdout, stderr) => {
          if (!error) {
            resolve({ ok: true })
            return
          }
          const message = String(stderr || error.message || error).trim().slice(0, 300)
          resolve({ ok: false, kind: classifyMergeError(message), message })
        })
      })
    },

    read(url) {
      const pr = parsePullRequestUrl(url)
      if (!pr) return Promise.resolve(null)
      return new Promise((resolve) => {
        execFile(gh, ['pr', 'view', pr.url, '--json', GH_FIELDS], { timeout: timeoutMs, maxBuffer, shell: false, windowsHide: true }, (error, stdout) => {
          if (error) {
            logger.warn?.(`linear-agent: gh 查询 PR 失败：${String(error.message ?? error).slice(0, 200)}`)
            resolve(null)
            return
          }
          try {
            resolve(prFromGh(JSON.parse(String(stdout))))
          } catch {
            resolve(null)
          }
        })
      })
    },
  }
}
