/**
 * AI 提交的申请没有绑定「扫描对象」，插件靠申请里写明的事实判断问题是否已被处理（纯函数 + 只读 git，便于单测）：
 * - push 类申请（type 为 push，或动作是 git push）：params.commit / 相关对象里的提交 sha 都已在当前分支的上游里 → 已推送；
 * - Linear issue 申请：params.issue / 相关对象里的 issue 编号在上一轮扫描还在 Human Review、这一轮不在了 → 已移出 Human Review。
 * 认不出 sha 或 issue 编号的申请不处理（保持原样，由用户决定）。
 */
const SHA = /^[0-9a-f]{7,40}$/i
const ISSUE = /^[A-Za-z][A-Za-z0-9]{0,11}-\d{1,9}$/
export const PUSHED_REASON = '提交已在上游，自动撤销'
export const LEFT_REVIEW_REASON = 'issue 已移出 Human Review，自动撤销'

/** 申请里写明的提交 sha（params.commit、相关对象里「sha 主题」形式的提交），去重，至多 10 个。 */
export function shasOf({ params, related } = {}) {
  const found = []
  const add = (value) => {
    const word = String(value ?? '').trim().split(/\s+/)[0] ?? ''
    if (SHA.test(word) && !found.includes(word.toLowerCase())) found.push(word.toLowerCase())
  }
  if (params && typeof params === 'object') for (const key of ['commit', 'sha']) add(params[key])
  for (const item of Array.isArray(related) ? related : []) if (item && item.kind === 'commit') add(item.label)
  return found.slice(0, 10)
}

/** 申请里写明的 Linear issue 编号（大写），去重，至多 10 个。 */
export function issuesOf({ params, related } = {}) {
  const found = []
  const add = (value) => {
    const id = String(value ?? '').trim()
    if (ISSUE.test(id) && !found.includes(id.toUpperCase())) found.push(id.toUpperCase())
  }
  if (params && typeof params === 'object') add(params.issue)
  for (const item of Array.isArray(related) ? related : []) if (item && item.kind === 'issue') add(item.label)
  return found.slice(0, 10)
}

/** 是不是「推送」类申请：type 为 push，或动作命令是 git push。 */
export const isPushRequest = (review) => review.type === 'push' || (Array.isArray(review.argv) && review.argv[0] === 'git' && review.argv.includes('push'))

/** 这些提交是否都已在当前分支的上游里（只读；任何一步 git 失败、提交不存在、没有上游都按「不确定」返回 false）。 */
export async function mergedIntoUpstream(git, cwd, shas) {
  if (!Array.isArray(shas) || shas.length === 0) return false
  const upstream = await git(['rev-parse', '--verify', '--quiet', '@{u}'], { cwd })
  if (!upstream.ok) return false
  for (const sha of shas) {
    if (!SHA.test(sha)) return false
    const exists = await git(['rev-parse', '--verify', '--quiet', sha + '^{commit}'], { cwd })
    if (!exists.ok) return false
    const ancestor = await git(['merge-base', '--is-ancestor', sha, '@{u}'], { cwd })
    if (ancestor.code !== 0) return false
  }
  return true
}

/** 上一轮在 Human Review、这一轮不在了的 issue 编号。 */
export const leftHumanReview = (previous, current) => (Array.isArray(previous) ? previous : []).filter((id) => !current.includes(id))
