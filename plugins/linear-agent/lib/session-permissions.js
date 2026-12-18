/** Session-local sandbox control. No global preset, approval-policy switch or tool replay. */
export const SESSION_SANDBOX_MODES = Object.freeze(['read-only', 'workspace-write', 'danger-full-access'])
const get = (ctx, key) => { try { return typeof ctx.get === 'function' ? ctx.get(key) : ctx[key] } catch { return undefined } }
const fail = (code, message) => Object.assign(new Error(message), { code })
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 200 && id.trim() === id

/** The injected loader is a test seam; production loads the canonical public setter. */
export function createSessionPermissions(ctx, { loadSandboxPolicy = () => import('@deepseek-ai/dsh-sandbox-policy') } = {}) {
  const live = sessionId => {
    if (!validId(sessionId)) throw fail('invalid-session', '必须指定当前权限申请所属对话')
    const registry = get(ctx, 'agents')
    const agent = registry?.get?.(sessionId)
    if (!agent || agent.session?.id !== sessionId || registry.get(agent.id) !== agent) throw fail('session-not-live', '目标对话未加载或身份已变化；不恢复或唤醒其他对话')
    return agent
  }
  const snapshot = agent => {
    const sandbox = get(ctx, 'sandboxPolicy')
    const approval = get(ctx, 'approval')
    if (typeof sandbox?.resolve !== 'function' || typeof approval?.effectivePolicy !== 'function') throw fail('permission-unavailable', '宿主未提供当前会话权限读取接口')
    const policy = sandbox.resolve({ session: agent.session })
    const approvalPolicy = approval.effectivePolicy(agent.session)
    if (!SESSION_SANDBOX_MODES.includes(policy?.mode) || !['ask', 'never'].includes(approvalPolicy)) throw fail('permission-unavailable', '宿主返回未知权限；拒绝推测或修改')
    return { sessionId: agent.session.id, agentId: agent.id, mode: policy.mode, approvalPolicy, workspaceRoot: policy.workspaceRoot ?? null, running: agent.status === 'running' }
  }
  return {
    read(sessionId) { return snapshot(live(sessionId)) },
    async change({ sessionId, mode, expectedMode, expectedAgentId, signal } = {}) {
      if (!SESSION_SANDBOX_MODES.includes(mode) || !SESSION_SANDBOX_MODES.includes(expectedMode)) throw fail('invalid-mode', '权限值及预期值必须是明确支持的沙箱模式')
      if (signal?.aborted) throw fail('permission-cancelled', '权限调整调用方已停止')
      const agent = live(sessionId)
      const before = snapshot(agent)
      if (!validId(expectedAgentId) || expectedAgentId !== agent.id) throw fail('stale-agent', '权限审核必须绑定当前对话的明确身份')
      if (before.mode !== expectedMode) throw fail('stale-permission', '当前权限已变化，请重新读取后决定')
      if (before.mode === mode) return { ...before, previousMode: before.mode, changed: false }
      const api = await loadSandboxPolicy()
      if (typeof api?.setSandboxMode !== 'function') throw fail('permission-unavailable', '宿主缺少公开 setSandboxMode 接口')
      const ready = snapshot(agent)
      if (live(sessionId) !== agent || ready.mode !== expectedMode || ready.approvalPolicy !== before.approvalPolicy) throw fail('stale-permission', '权限执行前目标、当前模式或审批策略已变化')
      if (signal?.aborted) throw fail('permission-cancelled', '权限调整调用方已停止')
      // DSH owns the durable sandbox/mode event and its projection. Existing calls
      // retain their stamped policy; this changes subsequent confined calls only.
      api.setSandboxMode(agent.session, mode)
      const after = snapshot(agent)
      if (after.mode !== mode || after.approvalPolicy !== before.approvalPolicy) throw fail('permission-verification-failed', '宿主权限写入后读回不一致')
      const sessions = get(ctx, 'sessions')
      if (typeof sessions?.flush !== 'function') throw fail('permission-persistence-unknown', '会话权限已更新，但宿主未提供持久化确认接口')
      if (await sessions.flush(agent.session) !== true) throw fail('permission-persistence-unknown', '会话权限已更新，但宿主未确认持久化；请重新读取，不自动重试')
      return { ...after, previousMode: before.mode, changed: true }
    },
  }
}
