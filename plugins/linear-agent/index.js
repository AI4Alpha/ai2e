/**
 * Linear 委托插件 Host 入口（@ai4a/linear-agent）。
 * - 应用授权：client credentials，凭据存 DSH 凭据记录 linear-agent/app（lib/auth.js、lib/vault.js）；
 * - 本机负责人：个人 API key 存 DSH 凭据记录 linear-agent/owner，只用来确认身份（lib/owner.js）；
 * - 后台按间隔获取委托给 dsh 的 issue（lib/poller.js），每个 issue 一个对话（lib/coordinator.js、lib/session-host.js）；
 * - 对话内写回工具 linear_issue_*（lib/tools.js）；对话提问或请求审批时在 issue 上提示负责人；
 * - 模型设置（lib/models.js）：处理 issue 与项目周报的对话用的提供商、模型、思考等级由用户在插件设置里选，没有默认模型；issue 没选时不开始新的 issue 对话；
 * - 项目周报：每周为配置了工作区、本周期有变动的项目开一个周报对话，经 linear_weekly_report_publish 发布 Project update（lib/weekly.js）；
 * - 只读服务 linearReview（ctx.provide，仅进程内）：列出负责人名下待处理的 Human Review issue（lib/review-feed.js）；
 * - 页面接口 POST /api/linear-agent（lib/routes.js）。
 * 设计与验收记录在 Linear A4A-2133。
 */
import { TokenManager } from './lib/auth.js'
import { resolveConfig } from './lib/config.js'
import { Coordinator } from './lib/coordinator.js'
import { createPermissionSync } from './lib/permission-sync.js'
import { createSessionPermissions } from './lib/session-permissions.js'
import { createLinearApi } from './lib/linear-api.js'
import { Poller } from './lib/poller.js'
import { createArchiveMaintenance } from './lib/archive-maintenance.js'
import { createSessionOrigin, SERVICE_NAME as ORIGIN_SERVICE } from './lib/session-origin.js'
import { createRouteHandler } from './lib/routes.js'
import { createSessionHost } from './lib/session-host.js'
import { OWNER_KEY, OwnerIdentity } from './lib/owner.js'
import { createReviewFeed, SERVICE_NAME as REVIEW_SERVICE } from './lib/review-feed.js'
import { createGhPrReader } from './lib/pull-requests.js'
import { createGitDelivery } from './lib/delivery.js'
import { FileStateStore } from './lib/store.js'
import { createModelStore } from './lib/models.js'
import { mergeProjects } from './lib/sync.js'
import { createLinearTools } from './lib/tools.js'
import { createCreation } from './lib/creation.js'
import { createDiagnostic } from './lib/diagnostic.js'
import { createGitLog, createPrList, WEEKLY_CHECK_MS, WEEKLY_FIRST_CHECK_MS, WeeklyReporter } from './lib/weekly.js'
import { createCredentialVault } from './lib/vault.js'
import { withWorkspacePaths } from './lib/workspace-dirs.js'

export const name = 'linear-agent'
// credentials 用 ctx.get 读取（同 ai2e-balance），缺失时页面显示错误而不是让插件无法加载
export const inject = ['connection']

const ROUTE = '/api/linear-agent'

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

/**
 * 组装（便于测试注入端口）。
 * @param {object} ctx
 * @param {object} config 已解析的配置
 * @param {{api?: object, vault?: object, ownerVault?: object, store?: object, models?: object, getLlm?: () => object|undefined, host?: object, prReader?: object|null, delivery?: object|null, listWorkspaces?: Function, gitLog?: object, clock?: () => number}} [ports]
 */
