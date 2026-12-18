/**
 * 连接诊断（A4A-2280）：一次可回收的 Linear 写操作，只由配置页用户点击触发，不作为 agent 工具暴露。
 * 步骤：创建临时 issue（assignee 为本人、delegate 为应用 dsh，不带项目）→ 清理。
 * - 应用令牌只在 coordinator.call 里使用，不进入报告、日志或浏览器；报告里的错误信息经脱敏。
 * - 清理在 finally 里执行：先移入回收站（issueDelete，30 天内可恢复）并读回确认；失败再归档并报告残留。不会把归档说成删除。
 * - 同一时间只允许一次诊断。
 */
import { errorSummary, isAuthError } from './errors.js'

export const DIAG_PREFIX = '[dsh-e2e-agent-activity]'
export const STEPS = Object.freeze(['create', 'cleanup'])

const redact = (text) => String(text ?? '').replace(/lin_(?:api|oauth|wh)_[A-Za-z0-9_-]+/g, '***').replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***').slice(0, 300)
const failure = (error) => ({ code: String(error?.code ?? 'error'), message: redact(errorSummary(error).message) })

export function createDiagnostic({ api, auth, owner, coordinator, clock = () => Date.now() }) {
  let running = false

  let report = null
  const view = () => structuredClone({ running, report })

  /** 入口先占用再预检：并发的第二次调用在预检之前就被拒。 */
  async function run(input) {
    if (running) return { ok: false, error: { code: 'busy', message: '已有一次诊断在运行' } }
    running = true
    report = null
    try {
      return await execute(input)
    } finally {
      running = false
    }
  }

  async function execute(input) {
    const body = input && typeof input === 'object' ? input : {}
    if (!(await auth.canPoll())) return { ok: false, error: { code: 'unauthorized', message: '应用授权后才能运行连接诊断' } }
    const person = owner ? await owner.current() : null
    if (!person) return { ok: false, error: { code: 'owner-unconfigured', message: '需要先在设置里确认本人账号，临时 issue 才能分配给你' } }
    const cat = await coordinator.loadCatalog()
    const teams = [...cat.teams.values()]
    const team = body.teamId ? cat.teams.get(String(body.teamId)) : teams.length === 1 ? teams[0] : null
    if (!team) return { ok: false, error: { code: 'invalid-input', message: '请选择团队' } }

    const startedAt = new Date(clock()).toISOString()
    const steps = Object.fromEntries(STEPS.map((key) => [key, { status: 'untested', message: '' }]))
    const set = (key, status, message) => { steps[key] = { status, message } }
    report = { ok: true, startedAt, team: { id: team.id, name: team.name }, issue: null, steps, cleanup: null }
    {
      // 1. 创建临时 issue
      let issue = null
      try {
        set('create', 'running', '')
        issue = await coordinator.call(async (token) => {
          const app = await api.viewer(token)
          return api.createIssue(token, {
            teamId: team.id,
            title: DIAG_PREFIX + ' ' + startedAt,
            description: '诊断对象：验证临时 issue 创建、本人分配与应用委托。创建于 ' + startedAt + '，诊断结束后会自动清理；如仍存在可手动删除。',
            assigneeId: person.id,
            delegateId: app.id,
          })
        })
        report.issue = { id: issue.id, identifier: issue.identifier, url: issue.url }
        set('create', 'passed', '已创建 ' + (issue.identifier || issue.id) + '，assignee 为本人，delegate 为 dsh')
      } catch (error) {
        const f = isAuthError(error) ? { code: 'unauthorized', message: '应用授权失效，请先重新授权' } : failure(error)
        set('create', 'failed', f.message + '（' + f.code + '）')
        set('cleanup', 'untested', '临时 issue 没有创建')
        return report
      }

      try {
        set('cleanup', 'running', '')
        report.cleanup = await cleanup(issue, team)
      } finally {
        if (report.cleanup) set('cleanup', report.cleanup.result === 'residual' ? 'failed' : 'passed', report.cleanup.message)
      }
      return report
    }
  }

  /** 清理临时 issue：移入回收站并读回确认；失败再归档；都失败报告残留。 */
  async function cleanup(issue, team) {
    const id = issue.id
    const label = issue.identifier || id
    let deleteError = null
    try {
      await coordinator.call((token) => api.deleteIssue(token, id))
      const after = await coordinator.call((token) => api.issueTrash(token, id))
      if (after === null || after.trashed) return { result: 'trashed', message: label + ' 已移入回收站（30 天内可恢复，未永久删除）', residual: false }
      deleteError = { code: 'verify', message: '删除请求成功但读回仍是正常状态' }
    } catch (error) {
      deleteError = failure(error)
    }
    // 降级：取消 + 归档
    let canceled = false
    try {
      const states = await coordinator.call((token) => api.teamStates(token, team.id))
      const target = states.find((s) => s.type === 'canceled')
      if (target) {
        await coordinator.call((token) => api.updateIssueState(token, id, target.id))
        canceled = true
      }
    } catch {
      /* 取消失败不阻止归档 */
    }
    try {
      await coordinator.call((token) => api.archiveIssue(token, id))
      const after = await coordinator.call((token) => api.issueTrash(token, id))
      if (after === null || after.archived || after.trashed) {
        return { result: 'archived', message: '删除失败（' + deleteError.message + '），已' + (canceled ? '取消并' : '') + '归档；' + label + ' 仍残留在 Linear，需要时手动删除', residual: true }
      }
    } catch (error) {
      deleteError = { code: deleteError.code, message: deleteError.message + '；归档也失败：' + failure(error).message }
    }
    return { result: 'residual', message: '删除与归档均失败（' + deleteError.message + '）；' + label + ' 仍残留，请手动删除', residual: true }
  }

  return { run, view }
}
