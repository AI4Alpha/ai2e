/**
 * 单个工作区的只读检查：用 git 找出「领先上游的未推送提交」（push）与「未提交改动」（commit），产出可直接建成审核单的对象。
 * 不 fetch、不访问网络：上游以本地记录的远程跟踪分支为准（可能比远端旧）。非 git 目录、没有上游、git 失败都不抛异常，
 * 只返回原因。每个对象带稳定 key：push 用 HEAD 的 sha，commit 用「状态行集合」的哈希（只受文件集合与状态变化影响，
 * 同一批文件内容再被编辑不会换 key）；对象消失（已推送、已提交）后 key 不再出现，由调用方撤销对应的待审单。
 * git 输出（提交标题、文件名）是不可信数据，只做清洗与截断后放进证据。
 */
import { scanLead } from './describe.js'
import { tokenOf } from './keys.js'
import { cap, clean, sha } from './text.js'

export { cap, clean }
export const MAX_STATUS_LINES = 30
export const MAX_COMMITS = 20

/** git status --short 的输出 → 状态行（输出被截断时丢掉最后一行不完整的）。 */
export function parseStatus(text, truncated = false) {
  const lines = String(text).split('\n').filter((line) => line.trim() !== '')
  if (truncated) lines.pop()
  return lines
}

/** commit 单的 key：工作区自己的沿用 commit:<h>；工作树的带范围 commit:wt-<目录名>:<h>。 */
export const statusKey = (lines, truncated = false, scope = '') => 'commit:' + (scope ? scope + ':' : '') + sha(lines.slice().sort().join('\n') + (truncated ? '\n+' : ''))

const SAMPLE_FILES = 5

/** 状态行 → 分类计数（新增 / 修改 / 删除 / 重命名 / 未跟踪）与前几个文件名。 */
export function classifyStatus(lines) {
  const counts = { added: 0, modified: 0, deleted: 0, renamed: 0, untracked: 0 }
  const files = []
  for (const line of lines) {
    const code = line.slice(0, 2)
    const name = clean(line.slice(3).replace(/^.* -> /, ''), 120)
    if (code === '??') counts.untracked += 1
    else if (code.includes('D')) counts.deleted += 1
    else if (code.includes('R') || code.includes('C')) counts.renamed += 1
    else if (code.includes('A')) counts.added += 1
    else counts.modified += 1
    if (files.length < SAMPLE_FILES && name) files.push(name)
  }
  return { counts, files }
}

export function describeCounts(counts) {
  const parts = [['modified', '修改'], ['added', '新增'], ['deleted', '删除'], ['renamed', '重命名'], ['untracked', '未跟踪']].filter(([key]) => counts[key] > 0).map(([key, label]) => label + ' ' + counts[key])
  return parts.join('、')
}

export function describeStatus(lines, truncated = false) {
  const untracked = lines.filter((line) => line.startsWith('??')).length
  const tracked = lines.length - untracked
  const more = truncated ? '以上' : ''
  return more + lines.length + ' 项未提交改动（已跟踪 ' + tracked + '，未跟踪 ' + untracked + '）'
}

export function statusEvidence(lines, truncated = false) {
  const shown = lines.slice(0, MAX_STATUS_LINES).map((line) => clean(line, 240))
  const rest = lines.length - shown.length
  return ['git status --short（共 ' + (truncated ? '至少 ' : '') + lines.length + ' 项，列出前 ' + shown.length + ' 项）：', ...shown, ...(rest > 0 ? ['…另有 ' + rest + ' 项'] : [])].join('\n')
}

/**
 * 目录是不是 git 工作树：是返回 null，否则返回跳过原因（no-path / timeout / path-missing / not-git）。
 * @param {(args: string[], options?: object) => Promise<object>} git
 */
export async function insideReason(git, cwd) {
  if (typeof cwd !== 'string' || cwd === '') return 'no-path'
  const inside = await git(['rev-parse', '--is-inside-work-tree'], { cwd })
  if (inside.ok && inside.stdout.trim() === 'true') return null
  return inside.timedOut ? 'timeout' : inside.error ? 'path-missing' : 'not-git'
}

