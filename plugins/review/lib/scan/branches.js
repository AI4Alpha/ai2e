/**
 * 本地分支与上游的同步关系（只读，不 checkout、不联网）：一次 git for-each-ref 读出所有 refs/heads 的上游与 ahead/behind，
 * 判断每个分支属于哪种问题，并把它们生成 sync（分支同步）审核单对象。
 * - behind：落后上游（需要 pull）；diverged：既领先又落后（合并或变基，由用户定夺）；ahead：只领先（当前分支归 push 单，
 *   不在这里；其他分支才在这里）；unpublished：没有上游（从未发布，push -u）；gone：上游已被删除。
 * - 已合并到默认分支、且没有上游或上游已删的陈旧分支不算问题（默认分支：origin/HEAD，其次 develop / main / master 中存在的第一个）。
 * - 「落后」「gone」都以本地记录的远程跟踪分支（上次 fetch）为准。
 * 所有 git 输出（分支名）是不可信数据，清洗截断后才进入审核单；动作只写结构化描述，不写会改仓库的 argv。
 */
import { formatScanTime, scanLead } from './describe.js'
import { cap, clean, sha } from './text.js'

export const MAX_BRANCHES = 500
export const MAX_SHOWN = 5
export const MAX_EVIDENCE_ITEMS = 40
export const MAX_RELATED = 10
const DEFAULT_CANDIDATES = Object.freeze(['refs/heads/develop', 'refs/heads/main', 'refs/heads/master'])
const FIELDS = '%(refname)%09%(objectname)%09%(upstream)%09%(upstream:track)'

export const SYNC_KINDS = Object.freeze(['behind', 'diverged', 'unpublished', 'gone', 'ahead'])

/** git 的 %(upstream:track)：'' | '[ahead 1]' | '[behind 2]' | '[ahead 1, behind 2]' | '[gone]'。 */
export function parseTrack(track) {
  const text = String(track ?? '').trim()
  if (text === '[gone]') return { ahead: 0, behind: 0, gone: true }
  const ahead = /ahead (\d+)/.exec(text)
  const behind = /behind (\d+)/.exec(text)
  return { ahead: ahead ? Number(ahead[1]) : 0, behind: behind ? Number(behind[1]) : 0, gone: false }
}

