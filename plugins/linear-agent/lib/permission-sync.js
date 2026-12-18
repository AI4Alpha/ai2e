/** Native permission projection and explicit Linear owner commands. Never a model tool. */
import { rememberComments, isDelegatedTo, isOwnedBy, excludedBy, TERMINAL_TYPES } from './sync.js'

const ID = '[a-z0-9]{16}'
const COMMAND = new RegExp('^/dsh (approve|reject|permissions) (' + ID + ')(?: (read-only|workspace-write|danger-full-access))?$')
export function parsePermissionCommand(body) {
  const text = typeof body === 'string' ? body.trim() : ''
  const m = COMMAND.exec(text)
  if (!m || (m[1] === 'permissions') !== Boolean(m[3])) return null
  return { action: m[1], id: m[2], ...(m[3] ? { mode: m[3] } : {}) }
}
export const isPermissionCommand = (body) => typeof body === 'string' && /^\s*\/dsh\s+(approve|reject|permissions)\b/u.test(body)
const stateOf = (p) => p.nativePermission?.state ?? p.state ?? p.status
const idOf = (p) => p.id ?? p.reviewId
const terminal = (p) => stateOf(p) !== 'pending'
const unexpired = (p, now) => { const value = p.nativePermission?.expiresAt ?? p.expiresAt; return value == null || (typeof value === 'number' ? value : Date.parse(value)) > now }
const safe = (v, max = 700) => String(v ?? '').replace(/[\r\n]+/g, ' ').slice(0, max)

export function permissionComment(record, p, sessionSettings) {
  const id = idOf(p)
  const state = stateOf(p)
  const lines = [
    (record.assignee?.url ? record.assignee.url + ' ' : '') + 'DSH 权限申请：' + id,
    '对话：' + safe(record.sessionId) + '；状态：' + safe(state),
    '操作：' + safe(p.title ?? p.toolName ?? '工具调用'),
    '原因：' + safe(p.nativePermission?.reason || p.description || p.reason),
    '申请权限：' + safe(p.nativePermission?.requestedMode ?? p.requestedMode ?? '见原生请求') + '；范围：仅本次调用。',
  ]
  const expiry = p.nativePermission?.expiresAt ?? p.expiresAt
  if (expiry) lines.push('有效期至：' + safe(typeof expiry === 'number' ? new Date(expiry).toISOString() : expiry))
  if (state === 'pending') {
    lines.push('仅当前负责人可在此 issue 新增一条完整指令：',
      '\u0060/dsh approve ' + id + '\u0060（仅允许一次）',
      '\u0060/dsh reject ' + id + '\u0060（拒绝一次）')
    if (sessionSettings?.mode) lines.push(
      '当前对话沙箱权限：' + sessionSettings.mode,
      '调整本对话后续调用权限：\u0060/dsh permissions ' + id + ' <read-only|workspace-write|danger-full-access>\u0060。',
      '对话权限持续到再次调整；danger-full-access 取消沙箱隔离。仅调整此对话，不改变全局默认或审批策略，也不自动批准这条挂起请求。')
    lines.push('普通「采用/同意」不会授权。批准只回应原调用，不重发命令；若宿主原生卡片仍显示，迟到点击不会重复授予。')
  } else lines.push('此申请已不再等待批准；旧指令不会重新执行。权限授予不代表操作执行成功。')
  return lines.join('\n\n')
}

