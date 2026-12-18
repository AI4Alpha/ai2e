/**
 * 页面接口：POST /api/linear-agent，body {op, ...}。返回值不含 Secret、令牌或个人 API key（Client ID 只给末 4 位）。
 * - state：授权状态、本机负责人、获取状态（是否在获取、上次/下次时间、额度退避）、issue 与项目目录
 * - configure {clientId, clientSecret}：填写或更换应用凭据（先验证），随后获取一轮
 * - clear：删除应用凭据
 * - resumeAuth：清除「未授权」暂停，随后获取一轮
 * - setOwner {apiKey}：填写或更换个人 API key（先查 viewer 确认身份），随后获取一轮
 * - clearOwner：删除个人 API key（不再处理任何 issue）
 * - refresh：立即获取一轮（被限流时不提前重试）
 * - workflow {refresh?}：状态流转（各团队状态、当前配置与问题，以及 Linear 项目列表）；refresh 时重新读取 Linear 目录
 * - setWorkflow {teamId, workflow}：保存一个团队的状态流转（全部为状态 id），不合法时返回 {ok: false, errors}
 * - resetWorkflow {teamId}：恢复默认（按插件配置里的状态名重新解析）
 * - setMerge {merge: {autoMerge, method, baseBranches} | null}：保存自动合并设置（null 恢复插件配置）
 * - setProject {key, cwd, previousKey?}：为 Linear 项目设置本机工作目录（cwd 为空即删除；previousKey 为改名前的项目）
 * - setWeekly {settings: {enabled, weekday}}：保存项目周报设置（Host 校验，不合法时返回 {ok: false, error.fields}）
 * - getModels：issue / weekly 的原始选择、当前 Workbench 全局路线（可为 null）、未配置的必选项与宿主模型目录
 * - setModels {models: {issue?, weekly?}}：保存各项的自定义路线 {provider, model, reasoningEffort?}、跟随标记 {followGlobal: true} 或 null；
 *   与 setWeekly 同样的鉴权。自定义路线与思考等级必须来自当前模型目录；不合法时返回 {ok: false, error}；不含任何凭据
 * - createMeta {refresh?}：周报页「+」用的团队（含标签）与 Linear 项目
 * - createIssue {teamId, projectId, title, description?, labelIds?}：创建 issue，assignee 为本人、delegate 为应用 dsh；返回 {ok, issue}
 * - addWorkspace {projectId | newProject: {name, teamId}, path}：绑定 Linear 项目与本机工作区（缺少的 Linear 项目、本机目录自动创建）
 * - diagnose {teamId?}：连接诊断（A4A-2280）：创建临时 issue（本人负责、委托 dsh）并清理；返回 {ok, report}，只由配置页点击触发
 * - diagnostic.view：只读连接诊断真实进度 {ok, running, report}，复用同一 authenticated 页面路由
 * - setWeeklyProject {project, enabled}：单个项目的周报开关
 * - weeklyRun {project}：立即为一个已配置工作区的项目生成周报（同样受变动判定约束）
 * state 里的 weekly：周报设置、下次发布时间与每个项目的本周期状态（见 weekly.js view）
 * 会触发获取的操作最多等 ROUND_WAIT_MS 让这一轮结束，返回的状态尽量是获取之后的；没结束时 poll.running=true，页面稍后再读。
 */
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import { expandPortablePath, toPortablePath } from './home-path.js'
import { modelsSummary, modelsView, saveModels } from './models.js'

export const ROUND_WAIT_MS = 15_000

