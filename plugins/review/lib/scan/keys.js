/**
 * 扫描单 key 的范围：工作区自己的对象沿用旧格式（commit:<h>、push:<sha>、sync:repo:<h>），工作树的对象带目录名
 * （commit:wt-<目录名>:<h>、push:wt-<目录名>:<sha>、sync:wt-<目录名>:<h>）。
 * token 是「对象类型 + 范围」：扫描确定检查过某个 token，才可以撤销该 token 下已消失的待审单。
 */
const WORKTREE_KEY = /^(?:commit|push|sync):(wt-[^:]+):/

/** key 所属的工作树范围（`wt-<目录名>`）；工作区自己的对象返回空串。 */
export const keyScope = (key) => {
  const match = WORKTREE_KEY.exec(String(key ?? ''))
  return match ? match[1] : ''
}

export const tokenOf = (type, scope) => (scope ? type + '@' + scope : type)
export const reviewToken = (type, key) => tokenOf(type, keyScope(key))

/** 便宜模型的输入是从工作区主目录读的 diff：只有工作区自己的 commit / push 单可以用 AI 描述。 */
export const isDescribable = (type, key) => (type === 'commit' || type === 'push') && keyScope(key) === ''

/**
 * 申请的「槽位」：同一对象的稳定标识，key 里随状态变化的部分（提交哈希、改动集合、PR 的 head、issue 的更新时间）去掉。
 * 同一槽位同时只留一张未结束的申请，对象变化时在原申请上改版本（见 reconcile.js），而不是再提交一张。
 * commit / push / sync 按工作区或工作树各一个；pr 每个工作区一个（所有 PR 合成一张）；issue 按 issue 各一个。认不出的 key 自成一个槽位。
 */
export const slotOf = (key) => {
  const value = String(key ?? '')
  const git = /^(commit|push|sync):(?:(wt-[^:]+|repo):)?[^:]+$/.exec(value)
  if (git) return git[1] + ':' + (git[2] ?? '')
  if (value.startsWith('pr:')) return 'pr:' // 一个工作区的所有 PR 一张申请（旧格式「每个 PR 一张」的 key 也归入这个槽位）
  const issue = /^(issue:[^@]+)@[^@]*$/.exec(value)
  if (issue) return issue[1]
  return value
}