export const shortRef = (ref) => String(ref).replace(/^refs\/(heads|remotes)\//, '')

const failure = (out) => (out.timedOut ? 'timeout' : out.truncated ? 'truncated' : 'git-failed')

/**
 * 读出所有本地分支（不 checkout）。upstreamSha 只为「有 ahead / behind」的分支补读（key 要用）。
 * @param {(args: string[]) => Promise<object>} run 已绑定工作目录的只读 git 调用
 * @returns {Promise<{ok: true, rows: object[]} | {ok: false, reason: string}>}
 */
export async function readBranches(run) {
  const listing = await run(['for-each-ref', '--format=' + FIELDS, 'refs/heads'])
  if (!listing.ok || listing.truncated) return { ok: false, reason: failure(listing) }
  const rows = []
  for (const line of listing.stdout.split('\n')) {
    const [ref, sha1, upstream = '', track = ''] = line.split('\t')
    if (!ref || !ref.startsWith('refs/heads/') || !/^[0-9a-f]{7,64}$/.test(sha1 ?? '')) continue
    rows.push({ ref, name: ref.slice('refs/heads/'.length), sha: sha1, upstream, ...parseTrack(track), kind: null, upstreamSha: '' })
  }
  if (rows.length > MAX_BRANCHES) return { ok: false, reason: 'too-many-branches' }
  return { ok: true, rows }
}

/** 为每个分支判定问题种类；需要 git 的地方（remote、默认分支、merged）按需才调用，任何一步失败都整体失败（不产生半截结果）。 */
export async function classifyBranches(run, rows) {
  const info = { hasRemote: false, defaultRef: null, merged: new Set() }
  const needsExemption = rows.some((row) => row.gone || !row.upstream)
  if (rows.some((row) => !row.upstream)) {
    const remote = await run(['remote'])
    if (!remote.ok) return { ok: false, reason: failure(remote) }
    info.hasRemote = remote.stdout.split('\n').some((line) => line.trim() !== '')
  }
  if (needsExemption) {
    const found = await defaultBranch(run, rows)
    if (!found.ok) return found
    info.defaultRef = found.ref
    if (found.ref) {
      const merged = await run(['for-each-ref', '--merged=' + found.ref, '--format=%(refname)', 'refs/heads'])
      if (!merged.ok) return { ok: false, reason: failure(merged) }
      info.merged = new Set(merged.stdout.split('\n').map((line) => line.trim()).filter(Boolean))
    }
  }
  for (const row of rows) {
    const exempt = info.merged.has(row.ref) && row.ref !== info.defaultRef
    if (row.gone) row.kind = exempt ? null : 'gone'
    else if (!row.upstream) row.kind = info.hasRemote && !exempt ? 'unpublished' : null
    else if (row.ahead > 0 && row.behind > 0) row.kind = 'diverged'
    else if (row.behind > 0) row.kind = 'behind'
    else if (row.ahead > 0) row.kind = 'ahead'
    else row.kind = null
  }
  const wanted = [...new Set(rows.filter((row) => row.kind && row.upstream && !row.gone).map((row) => row.upstream))]
  if (wanted.length > 0) {
    const out = await run(['for-each-ref', '--format=%(refname)%09%(objectname)', ...wanted])
    if (!out.ok || out.truncated) return { ok: false, reason: failure(out) }
    const shas = new Map(out.stdout.split('\n').map((line) => line.split('\t')).filter((parts) => parts.length === 2))
    for (const row of rows) if (row.kind && row.upstream) row.upstreamSha = shas.get(row.upstream) ?? ''
  }
  return { ok: true, ...info }
}

/** 默认分支：origin/HEAD 指向的远程跟踪分支（需存在），其次 develop / main / master 中存在的第一个本地分支；都没有则没有「陈旧分支」豁免。 */
async function defaultBranch(run, rows) {
  const head = await run(['symbolic-ref', '-q', 'refs/remotes/origin/HEAD'])
  const ref = head.ok ? head.stdout.trim() : ''
  if (/^refs\/remotes\/[^\s-][^\s]*$/.test(ref)) {
    const exists = await run(['rev-parse', '--verify', '-q', ref + '^{commit}'])
    if (exists.timedOut) return { ok: false, reason: 'timeout' }
    if (exists.ok) return { ok: true, ref }
  } else if (head.timedOut) return { ok: false, reason: 'timeout' }
  const local = DEFAULT_CANDIDATES.find((candidate) => rows.some((row) => row.ref === candidate))
  return { ok: true, ref: local ?? null }
}

const describeItem = (item) => {
  switch (item.kind) {
    case 'behind': return item.branch + ' 落后 ' + item.upstream + ' ' + item.behind + ' 个提交'
    case 'diverged': return item.branch + ' 与 ' + item.upstream + ' 分叉（领先 ' + item.ahead + '、落后 ' + item.behind + '）'
    case 'ahead': return item.branch + ' 领先 ' + item.upstream + ' ' + item.ahead + ' 个提交'
    case 'unpublished': return item.branch + ' 没有上游分支（从未发布）'
    default: return item.branch + ' 的上游 ' + (item.upstream || '') + ' 已被删除'
  }
}

/** 分支行 → 对象里的条目（分支名清洗截断）。 */
export function toItem(row, { checkedOut = false } = {}) {
  return { branch: clean(row.name, 120), kind: row.kind, ahead: row.ahead, behind: row.behind, upstream: clean(shortRef(row.upstream), 120), localSha: row.sha, upstreamSha: row.upstreamSha, checkedOut }
}

function actionFor(items, label) {
  const where = label ? '工作区的工作树「' + label + '」里' : '该工作区'
  if (items.length === 1) {
    const item = items[0]
    switch (item.kind) {
      case 'behind':
        return item.checkedOut
          ? '通过后由 AI 在' + where + '执行 git pull --ff-only 并回报（只快进，不产生合并提交）'
          : '通过后由 AI 在' + where + '把分支 ' + item.branch + ' 快进到 ' + item.upstream + '（不切换分支，只快进）并回报'
      case 'diverged': return '通过后由 AI 在' + where + '先说明分叉情况与可选做法（合并或变基），按用户在通过时写的意见处理，不自行选择；不使用强制推送，并回报'
      case 'unpublished': return '通过后由 AI 在' + where + '确认后用 git push -u 发布分支 ' + item.branch + '，并回报'
      case 'gone': return '通过后由 AI 在' + where + '确认该分支（' + item.branch + '）是否应删除或重新发布，按用户在通过时写的意见处理，并回报'
      default: return '通过后由 AI 在' + where + '确认后把分支 ' + item.branch + ' 推送到 ' + item.upstream + '（不使用强制推送），并回报'
    }
  }
  return '通过后由 AI 在' + where + '逐个核对列出的分支并回报：落后的只用 git pull --ff-only 快进；分叉的先说明情况与可选做法（合并或变基），按用户在通过时写的意见处理，不自行选择；未发布的确认后用 git push -u 发布；上游已删除的确认是否删除或重新发布；仅领先的确认后推送，不使用强制推送。'
}

function titleFor(items, label) {
  const suffix = label ? '（工作树 ' + label + '）' : ''
  let head
  if (items.length === 1) {
    const item = items[0]
    head = ({ behind: '分支落后：' + item.branch + ' 落后 ' + item.behind + ' 个', diverged: '分支分叉：' + item.branch + ' 领先 ' + item.ahead + '、落后 ' + item.behind, unpublished: '分支未发布：' + item.branch, gone: '上游已删除：' + item.branch, ahead: '分支领先：' + item.branch + ' 领先 ' + item.ahead + ' 个' })[item.kind]
  } else head = '分支同步：' + items.length + ' 个分支需要处理'
  return cap(head + suffix, 118)
}

/**
 * 把一组分支问题聚合成一张 sync 审核单对象。key 取各分支名、种类、本地 sha 与上游 sha 的哈希（又有新提交、已 pull 即换 key）。
 * @param {{items: object[], workspace: {id: string, title?: string}, scope: string, label: string|null, scannedAt: number, fetchedAt: number|null}} input
 */
export function buildSyncObject({ items, workspace, scope, label, scannedAt, fetchedAt }) {
  const sorted = items.slice().sort((a, b) => (a.branch < b.branch ? -1 : a.branch > b.branch ? 1 : 0))
  const hash = sha(sorted.map((item) => [item.branch, item.kind, item.localSha, item.upstreamSha].join('|')).join('\n'))
  const fetched = '按上次 fetch（' + (fetchedAt ? formatScanTime(fetchedAt) : '时间未知') + '）'
  const where = '工作区「' + (workspace.title || workspace.id) + '」' + (label ? '的工作树「' + label + '」' : '')
  const shown = sorted.slice(0, MAX_SHOWN).map(describeItem)
  const rest = sorted.length - shown.length
  const kinds = [...new Set(sorted.map((item) => item.kind))]
  const first = sorted[0]
  const params = {
    branch: first.branch,
    ahead: sorted.reduce((sum, item) => sum + item.ahead, 0),
    behind: sorted.reduce((sum, item) => sum + item.behind, 0),
    kind: sorted.length === 1 ? first.kind : 'many',
    ...(sorted.length > 1 ? { branches: sorted.length, items: sorted.slice(0, 10).map((item) => ({ branch: item.branch, kind: item.kind, ahead: item.ahead, behind: item.behind })) } : {}),
    ...(label ? { worktree: label } : {}),
  }
  const evidenceItems = sorted.slice(0, MAX_EVIDENCE_ITEMS).map((item) => '- ' + describeItem(item) + (item.upstreamSha ? '（上游 ' + item.upstreamSha.slice(0, 8) + '，本地 ' + item.localSha.slice(0, 8) + '）' : '（本地 ' + item.localSha.slice(0, 8) + '）'))
  return {
    type: 'sync',
    key: 'sync:' + (scope || 'repo') + ':' + hash,
    title: titleFor(sorted, label),
    summary: where + '有 ' + sorted.length + ' 个本地分支与上游不同步（' + kinds.join('、') + '）。落后与上游已删除的判断' + fetched + '，即以 .git/FETCH_HEAD 的修改时间为准的本地记录，扫描本身不联网。',
    content: cap(where + '有 ' + sorted.length + ' 个分支需要同步（' + fetched + '）：' + shown.join('；') + (rest > 0 ? '；…另有 ' + rest + ' 项' : '')),
    reason: cap(scanLead(workspace, scannedAt, label) + '发现本地分支与上游的同步状态需要处理（pull、合并、变基、发布或删除）；这些操作会改动分支或发布到远端，需要你确认做法后再由 AI 执行。', 480),
    related: sorted.slice(0, MAX_RELATED).map((item) => ({ kind: 'branch', label: item.branch })),
    evidence: ['同步状态：' + fetched + '，共 ' + sorted.length + ' 项' + (sorted.length > evidenceItems.length ? '，列出前 ' + evidenceItems.length + ' 项' : '') + '：', ...evidenceItems].join('\n'),
    action: { description: actionFor(sorted, label), params },
  }
}
