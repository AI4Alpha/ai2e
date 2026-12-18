/**
 * 一个 git 工作区的同步扫描（只读；不 checkout、不联网，除非行配置 scan.fetch 开启时由 fetchRepositories 先 fetch）：
 * - 工作区自己与同一仓库的其他工作树（git worktree list --porcelain；跳过 bare、prunable、路径不存在、已登记为别的工作区的；最多 maxWorktrees 个）
 *   各查未提交改动（commit 单）与领先上游的提交（push 单）；工作树的对象登记在所属工作区，标题与内容只写工作树目录名，key 带范围 wt-<目录名>；
 * - 本地分支与上游的同步关系（sync 单，见 branches.js）：工作区自己（当前分支的落后、分叉、未发布、上游已删除，加上没被任何工作树检出的
 *   其他本地分支，聚合成一张）和每个工作树（它检出的分支）各一张；已分叉的分支不再建 push 单（单纯 push 会被拒绝，由 sync 单说明做法）。
 * 同一仓库被登记为多个工作区时只有「所有者」（登记顺序里第一个）扫描未登记的工作树与未检出的分支，避免重复创建。
 * 路径只在进程内用来比较与读取，不进入任何审核单或状态。
 */
import { buildSyncObject, classifyBranches, readBranches, toItem } from './branches.js'
import { insideReason, inspectTree } from './inspect.js'
import { tokenOf } from './keys.js'
import { MAX_WORKTREES, assignLabels, lastFetchTime, parseWorktrees, realPathOf, repoIdentity } from './repo.js'

export const FETCH_TIMEOUT_MS = 20_000
export const FETCH_BACKOFF_MS = 30 * 60_000
export const FETCH_ARGS = Object.freeze(['fetch', '--prune', '--quiet'])
/** 这些原因的工作树视为已不存在：它登记过的待审单可以撤销（跳过但对象仍在的原因 limit / timeout / error 不撤销）。 */
const GONE_REASONS = new Set(['bare', 'prunable', 'path-missing', 'other-workspace'])

/**
 * 先为每个工作区读出仓库身份（顶层目录与公共 git 目录），用来：识别「工作树就是另一个已登记的工作区」、同一仓库只 fetch 一次、
 * 选出每个仓库的所有者工作区。读不到的工作区（非 git、路径不存在）不在表里，由正常扫描记录跳过原因。
 */
export async function planRepositories(git, workspaces) {
  const plan = { identities: new Map(), tops: new Map(), owners: new Map() }
  for (const workspace of workspaces) {
    if (typeof workspace.path !== 'string' || workspace.path === '') continue
    try {
      const identity = await repoIdentity((args) => git(args, { cwd: workspace.path }), workspace.path)
      if (!identity.top && !identity.common) continue
      plan.identities.set(workspace.id, identity)
      if (identity.top && !plan.tops.has(identity.top)) plan.tops.set(identity.top, workspace.id)
      if (identity.common && !plan.owners.has(identity.common)) plan.owners.set(identity.common, workspace.id)
    } catch {
      // 一个工作区读不到身份不影响其它
    }
  }
  return plan
}

/**
 * 行配置 scan.fetch 开启时：每轮对每个仓库（公共 git 目录）先 git fetch --prune --quiet（只 fetch 一次；超时 20 秒；GIT_TERMINAL_PROMPT=0、
 * 不转发令牌环境变量由 git 调用的环境保证）。失败（超时、没网、要认证）静默记入摘要，同一仓库失败后 backoffMs（30 分钟）内不再试，不影响扫描继续。
 * @param {{fetch: Function, plan: object, workspaces: object[], backoff: Map<string, number>, now: () => number, backoffMs?: number, deadline?: number}} input
 * @returns {Promise<{enabled: true, status: string, ok: number, failed: number, backoff: number, reason?: string}>}
 */
