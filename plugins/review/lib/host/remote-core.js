/**
 * review Remote 服务的实现（与 Typert 协议包解耦，便于测试）。remote.js 传入真实的 TypertRemoteService 与 Remote 装饰器；
 * 测试传入替身。
 *
 * - 服务键与 wire 命名空间都是 `review`；方法与 client/src/contract.js 一一对应，单参数 input，返回 {ok, value} / {ok:false, error}，从不抛异常。
 * - actor 由 `ctx.invocation` 构造：经网关的调用为 {kind:'user', via:'remote', principal}；通过/驳回要求 owner。
 * - 会话标签：input.scopeSessionId 由 Host 解析成所属工作区；只返回该工作区的数据，带其它 workspaceId 的请求被拒绝。
 * - `localService()`（非 Remote 方法）把同一个 ReviewBoard 交给 AI 工具（index.js）进程内使用。
 * - 可变状态放在 this.state：Cordis 会经调用方 Context 代理服务实例，避免在代理上新增属性，也不用 #private 字段。
 */
import { ReviewBoard, requireOwner } from '../service.js'
import { toErrorPayload } from '../errors.js'
import { METHODS, NAMESPACE, NO_INPUT, TYPERT, WRITE_METHODS } from '../../contract.js'
import { resolveGuidance } from './guidance.js'
import { resolveWorkspaceScope } from '../workspace-scope.js'
import { createSessionHost } from './session-host.js'
import { createDescriber, runLlm } from '../describer.js'
import { ReviewInstructions } from '../review-instructions.js'
import { isGlobalModelChoice, readModelCatalog } from '../model-route.js'
import { withWorkspacePaths } from '../workspace-dirs.js'

/** 由网关调用上下文构造 actor。 */
export function remoteActor(invocation) {
  if (invocation === undefined || invocation === null) {
    return { kind: 'user', userId: null, sessionId: null, device: null, via: 'in-process', principal: null }
  }
  return { kind: 'user', userId: 'local', sessionId: null, device: 'browser', via: 'remote', principal: invocation.peer?.principal?.kind ?? 'unknown' }
}

/** 纯 JS 不能写 `@Remote` 装饰器语法：手动按 TC39 装饰器协议应用一次，把 Remote 标记写到原型上。 */
export function markRemote(cls, methods, Remote) {
  const probe = Object.create(cls.prototype)
  for (const method of methods) {
    Remote(method)(cls.prototype[method], {
      kind: 'method', name: method, static: false, private: false,
      access: { has: (obj) => method in obj, get: (obj) => obj[method] },
      metadata: undefined,
      addInitializer(initializer) { initializer.call(probe) },
    })
  }
}

/**
 * @param {{Base: Function, Remote: Function, registry?: () => any, clock?: () => Date, sessionHost?: () => any}} deps
 *   registry / clock / sessionHost 仅供测试注入；正式运行用 ctx.get('workspaceRegistry') 与真实会话服务。
 * 初审、描述、处理对话用哪个模型由用户在插件设置里选（lib/model-settings.js，没有默认值；没选齐审核插件不可用）。
 * 行配置：{ root?, reviewer?: { auto?, timeoutSeconds? }, notifyOnApprove?: boolean（默认 true）,
 *   scan?: { enabled?, intervalMinutes?, linear?（默认 true）, githubPrs?（默认 false）, fetch?（默认 false：每轮先 git fetch --prune，会联网）, linearWorkspace? }, guidance?: { enabled?: boolean, types?: string[] } }
 * 定时扫描随本服务启停（ctx.effect）：启动后约 30 秒第一次扫描；多个进程（web、desktop、多实例）只有领导者扫描。
 */