export function createLinearAgent(ctx, config, ports = {}) {
  const logger = ctx.logger ?? console
  const api = ports.api ?? createLinearApi()
  const vault = ports.vault ?? createCredentialVault(() => ctx.get?.('credentials') ?? ctx.credentials)
  const auth = new TokenManager({ vault, api, scopes: config.scopes })
  const ownerVault = ports.ownerVault ?? createCredentialVault(() => ctx.get?.('credentials') ?? ctx.credentials, OWNER_KEY)
  const owner = new OwnerIdentity({ vault: ownerVault, api })
  const store = ports.store ?? new FileStateStore(config.root)
  // 模型设置：<root>/_models.json（lib/models.js）；宿主 llm 服务只在需要时读取
  const models = ports.models ?? createModelStore({
    root: config.root,
    getGlobalModel: () => ctx.get?.('workbenchModelDefaults')?.read(),
  })
  const getLlm = ports.getLlm ?? (() => {
    try {
      return ctx.get?.('llm') ?? ctx.llm
    } catch {
      return undefined
    }
  })
  const host = ports.host ?? createSessionHost(ctx, { logger })
  // Auto Review：attachment metadata 给不出结论时用 gh 只读查询 PR（配置 githubCli: false 可关闭）
  const prReader = ports.prReader !== undefined ? ports.prReader : config.githubCli ? createGhPrReader({ logger }) : null
  // Auto Review（没有 PR）：本地 git 解析提交，gh api 只读确认已推送与检查结果（同受 githubCli 控制）
  const delivery = ports.delivery !== undefined ? ports.delivery : config.githubCli ? createGitDelivery({ logger }) : null
  const coordinator = new Coordinator({ api, auth, owner, prReader, delivery, store, host, models, config, logger, ...(ports.clock ? { clock: ports.clock } : {}) })
  coordinator.permissionSync = ports.permissionSync ?? createPermissionSync({ coordinator,
    getPermissions: ports.getPermissions ?? (() => ctx.get?.('reviewPermissions')),
    sessionPermissions: ports.sessionPermissions ?? createSessionPermissions(ctx), logger, ...(ports.clock ? { clock: ports.clock } : {}),
  })
  const poller = config.enabled ? new Poller({ run: () => coordinator.runRound(), intervalMs: config.intervalSeconds * 1000, logger }) : null
  // 项目周报：本地 git 只读读取提交（参数数组、无 shell、超时与输出上限）；后台检查与获取分开计时
  const weekly = new WeeklyReporter({ api, auth, store, host, models, git: ports.gitLog ?? createGitLog(), prs: ports.prList !== undefined ? ports.prList : config.githubCli ? createPrList() : null, coordinator, config, logger, ...(ports.clock ? { clock: ports.clock } : {}) })
  const archiveMaintenance=createArchiveMaintenance({root:config.root,store,host,coordinator,weekly,enabled:config.enabled,...(ports.clock?{clock:ports.clock}:{})})
  coordinator.sessionArchive=archiveMaintenance.ledger;weekly.sessionArchive=archiveMaintenance.ledger
  const sessionOrigin = createSessionOrigin(archiveMaintenance.ledger)
  const weeklyTicker = config.enabled ? new Poller({ run: () => weekly.runDue(), intervalMs: WEEKLY_CHECK_MS, firstDelayMs: WEEKLY_FIRST_CHECK_MS, logger, label: '项目周报检查' }) : null
  // 项目目录的工作区选项：DSH 已打开的工作区（workspaceRegistry.list()，同 architecture-map / config-board 的用法）
  const listWorkspaces = ports.listWorkspaces ?? (() => {
    const registry = withWorkspacePaths(ctx.get?.('workspaceRegistry'))
    return typeof registry?.list === 'function' ? registry.list().map((w) => ({ id: w.id, title: w.title, path: w.path })) : null
  })
  const creation = createCreation({ api, auth, owner, coordinator, registry: () => ctx.get?.('workspaceRegistry') ?? null })
  const diagnostic = createDiagnostic({ api, auth, owner, coordinator })
  const handle = createRouteHandler({ auth, owner, coordinator, poller, config, weekly, creation, diagnostic, models, getLlm, listWorkspaces })
  // 只读服务 linearReview（审核插件扫描待处理的 Human Review issue）：复用上面的应用授权与本机负责人
  // projectDirs：每次调用时合并插件配置 projects 与页面保存的 state.projects（页面优先），与委托流程的解析一致
  const projectDirs = async () => mergeProjects(config.projects, (await store.load()).projects)
  const reviewFeed = createReviewFeed({ api, owner, projectDirs, logger, ...(ports.clock ? { clock: ports.clock } : {}) })
  return { api, auth, owner, store, models, coordinator, poller, weekly, creation, diagnostic, weeklyTicker, archiveMaintenance, sessionOrigin, reviewFeed, handle }
}