export async function fetchRepositories({ fetch, plan, workspaces, backoff, now, backoffMs = FETCH_BACKOFF_MS, deadline = Infinity }) {
  const summary = { enabled: true, status: 'ok', ok: 0, failed: 0, backoff: 0 }
  const paths = new Map(workspaces.map((workspace) => [workspace.id, workspace.path]))
  for (const [common, workspaceId] of plan.owners) {
    const until = backoff.get(common)
    if (until !== undefined && now() < until) {
      summary.backoff += 1
      continue
    }
    if (now() >= deadline) {
      summary.failed += 1
      summary.reason = 'timeout'
      continue
    }
    let out
    try {
      out = await fetch([...FETCH_ARGS], { cwd: paths.get(workspaceId) })
    } catch {
      out = { ok: false, timedOut: false }
    }
    if (out.ok) {
      backoff.delete(common)
      summary.ok += 1
    } else {
      backoff.set(common, now() + backoffMs)
      summary.failed += 1
      summary.reason = out.timedOut ? 'timeout' : 'fetch-failed'
    }
  }
  if (summary.failed > 0) summary.status = summary.ok > 0 ? 'partial' : 'failed'
  else if (summary.ok === 0 && summary.backoff > 0) summary.status = 'backoff'
  return summary
}

const KIND_FAILURES = new Set(['timeout', 'status-failed', 'git-failed'])

/**
 * @param {Function} git (args, {cwd}) => Promise<result>
 * @param {{id: string, title?: string, path: string}} workspace
 * @param {{scannedAt: number, plan?: object, maxWorktrees?: number, deadline?: number, now?: () => number, gitChanges?: boolean}} options
 */