/**
 * @param {(args: string[], options?: object) => Promise<{ok: boolean, stdout: string, timedOut: boolean, error: string|null, truncated: boolean}>} git
 * @param {{id: string, path: string}} workspace
 * @returns {Promise<{status: 'ok'|'skipped', reason?: string, checked: string[], notes: Record<string, string>, objects: object[]}>}
 */
export async function inspectWorkspace(git, workspace, { scannedAt = Date.now() } = {}) {
  const reason = await insideReason(git, workspace.path)
  if (reason) return { status: 'skipped', reason, checked: [], notes: {}, objects: [] }
  return { status: 'ok', ...(await inspectTree(git, workspace, { cwd: workspace.path, scannedAt })) }
}

/**
 * 一个工作树（工作区自己，或同一仓库的其他工作树）的未提交改动与领先上游的提交。
 * label 为 null 是工作区自己（key 沿用旧格式）；否则是工作树目录名（只写目录名，不写路径），key 带范围 wt-<目录名>。
 * checked 里是「对象类型 + 范围」的 token（见 keys.js），suppressPush(分支名) 为真时该分支不建 push 单（例如已分叉，由 sync 单承担）。
 * @returns {Promise<{checked: string[], notes: Record<string, string>, objects: object[]}>}
 */
export async function inspectTree(git, workspace, { cwd, label = null, scannedAt = Date.now(), suppressPush = null }) {
  const scope = label ? 'wt-' + label : ''
  const lead = scanLead(workspace, scannedAt, label)
  const where = '工作区「' + (workspace.title || workspace.id) + '」' + (label ? '的工作树「' + label + '」' : '')
  const suffix = label ? '（工作树 ' + label + '）' : ''
  const run = (args) => git(args, { cwd })
  const result = { checked: [], notes: {}, objects: [] }

  // 未提交改动
  const status = await run(['status', '--short', '--untracked-files=normal'])
  if (!status.ok) result.notes.commit = status.timedOut ? 'timeout' : 'status-failed'
  else {
    result.checked.push(tokenOf('commit', scope))
    const lines = parseStatus(status.stdout, status.truncated)
    if (lines.length > 0) {
      const sorted = classifyStatus(lines)
      result.objects.push({
        type: 'commit',
        key: statusKey(lines, status.truncated, scope),
        riskContext: {operation:'local-commit',noHistoryRewrite:true,scope,complete:!status.truncated},
        title: cap('未提交改动' + suffix + '：' + (status.truncated ? '至少 ' : '') + lines.length + ' 项', 118),
        summary: (label ? '工作树「' + label + '」' : '工作区') + '有 ' + describeStatus(lines, status.truncated) + '。扫描发现，尚未提交。',
        content: cap(where + (status.truncated ? '至少 ' : '共 ') + lines.length + ' 项未提交改动（' + describeCounts(sorted.counts) + '），例如：' + sorted.files.join('、') + (lines.length > sorted.files.length ? ' 等' : '')),
        reason: lead + '发现这些改动还没有提交；提交会把它们写进历史，需要你确认范围后再由 AI 执行。',
        related: [],
        evidence: statusEvidence(lines, status.truncated),
        action: { description: '通过后由 AI 检查这些改动，按改动内容拟定提交信息并执行 git commit，完成后回报提交 sha；不在审核前写入任何提交。', params: { changedFiles: lines.length } },
      })
    }
  }

  // 领先上游的提交
  const branchResult = await run(['symbolic-ref', '--short', '-q', 'HEAD'])
  if (branchResult.timedOut || branchResult.error) {
    result.notes.push = branchResult.timedOut ? 'timeout' : 'git-failed'
    return result
  }
  const branch = clean(branchResult.stdout, 200)
  if (!branchResult.ok || branch === '') {
    result.checked.push(tokenOf('push', scope))
    result.notes.push = 'detached-head'
    return result
  }
  const upstreamResult = await run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])
  if (upstreamResult.timedOut || upstreamResult.error) {
    result.notes.push = upstreamResult.timedOut ? 'timeout' : 'git-failed'
    return result
  }
  if (!upstreamResult.ok) {
    result.checked.push(tokenOf('push', scope))
    result.notes.push = 'no-upstream'
    return result
  }
  const upstream = clean(upstreamResult.stdout, 200)
  const [head, count, log, remote, merge] = await Promise.all([
    run(['rev-parse', 'HEAD']),
    run(['rev-list', '--count', '@{u}..HEAD']),
    run(['log', '--format=%h%x09%s', '--max-count=' + MAX_COMMITS, '@{u}..HEAD']),
    run(['config', '--get', 'branch.' + branch + '.remote']),
    run(['config', '--get', 'branch.' + branch + '.merge']),
  ])
  const headSha = head.stdout.trim()
  const ahead = Number.parseInt(count.stdout.trim(), 10)
  if (!head.ok || !/^[0-9a-f]{7,64}$/.test(headSha) || !count.ok || !Number.isInteger(ahead)) {
    result.notes.push = head.timedOut || count.timedOut ? 'timeout' : 'git-failed'
    return result
  }
  result.checked.push(tokenOf('push', scope))
  if (ahead === 0) return result
  if (suppressPush && suppressPush(branch)) {
    result.notes.push = 'diverged'
    return result
  }
  const commits = log.ok ? log.stdout.split('\n').filter(Boolean).map((line) => clean(line.replace('\t', ' '), 240)) : []
  const remoteName = clean(remote.stdout, 100)
  const mergeRef = clean(merge.stdout, 200)
  const precise = remote.ok && merge.ok && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(remoteName) && /^refs\/heads\/[A-Za-z0-9_./-]+$/.test(mergeRef) && !mergeRef.includes('..') && !mergeRef.endsWith('/')
  const argv = precise ? ['git', 'push', remoteName, 'HEAD:' + mergeRef] : ['git', 'push']
  const endpoints=precise?await run(['remote','get-url','--push','--all',remoteName]):null
  const endpointValues=endpoints?.ok&&!endpoints.truncated?endpoints.stdout.split('\n').map(s=>s.trim()).filter(Boolean):[]
  const endpointSupported=value=>!/[\x00-\x20]/.test(value)&&!value.includes('::')&&(/^(?:https?|ssh):\/\/[^/]+\/.+/.test(value)||/^[A-Za-z0-9_.-]+@[^:]+:.+/.test(value)||value.startsWith('/'))
  const endpointVerified=endpointValues.length>0&&endpointValues.every(endpointSupported)
  const endpointHash=endpointVerified?sha(endpointValues.join('\n')):null
  result.objects.push({
    type: 'push',
    key: 'push:' + (scope ? scope + ':' : '') + headSha,
    riskContext: {operation:'nonforce-push',noHistoryRewrite:true,head:headSha,remote:remoteName,refspec:'HEAD:'+mergeRef,branch,upstream,ahead,scope,endpointVerified,endpointHash,reviewTruncated:commits.length<ahead,complete:!!(precise&&endpointVerified&&log.ok&&!head.truncated&&!count.truncated&&!log.truncated&&!remote.truncated&&!merge.truncated&&!branchResult.truncated&&!upstreamResult.truncated)},
    title: cap('未推送提交' + suffix + '：' + branch + ' 领先 ' + upstream + ' ' + ahead + ' 个', 118),
    summary: (label ? '工作树「' + label + '」的分支 ' : '分支 ') + branch + ' 领先上游 ' + upstream + ' ' + ahead + ' 个提交（上游为本地记录，扫描不联网刷新），尚未推送。',
    content: cap((label ? '工作树「' + label + '」的分支 ' : '分支 ') + branch + ' 上 ' + ahead + ' 个领先 ' + upstream + ' 的未推送提交：' + commits.slice(0, 5).join('；') + (ahead > 5 ? '…等共 ' + ahead + ' 个' : '')),
    reason: lead + '发现本地分支领先本地记录的上游，这些提交还没推送；推送会把它们发布到远端，需要你确认后再由 AI 执行。',
    related: [{ kind: 'branch', label: branch }, ...commits.slice(0, 5).map((line) => ({ kind: 'commit', label: line.slice(0, 200) }))],
    evidence: ['分支：' + branch, '上游：' + upstream, '未推送提交（' + ahead + (commits.length < ahead ? '，列出前 ' + commits.length : '') + '）：', ...commits].join('\n'),
    action: { description: '在该工作区' + (label ? '的工作树「' + label + '」' : '') + '的仓库里执行 ' + argv.join(' ') + '，把上述未推送提交推送到上游分支；不使用强制推送。', argv, params: { branch, upstream, ahead, ...(label ? { worktree: label } : {}) } },
  })
  return result
}