export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)
  const agent = createLinearAgent(ctx, config)
  const { coordinator, poller, weekly, weeklyTicker, archiveMaintenance, sessionOrigin, reviewFeed, handle } = agent
  const logger = ctx.logger ?? console
  ctx.effect(() => coordinator.permissionSync.start(), 'linear-agent: native permission sync')
  ctx.inject(['reviewPermissions'], (scope) => {
    scope.effect(() => { coordinator.permissionSync.connect(); return () => {} }, 'linear-agent: permission provider lifecycle')
  })

  // 进程内只读服务 linearReview：其它插件用 ctx.get('linearReview') 取得；effect 的清理函数在插件停用时注销。不经 connection 路由暴露。
  if (typeof ctx.provide === 'function') ctx.effect(() => ctx.provide(REVIEW_SERVICE, reviewFeed.service), 'linear-agent: linearReview service')
  else logger.warn?.('linear-agent: 宿主不支持 ctx.provide，linearReview 服务未注册')

  // No route/tool exposure; retained references fail closed after provider unload.
  if (typeof ctx.provide === 'function') ctx.effect(() => {
    const unregister = ctx.provide(ORIGIN_SERVICE, sessionOrigin.service)
    return () => { sessionOrigin.dispose(); unregister?.() }
  }, 'linear-agent: linearSessionOrigin service')
  else logger.warn?.('linear-agent: 宿主不支持 ctx.provide，linearSessionOrigin 服务未注册')

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: ROUTE,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request) => {
          let body
          try {
            body = await request.json()
          } catch {
            return json({ ok: false, error: { code: 'invalid-input', message: '请求格式无效' } }, 400)
          }
          try {
            return json(await handle(body))
          } catch (error) {
            return json({ ok: false, error: { code: 'internal', message: String(error?.message ?? error).slice(0, 300) } }, 500)
          }
        },
      }),
    'linear-agent: route',
  )

  ctx.inject(['tools'], (tctx) => {
    for (const definition of createLinearTools(() => coordinator, () => weekly)) {
      tctx.effect(() => tctx.tools.register(definition), `linear-agent: ${definition.name} tool`)
    }
  })

  // 对话需要人回答或批准时，在 issue 上提示负责人（同一 issue 10 分钟内最多一次）；不拦截原请求。
  const promptHuman = (agentRef, message, kind = 'question') => {
    const sessionId = agentRef?.session?.id ?? agentRef?.id
    if (sessionId === undefined || sessionId === null) return
    coordinator
      .recordForSession(String(sessionId))
      .then((record) => (record && ['active', 'human', 'auto', 'merging'].includes(record.phase) ? coordinator.requestHuman(String(sessionId), message, { automatic: true, kind }) : null))
      .catch((error) => logger.warn?.(`linear-agent: 提示负责人失败：${String(error?.message ?? error)}`))
  }
  if (typeof ctx.on === 'function') {
    // 页面「需要人处理」：请求等待回答/批准期间标记，next() 结束（已回答或已批准）后清除
    const track = (request, result) => {
      const sessionId = request?.agent?.session?.id ?? request?.agent?.id
      if (sessionId !== undefined && sessionId !== null) coordinator.markHumanPending(String(sessionId), result)
      return result
    }
    ctx.on('user-questions/request', (request, next) => {
      const questions = Array.isArray(request?.questions) ? request.questions.map((q) => q?.question).filter(Boolean) : []
      promptHuman(request?.agent, `对话里有问题等待回答：${questions.join('；').slice(0, 1000) || '（见对话）'}`)
      return track(request, next())
    })
    ctx.on('approval/request', (request, next) => {
      // Native permission details/commands use the dedicated reviewPermissions projection, not the question throttle.
      const sessionId = request?.agent?.session?.id ?? request?.agent?.id
      let nativeFeed
      try { nativeFeed = ctx.get?.('reviewPermissions') } catch {}
      if (!nativeFeed) {
        promptHuman(request?.agent, '对话有权限申请等待处理；审核权限桥不可用，请回 DSH 原生审批。普通 issue 回复不会授权。', 'permission')
        return track(request, next())
      }
      if (sessionId != null) coordinator.permissionSync.notify(String(sessionId)).catch(() => {})
      // The native UI can outlive a review/Linear winner; its Promise must not keep a phantom pending marker.
      return next()
    })
  }

  ctx.effect(()=>archiveMaintenance.start(),'linear-agent: idle session archive')
  if (poller) ctx.effect(() => poller.start(), 'linear-agent: poller')
  // 项目周报：到所选周几与时刻后执行；DSH 当天没开时，下次打开后的首次检查补发一次
  if (weeklyTicker) ctx.effect(() => weeklyTicker.start(), 'linear-agent: weekly report')
}