export async function inspectRepository(git, workspace, { scannedAt, plan = null, maxWorktrees = MAX_WORKTREES, deadline = Infinity, now = Date.now, gitChanges = true } = {}) {
  const cwd = workspace.path
  const reason = await insideReason(git, cwd)
  if (reason) return { status: 'skipped', reason }
  const run = (args) => git(args, { cwd })
  const identity = plan?.identities.get(workspace.id) ?? (await repoIdentity(run, cwd))
  const owner = !plan || !identity.common || plan.owners.get(identity.common) === workspace.id
  const result = {
    status: 'ok', checked: [], notes: {}, objects: [],
    scopes: { complete: false, known: new Set() },
    worktrees: { listed: 0, checked: 0, failed: 0, skipped: {} },
    branches: { checked: 0, problems: 0 },
  }
  const skip = (why) => { result.worktrees.skipped[why] = (result.worktrees.skipped[why] ?? 0) + 1 }

  // 1. 工作树清单
  const listing = await run(['worktree', 'list', '--porcelain'])
  let entries = []
  if (listing.ok && !listing.truncated) {
    entries = parseWorktrees(listing.stdout)
    result.scopes.complete = true
  } else result.notes.worktrees = listing.timedOut ? 'timeout' : listing.truncated ? 'truncated' : 'git-failed'
  result.worktrees.listed = entries.length
  const labels = assignLabels(entries)
  const selfPath = identity.top ?? (await realPathOf(cwd))
  const self = { entry: null, ref: undefined }
  const trees = []
  const claimed = new Set()
  for (const [index, entry] of entries.entries()) {
    const label = labels[index]
    const note = (why) => {
      skip(why)
      if (!GONE_REASONS.has(why)) result.scopes.known.add('wt-' + label)
    }
    if (entry.bare) { note('bare'); continue }
    if (entry.prunable) { note('prunable'); continue }
    const real = await realPathOf(entry.path)
    if (real === null) { note('path-missing'); continue }
    if (real === selfPath && !self.entry) { self.entry = entry; if (entry.branch) claimed.add(entry.branch); continue }
    if (!owner || (plan && plan.tops.has(real))) { note('other-workspace'); if (entry.branch) claimed.add(entry.branch); continue }
    if (trees.length >= maxWorktrees) { note('limit'); continue }
    trees.push({ entry, label })
    if (entry.branch) claimed.add(entry.branch)
  }
  // 工作区自己当前的分支：清单里找得到就用清单的；找不到（清单失败）用 symbolic-ref
  let selfRef = null
  if (self.entry) selfRef = self.entry.branch
  else {
    const head = await run(['symbolic-ref', '-q', 'HEAD'])
    selfRef = head.ok && /^refs\/heads\/\S+$/.test(head.stdout.trim()) ? head.stdout.trim() : null
    if (selfRef) claimed.add(selfRef)
  }

  // 2. 本地分支与上游的同步关系
  let rows = null
  const read = await readBranches(run)
  if (!read.ok) result.notes.sync = read.reason
  else {
    const classified = await classifyBranches(run, read.rows)
    if (!classified.ok) result.notes.sync = classified.reason
    else rows = read.rows
  }
  const byRef = new Map((rows ?? []).map((row) => [row.ref, row]))
  const diverged = new Set((rows ?? []).filter((row) => row.kind === 'diverged').map((row) => row.name))
  const suppressPush = (name) => diverged.has(name)
  if (rows) {
    result.branches.checked = rows.length
    result.branches.problems = rows.filter((row) => row.kind).length
  }

  // 3. 各工作树的未提交改动与未推送提交
  const merge = (found) => {
    result.checked.push(...found.checked)
    result.objects.push(...found.objects)
    return found
  }
  const own = gitChanges ? merge(await inspectTree(git, workspace, { cwd, scannedAt, suppressPush })) : { notes: {} }
  Object.assign(result.notes, own.notes)
  const scanned = []
  for (const tree of trees) {
    const scope = 'wt-' + tree.label
    result.scopes.known.add(scope)
    if (now() >= deadline) { skip('timeout'); continue }
    let found
    try {
      found = gitChanges ? await inspectTree(git, workspace, { cwd: tree.entry.path, label: tree.label, scannedAt, suppressPush }) : { checked: [], objects: [], notes: {} }
    } catch {
      skip('error')
      continue
    }
    merge(found)
    result.worktrees.checked += 1
    if (Object.values(found.notes).some((value) => KIND_FAILURES.has(value))) result.worktrees.failed += 1
    scanned.push(tree)
  }

  // 4. sync 单：工作区自己一张（当前分支 + 未被检出的其他分支），每个工作树一张。
  // 工作树清单读不到时不知道哪些分支被别处检出：整体不判断（不创建、不撤销），避免临时失败造成重复单或误撤销。
  if (rows && !result.scopes.complete) result.notes.sync = 'worktrees-unknown'
  else if (rows) {
    const fetchedAt = await lastFetchTime(identity.commonPath)
    // A branch that is only behind its upstream is a plain fast-forward: nothing is lost and nothing needs deciding, so it raises no review.
    const syncItems = (list, checkedOut) => list.filter((row) => row.kind && row.kind !== 'behind' && !(checkedOut && row.kind === 'ahead')).map((row) => toItem(row, { checkedOut }))
    const mine = []
    const selfRow = selfRef ? byRef.get(selfRef) : null
    if (selfRow) mine.push(...syncItems([selfRow], true))
    if (owner) mine.push(...syncItems(rows.filter((row) => !claimed.has(row.ref)), false))
    result.checked.push(tokenOf('sync', ''))
    if (mine.length > 0) result.objects.push(buildSyncObject({ items: mine, workspace, scope: '', label: null, scannedAt, fetchedAt }))
    for (const tree of scanned) {
      const scope = 'wt-' + tree.label
      result.checked.push(tokenOf('sync', scope))
      const row = tree.entry.branch ? byRef.get(tree.entry.branch) : null
      const items = row ? syncItems([row], true) : []
      if (items.length > 0) result.objects.push(buildSyncObject({ items, workspace, scope, label: tree.label, scannedAt, fetchedAt }))
    }
  }
  return result
}