export function createPermissionSync({ coordinator: c, getPermissions, sessionPermissions, clock = Date.now, logger = console }) {
  const chains = new Map()
  let disposed = false
  const lifetime = new AbortController()
  let boundService = null, unsubscribe = null
  function connect() {
    if (disposed) return
    const next = service()
    if (next === boundService) return
    unsubscribe?.(); boundService = next; unsubscribe = null
    unsubscribe = next?.subscribe?.((p) => {
      if (!disposed && p?.sessionId) notify(p.sessionId).catch(() => logger.warn?.('linear-agent: 权限状态同步失败，将在下次获取重试'))
    }) ?? null
  }
  const serial = (key, fn) => {
    const run = (chains.get(key) ?? Promise.resolve()).catch(() => {}).then(fn)
    chains.set(key, run)
    run.finally(() => { if (chains.get(key) === run) chains.delete(key) }).catch(() => {})
    return run
  }
  const service = () => { try { return getPermissions?.() ?? null } catch { return null } }
  const list = (sessionId) => { connect(); return service()?.list?.({ sessionId }) ?? [] }
  async function writeProjection(record, p) {
    if (p.sessionId !== record.sessionId || !/^[a-z0-9]{16}$/.test(idOf(p) ?? '')) return
    const id = idOf(p)
    const current = await c.record(record.issueId)
    const previous = current.permissionNotices?.[id]
    let settings = null
    try { settings = await sessionPermissions?.read(record.sessionId) } catch {}
    const fingerprint = (p.contentRevision ?? '') + ':' + stateOf(p) + ':' + (settings?.mode ?? '')
    if (previous?.fingerprint === fingerprint) return
    if (!previous && terminal(p)) return
    const body = permissionComment(record, p, settings)
    let comment
    if (previous?.commentId) comment = await c.call((token) => c.api.updateComment(token, previous.commentId, body))
    else {
      // Recover an acknowledged comment after a local state-save failure; never duplicate the same request notice.
      const recovered = (await c.listComments(record.issueId)).find((x) => x.author?.isMe && x.body.startsWith((record.assignee?.url ? record.assignee.url + ' ' : '') + 'DSH 权限申请：' + id + '\n'))
      comment = recovered ? await c.call((token) => c.api.updateComment(token, recovered.id, body)) : await c.call((token) => c.api.createComment(token, record.issueId, body))
    }
    await c.patch(record.issueId, (r) => ({
      permissionNotices: { ...(r.permissionNotices ?? {}), [id]: { fingerprint, commentId: comment.id,
        createdAt: previous?.createdAt ?? comment.createdAt, revision: p.contentRevision,
        sessionMode: settings?.mode ?? null,
        agentId: settings?.agentId ?? null } },
      seenCommentIds: rememberComments(r, [comment]),
    }))
  }
  async function notify(sessionId) {
    return serial(sessionId, async () => {
      if (disposed) return
      const record = await c.recordForSession(sessionId)
      if (!record || !['active', 'human', 'auto', 'merging'].includes(record.phase)) return
      // Verify current delegation/ownership before publishing operation metadata.
      const [issue, owner] = await Promise.all([c.call((token) => c.api.issue(token, record.issueId)), c.owner.current()])
      const app = c.appUser
      if (!issue || !owner || !isOwnedBy(issue, owner.id) || excludedBy(issue, c.config.excludeLabels) || TERMINAL_TYPES.includes(issue.state?.type)) return
      if (!app?.id || !isDelegatedTo(issue, app.id) || (await c.projectGate(issue)).missing) return
      if (!disposed) for (const p of list(sessionId)) await writeProjection(record, p)
    })
  }
  async function syncIssue(record, issue, comments) {
    if (!record?.sessionId || disposed) return comments
    return serial(record.sessionId, async () => {
      if (disposed) return comments.filter((comment) => !isPermissionCommand(comment.body))
      const commands = comments.filter((comment) => isPermissionCommand(comment.body))
      for (const comment of commands) {
        let latestRecord = await c.record(record.issueId)
        const processed = latestRecord.permissionCommands ?? {}
        if (processed[comment.id] || (latestRecord.seenCommentIds ?? []).includes(comment.id)) continue
        // Record intent BEFORE calling either permission capability; ambiguous failures never replay automatically.
        const command = parsePermissionCommand(comment.body)
        let result = '指令无效：请复制权限申请中的完整指令。'
        if (command) {
          const [freshIssue, freshComments, owner] = await Promise.all([
            c.call((token) => c.api.issue(token, issue.id)), c.listComments(issue.id),
            (async () => { const key = await c.owner.readKey(); return key ? c.api.personalViewer(key) : null })(),
          ])
          const fresh = freshComments.find((x) => x.id === comment.id)
          const appId = c.appUser?.id
          const allowed = freshIssue && owner && isOwnedBy(freshIssue, owner.id) &&
            isDelegatedTo(freshIssue, appId) && !excludedBy(freshIssue, c.config.excludeLabels) &&
            !TERMINAL_TYPES.includes(freshIssue.state?.type) && !(await c.projectGate(freshIssue)).missing && fresh?.body === comment.body &&
            fresh.author?.id === owner.id && fresh.author?.isMe === false && fresh.author?.app === false
          if (!allowed) result = '权限指令未执行：无法核实当前负责人、原始评论或有效委托。'
          else {
            const p = list(record.sessionId).find((x) => idOf(x) === command.id)
            latestRecord = await c.record(record.issueId)
            const notice = latestRecord.permissionNotices?.[command.id]
            const created = Date.parse(fresh.createdAt)
            const announced = Date.parse(notice?.createdAt)
            if (!p || (command.action !== 'permissions' && terminal(p)) || !unexpired(p, clock()) || !notice || !Number.isFinite(created) || !Number.isFinite(announced) || created <= announced ||
                (fresh.updatedAt && fresh.updatedAt !== fresh.createdAt)) result = '权限指令未执行：申请已失效、尚未发布，或指令不是申请发布后的新评论。'
            else {
              await c.patch(record.issueId, (r) => ({ permissionCommands: { ...(r.permissionCommands ?? {}), [comment.id]: { state: 'attempting', id: command.id, action: command.action, at: new Date(clock()).toISOString() } } }))
              try {
                const boundRecord = await c.record(record.issueId)
                if (disposed || lifetime.signal.aborted || boundRecord?.sessionId !== record.sessionId || !['active', 'human', 'auto', 'merging'].includes(boundRecord.phase)) throw new Error('disposed-or-stale-binding')
                if (command.action === 'permissions') {
                  if (!notice.sessionMode || !notice.agentId || !sessionPermissions?.change) throw new Error('unsupported')
                  const changed = await sessionPermissions.change({ sessionId: record.sessionId, mode: command.mode, expectedMode: notice.sessionMode, expectedAgentId: notice.agentId, signal: lifetime.signal })
                  if (changed?.mode !== command.mode) throw new Error('unconfirmed')
                  result = '本对话沙箱权限已调整为 ' + command.mode + '；未修改全局或审批策略，未批准挂起申请，未重发命令。'
                } else {
                  const decision = command.action === 'approve' ? 'approved' : 'rejected'
                  const revision = p.contentRevision
                  const response = await service().respond({ id: command.id, sessionId: record.sessionId, expectedRevision: revision, decision,
                    evidence: { authority: 'linear-owner', issueId: issue.id, commentId: fresh.id, authorId: owner.id, assigneeId: freshIssue.assignee.id,
                      verifiedAt: new Date(clock()).toISOString(), requestId: command.id, sessionId: record.sessionId, expectedRevision: revision, decision } })
                  const state = stateOf(response)
                  result = state === decision ? (decision === 'approved' ? '已允许该原生请求一次；不代表操作执行成功。' : '已拒绝该原生请求。') : '宿主返回状态：' + safe(state) + '；没有重新执行命令。'
                }
              } catch { result = '权限响应未确认；不会自动重试或重发命令。请查看 DSH 原生请求的当前状态。' }
            }
          }
        }
        // Unauthorized app/colleague commands are consumed, never sent to the model as instructions.
        await c.patch(record.issueId, (r) => ({ permissionCommands: { ...(r.permissionCommands ?? {}), [comment.id]: { state: 'handled', result, at: new Date(clock()).toISOString() } }, seenCommentIds: rememberComments(r, [comment]) }))
        const ack = await c.call((token) => c.api.createComment(token, record.issueId, 'DSH 权限指令 ' + comment.id + '：' + result))
        await c.patch(record.issueId, (r) => ({ seenCommentIds: rememberComments(r, [ack]) }))
      }
      const currentPermissions = list(record.sessionId)
      for (const p of currentPermissions) await writeProjection(record, p)
      // No capability survives a host restart/unload. Close persisted notices, never reconstruct a grant.
      const known = (await c.record(record.issueId)).permissionNotices ?? {}
      for (const [id, notice] of Object.entries(known)) {
        if (notice.fingerprint.includes(':pending:') && !currentPermissions.some((p) => idOf(p) === id)) {
          await writeProjection(record, { id, sessionId: record.sessionId, contentRevision: notice.revision, state: 'unavailable', description: '宿主当前无此申请；重启或卸载后旧授权入口已失效。' })
        }
      }
      return comments.filter((comment) => !isPermissionCommand(comment.body))
    })
  }
  function start() {
    connect()
    return () => { disposed = true; lifetime.abort(); unsubscribe?.(); unsubscribe = null; boundService = null }
  }
  return { start, connect, syncIssue, notify, pending: (sessionId) => list(sessionId).some((p) => !terminal(p)) }
}