export function defineReviewRemote({ Base, Remote, registry, clock, sessionHost, scanOptions, modelSettings, riskSettings }) {
  class ReviewRemote extends Base {
    static inject = ['typert']

    constructor(ctx, config) {
      super(ctx, NAMESPACE)
      const options = config && typeof config === 'object' ? config : {}
      const getRegistry = registry ?? (() => {
        try {
          return withWorkspacePaths(this.ctx.get?.('workspaceRegistry'))
        } catch {
          return undefined
        }
      })
      const getSessionHost = sessionHost ?? (() => createSessionHost(this.ctx))
      const root = typeof options.root === 'string' && options.root.startsWith('/') ? options.root : undefined
      // linear-agent 注册的进程内只读服务 linearReview（不经 Remote 暴露）；缺失（旧版、没装）时 Human Review 来源被跳过
      const getLinear = () => {
        try {
          return this.ctx.get?.('linearReview')
        } catch {
          return undefined
        }
      }
      // 便宜模型描述走宿主的 llm 服务（没有对话也能调用）；缺失或没有可用的便宜模型时静默退回模板
      const getLlm = () => {
        try {
          return this.ctx.get?.('llm')
        } catch {
          return undefined
        }
      }
      const getGlobalModel = () => {
        try { return this.ctx.get?.('workbenchModelDefaults')?.read() ?? null } catch { return null }
      }
      const instructions = new ReviewInstructions({ getSkills: () => this.ctx.get?.('skills') ?? this.ctx.skills })
      let board
      const describer = options.describer?.enabled === false ? null : createDescriber({
        getLlm, instructions, getRoute: () => board?.models?.pick('describer') ?? null,
        followsGlobal: () => isGlobalModelChoice(board?.models?.read().describer), config: options.describer,
      })
      // 技能自进化草稿：用设置里「初审意见」的模型（没选或不可用时本周期不生成草稿，下个周期再试）。
      const evolutionDraft = ({ system, user, signal }) => runLlm(getLlm, { route: board?.models?.pick('reviewer') ?? null, system, user, signal, timeoutSeconds: 180, temperature: 0.2 })
      board = new ReviewBoard({ evolution: options.evolution, evolutionDraft, instructions, root, registry: getRegistry, clock, reviewer: options.reviewer, sessionHost: getSessionHost, notifyOnApprove: options.notifyOnApprove, scan: options.scan, scanOptions, linear: getLinear, describer, models: modelSettings ?? true, riskPolicy: options.riskPolicy, riskSettings, getGlobalModel, catalog: () => readModelCatalog(getLlm) })
      this.state = { board, registry: getRegistry, guidance: resolveGuidance(options.guidance) }
      if (typeof this.ctx.provide === 'function') {
        const permissions = board.permissions
        this.ctx.effect(() => this.ctx.provide('reviewPermissions', Object.freeze({
          list: (input) => permissions.list(input), subscribe: (fn) => permissions.subscribe(fn), respond: (input) => permissions.respond(input),
        })), 'review: native permission feed')
      }
      this.ctx.typert.register(TYPERT)
      if (typeof this.ctx.effect === 'function') {
        this.ctx.effect(() => () => {board.permissions.dispose();board.questions.dispose()}, 'review: native permissions cleanup')
        this.ctx.effect(() => () => board.disposeModelWork?.(), 'review: model work cleanup')
      }
      // 清理（停止定时器、释放领导者锁）挂在 ctx.effect 上；没有 effect 的最小上下文（测试替身）不启动定时扫描。
      try {
        if (typeof this.ctx.effect === 'function' && !scanOptions?.noStart) this.ctx.effect(() => board.scanner.start(), 'review: scan')
      } catch {
        // 定时扫描启动失败不影响审核功能
      }
    }

    /** 提示段落的行配置（同步，供 Host 入口的 systemPrompt 段落读取；非 Remote 方法）。 */
    guidanceConfig() {
      return this.state.guidance
    }

    /** 模型设置齐了吗（同步，供提示段落读取；非 Remote 方法）。 */
    modelsReady() {
      return this.state.board.modelsReady()
    }

    /** 给同包 AI 工具用的服务（非 Remote 方法，不经网关暴露）。 */
    async localService() {
      return this.state.board
    }

    invocation() {
      try {
        return this.ctx.invocation
      } catch {
        return undefined
      }
    }

    async dispatch(method, input) {
      const actor = remoteActor(this.invocation())
      try {
        const args = input && typeof input === 'object' ? { ...input } : {}
        let scope = null
        if (Object.hasOwn(args, 'scopeSessionId')) {
          const sessionId = args.scopeSessionId
          delete args.scopeSessionId
          try {
            scope = await resolveWorkspaceScope(this.state.registry(), sessionId)
          } catch (error) {
            const unresolved = error && error.code === 'workspace/unresolved'
            return { ok: false, error: { code: unresolved ? 'WORKSPACE_UNRESOLVED' : 'UNAVAILABLE', message: unresolved ? '此会话不属于任何工作区' : '宿主工作区目录不可用', details: {} } }
          }
          if (args.workspaceId !== undefined && args.workspaceId !== scope.workspaceId) return { ok: false, error: { code: 'FORBIDDEN', message: '只能访问本会话所属工作区的数据', details: {} } }
          args.workspaceId = scope.workspaceId
        }
        const board = this.state.board
        if (method === 'getSettings') return { ok: true, value: board.settings() }
        if (method === 'getRiskPolicy') return { ok: true, value: await board.riskPolicyView(actor) }
        if (method === 'getModels') return { ok: true, value: await board.modelsView(actor) }
        if (method === 'getPendingCounts') return { ok: true, value: await board.getPendingCounts(actor) }
        if (method === 'getScan') return { ok: true, value: await board.scanStatus(actor) }
        if (WRITE_METHODS.includes(method)) requireOwner(actor)
        if (method === 'scanNow') return { ok: true, value: await board.scanNow(actor) }
        if (method === 'setRiskPolicy') return { ok: true, value: await board.setRiskPolicy(actor, args) }
        if (method === 'setModels') return { ok: true, value: await board.setModels(actor, args) }
        const value = await board[{ listReviews: 'list', getReview: 'get', decide: 'decide', answerQuestion: 'answerQuestion', retryNotify: 'retryNotify' }[method]](actor, args)
        return { ok: true, value: scope && method === 'listReviews' ? { ...value, workspaces: value.workspaces.filter((w) => w.id === scope.workspaceId) } : value }
      } catch (error) {
        return { ok: false, error: toErrorPayload(error) }
      }
    }
  }

  for (const method of METHODS) {
    const fn = NO_INPUT[method]
      ? { async [method]() { return this.dispatch(method, {}) } }[method]
      : { async [method](input) { return this.dispatch(method, input) } }[method]
    Object.defineProperty(ReviewRemote.prototype, method, { value: fn, writable: true, configurable: true })
  }
  markRemote(ReviewRemote, METHODS, Remote)
  return ReviewRemote
}