export async function directoryExists(path) {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

function within(promise, ms) {
  let timer
  return Promise.race([
    Promise.resolve(promise).catch(() => undefined),
    new Promise((resolve) => {
      timer = setTimeout(resolve, ms)
      timer.unref?.()
    }),
  ]).finally(() => clearTimeout(timer))
}

/**
 * @param {{auth: object, owner?: object, coordinator: object, poller: object|null, config: object,
 *   isDirectory?: (p: string) => Promise<boolean>, roundWaitMs?: number,
 *   listWorkspaces?: () => {id: string, title: string, path: string}[] | null}} deps
 *   listWorkspaces：DSH 已打开的工作区（workspaceRegistry.list()，左侧栏项目列表）；不可用时为 null，页面改为手填路径
 */
export function createRouteHandler({ auth, owner, coordinator, poller, config, weekly = null, creation = null, diagnostic = null, models = null, getLlm = () => undefined, isDirectory = directoryExists, roundWaitMs = ROUND_WAIT_MS, listWorkspaces = () => null }) {
  const workspaces = () => {
    try {
      const list = listWorkspaces()
      return Array.isArray(list) ? list.filter((w) => typeof w?.path === 'string' && isAbsolute(w.path)).map((w) => ({ id: String(w.id ?? w.path), title: String(w.title || w.path), path: w.path })) : null
    } catch {
      return null
    }
  }
  async function state() {
    const [authStatus, ownerStatus, snapshot, weeklyView] = await Promise.all([
      auth.status(),
      owner ? owner.status() : { status: 'unconfigured', user: null, reason: null },
      coordinator.snapshot(),
      weekly ? weekly.view() : null,
    ])
    const running = snapshot.poll.running === true || poller?.running === true
    return {
      ok: true,
      auth: authStatus,
      owner: ownerStatus,
      scopes: config.scopes,
      enabled: config.enabled,
      intervalSeconds: config.intervalSeconds,
      nextAt: poller?.nextAt ? new Date(poller.nextAt).toISOString() : null,
      ...snapshot,
      workspaces: workspaces(),
      weekly: weeklyView,
      models: models ? modelsSummary(models, getLlm) : null,
      poll: { ...snapshot.poll, running, backoff: poller?.backoff ?? null },
    }
  }

  const fetchRound = async () => {
    if (poller) await within(poller.runNow(), roundWaitMs)
  }

  return async function handle(body) {
    const op = body?.op
    if (op === 'state') return state()
    if (op === 'configure') {
      const result = await auth.configure({ clientId: body.clientId, clientSecret: body.clientSecret })
      if (!result.ok) return result
      await fetchRound()
      return state()
    }
    if (op === 'clear') {
      await auth.clear()
      return state()
    }
    if (op === 'resumeAuth') {
      await auth.resume()
      await fetchRound()
      return state()
    }
    if (op === 'setOwner') {
      if (!owner) return { ok: false, error: { code: 'unavailable', message: '本机负责人不可用' } }
      const result = await owner.configure(body.apiKey)
      if (!result.ok) return result
      await fetchRound()
      return state()
    }
    if (op === 'clearOwner') {
      if (owner) await owner.clear()
      return state()
    }
    if (op === 'refresh') {
      if (!poller) return { ok: false, error: { code: 'disabled', message: '定时获取已在插件配置中关闭' } }
      const backoff = poller.backoff
      if (backoff?.reason === 'rate-limited' && Date.parse(backoff.until) > Date.now()) return { ok: false, error: { code: 'rate-limited', message: 'Linear 限流中，额度恢复后自动继续' } }
      await within(poller.runNow(), roundWaitMs)
      return state()
    }
    if (op === 'workflow') return { ok: true, ...(await coordinator.workflowView({ force: body.refresh === true })) }
    if (op === 'setWorkflow' || op === 'resetWorkflow') {
      const teamId = typeof body.teamId === 'string' ? body.teamId : ''
      const result = op === 'setWorkflow' ? await coordinator.saveWorkflow(teamId, body.workflow) : await coordinator.resetWorkflow(teamId)
      if (!result.ok) return { ok: false, error: { code: 'invalid-input', message: result.errors.map((e) => e.message).join('；'), fields: result.errors } }
      return { ok: true, ...(await coordinator.workflowView()) }
    }
    if (op === 'setMerge') {
      const result = await coordinator.saveMergeSettings(body.merge === null ? null : body.merge ?? {})
      if (!result.ok) return { ok: false, error: { code: 'invalid-input', message: result.errors.map((e) => e.message).join('；'), fields: result.errors } }
      return { ok: true, ...(await coordinator.workflowView()) }
    }
    if (op === 'setProject') {
      const key = typeof body.key === 'string' ? body.key.trim() : ''
      const cwd = typeof body.cwd === 'string' ? body.cwd.trim() : ''
      const previousKey = typeof body.previousKey === 'string' ? body.previousKey.trim() : ''
      if (key === '') return { ok: false, error: { code: 'invalid-input', message: '请填写 Linear 项目名' } }
      // 接受绝对路径、~/Project/repo、Project/repo（相对主目录）；保存相对主目录的写法，换机器后仍指向同一个项目
      const home = homedir()
      const absolute = cwd === '' ? '' : expandPortablePath(cwd, home)
      if (cwd !== '' && (absolute === null || !isAbsolute(absolute) || !(await isDirectory(absolute)))) return { ok: false, error: { code: 'invalid-input', message: '工作目录必须是本机已存在的目录：绝对路径，或相对主目录的路径（如 ~/Project/repo）' } }
      await coordinator.setProject(key, cwd === '' ? null : toPortablePath(absolute, home), previousKey !== '' && previousKey !== key ? previousKey : null)
      return state()
    }
    if (op === 'setWeekly') {
      if (!weekly) return { ok: false, error: { code: 'unavailable', message: '项目周报不可用' } }
      const result = await weekly.saveSettings(body.settings)
      if (!result.ok) return { ok: false, error: { code: 'invalid-input', message: result.errors.map((e) => e.message).join('；'), fields: result.errors } }
      return state()
    }
    if (op === 'getModels') {
      if (!models) return { ok: false, error: { code: 'unavailable', message: '模型设置不可用' } }
      return { ok: true, models: await modelsView(models, getLlm) }
    }
    if (op === 'setModels') {
      if (!models) return { ok: false, error: { code: 'unavailable', message: '模型设置不可用' } }
      try {
        await saveModels(models, body.models, getLlm)
      } catch (error) {
        if (error?.code === 'invalid-input') return { ok: false, error: { code: 'invalid-input', message: error.message } }
        throw error
      }
      return state()
    }
    if (op === 'createMeta') {
      if (!creation) return { ok: false, error: { code: 'unavailable', message: '创建功能不可用' } }
      if (!(await auth.canPoll())) return { ok: false, error: { code: 'unauthorized', message: '应用授权后才能读取 Linear 团队与项目' } }
      return { ok: true, ...(await creation.catalog({ force: body.refresh === true })) }
    }
    if (op === 'createIssue' || op === 'addWorkspace') {
      if (!creation) return { ok: false, error: { code: 'unavailable', message: '创建功能不可用' } }
      if (!(await auth.canPoll())) return { ok: false, error: { code: 'unauthorized', message: '应用授权后才能在 Linear 创建内容' } }
      const result = op === 'createIssue' ? await creation.createIssue(body) : await creation.addWorkspace(body)
      if (!result.ok) return result
      // 创建后下一轮自动处理新 issue / 新绑定；这里不等待一整轮获取
      if (poller) poller.runNow().catch(() => {})
      return { ...result, state: await state() }
    }
    if (op === 'diagnostic.view') {
      if (!diagnostic) return { ok: false, error: { code: 'unavailable', message: '连接诊断不可用' } }
      return { ok: true, ...diagnostic.view() }
    }
    if (op === 'diagnose') {
      if (!diagnostic) return { ok: false, error: { code: 'unavailable', message: '连接诊断不可用' } }
      const result = await diagnostic.run(body)
      return result.ok ? { ok: true, report: result } : result
    }
    if (op === 'setWeeklyProject') {
      if (!weekly) return { ok: false, error: { code: 'unavailable', message: '项目周报不可用' } }
      const project = typeof body.project === 'string' ? body.project.trim() : ''
      const result = await weekly.setProjectEnabled(project, body.enabled)
      if (!result.ok) return { ok: false, error: { code: 'invalid-input', message: result.errors.map((e) => e.message).join('；') } }
      return state()
    }
    if (op === 'weeklyRun') {
      if (!weekly) return { ok: false, error: { code: 'unavailable', message: '项目周报不可用' } }
      const project = typeof body.project === 'string' ? body.project.trim() : ''
      if (project === '') return { ok: false, error: { code: 'invalid-input', message: '请选择项目' } }
      if (!(await auth.canPoll())) return { ok: false, error: { code: 'unauthorized', message: '应用授权后才能生成周报' } }
      // 生成可能要读 git 与 Linear：最多等 roundWaitMs，没结束时页面稍后再读（状态显示「生成中」）
      let settled = null
      await within(weekly.runNow(project).then((r) => { settled = r }), roundWaitMs)
      if (settled && settled.ok === false) return settled
      return state()
    }
    return { ok: false, error: { code: 'invalid-input', message: '未知操作' } }
  }
}
