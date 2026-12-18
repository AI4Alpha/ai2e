/**
 * 审核服务（ReviewBoard）：把纯模型（model.js）、存储（store.js）与初审（reviewer.js）接起来。
 * - AI（工具，actor.kind 'ai'）：提交审核单、重新提交被驳回的审核单、查询、回报执行结果；
 * - 面板用户（经已认证 Remote 的 owner）：通过、驳回（可带返工：回原对话或新开对话）；
 * - 初审只写入意见，没有通过/驳回权；高风险动作的通过只能来自用户；
 * - 定时扫描（lib/scan，仅领导者进程）经 scanSink() 创建 source.kind='scan' 的审核单、撤销对象已消失的待审单；
 * - 通过后向来源对话（扫描来源的则新开一个对话）投递「请执行已批准的动作并回报」；失败不撤销通过，结果记入该轮。
 * 审核单按工作区分目录存放；工作区路径不进入任何返回值。
 */
import { conflict, forbidden, invalid, notFound, unavailable } from './errors.js'
import { MODEL_SLOTS, ModelSettings } from './model-settings.js'
import { checkRoute, isGlobalModelChoice, normalizeRoute, routeKey } from './model-route.js'
import { ReviewStore } from './store.js'
import {
  STATUSES, TYPES, markProcessingFailure, buildOrigin, classifyRisk, commitDecision, contentRevision, countByStatus, createReview, decide, detail, decisionReceipts, findNotifySession, latestRound, normalizeSubmission, recordExecution,
  resubmit, revise, setDescription, setInitialReview, setNotify, setRework, summarize, withdraw,
} from './model.js'
import { ScanService } from './scan/scanner.js'
import { isDescribable, keyScope } from './scan/keys.js'
import { createPushLifecycle, pushKey } from './push-lifecycle.js'
import { maintainWorkspace } from './maintenance.js'
import { retainReviews } from './review-retention.js'
import { inspectProcessing } from './execution-watchdog.js'
import { SkillEvolution } from './skill-evolution.js'
import { inspectLinear, finishLinearObject } from './scan/linear.js'
import { issuesOf, LEFT_REVIEW_REASON } from './scan/resolve.js'
import { join } from 'node:path'
import { openSync,closeSync,unlinkSync,mkdirSync,realpathSync } from 'node:fs'
import { RiskSettings } from './risk-settings.js'
import { ModelConcurrency } from './model-concurrency.js'
import { validateGateDecision, GATE_DECISION_CONTRACT } from './gate-decision.js'
import { SessionArchive, SESSION_ARCHIVE_FAILURE_LIMIT } from './session-archive.js'
import { ReviewInstructions, buildInstructionPrompt } from './review-instructions.js'
import { ReviewLearning } from './review-learning.js'
import { learningEvidence } from './learning-evidence.js'
import { markFailureSession } from './failure-session.js'
import { classifyHostRisk, normalizeRiskLevel, maxRisk, evaluateRiskPolicy, RISK_LEVELS, reviewRisk, assessmentReason, isTrustedScanContext, evaluateReviewAssignment, actionAuthorizationAllowed } from './risk-policy.js'
import { isLifecycleReadable } from './lifecycle-readable.js'
import { NativePermissionBoard } from './native-permission.js'
import { NativeQuestionBoard } from './native-question.js'
import { buildReviewPrompt, parseReviewReply, resolveReviewerConfig, projectReviewContext, projectReviewAction, REVIEW_CONTEXT_CONTRACT } from './reviewer.js'
import { resolveWorkspaceScope } from './workspace-scope.js'
const PROJECTION_FRESH_MS = 15000
const PROJECTION_WAIT_MS = 250

export function normalizeActor(actor) {
  if (!actor || (actor.kind !== 'user' && actor.kind !== 'ai')) throw forbidden('缺少调用方身份')
  return actor
}

/** 用户专属：只有经已认证 Remote 进来的 owner。 */
export function requireOwner(actor) {
  const a = normalizeActor(actor)
  if (!(a.kind === 'user' && a.via === 'remote' && a.principal === 'owner')) throw forbidden('只有面板用户可以执行此操作')
  return a
}

/** 通过后发给对话的消息：审核单、已批准的动作、回报的方法。 */
export function approvalMessage(review) {
  const round = latestRound(review)
  const action = round.action
  const approval = (round.decisions || []).filter((entry) => entry.decision === 'approved').at(-1)
  return [
    '审核单《' + review.title + '》（review_id: ' + review.id + '，第 ' + review.round + ' 轮）已通过，请执行已批准的动作，然后调用 review_report_execution 回报。',
    ...(approval?.by?.kind==='system'?['授权来自系统风险门阀（非用户点击）；仅适用于审计记录绑定的内容版本。']:[]),
    ...originLines(round),
    ...(round.summary ? ['提交说明：' + round.summary.slice(0, 600)] : []),
    ...(approval && approval.comment ? ['用户通过时的意见：' + approval.comment] : []),
    ...(action ? ['已批准的动作：' + action.description, ...(action.argv ? ['参数数组：' + JSON.stringify(action.argv)] : [])] : []),
    '只执行上面已批准的内容；需要别的操作请重新提交审核。成功用 ok=true 回报（附提交 sha、PR 链接等结果），失败用 ok=false 回报。',
    '收尾义务：本任务实际完成（包括人工处理失败）后，必须在最终回复前调用 review_learning_pending，逐样本调用 review_learning_complete 完成根因、经验或不改规则理由及验证；不能只执行和回报就结束。任务尚未结束时不要伪造 task_completed，不为学习新开对话。',
    ...(['high','critical'].includes(reviewRisk(review,round).level) && approval?.by?.kind==='user' ? ['这是高风险动作，已由用户在面板确认；仍只按已批准的内容执行。'] : []),
  ].join('\n')
}

/** 通知消息里的「审核内容 / 来源」两行：让接手的 AI 不必猜；没有这些字段的旧审核单不输出。 */
export function originLines(round) {
  const origin = round.origin
  const kind = origin ? (origin.kind === 'scan' ? '扫描' : 'AI 提交') : ''
  const where = origin && origin.conversation ? '，对话「' + (origin.conversation.title || origin.conversation.sessionId) + '」' : ''
  return [
    ...(round.content ? ['审核内容：' + round.content] : []),
    ...(origin && origin.reason ? ['来源：' + kind + where + '；需要审核的原因：' + origin.reason] : []),
  ]
}

/** 驳回后的处理方式：auto（默认）= AI 来源回原对话、扫描来源新开对话；none = 只记录意见、不启动 AI 处理。 */
const GLOBAL_MODEL_UNAVAILABLE = '全局默认模型未设置或不可用。请在 DSH 插件 → Workbench 配置全局默认模型，或在审核配置里关闭跟随并单独选择。'

const REWORK_MODES = Object.freeze(['auto', 'none', 'original', 'new'])

/** 驳回后发给处理对话的消息：审核单、意见、重新提交的方法；扫描来源的单子驳回只表示暂不处理，避免 AI 乱改。 */
export function reworkMessage(review, comment) {
  const round = review.rounds && review.rounds.length > 0 ? latestRound(review) : {}
  if (review.source && review.source.kind === 'scan') {
    return [
      '该审核被驳回：' + (comment || '（用户没有写意见）'),
      '审核单《' + review.title + '》（review_id: ' + review.id + '，第 ' + review.round + ' 轮）',
      ...originLines(round),
      '这是扫描发现的对象，驳回表示暂不处理；若无需改动请回复确认，不要重复提交。',
      '处理后如需再次审核，请用 review_submit(review_id=' + review.id + ') 提交新一轮（带上 content 与 reason）；没有改动就不要提交。',
    ].join('\n')
  }
  return [
    '审核单《' + review.title + '》（review_id: ' + review.id + '，第 ' + review.round + ' 轮）被驳回。',
    ...originLines(round),
    '驳回意见：' + (comment || '（用户没有写意见，请先在对话里向用户确认要改什么）'),
    '请按意见返工；完成后调用 review_submit 并带上 review_id: ' + review.id + '（以及 content 与 reason），把修改后的内容作为新一轮重新提交。',
  ].join('\n')
}

export class ReviewBoard {
  /**
   * @param {{root?: string, registry?: () => any, clock?: () => Date, reviewer?: object, sessionHost?: () => any, store?: ReviewStore,
   *   notifyOnApprove?: boolean, scan?: object, scanner?: ScanService, scanOptions?: object}} options
   * sessionHost() 返回 { deliver(sessionId, text), createSession({workspaceId, title}) }，缺省时驳回不能返工、通过不能通知。
   * notifyOnApprove 默认 true；scan 是行配置 { enabled, intervalMinutes }；scanOptions 仅供测试注入（git、时钟、实例 id 等）。
   */
  constructor({ root, registry, clock = () => new Date(), reviewer, sessionHost, store, notifyOnApprove = true, scan, scanner, scanOptions, linear, describer, models, getGlobalModel, catalog, riskPolicy, riskSettings, gateRunner, evolution, evolutionDraft, gateTimeoutMs = 60000, instructions } = {}) {
    this.store = store ?? new ReviewStore({ root })
    this.riskPolicy = riskSettings ?? new RiskSettings({ root:this.store.root, initial:riskPolicy })
    this.modelConcurrency = new ModelConcurrency({getLimit:()=>this.riskPolicy.read().modelConcurrency??3})
    this.gateTimeoutMs = Number.isInteger(gateTimeoutMs)&&gateTimeoutMs>0&&gateTimeoutMs<=60000?gateTimeoutMs:60000
    this.gateRunnerGeneration=0
    this.gateRunner = gateRunner ?? null
    this.learningDeclarations = new Set()
    this.learning = new ReviewLearning({ store: this.store, verifyTaskCompletion: ({workspaceId,sessionId,taskEnd}) => this.learningDeclarations.has(JSON.stringify([workspaceId,sessionId,taskEnd])) })
    this.instructions = instructions ?? new ReviewInstructions()
    if (this.instructions instanceof ReviewInstructions) this.instructions.learning = this.learning
    // Skill self-evolution rides the scan maintenance (leader only); the draft model call shares the board's model queue.
    this.evolution = new SkillEvolution({ store: this.store, learning: this.learning, instructions: this.instructions, workspaces: () => this.workspaces(), clock: () => this.clock(), enabled: evolution?.enabled !== false,
      draft: typeof evolutionDraft === 'function' ? args => this.modelConcurrency.run(signal => evolutionDraft({ ...args, signal })) : null })
    if (this.instructions instanceof ReviewInstructions) this.instructions.evolution = this.evolution
    this.gatePending = new Map()
    this.initialWork = new Set()
    this.processingPosts = new Set()
    this.pushes = createPushLifecycle(this.store, clock)
    this.linear = linear ?? scanOptions?.linear
    this.issueRefresh = null
    this.listFlights = new Map()
    this.projectionCache = new Map()
    this.permissions = new NativePermissionBoard({ clock: () => clock().getTime() })
    this.questions = new NativeQuestionBoard({clock:()=>clock().getTime()})
    this.learningWork = new Set()
    const captureNativeLearning=review=>{
      if(this.modelConcurrency.closed||!review.rounds?.some(round=>round.decisions?.some(event=>event.by?.kind==='user')))return
      const work=this.learning.syncReview({review});this.learningWork.add(work);work.finally(()=>this.learningWork.delete(work)).catch(()=>{})
    }
    this.permissions.subscribe(captureNativeLearning)
    this.questions.subscribe(captureNativeLearning)
    // 模型设置（model-settings.js）：true = 用审核根目录里的设置文件；对象 = 注入（测试）；缺省 = 不设门槛（只有直接构造 ReviewBoard 的测试这样用）。
    this.models = models === true ? new ModelSettings({ root: this.store.root, optional: describer ? [] : ['describer'], getGlobalModel }) : (models ?? null)
    this.getGlobalModel = () => {
      try { return normalizeRoute(getGlobalModel?.()) } catch { return null }
    }
    this.catalog = typeof catalog === 'function' ? catalog : async () => ({ ok: false, providers: [] })
    this.registry = registry
    this.clock = clock
    this.reviewer = resolveReviewerConfig(reviewer)
    this.sessionHost = sessionHost
    this.sessionArchive = new SessionArchive({root:this.store.root,sessionHost:()=>this.sessionHost?.(),clock:this.clock})
    this.notifyOnApprove = notifyOnApprove !== false
    this.initialReviewRunner = null
    this.describer = describer ? {...describer,run:args=>this.modelConcurrency.run(signal=>describer.run({...args,signal}),{signal:args?.signal})} : null
    this.retrying = new Set()
    this.sessionProbe = new Map()
    this.scanner = scanner ?? new ScanService({
      dir: join(this.store.root, '_scan'),
      workspaces: () => this.#workspacePaths(),
      sink: this.scanSink(),
      ready: () => this.modelsReady(),
      scanBlocker: async () => {
        const blocker = await this.#modelBlocker()
        return blocker === 'global' ? GLOBAL_MODEL_UNAVAILABLE : blocker === 'missing' ? '审核插件还没有选择模型，请先到插件设置里选择' : null
      },
      config: scan,
      clock: () => this.clock().getTime(),
      ...(linear ? { linear } : {}),
      ...(this.describer ? { describer: this.describer } : {}),
      ...scanOptions,
    })
  }

  /** 同步检查设置是否齐全，供系统提示和扫描轮询使用；目录校验只在异步操作边界执行。 */
  modelsReady() {
    return this.models ? this.models.ready() : true
  }

  /** 提交与开扫前：必选项中有跟随选择时，只需校验一次全局路由。 */
  async #modelBlocker() {
    if (!this.models) return null
    const settings = this.models.read()
    const required = MODEL_SLOTS.filter((slot) => !this.models.optional.has(slot))
    const follows = required.some((slot) => isGlobalModelChoice(settings[slot]))
    const globalRoute = follows ? this.getGlobalModel() : null
    if (follows && !globalRoute) return 'global'
    if (required.some((slot) => !settings[slot])) return 'missing'
    if (globalRoute && !checkRoute(await this.catalog(), globalRoute).ok) return 'global'
    return null
  }

  /** 设置页读取：当前选择、还缺哪些、可选的提供商与模型。 */
  async modelsView(actor) {
    normalizeActor(actor)
    const catalog = await this.catalog()
    const current = this.models ? this.models.read() : { reviewer: null, describer: null, session: null }
    const optional = this.models ? [...this.models.optional] : []
    const globalRoute = this.getGlobalModel()
    const globalAvailable = checkRoute(catalog, globalRoute).ok
    // 对照同一份快照：自定义项仍按是否设置判断，跟随项还需全局路由在目录里可用。
    const missing = this.models ? MODEL_SLOTS.filter((slot) => !optional.includes(slot) && (!current[slot] || (isGlobalModelChoice(current[slot]) && !globalAvailable))) : []
    return { settings: current, missing, ready: missing.length === 0, optional, providers: catalog.providers, catalogAvailable: catalog.ok, globalRoute, globalAvailable }
  }

  /** 设置页保存（面板用户）：跟随标记独立保存；自定义模型与等级必须通过目录校验；null 清除。 */
  async setModels(actor, input) {
    requireOwner(actor)
    if (!this.models) throw unavailable('模型设置不可用')
    const patch = input && typeof input === 'object' && !Array.isArray(input) && input.settings && typeof input.settings === 'object' ? input.settings : null
    if (!patch || Array.isArray(patch)) throw invalid('缺少 settings')
    const choices = Object.entries(patch)
    // 无目录时仍能启用或关闭跟随；保留原有的非跟随写入限制。
    const current = this.models.read()
    const needsCatalog = choices.length === 0 || choices.some(([slot, picked]) => !isGlobalModelChoice(picked) && !(picked === null && isGlobalModelChoice(current[slot])))
    const catalog = await this.catalog()
    if (needsCatalog && !catalog.ok) throw unavailable('宿主没有提供模型目录，无法保存')
    for (const [slot, picked] of choices) {
      if (picked === null || isGlobalModelChoice(picked)) continue
      const checked = checkRoute(catalog, picked)
      if (!checked.ok) throw invalid((checked.code === 'effort-unsupported' ? '所选思考等级该模型不提供：' : '所选模型不在已配置的模型里：') + slot)
    }
    this.models.write(patch)
    if(Object.hasOwn(patch,'gate'))this.scheduleRiskPolicy()
    return this.modelsView(actor)
  }

  /** 扫描来源审核单的初审 runner（Host 入口注入）；没有时记为初审不可用。 */
  setInitialReviewRunner(runner) {
    this.initialReviewRunner = typeof runner === 'function' ? runner : null
  }

  #workspacePaths() {
    let list
    try {
      list = this.registry?.()?.list?.() ?? []
    } catch {
      list = []
    }
    return list.filter((w) => w && w.id !== undefined && w.id !== null && typeof w.path === 'string' && w.path !== '').map((w) => ({ id: String(w.id), title: typeof w.title === 'string' && w.title ? w.title : String(w.id), path: w.path }))
  }

  async maintainReviewSessions(workspaceId,{verify}={}) {
    const live=async()=>!this.modelConcurrency.closed&&(!verify||await verify()===true)&&!this.modelConcurrency.closed
    const allRecords=async()=>{
      const rows=[]
      for(const workspace of this.workspaces())rows.push(...await this.store.list(workspace.id))
      return rows
    }
    const records=await this.store.list(workspaceId)
    for(const review of records) for(const round of review.rounds??[]) {
      if(!round || typeof round!=='object')continue
      for(const record of [...decisionReceipts(round,'notify'),...decisionReceipts(round,'rework')])if(record?.created===true&&typeof record.sessionId==='string') {
        if(!(await live()))return {checked:0,archived:0,skipped:0,failed:0,unsupported:0,failures:[]}
        await this.sessionArchive.recordCreated({workspaceId,sessionId:record.sessionId,created:true})
      }
    }
    return this.sessionArchive.maintain({workspaceId,verify:live,canArchive:async owned=>{
      if(!(await live()))return false
      if(this.permissions.list({sessionId:owned.sessionId}).some(permission=>['pending','settling'].includes(permission.nativePermission?.state)))return false
      const current=await allRecords()
      // Failed conversations remain visible for manual handling even after another request supersedes them.
      for(const workspace of this.workspaces()){try{if(this.learning.hasFailureSession({workspaceId:workspace.id,sessionId:owned.sessionId}))return false}catch{return false}}
      // Ownership comes only from created evidence; a later source link is a
      // business dependency, not a permanent veto after that review has ended.
      return !current.some(review=>['pending','approved','ai_approved','execution_failed'].includes(review.status)&&(review.source?.sessionId===owned.sessionId||review.processingFailure?.sessionId===owned.sessionId||review.rounds?.some(round=>[...decisionReceipts(round,'notify'),...decisionReceipts(round,'rework'),round?.processingFailure,...(round?.executions??[]).map(event=>event.by)].some(record=>record?.sessionId===owned.sessionId))))
    }})
  }

  /** 给扫描用的审核单接口：列出、创建、撤销（不经 actor 鉴权，只在进程内由领导者扫描调用）。 */
  scanSink() {
    return {
      maintain: async ({verify} = {}) => {
        // Right after startup the workspace registry can still be empty: do nothing and ask the scanner to retry soon instead of waiting a full interval.
        if(!this.#workspacePaths().length)return {checked:0,deferred:true,evolution:{status:'deferred'}}
        const summary={checked:0,expired:0,invalid:0,superseded:0,revised:0,failed:0,skipped:0}
        this.permissions.list();this.questions.list()
        for(const workspace of this.#workspacePaths()) {
          try { if(verify && !(await verify()))break; const result=await maintainWorkspace({store:this.store,pushes:this.pushes,workspace,clock:this.clock,verify});for(const key of Object.keys(result))summary[key]+=result[key] } catch { summary.failed++ }
        }
        const processing={checked:0,failed:0,protected:0,errors:0}
        for(const workspace of this.#workspacePaths()){
          if(this.modelConcurrency.closed||(verify&&!(await verify())))break
          const result=await inspectProcessing({store:this.store,workspaceId:workspace.id,clock:this.clock,sessionHost:this.sessionHost,verify,isInFlight:review=>this.processingPosts.has(review.workspaceId+'/'+review.id)||this.retrying.has(review.workspaceId+'/'+review.id),nativePending:sessionId=>this.permissions.list({sessionId}).some(row=>['pending','settling'].includes(row.nativePermission.state))})
          for(const key of Object.keys(processing))processing[key]+=result[key]
          for(const review of await this.store.list(workspace.id)){if(this.modelConcurrency.closed||(verify&&await verify()!==true))break;await this.captureReviewOutcome(review,{verify})}
        }
        let evolution={status:'skipped'}
        if(!this.modelConcurrency.closed&&!(verify&&!(await verify())))try{evolution=await this.evolution.tick({verify})}catch(error){evolution={status:'failed',code:String(error?.code??'failed').slice(0,40)}}
        const archive={checked:0,archived:0,skipped:0,failed:0,unsupported:0,failures:[],skippedReasons:{}}
        for(const workspace of this.#workspacePaths()) {
          if(this.modelConcurrency.closed || (verify && !(await verify())))break
          const result=await this.maintainReviewSessions(workspace.id,{verify})
          for(const key of ['checked','archived','skipped','failed','unsupported'])archive[key]+=result[key]??0
          archive.failures.push(...(result.failures??[]).slice(0,SESSION_ARCHIVE_FAILURE_LIMIT-archive.failures.length))
          for(const [reason,count] of Object.entries(result.skippedReasons??{}))archive.skippedReasons[reason]=(archive.skippedReasons[reason]??0)+count
        }
        const retention={checked:0,retained:0,archived:0,failed:0,purgeChecked:0,purgeRetained:0,purged:0}
        for(const workspace of this.#workspacePaths()){
          if(this.modelConcurrency.closed||(verify&&!(await verify())))break
          const result=await retainReviews({store:this.store,workspaceId:workspace.id,clock:this.clock,sessionHost:this.sessionHost,verify,isBusy:review=>[...this.gatePending.keys()].some(key=>key.startsWith(workspace.id+'/'+review.id+'/'))||this.retrying.has(workspace.id+'/'+review.id)})
          for(const key of Object.keys(retention))retention[key]+=result[key]
        }
        this.scheduleRiskPolicy({verify})
        return {...summary,sessions:archive,retention,processing,evolution:{status:evolution.status}}
      },
      listScanReviews: async (workspaceId) => (await this.store.list(workspaceId))
        .filter((review) => review.type === 'push' || (review.source && review.source.kind === 'scan' && typeof review.source.key === 'string'))
        .map((review) => ({ id: review.id, type: review.type, status: review.status, key: review.type === 'push' ? pushKey(review) : review.source.key, updatedAt: review.updatedAt, round: review.round, contentRevision: contentRevision(review),executions:latestRound(review).executions.length,processingFailure:review.processingFailure })),
      /** AI 提交、还没有结论的申请（待审、已驳回）：只给对账需要的事实（动作命令、参数、相关对象）。 */
      listOpenAi: async (workspaceId) => (await this.store.list(workspaceId))
        .filter((review) => review.source && review.source.kind === 'ai' && (review.status === 'pending' || review.status === 'rejected'))
        .map((review) => {
          const round = latestRound(review)
          return { id: review.id, type: review.type, status: review.status, contentRevision: contentRevision(review), argv: round.action?.argv ?? null, params: round.action?.params ?? null, related: round.origin?.related ?? [] }
        }),
      failChangedScopes: async (workspaceId,observed,{verify}={}) => {
        let failed=0
        for(const review of await this.store.list(workspaceId)){
          if(!['approved','ai_approved'].includes(review.status)||review.source?.kind!=='scan'||review.type!=='push'||latestRound(review).executions.length)continue
          const object=observed.find(object=>object.type==='push'&&object.riskContext?.complete===true&&keyScope(object.key)===keyScope(review.source.key)&&object.key!==review.source.key)
          if(!object)continue
          const receipt=latestRound(review).notify,metadata=receipt?.sessionId?await this.sessionHost?.()?.processingMetadata?.(receipt.sessionId):null
          if(metadata?.supported!==true||metadata.idle!==true||this.permissions.list({sessionId:receipt.sessionId}).some(row=>['pending','settling'].includes(row.nativePermission.state)))continue
          const updated=await this.store.update(workspaceId,review.id,async current=>{
            if(!['approved','ai_approved'].includes(current.status)||contentRevision(current)!==contentRevision(review)||latestRound(current).executions.length)return current
            const fresh=await this.sessionHost?.()?.processingMetadata?.(receipt.sessionId)
            if(fresh?.supported!==true||fresh.idle!==true||this.permissions.list({sessionId:receipt.sessionId}).some(row=>['pending','settling'].includes(row.nativePermission.state))||(verify&&!(await verify())))return current
            return markProcessingFailure(current,{kind:'execution',reason:'scope-changed',sessionId:receipt.sessionId,retryable:false,now:this.clock()})
          })
          if(updated.status==='execution_failed')failed++
        }
        return failed
      },
      upgradeRiskContexts: async (workspaceId,objects,context = {}) => {
        const targets=[];let changed=0
        await this.store.workspaceExclusive(workspaceId,async()=>{
          for(const review of await this.store.list(workspaceId)) {
            if (context.verify && !(await context.verify())) break
            if(review.status!=='pending'||review.source?.kind!=='scan'||!['commit','push'].includes(review.type)||!isLifecycleReadable(review))continue
            const round=latestRound(review)
            if(round.decisions.length||round.executions.length)continue
            const object=objects.find(object=>object.type===review.type&&object.key===review.source.key&&object.riskContext&&(object.riskContext.complete===true||round.riskContext?.complete===true))
            if(!object)continue
            const draft=this.#scanDraft(workspaceId,object)
            if(!draft.submission.riskContext)continue
            if(JSON.stringify(round.action)!==JSON.stringify(draft.submission.action)){
              if(!round.riskContext?.complete)continue
              draft.submission.riskContext={...round.riskContext,complete:false,invalidationReason:'target-changed'}
            }
            if(JSON.stringify(round.riskContext)===JSON.stringify(draft.submission.riskContext)){if(isTrustedScanContext(review,round))targets.push(review.id);continue}
            const revision=contentRevision(review)
            const updated=await this.store.update(workspaceId,review.id,async current=>{
              if (context.verify && !(await context.verify())) return current
              if(current.status!=='pending'||current.source?.kind!=='scan'||contentRevision(current)!==revision)return current
              const currentRound=latestRound(current)
              if(currentRound.decisions.length||currentRound.executions.length)return current
              return {...current,contextRevision:(current.contextRevision??0)+1,rounds:[...current.rounds.slice(0,-1),{...currentRound,riskContext:draft.submission.riskContext}]}
            })
            if(contentRevision(updated)!==revision){changed++;targets.push(review.id)}
          }
        })
        for(const id of targets)await this.#scanRiskPolicy(workspaceId,id,context)
        return changed
      },
      create: async (workspaceId, object, context = {}) => {
        if (this.modelConcurrency.closed || (context.verify && !(await context.verify()))) throw unavailable('扫描已停止')
        const { submission, source, now, origin } = this.#scanDraft(workspaceId, object, context)
        const review = submission.type === 'push' ? await this.pushes.upsert({ workspaceId, submission, source, now, origin, verify:context.verify }) : await this.store.workspaceExclusive(workspaceId, async () => { if (this.modelConcurrency.closed || (context.verify && !(await context.verify()))) throw unavailable('扫描已停止'); return this.store.createLocked(workspaceId, (id) => createReview({ id, workspaceId, submission, source, now, origin })) })
        await this.#scanRiskPolicy(workspaceId,review.id,context)
        this.#startScanReview(workspaceId, review.id, object)
        return { reviewId: review.id }
      },
      /** 对象变了：待审的申请改版本（替换未审核过的最新一轮），已驳回的追加一轮；之后与新建一样走描述与初审。 */
      revise: async (workspaceId, reviewId, object, context = {}) => {
        if (this.modelConcurrency.closed || (context.verify && !(await context.verify()))) throw unavailable('扫描已停止')
        const { submission, source, now, origin } = this.#scanDraft(workspaceId, object, context)
        if (submission.type === 'push') { const found = await this.pushes.upsert({workspaceId,submission,source,now,origin,reviewId,expected:context.expected,verify:context.verify}); reviewId = found.id }
        else await this.store.update(workspaceId, reviewId, async (current) => {
          if (this.modelConcurrency.closed || (context.verify && !(await context.verify()))) return current
          if(context.expected && (contentRevision(current)!==context.expected.contentRevision || current.status!==context.expected.status))return current
          return current.status === 'rejected' ? resubmit(current, submission, source, now, origin) : revise(current, submission, source, now, origin)
        })
        await this.#scanRiskPolicy(workspaceId,reviewId,context)
        this.#startScanReview(workspaceId, reviewId, object)
        return { reviewId }
      },
      /** 还需要 AI 描述的待审扫描单（commit / push）：没有描述记录，或失败记录（由调用方按 30 分钟判断是否重试）。 */
      listDescribable: async (workspaceId) => (await this.store.list(workspaceId))
        .filter((review) => review.status === 'pending' && review.source && review.source.kind === 'scan' && isDescribable(review.type, review.source.key))
        .map((review) => ({ id: review.id, type: review.type, key: review.source.key, n: latestRound(review).n, at: latestRound(review).submittedAt, describer: latestRound(review).describer ?? null })),
      /** 写回描述结果（覆盖模板 content）；initialReview 只在该轮还没有初审时写入；at（该版本的提交时间）给出时只写那一版（已被新版本取代就丢弃）。 */
      describe: async (workspaceId, reviewId, result) => {
        const now = this.clock()
        await this.store.update(workspaceId, reviewId, async (current) => {
          if (this.modelConcurrency.closed || (result.verify && !(await result.verify()))) return current
          if (current.status !== 'pending') return current
          const round = latestRound(current)
          if (result.at !== undefined && round.submittedAt !== result.at) return current
          let next = setDescription(current, round.n, { content: result.content, evidence: result.evidence, describer: result.describer }, now)
          if (result.initialReview && (!round.initialReview || round.initialReview.status === 'unavailable' || round.initialReview.status === 'failed')) next = setInitialReview(next, round.n, { ...result.initialReview, needsUser: round.risk.level === 'high' }, now)
          return next
        })
      },
      /** 描述不可用或失败：照旧走初审（没有 runner 记为不可用）。 */
      fallbackInitialReview: async (workspaceId, reviewId) => {
        const runner = this.initialReviewRunner ?? (async () => { throw Object.assign(new Error('no reviewer runner'), { code: 'NO_PROVIDER' }) })
        await this.startInitialReview(workspaceId, reviewId, runner)
      },
      withdraw: async (workspaceId, reviewId, reason, options = {}) => {
        await this.store.update(workspaceId, reviewId, async (current) => {
          if (this.modelConcurrency.closed || (options.verify && !(await options.verify()))) return current
          if(options.expected && (contentRevision(current)!==options.expected.contentRevision || current.status!==options.expected.status))return current
          return withdraw(current, { reason, now: this.clock(), includeRejected: options.includeRejected === true, includeSettled: options.includeSettled === true })
        })
      },
    }
  }

  // Only scanner-owned calls opt in. Direct sink callers keep their synchronous gate contract.
  async #scanRiskPolicy(workspaceId, reviewId, context) {
    if (!context.deferRiskPolicy) return this.evaluateRiskPolicy(workspaceId, reviewId, { verify: context.verify })
    const observed = await this.store.get(workspaceId, reviewId)
    const revision = contentRevision(observed), generation = this.gateRunnerGeneration
    const verify = async () => !this.modelConcurrency.closed && generation === this.gateRunnerGeneration && (!context.verify || await context.verify())
    const work = this.evaluateRiskPolicy(workspaceId, reviewId, { verify, expectedRevision: revision })
      .catch(() => {}).finally(() => this.initialWork.delete(work))
    this.initialWork.add(work)
  }

  /** 扫描对象 → 提交内容、来源与时间（新建与改版本共用）。 */
  #scanDraft(workspaceId, object, context = {}) {
    const submission = normalizeSubmission({ type: object.type, title: object.title, summary: object.summary, evidence: object.evidence, action: object.action, content: object.content, reason: object.reason, related: object.related }, { requireOrigin: true })
    const source = { kind: 'scan', sessionId: null, key: object.key }
    const now = this.clock()
    const workspace = context.workspace ?? this.workspaces().find((w) => w.id === workspaceId) ?? { id: workspaceId, title: workspaceId }
    const origin = buildOrigin({ kind: 'scan', reason: submission.reason, related: submission.related, workspace, now: context.scannedAt ?? now })
    if(object.type==='commit' && object.key?.startsWith('commit:') && object.riskContext?.operation==='local-commit' && object.riskContext.noHistoryRewrite===true)submission.riskContext={authority:'host-scan',operation:'local-commit',noHistoryRewrite:true,workspaceId,key:object.key,scope:object.riskContext.scope??'',complete:object.riskContext.complete===true}
    if(object.type==='push' && object.key?.startsWith('push:') && object.riskContext?.operation==='nonforce-push')submission.riskContext={...object.riskContext,authority:'host-scan',workspaceId,key:object.key}
    return { submission, source, now, origin }
  }

  /**
   * 新版本（新建或改版本）的最新一轮：有便宜模型描述时（工作区自己的 commit / push；工作树里的、sync 单没有可读的 diff，保持模板），
   * 初审意见与描述由同一次调用产出（见 scanner 的描述阶段），这里不另外启动；其余扫描单同样走初审，没有可用的 runner 时记为初审不可用。
   */
  #startScanReview(workspaceId, reviewId, object) {
    const describable = Boolean(this.describer && this.describer.enabled && isDescribable(object.type, object.key))
    if (describable) return
    const runner = this.initialReviewRunner ?? (async () => { throw Object.assign(new Error('no reviewer runner'), { code: 'NO_PROVIDER' }) })
    this.startInitialReview(workspaceId, reviewId, runner).catch(() => {})
  }

  /** 扫描状态（只读）：开关、间隔、上次扫描时间、本进程角色。 */
  async scanStatus(actor) {
    normalizeActor(actor)
    return this.scanner.status()
  }

  /** 面板扫描：只确认接受请求；发现完成以扫描状态为准，不等待维护或模型。 */
  async scanNow(actor) {
    requireOwner(actor)
    const result = await this.scanner.requestScan()
    return { ...result, ...(await this.scanner.status()) }
  }

  settings() {
    return { reviewer: { auto: this.reviewer.auto }, ready: this.modelsReady() }
  }

  workspaces() {
    let list
    try {
      list = this.registry?.()?.list?.() ?? []
    } catch {
      list = []
    }
    return list.filter((w) => w && w.id !== undefined && w.id !== null).map((w) => ({ id: String(w.id), title: typeof w.title === 'string' && w.title ? w.title : String(w.id) }))
  }

  async sessionWorkspaceId(sessionId) {
    if (!sessionId) return null
    try {
      return (await resolveWorkspaceScope(this.registry?.(), String(sessionId))).workspaceId
    } catch {
      return null
    }
  }

  #workspace(workspaceId) {
    if (typeof workspaceId !== 'string' || workspaceId === '') throw invalid('缺少 workspaceId')
    const found = this.workspaces().find((w) => w.id === workspaceId)
    if (!found) throw notFound('工作区不存在', { workspaceId })
    return found
  }

  async #sessionTitle(sessionId) {
    try {
      const host = this.sessionHost?.()
      if (typeof host?.sessionTitle !== 'function') return null
      const title = await Promise.race([host.sessionTitle(sessionId), new Promise((resolve) => { setTimeout(() => resolve(null), 2000).unref?.() })])
      return typeof title === 'string' && title.trim() ? title.trim() : null
    } catch {
      return null
    }
  }

  #preferredDelivery(review) {
    const earlier = findNotifySession(review)
    return { sessionId: earlier || review.source?.sessionId || null, created: Boolean(earlier) }
  }

  async #deliveryState(sessionId, workspaceId, host) {
    if (!sessionId) return { kind: 'new', reason: 'no-session' }
    if (typeof host?.sessionDeliveryState !== 'function') return { kind: 'unknown', reason: 'metadata-api-unavailable' }
    let timer
    try {
      const state = await Promise.race([host.sessionDeliveryState(sessionId, { workspaceId }), new Promise(resolve => {
        timer = setTimeout(() => resolve({ kind: 'unknown', reason: 'metadata-timeout' }), 2000)
      })])
      if (state?.kind === 'existing' && state.exists === true && state.archived === false) return { ...state, sessionId }
      if (state?.kind === 'new' && (state.reason === 'session-missing' || state.reason === 'session-archived')) return state
      return { ...state, kind: 'unknown', reason: state?.reason ?? 'metadata-unavailable' }
    } catch { return { kind: 'unknown', reason: 'metadata-read-failed' } }
    finally { clearTimeout(timer) }
  }

  /**
   * List-only read model: host session lookups can take seconds (title reads time out at 1.8s), so the list never waits for them.
   * A projection is reused for PROJECTION_FRESH_MS; once older (or the review changed) it refreshes in the background, one flight per
   * review, and the request waits at most PROJECTION_WAIT_MS before answering with the previous projection (or "pending" the first time).
   * Detail reads and every decision path keep using #sessionProjection directly.
   */
  async #listProjection(review) {
    const key = review.workspaceId + '/' + review.id, sig = String(review.updatedAt ?? '')
    const entry = this.projectionCache.get(key) ?? { sig: null, at: 0, value: null, flight: null }
    this.projectionCache.set(key, entry)
    const now = Date.now()
    if (entry.value && entry.sig === sig && now - entry.at < PROJECTION_FRESH_MS) return entry.value
    if (!entry.flight) {
      entry.flight = this.#sessionProjection(review)
        .then(value => { entry.value = { deliveryTarget: value.deliveryTarget, sessionLinks: value.sessionLinks }; entry.sig = sig; entry.at = Date.now() })
        .catch(() => {})
        .finally(() => { entry.flight = null })
    }
    let timer
    await Promise.race([entry.flight, new Promise(resolve => { timer = setTimeout(resolve, PROJECTION_WAIT_MS); timer.unref?.() })])
    clearTimeout(timer)
    return entry.value ?? { deliveryTarget: { kind: 'unknown', reason: 'metadata-pending' }, sessionLinks: [] }
  }

  /** Read-model only. Source identity and persisted receipt snapshots are never rewritten. */
  async #sessionProjection(review) {
    const links = []
    const add = (record, role, round) => {
      if (typeof record?.sessionId !== 'string' || !record.sessionId) return
      const existing = links.find(link => link.sessionId === record.sessionId && link.role === role && link.round === round)
      if (existing) { if (record.created === true) existing.created = true; return }
      links.push({ sessionId: record.sessionId, role, ...(round ? { round } : {}), ...(record.title ? { title: record.title } : {}), ...(record.created === true ? { created: true } : {}) })
    }
    add(review.source, 'source')
    for (const round of review.rounds ?? []) {
      add(round.origin?.conversation, 'origin', round.n)
      for (const field of ['notify', 'rework']) for (const receipt of decisionReceipts(round, field)) add(receipt, field, round.n)
      for (const execution of round.executions ?? []) add(execution.by, 'execution', round.n)
      add(round.processingFailure, 'failure', round.n)
    }
    add(review.processingFailure, 'failure')
    for (const failure of review.processingFailureHistory ?? []) add(failure, 'failure')
    const sessions = {}, sessionTitles = {}, states = new Map()
    let host
    try { host = this.sessionHost?.() } catch { /* unknown below */ }
    await Promise.all([...new Set(links.map(link => link.sessionId))].map(async id => {
      const state = await this.#deliveryState(id, review.workspaceId, host)
      states.set(id, state)
      const [exists, title] = await Promise.all([
        typeof state.exists === 'boolean' ? state.exists : typeof host?.sessionDeliveryState === 'function' ? null : this.#sessionExists(id),
        state.title || this.#sessionTitle(id),
      ])
      if (typeof exists === 'boolean') sessions[id] = exists
      if (title) sessionTitles[id] = title
    }))
    const preferred = this.#preferredDelivery(review).sessionId
    const target = preferred ? states.get(preferred) ?? await this.#deliveryState(preferred, review.workspaceId, host) : { kind: 'new', reason: 'no-session' }
    const deliveryTarget = target.kind === 'existing'
      ? { kind: 'existing', sessionId: preferred, ...(sessionTitles[preferred] ? { title: sessionTitles[preferred] } : {}) }
      : { kind: target.kind, ...(target.reason ? { reason: target.reason } : {}) }
    return { deliveryTarget, sessions, sessionTitles, sessionLinks: links.map(link => ({ ...link,
      ...(sessionTitles[link.sessionId] ? { title: sessionTitles[link.sessionId] } : {}),
      ...(typeof sessions[link.sessionId] === 'boolean' ? { exists: sessions[link.sessionId] } : {}),
      ...(typeof states.get(link.sessionId)?.archived === 'boolean' ? { archived: states.get(link.sessionId).archived } : {}),
    })) }
  }

  /** 初审记录里写的模型：设置里选的 provider/model；没设门槛时用行配置的标签（测试）。 */
  #reviewerLabel() {
    if (this.models) return this.models.route('reviewer')
    return this.reviewer.provider ?? 'reviewer'
  }

  disposeModelWork() { this.scanner.stop?.(); this.modelConcurrency.dispose() }
  async drainModelWork() {
    this.disposeModelWork()
    await Promise.allSettled([this.policySweep,...this.gatePending.values(),...this.initialWork].filter(Boolean))
    await this.modelConcurrency.whenIdle()
    await Promise.allSettled([...this.learningWork])
    await this.scanner.drain?.()
  }
  setGateRunner(runner) { const next=typeof runner==='function'?runner:null;if(next!==this.gateRunner)this.gateRunnerGeneration++;this.gateRunner=next }
  riskPolicyView(actor) { normalizeActor(actor);return {...this.riskPolicy.read(),levels:[...RISK_LEVELS],writable:actor.kind==='user'&&actor.via==='remote'&&actor.principal==='owner',gateConfigured:!!this.models?.pick('gate')} }
  async setRiskPolicy(actor,input) { requireOwner(actor);this.riskPolicy.write(input);this.modelConcurrency.drain();this.scheduleRiskPolicy();return this.riskPolicyView(actor) }
  scheduleRiskPolicy(options={}) {
    if(this.policySweep || this.modelConcurrency.closed || !this.gateRunner || !this.models?.pick('gate'))return
    this.policySweep=this.reevaluateRiskPolicy(options).catch(()=>{}).finally(()=>{this.policySweep=null})
  }
  async reevaluateRiskPolicy({verify}={}) {
    for(const workspace of this.workspaces())for(const review of await this.store.list(workspace.id)) {
      if(verify && !(await verify()))return
      if(review.status==='pending' && review.source?.kind!=='scan' && isLifecycleReadable(review))await this.evaluateRiskPolicy(workspace.id,review.id,{verify})
    }
  }
  async evaluateRiskPolicy(workspaceId,reviewId,{verify,expectedRevision}={}) {
    const observed=await this.store.get(workspaceId,reviewId)
    if(observed.status!=='pending'||this.modelConcurrency.closed||(expectedRevision && contentRevision(observed)!==expectedRevision)||(verify && !(await verify())))return observed
    const key=workspaceId+'/'+reviewId+'/'+contentRevision(observed)
    if(this.gatePending.has(key))return this.gatePending.get(key)
    const run=this.#evaluateRiskPolicy(workspaceId,reviewId,{verify}).finally(()=>this.gatePending.delete(key))
    this.gatePending.set(key,run);return run
  }
  isBoundWorkspaceAction(workspaceId,action) {
    const registered=this.#workspacePaths().find(workspace=>workspace.id===workspaceId)
    if(!registered||typeof action?.cwd!=='string')return false
    try{return realpathSync(action.cwd)===realpathSync(registered.path)}catch{return false}
  }
  async #evaluateRiskPolicy(workspaceId,reviewId,{verify}) {
    let review=await this.store.get(workspaceId,reviewId)
    if(review.status!=='pending'||!isLifecycleReadable(review))return review
    let round=latestRound(review)
    let risk=reviewRisk(review,round)
    if(['commit','push'].includes(review.type) && !isTrustedScanContext(review,round) && !this.isBoundWorkspaceAction(workspaceId,round.action))risk={...risk,hardManual:true,eligibilityReason:'unverified-workspace-cwd',reasons:[...risk.reasons,'unverified-workspace-cwd']}
    round=latestRound(review)
    const revision=contentRevision(review),policy=this.riskPolicy.read(),route=this.models?.pick('gate')??null,generation=this.gateRunnerGeneration
    let policyInstructions=null,instructionError=null
    try { policyInstructions=await this.instructions.read({workspaceId}) } catch(error) { instructionError=error?.code??'instructions-unavailable' }
    const instructionKey=value=>JSON.stringify(value?[value.revision,value.source,value.provider,value.path??null,value.fileRevision??null]:null)
    const token=JSON.stringify(['approve-or-manual@1',revision,policy.revision,route,instructionKey(policyInstructions),instructionError,!!this.gateRunner])
    if(review.status!=='pending')return review
    const sameAttempt=round.gate?.token===token
    // A completed handoff belongs to the owner. Time, scans and runner replacement never retry it.
    if(sameAttempt)return review
    const eligibility=evaluateReviewAssignment(risk,policy)
    let gate={decision:'unavailable',riskLevel:risk.level,comment:eligibility.reason,rework:'none',reason:eligibility.reason},failure=null,modelEvaluated=false
    if(eligibility.gate && route && this.gateRunner && policyInstructions) {
      const controller=new AbortController();let timer
      try {
        const context=projectReviewContext(review,round,{workspace:this.#workspacePaths().find(w=>w.id===workspaceId),actionWorkspaceBound:this.isBoundWorkspaceAction(workspaceId,round.action)})
        const payload=JSON.stringify({type:review.type,...context,content:round.content,summary:round.summary,action:projectReviewAction(round.action),evidence:round.evidence,hostRisk:risk,hostPolicy:{threshold:policy.threshold,revision:policy.revision}})
        if(payload.length>24000)throw Error('gate-input-too-large')
        const prompt=buildInstructionPrompt('gate',policyInstructions,REVIEW_CONTEXT_CONTRACT+'\n'+GATE_DECISION_CONTRACT,JSON.parse(payload))
        const text=await Promise.race([this.modelConcurrency.run(async signal=>{const fresh=await this.store.get(workspaceId,reviewId);if(fresh.status!=='pending'||contentRevision(fresh)!==revision||this.riskPolicy.read().revision!==policy.revision||JSON.stringify(this.models?.pick('gate')??null)!==JSON.stringify(route))throw Error('stale-gate-request');if(policyInstructions.path&&!this.instructions.assertCurrentSync(policyInstructions))throw Error('instructions-stale');return this.gateRunner({prompt,route,signal,policyInstructions})},{signal:controller.signal}),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('gate-timeout'))},this.gateTimeoutMs);timer.unref?.()})])
        const parsed=typeof text==='string'?JSON.parse(text):null
        const valid=validateGateDecision(parsed)
        gate={...valid,riskLevel:risk.level,rework:'none',reason:valid.decision==='manual'?'gate-manual':valid.comment};modelEvaluated=true
      } catch(error) {failure=String(error?.message??'gate-failed').slice(0,100);gate={decision:'unavailable',riskLevel:risk.level,reason:'gate-unavailable',comment:'gate-unavailable',rework:'none'}}
      finally {clearTimeout(timer);controller.abort()}
    } else if(eligibility.gate) gate.reason=instructionError?'instructions-unavailable':route?'gate-runner-unavailable':'gate-model-not-configured'
    let instructionsCurrent=false
    if(policyInstructions)try{instructionsCurrent=instructionKey(await this.instructions.read({workspaceId}))===instructionKey(policyInstructions)}catch{}
    let settled=false
    review=await this.store.workspaceExclusive(workspaceId,async()=>{
      let lock
      try {
        if(this.riskPolicy.file){mkdirSync(this.store.root,{recursive:true,mode:0o700});try{lock=openSync(this.riskPolicy.file+'.lock','wx',0o600)}catch(error){if(error.code==='EEXIST')return this.store.get(workspaceId,reviewId);throw error}}
        const freshPolicy=this.riskPolicy.read(),freshRoute=this.models?.pick('gate')??null
        if(this.modelConcurrency.closed||freshPolicy.revision!==policy.revision||JSON.stringify(freshRoute)!==JSON.stringify(route)||(verify&&!(await verify())))return this.store.get(workspaceId,reviewId)
        return await this.store.update(workspaceId,reviewId,async current=>{
          // The effective provider must be revalidated after the store's final read.
          // No asynchronous boundary remains between this check and the decision.
          if(policyInstructions)try{instructionsCurrent=instructionKey(await this.instructions.read({workspaceId}))===instructionKey(policyInstructions)}catch{instructionsCurrent=false}
          if(this.modelConcurrency.closed||generation!==this.gateRunnerGeneration||this.riskPolicy.read().revision!==policy.revision||JSON.stringify(this.models?.pick('gate')??null)!==JSON.stringify(route)||current.status!=='pending'||contentRevision(current)!==revision||(verify&&!(await verify())))return current
          const r=latestRound(current)
          // A concurrent evaluator may already have handed this exact attempt to the owner.
          if(r.gate?.token===token)return current
          let effective=reviewRisk(current,r)
          if(['commit','push'].includes(current.type)&&!isTrustedScanContext(current,r)&&!this.isBoundWorkspaceAction(workspaceId,r.action))effective={...effective,hardManual:true,eligibilityReason:'unverified-workspace-cwd',reasons:[...effective.reasons,'unverified-workspace-cwd']}
          const policyCurrent=instructionsCurrent&&policyInstructions&&this.instructions.assertCurrentSync(policyInstructions)
          const canApprove=gate.decision==='approved'&&modelEvaluated&&policyCurrent&&evaluateRiskPolicy(effective,freshPolicy).auto&&actionAuthorizationAllowed(effective,current.type,r.action)
          const actual=canApprove?'approved':'manual'
          const reason=!modelEvaluated?gate.reason:!policyCurrent?'instructions-stale':gate.decision==='manual'?'gate-manual':!canApprove?(effective.eligibilityReason??'scope-unverified'):gate.reason
          const comment=actual==='manual'&&gate.decision==='approved'?'无法核实该动作的自动授权范围；交由人工审核。'+gate.comment:gate.comment
          const audit={token,modelEvaluated,instructionRevision:policyInstructions?.revision??null,instructionSource:policyInstructions?.source??null,instructionProvider:policyInstructions?.provider??null,status:canApprove?'decided':'manual',route,decision:actual,riskLevel:effective.level,reason,comment:gate.comment,actualComment:comment,rework:'none',policyRevision:policy.revision,threshold:policy.threshold,contentRevision:revision,at:this.clock().toISOString(),...(failure?{error:failure}:{})}
          if(!canApprove)return {...current,rounds:[...current.rounds.slice(0,-1),{...r,gate:audit}]}
          const authorization={instructionRevision:policyInstructions.revision,instructionSource:policyInstructions.source,instructionProvider:policyInstructions.provider,policyRevision:policy.revision,threshold:policy.threshold,risk:effective,scopeVerified:actual==='approved',reasons:effective.reasons,gate:{decision:actual,route,riskLevel:gate.riskLevel,reason:comment},contentRevision:revision}
          settled=true
          return commitDecision({...current,rounds:[...current.rounds.slice(0,-1),{...r,gate:audit}]},{decision:actual,by:{kind:'system'},authorization,comment,rework:gate.rework,now:this.clock()})
        })
      } finally {if(lock!==undefined){closeSync(lock);unlinkSync(this.riskPolicy.file+'.lock')}}
    })
    if(settled){const outcome=await this.postDecisionLifecycle(review,{decision:'approved',rework:'none'});review=outcome.review}
    return review
  }

  /** AI 提交：reviewId 缺省新建；带 reviewId 时对被驳回的审核单追加新一轮。 */
  async submit(actor, input) {
    const a = normalizeActor(actor)
    if (a.kind !== 'ai') throw forbidden('只有 AI 工具提交审核单')
    const workspace = this.#workspace(input?.workspaceId)
    const submission = normalizeSubmission(input, { requireOrigin: true })
    // Filing is always available. Missing model configuration is a pending human handoff, not a lost request.
    const source = { kind: 'ai', sessionId: a.sessionId ?? null }
    const now = this.clock()
    // 来源由插件填写：对话 id 来自调用身份，标题从会话服务读（读不到为 null），工作区来自注册表；AI 只提供 reason 与 related。
    const conversation = a.sessionId ? { sessionId: a.sessionId, title: await this.#sessionTitle(a.sessionId) } : undefined
    const origin = buildOrigin({ kind: 'ai', reason: submission.reason, related: submission.related, conversation, workspace, now })
    let review
    if (submission.type === 'push') { review = await this.pushes.upsert({workspaceId:workspace.id,submission,source,now,origin,reviewId:input.reviewId}) }
    else if (input.reviewId !== undefined && input.reviewId !== null) {
      review = await this.store.update(workspace.id, input.reviewId, (current) => { if (current.skillEvolution) throw forbidden('审核技能自进化申请由 Host 维护，AI 不能重新提交'); return resubmit(current, submission, source, now, origin) })
    } else {
      review = await this.store.create(workspace.id, (id) => createReview({ id, workspaceId: workspace.id, submission, source, now, origin }))
    }
    review = await this.evaluateRiskPolicy(workspace.id, review.id)
    const round = latestRound(review)
    return { reviewId: review.id, workspace, status: review.status, round: review.round, risk: reviewRisk(review,round), ...this.projectAssessment(review), reviewer: this.reviewer.auto ? this.#reviewerLabel() : null }
  }

  /** Push-slot reconcile takes the workspace lock and re-reads every record: list triggers it in the background, at most every 30s per workspace. */
  #reconcileSoon(workspaceId) {
    this.reconcileAt ??= new Map()
    const now = Date.now()
    if (now - (this.reconcileAt.get(workspaceId) ?? 0) < 30_000) return
    this.reconcileAt.set(workspaceId, now)
    this.pushes.reconcile(workspaceId).catch(() => {})
  }

  #refreshIssueStateSoon() {
    const now = Date.now()
    if (this.issueRefresh || now - (this.issueRefreshedAt ?? 0) < 60_000) return
    this.issueRefreshedAt = now
    this.refreshIssueState().catch(() => {})
  }

  /** Fresh complete Linear snapshots invalidate only pending Human Review objects. */
  async refreshIssueState() {
    if (typeof this.linear !== 'function') return
    if (this.issueRefresh) return this.issueRefresh
    this.issueRefresh = (async () => {
      const candidates=[]
      for(const workspace of this.workspaces())for(const review of await this.store.list(workspace.id)) {
        const round=latestRound(review)
        const bound=review.type==='issue_mark' && (review.source?.key?.startsWith('issue:') || /Human Review/i.test(round.content+' '+round.summary+' '+(round.origin?.reason ?? '')))
        if(bound && ['pending','rejected'].includes(review.status)) candidates.push({workspaceId:workspace.id,review,ids:issuesOf({params:round.action?.params}).length ? issuesOf({params:round.action?.params}) : review.source?.key?.startsWith('issue:') ? [/^issue:([^@]+)@/.exec(review.source.key)?.[1]?.toUpperCase()].filter(Boolean) : issuesOf({related:round.origin?.related})})
      }
      if(!candidates.length)return true
      if(candidates.some(item=>!item.ids.length))return false
      const out=await inspectLinear(this.linear)
      if(out.status!=='ok'||out.fresh!==true||out.complete!==true)return false
      const current=new Set(out.objects.map(object=>/^issue:([^@]+)@/.exec(object.key)?.[1]?.toUpperCase()))
      for(const item of candidates) await this.store.update(item.workspaceId,item.review.id,currentReview=>{
        if(!['pending','rejected'].includes(currentReview.status) || contentRevision(currentReview)!==contentRevision(item.review))return currentReview
        if(item.ids.some(id=>!current.has(id)))return withdraw(currentReview,{reason:LEFT_REVIEW_REASON,now:this.clock(),includeRejected:true})
        if(item.ids.length!==1)return currentReview
        const object=out.objects.find(object=>/^issue:([^@]+)@/.exec(object.key)?.[1]?.toUpperCase()===item.ids[0])
        if(!object)return currentReview
        const workspace=this.workspaces().find(w=>w.id===item.workspaceId)
        const version=JSON.stringify([object.key,object.content,object.summary,object.action])
        const previous=latestRound(currentReview)
        if(currentReview.issueVersion===version || (!currentReview.issueVersion && currentReview.source?.key===object.key && previous.content===object.content && previous.summary===object.summary && JSON.stringify(previous.action)===JSON.stringify(object.action)))return currentReview
        const filed=finishLinearObject(object,{workspace,scannedAt:this.clock(),via:'default'})
        const draft=this.#scanDraft(item.workspaceId,filed,{workspace})
        const originalEvidence=currentReview.originalIssueEvidence ?? (currentReview.source?.kind==='ai' ? JSON.stringify({content:previous.content,evidence:previous.evidence,action:previous.action}) : null)
        if(originalEvidence) draft.submission.evidence=(draft.submission.evidence ?? '')+'\n原申请证据（仅历史，不代表本次批准）：'+originalEvidence
        const updated=currentReview.status==='rejected'?resubmit(currentReview,draft.submission,draft.source,draft.now,draft.origin):revise(currentReview,draft.submission,draft.source,draft.now,draft.origin)
        return {...updated,issueVersion:version,...(originalEvidence ? {originalIssueEvidence:originalEvidence} : {})}
      })
      return true
    })().finally(()=>{this.issueRefresh=null})
    return this.issueRefresh
  }

  projectAssessment(review) {
    const policy=this.riskPolicy.read(),round=latestRound(review)
    const risk=reviewRisk(review,round)
    let manualReason=assessmentReason(review,round,policy)
    if(review.status==='pending'&&!manualReason&&!this.models?.pick('gate'))manualReason='gate-model-not-configured'
    if(review.status==='pending'&&!manualReason&&!this.gateRunner)manualReason='gate-runner-unavailable'
    if(review.status==='pending'&&!risk.hardManual&&['commit','push'].includes(review.type)&&!isTrustedScanContext(review,round)&&!this.isBoundWorkspaceAction(review.workspaceId,round.action))manualReason='unverified-workspace-cwd'
    const assignment=review.status==='pending'?(!manualReason&&evaluateReviewAssignment(risk,policy).gate?'gate':'human'):null
    return {risk,manualReason,reviewAssignment:assignment,gateState:assignment==='gate'?'pending':assignment==='human'?'manual':'decided'}
  }
  /** 同参数的列表读取并发时共用一次计算：面板轮询、待审计数和多个标签同时请求不再各自扫描全部审核单。 */
  async list(actor, input = {}) {
    normalizeActor(actor)
    const key = JSON.stringify([input.workspaceId ?? null, input.status ?? null, input.type ?? null])
    const running = this.listFlights.get(key)
    if (running) return running
    const flight = this.#list(actor, input).finally(() => { if (this.listFlights.get(key) === flight) this.listFlights.delete(key) })
    this.listFlights.set(key, flight)
    return flight
  }

  async #list(actor, { workspaceId, status, type } = {}) {
    normalizeActor(actor)
    // A fresh Linear read can take up to 30s: list never waits for it (decide/get still do). The refresh runs in the background, at most once a minute, and the next poll shows its effect.
    this.#refreshIssueStateSoon()
    this.scheduleRiskPolicy()
    if (status !== undefined && status!=='answered' && !STATUSES.includes(status)) throw invalid('status 必须是 ' + STATUSES.join(' / '))
    if (type !== undefined && type !== 'permission' && type !== 'question' && !TYPES.includes(type)) throw invalid('type 必须是 ' + [...TYPES, 'permission'].join(' / '))
    const all = this.workspaces()
    const selected = workspaceId ? [this.#workspace(workspaceId)] : all
    const now = this.clock().getTime()
    const rows = []
    for (const workspace of selected) {
      this.#reconcileSoon(workspace.id)
      rows.push(...await Promise.all((await this.store.list(workspace.id)).map(async review => {
        // Only live rows (awaiting a decision or handling) project a delivery target / session links; ended rows (executed, withdrawn: most of the history) never deliver. Projecting every historical row cost one host lookup per linked session on every poll.
        const { deliveryTarget, sessionLinks } = ['pending', 'approved', 'ai_approved', 'rejected', 'execution_failed'].includes(review.status) ? await this.#listProjection(review) : {}
        return { ...summarize(review, now), ...this.projectAssessment(review), ...(deliveryTarget ? { deliveryTarget, sessionLinks } : {}), workspace }
      })))
      // Linear 委托对话的权限请求只在 Linear 评论或原生卡片里回应：不进审核列表、角标与筛选（权限桥与按编号读取不受影响）
      for (const review of [...this.permissions.list({workspaceId:workspace.id}).filter(row=>row.delegatedBy!=='linear-agent'),...this.questions.list({workspaceId:workspace.id})]) rows.push({...review,workspace})
    }
    rows.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
    const byType = type ? rows.filter((row) => row.type === type) : rows
    return {
      workspaces: all,
      counts: {...countByStatus(byType),...(byType.some(row=>row.status==='answered')?{answered:byType.filter(row=>row.status==='answered').length}:{})},
      humanAttentionCount:byType.filter(r=>r.status==='pending'&&r.reviewAssignment!=='gate').length,gatePendingCount:byType.filter(r=>r.status==='pending'&&r.reviewAssignment==='gate').length,
      reviews: status ? byType.filter((row) => row.status === status) : byType,
    }
  }

  async #nativeDetail(workspace, review) {
    const { sessions, sessionTitles, sessionLinks } = await this.#sessionProjection(review)
    // Native requests resume their original operation; metadata must not offer review delivery actions.
    return { workspace, review: { ...review, sessionLinks }, sessions, sessionTitles }
  }

  async get(actor, { workspaceId, reviewId }) {
    normalizeActor(actor)
    if (this.questions.has(reviewId)) return this.#nativeDetail(this.#workspace(workspaceId), this.questions.get({ workspaceId, id: reviewId }))
    if (this.permissions.has(reviewId)) return this.#nativeDetail(this.#workspace(workspaceId), this.permissions.get({ workspaceId, id: reviewId }))
    await this.refreshIssueState()
    await this.pushes.reconcile(workspaceId)
    const workspace = this.#workspace(workspaceId)
    if (this.permissions.has(reviewId)) return this.#nativeDetail(workspace, this.permissions.get({ workspaceId, id: reviewId }))
    const review = await this.store.get(workspace.id, reviewId)
    const { sessions, sessionTitles, deliveryTarget, sessionLinks } = await this.#sessionProjection(review)
    const projected=detail(review,this.clock().getTime()),assessment=this.projectAssessment(review)
    projected.rounds[projected.rounds.length-1].manualReason=assessment.manualReason
    projected.reviewAssignment=assessment.reviewAssignment;projected.gateState=assessment.gateState
    return { workspace, review: { ...projected, deliveryTarget, sessionLinks }, sessions, sessionTitles }
  }

  async answerQuestion(actor,input={}) {
    const user=requireOwner(actor),workspace=this.#workspace(input.workspaceId)
    const review=await this.questions.answer(user,{...input,workspaceId:workspace.id})
    return {workspace,review,notify:null,rework:null}
  }

  async getPendingCounts(actor) {
    const result = await this.list(actor, { status: 'pending' })
    const gatePending=result.reviews.filter(r=>r.reviewAssignment==='gate').length
    return {total:result.reviews.length,humanAttentionCount:result.reviews.length-gatePending,gatePendingCount:gatePending}
  }

  /** 面板用户通过或驳回；驳回可选择回原对话或新开对话返工（失败不撤销驳回，结果记入审核单）。 */
  async decide(actor, { workspaceId, reviewId, decision, comment, rework = 'auto', expectedRevision }) {
    const user = requireOwner(actor)
    if(this.questions.has(reviewId))throw invalid('用户问题必须提交答案，不是通过或驳回')
    if(this.permissions.has(reviewId)) return {workspace:this.#workspace(workspaceId),review:await this.permissions.decide(user,{workspaceId,reviewId,decision,comment,expectedRevision}),notify:null,rework:null}
    const refreshed = await this.refreshIssueState()
    if (!this.permissions.has(reviewId)) {
      const target = await this.store.get(workspaceId, reviewId)
      const r = latestRound(target)
      const bound = target.type === 'issue_mark' && (target.source?.key?.startsWith('issue:') || /Human Review/i.test(r.content+' '+r.summary+' '+(r.origin?.reason ?? '')))
      if (bound && refreshed !== true) throw unavailable('无法取得最新完整的 Linear 状态，不能决定此审核单', {reason:'LINEAR_STATE_UNVERIFIED'})
    }
    await this.pushes.reconcile(workspaceId)
    if (this.permissions.has(reviewId)) {
      const workspace = this.#workspace(workspaceId)
      const review = await this.permissions.decide(user, { workspaceId, reviewId, decision, comment, expectedRevision })
      return { workspace, review, rework: null, notify: null }
    }
    if (expectedRevision !== undefined && (typeof expectedRevision !== 'string' || !/^[a-f0-9]{64}$/.test(expectedRevision))) throw invalid('expectedRevision 必须是 64 位小写十六进制内容版本')
    if (!REWORK_MODES.includes(rework)) throw invalid('rework 必须是 ' + REWORK_MODES.join(' / '))
    const workspace = this.#workspace(workspaceId)
    const now = this.clock()
    let review = await this.store.update(workspace.id, reviewId, (current) => {
      if (expectedRevision === undefined && (current.scopeChange || current.issueVersion)) throw conflict('该审核对象已修订，必须提供当前内容版本', { reason: 'REVISION_REQUIRED' })
      // Scan revise/describe uses this same store queue: compare and decide one locked snapshot.
      if (expectedRevision !== undefined && expectedRevision !== contentRevision(current)) throw conflict('审核内容已更新，请刷新后重新决定', { reason: 'STALE_REVISION' })
      return decide(current, { decision, by: user, comment, now })
    })
    if(review.skillEvolution){
      // Host-owned request: a person's decision is settled by the Host itself (no conversation, no AI execution).
      try{await this.evolution.settle()}catch{}
      return {workspace,review:detail(await this.store.get(workspace.id,reviewId),this.clock().getTime()),rework:null,notify:null}
    }
    const outcome=await this.postDecisionLifecycle(review,{decision,rework})
    try { await this.learning.syncReview({review:outcome.review}) } catch { outcome.learningCapture='failed' }
    return {...outcome,review:detail(outcome.review,this.clock().getTime())}
  }
  async postDecisionLifecycle(review,options) {
    const key=review.workspaceId+'/'+review.id
    if(this.processingPosts.has(key)||this.retrying.has(key))return {workspace:this.#workspace(review.workspaceId),review:await this.store.get(review.workspaceId,review.id),rework:null,notify:null}
    this.processingPosts.add(key)
    try {
      const fresh=await this.store.get(review.workspaceId,review.id),previous=latestRound(review),current=latestRound(fresh)
      if(previous.n!==current.n||previous.submittedAt!==current.submittedAt||previous.decisions.at(-1)?.at!==current.decisions.at(-1)?.at)return {workspace:this.#workspace(review.workspaceId),review:fresh,rework:null,notify:null}
      const field=options.decision==='approved'?'notify':'rework'
      if(decisionReceipts(current,field).some(receipt=>receipt.ok))return {workspace:this.#workspace(review.workspaceId),review:fresh,rework:null,notify:null}
      return await this.#postDecisionLifecycle(fresh,options)
    } finally {this.processingPosts.delete(key)}
  }
  async #postDecisionLifecycle(review,{decision,rework='auto'}) {
    const workspace=this.#workspace(review.workspaceId),reviewId=review.id
    let outcome = null
    let notify = null
    if (decision === 'approved' && this.notifyOnApprove) {
      // 通过后必须启动对话执行；失败不撤销通过，但无论成败都把结果记进该轮（不会出现 notify 为空）
      const decisionAt = latestRound(review).decisions.at(-1).at
      notify = await this.#notifyApproved(review)
      review = await this.#recordNotify(workspace.id, reviewId, review, { ...notify, decisionAt, at: this.clock().toISOString() })
    }
    if (decision === 'rejected' && rework !== 'none') {
      outcome = await this.#rework(review, rework, latestRound(review).decisions.at(-1).comment)
      review = await this.#recordRework(workspace.id, reviewId, review, { ...outcome, at: this.clock().toISOString() })
    }
    return { workspace, review, rework: outcome, notify }
  }

  async #recordNotify(workspaceId, reviewId, review, record) {
    try {
      return await this.store.update(workspaceId, reviewId, (current) => setNotify(current, record, this.clock(),{n:latestRound(review).n,submittedAt:latestRound(review).submittedAt,decisionAt:latestRound(review).decisions.at(-1)?.at,decision:latestRound(review).decisions.at(-1)?.decision}))
    } catch {
      return review
    }
  }

  async #recordRework(workspaceId, reviewId, review, record) {
    try {
      return await this.store.update(workspaceId, reviewId, (current) => setRework(current, record, this.clock(),{n:latestRound(review).n,submittedAt:latestRound(review).submittedAt,decisionAt:latestRound(review).decisions.at(-1)?.at,decision:latestRound(review).decisions.at(-1)?.decision}))
    } catch {
      return review
    }
  }

  /**
   * 重试通知（面板用户）：通过后的「请执行」或驳回后的处理对话没有送达时再投递一次。幂等：该轮已经成功投递就不重复投递。
   * 驳回单只重试已经启动过、但失败的处理；选择了「不启动 AI 处理」的驳回不能用它启动。
   */
  async retryNotify(actor, { workspaceId, reviewId }) {
    requireOwner(actor)
    const workspace = this.#workspace(workspaceId)
    const guard = workspace.id + '/' + reviewId
    if (this.retrying.has(guard)||this.processingPosts.has(guard)) throw conflict('正在投递或重试通知，请稍候', { reason: 'RETRYING' })
    this.retrying.add(guard)
    this.processingPosts.add(guard)
    try {
      let review = await this.store.get(workspace.id, reviewId)
      if (review.skillEvolution) throw conflict('审核技能自进化申请不启动对话，无需重试通知', { reason: 'HOST_OWNED' })
      const round = latestRound(review)
      let result
      if (round.decisions.at(-1)?.decision==='approved' && ['approved','ai_approved','executed','execution_failed'].includes(review.status)) {
        if (decisionReceipts(round, 'notify').some(receipt => receipt.ok) && review.status!=='execution_failed') result = { retried: false, ok: true }
        else if (!['approved','ai_approved'].includes(review.status) && !(review.status==='execution_failed'&&review.processingFailure?.kind==='execution'&&review.processingFailure.retryable!==false)) throw conflict('已经开始执行或授权范围失效，不重试通知', { status: review.status })
        else {
          const decisionAt = round.decisions.at(-1).at
          const notify = await this.#notifyApproved(review)
          review = await this.#recordNotify(workspace.id, reviewId, review, { ...notify, decisionAt, at: this.clock().toISOString() })
          result = { retried: true, ok: notify.ok }
        }
      } else if (review.status === 'rejected'||review.status==='execution_failed'&&round.decisions.at(-1)?.decision==='rejected'&&review.processingFailure?.kind==='rework') {
        if (!round.rework) throw conflict('这次驳回选择了不启动 AI 处理', { status: review.status, reason: 'NO_REWORK' })
        if (decisionReceipts(round, 'rework').some(receipt => receipt.ok) && review.status!=='execution_failed') result = { retried: false, ok: true }
        else {
          const outcome = await this.#rework(review, round.rework.mode ?? 'auto', round.decisions.filter((d) => d.decision === 'rejected').at(-1)?.comment ?? '', { retry: true })
          review = await this.#recordRework(workspace.id, reviewId, review, { ...outcome, at: this.clock().toISOString() })
          result = { retried: true, ok: outcome.ok }
        }
      } else {
        throw conflict('当前状态没有需要重试的通知', { status: review.status })
      }
      if(result.ok&&review.status==='execution_failed'&&review.processingFailure){const observed=JSON.stringify(review);review=await this.store.update(workspace.id,reviewId,current=>JSON.stringify(current)===observed?{...current,status:latestRound(current).decisions.at(-1)?.decision==='approved'?(latestRound(current).decisions.at(-1)?.by?.kind==='system'?'ai_approved':'approved'):'rejected',processingFailureHistory:[...(current.processingFailureHistory??[]),current.processingFailure],processingFailure:null}:current)}
      return { workspace, review: detail(review, this.clock().getTime()), ...result }
    } finally {
      this.retrying.delete(guard)
      this.processingPosts.delete(guard)
    }
  }

  /**
   * 向对话投递并返回记录 { ok, sessionId?, created?, title?, error? }（从不抛异常）：
   * - preferred（最近处理对话，或不可变来源对话）先查最新 metadata；仅 missing / archived 才新开，unknown 不恢复；
   * - 没有 preferred：在该工作区新开对话（标题含审核单 id）；
   * - 投递失败（对话已建好）：不撤销，记录错误码与已建对话，之后重试会复用它。
   * created 是插件创建该 ID 的所有权证据；后续复用仍保留 true，不用于判断预览中的 existing/new。
   */
  async #converse(review, message, { title, preferred, preferredCreated }) {
    let sessionId = preferred || null
    let created = Boolean(preferred && preferredCreated)
    let shownTitle = null
    try {
      const host = this.sessionHost?.()
      if (!host) return { ok: false, error: 'unavailable' }
      if (sessionId) {
        const state = await this.#deliveryState(sessionId, review.workspaceId, host)
        // Legacy adapters retain their old explicit session-gone boundary. New metadata
        // failures never authorize a restore or a speculative replacement conversation.
        if (state.kind === 'unknown' && typeof host.sessionDeliveryState === 'function') return { ok: false, error: state.reason ?? 'metadata-unknown', sessionId, ...(created ? { created: true } : {}) }
        shownTitle = state.title ?? await this.#sessionTitle(sessionId)
        if (state.kind !== 'new') {
          try {
            await host.deliver(sessionId, message)
            return { ok: true, sessionId, created, ...(shownTitle ? { title: shownTitle } : {}) }
          } catch (error) {
            if (!['session-gone', 'session-archived'].includes(error?.code)) return { ok: false, error: typeof error?.code === 'string' ? error.code : 'failed', sessionId, ...(created ? { created: true } : {}) }
          }
        }
        sessionId = null; created = false; shownTitle = null
      }
      // 新开的处理对话用设置里选的模型；没选就不开（不替用户挑）
      const global = isGlobalModelChoice(this.models?.read().session)
      const model = this.models ? this.models.pick('session') : null
      if (this.models && !model) return { ok: false, error: global ? 'global-model-unavailable' : 'model-not-set' }
      try {
        ;({ sessionId } = await host.createSession({ workspaceId: review.workspaceId, title, ...(model ? { model } : {}), onCreated:async owned=>{ sessionId=owned.sessionId; created=true; shownTitle=title; await this.sessionArchive.recordCreated(owned) } }))
      } catch (error) {
        if (global && ['model-unavailable', 'effort-unsupported'].includes(error?.code)) return { ok: false, error: 'global-model-unavailable', ...(created && sessionId ? { sessionId, created: true, title: shownTitle } : {}) }
        throw error
      }
      created = true
      await this.sessionArchive.recordCreated({workspaceId:review.workspaceId,sessionId,created:true})
      shownTitle = title
      await host.deliver(sessionId, message)
      return { ok: true, sessionId, created, title: shownTitle }
    } catch (error) {
      return { ok: false, error: typeof error?.code === 'string' ? error.code : 'failed', ...(sessionId ? { sessionId } : {}), ...(created ? { created: true, title: shownTitle } : {}) }
    }
  }

  /**
   * 通过后向对话投递「请执行」：优先复用最近处理对话，无回执时使用来源（不存在或已归档才新开）；扫描来源没有来源对话，
   * 在该工作区新开一个（标题含审核单 id），同一审核单之后再通知复用它。
   */
  async #notifyApproved(review) {
    const preferred = this.#preferredDelivery(review)
    return this.#converse(review, approvalMessage(review), {
      title: '审核通过：' + review.title.slice(0, 50) + '（' + review.id + '）',
      preferred: preferred.sessionId,
      preferredCreated: preferred.created,
    })
  }

  /** 驳回后启动处理对话；auto/original 复用最近处理对话或来源，missing/archived 才新开；显式 new 新开，失败重试复用已创建的 ID。 */
  async #rework(review, mode, comment, { retry = false } = {}) {
    const preferred = this.#preferredDelivery(review)
    const resolved = mode === 'auto' ? (preferred.sessionId ? 'original' : 'new') : mode
    const outcome = await this.#converse(review, reworkMessage(review, comment), {
      title: '返工：' + review.title.slice(0, 60) + '（' + review.id + '）',
      preferred: resolved === 'original' || retry ? preferred.sessionId : null,
      preferredCreated: (resolved === 'original' || retry) && preferred.created,
    })
    return { mode: resolved, ...outcome }
  }

  /** 对话是否还存在（详情页的「处理对话」链接用）：true / false / null（宿主无法判断）；30 秒内复用结果。 */
  async #sessionExists(sessionId) {
    const cached = this.sessionProbe.get(sessionId)
    const now = this.clock().getTime()
    if (cached && now - cached.at < 30_000) return cached.value
    let value = null
    try {
      const host = this.sessionHost?.()
      if (typeof host?.sessionExists === 'function') value = await Promise.race([host.sessionExists(sessionId), new Promise((resolve) => { setTimeout(() => resolve(null), 2000).unref?.() })])
    } catch {
      value = null
    }
    if (typeof value !== 'boolean') value = null
    this.sessionProbe.set(sessionId, { at: now, value })
    return value
  }

  /** 通过后由 AI 执行原操作并回报；成功后不能重复回报，失败可再次回报。 */
  async reportExecution(actor, { workspaceId, reviewId, ok, result }) {
    const a = normalizeActor(actor)
    const workspace = this.#workspace(workspaceId)
    const now = this.clock()
    const review = await this.store.update(workspace.id, reviewId, (current) => { if (current.skillEvolution) throw forbidden('审核技能自进化申请由 Host 应用，AI 不能回报执行'); return recordExecution(current, { ok, result, by: a, now }) })
    const learning = await this.captureReviewOutcome(review)
    let pendingLearning=null
    try{pendingLearning=this.learning.listPending({workspaceId:workspace.id,sessionId:a.sessionId}).map(row=>({sampleKey:row.sampleKey,reviewId:row.reviewId,category:row.category}))}catch{}
    return { workspace, reviewId: review.id, status: review.status, round: review.round, learning, pendingLearning, next:'Execution receipt saved, NOT task-completion learning. If this original task and manual failure handling are finished, call review_learning_pending then review_learning_complete for every relevant pending sample BEFORE the final response. Do not re-execute the action or create another conversation. If work remains, continue it without falsely declaring task completion.' }
  }

  async captureReviewOutcome(review, {verify} = {}) {
    const result = {samples:'pending',failureTitle:null}
    try { if(!this.processingPosts.has(review.workspaceId+'/'+review.id))await this.learning.syncReview({review});else result.samples='dispatch-in-progress' } catch { result.samples='capture-failed' }
    if (review.status === 'execution_failed') result.failureTitle = await markFailureSession(review,{host:this.sessionHost?.(),isPluginCreated:sessionId=>this.sessionArchive.owns({workspaceId:review.workspaceId,sessionId}),verify:async()=>{if(verify&&await verify()!==true)return false;const current=await this.store.get(review.workspaceId,review.id);return current.status==='execution_failed'&&current.updatedAt===review.updatedAt}})
    return result
  }

  async pendingLearningForSession(sessionId) {
    // Capture is started synchronously when the native board settles, but its atomic
    // ledger write may finish after the original call resumes. Observe that snapshot
    // before deciding there is nothing to learn; the caller's boundary deadline bounds this wait.
    await Promise.all([...this.learningWork])
    const workspaceId=await this.sessionWorkspaceId(sessionId)
    if(!workspaceId)return {samples:[],workspaceId:null}
    return {workspaceId,samples:this.learning.listPending({workspaceId,sessionId}).filter(row=>!this.processingPosts.has(workspaceId+'/'+row.reviewId)).map(row=>({sampleKey:row.sampleKey,reviewId:row.reviewId,category:row.category}))}
  }

  async learningPending(actor,{workspaceId}={}) {
    const a=normalizeActor(actor),workspace=this.#workspace(workspaceId)
    if(!a.sessionId || await this.sessionWorkspaceId(a.sessionId)!==workspace.id)throw forbidden('学习仅限本工作区原处理会话')
    let captureFailed=0
    for(const review of [...await this.store.list(workspace.id),...this.permissions.list({workspaceId:workspace.id}),...this.questions.list({workspaceId:workspace.id})]){if(this.processingPosts.has(workspace.id+'/'+review.id))continue;try{await this.learning.syncReview({review})}catch{captureFailed++}}
    const samples=this.learning.listPending({workspaceId:workspace.id,sessionId:a.sessionId}).filter(row=>!this.processingPosts.has(workspace.id+'/'+row.reviewId)).slice(0,20)
    const rows=await Promise.all(samples.map(async sample=>{
      try{const review=this.permissions.has(sample.reviewId)?this.permissions.get({reviewId:sample.reviewId,workspaceId:workspace.id}):this.questions.has(sample.reviewId)?this.questions.get({reviewId:sample.reviewId,workspaceId:workspace.id}):await this.store.get(workspace.id,sample.reviewId);return {...sample,evidence:learningEvidence(review,sample)}}catch{return {...sample,evidence:{available:false,reason:'audit-record-unavailable'}}}
    }))
    return {workspace,samples:rows,captureFailed,taskCompletion:'explicit-declaration-required'}
  }

  async completeReviewLearning(actor,{workspaceId,taskCompleted,taskId,results}={}) {
    const a=normalizeActor(actor),workspace=this.#workspace(workspaceId)
    if(a.kind!=='ai'||!a.sessionId||taskCompleted!==true||await this.sessionWorkspaceId(a.sessionId)!==workspace.id)throw forbidden('必须在原处理会话显式声明任务已结束')
    for(const review of [...await this.store.list(workspace.id),...this.permissions.list({workspaceId:workspace.id}),...this.questions.list({workspaceId:workspace.id})]){
      if(this.processingPosts.has(workspace.id+'/'+review.id)){
        const wanted=new Set((results??[]).map(row=>row.sampleKey))
        if(this.learning.listPending({workspaceId:workspace.id}).some(row=>row.reviewId===review.id&&wanted.has(row.sampleKey)))throw conflict('处理投递仍在进行，不能完成学习')
        continue
      }
      await this.learning.syncReview({review})
    }
    const taskEnd={kind:'task-end',taskId,sessionId:a.sessionId,completedAt:this.clock().toISOString()}
    const key=JSON.stringify([workspace.id,a.sessionId,taskEnd]);this.learningDeclarations.add(key)
    try {const completed=await this.learning.completeTask({workspaceId:workspace.id,sessionId:a.sessionId,taskEnd,results});return {workspace,completed:completed.map(row=>({sampleKey:row.sampleKey,status:row.status})),guidanceRevision:this.learning.readGuidance({workspaceId:workspace.id}).revision}}finally{this.learningDeclarations.delete(key)}
  }

  /**
   * 初审：把第 n 轮交给 runner（子代理）并把意见写回；已经有初审（或正在跑）的轮次不重复启动。
   * runner({ prompt, provider, route, signal }) → 回复文本；provider 是 'provider/model' 标签，route 是设置里选的 { provider, model, reasoningEffort? }。返回写入的初审记录，没有启动时返回 null。
   */
  startInitialReview(workspaceId, reviewId, runner) {
    if(this.modelConcurrency.closed)return Promise.resolve(null)
    const work=this.#startInitialReview(workspaceId,reviewId,runner)
    this.initialWork.add(work);work.finally(()=>this.initialWork.delete(work)).catch(()=>{})
    return work
  }
  async #startInitialReview(workspaceId, reviewId, runner) {
    if (!this.reviewer.auto || typeof runner !== 'function') return null
    const global = isGlobalModelChoice(this.models?.read().reviewer)
    const route = this.models ? this.models.pick('reviewer') : null
    const provider = this.models ? routeKey(route) : this.#reviewerLabel()
    let prompt = ''
    let n = 0
    let version = ''
    let needsUser = false
    const startedAt = this.clock().toISOString()
    try {
      await this.store.update(workspaceId, reviewId, (current) => {
        const round = latestRound(current)
        if (round.initialReview) throw conflict('该轮已有初审', { reason: 'ALREADY_STARTED' })
        prompt = buildReviewPrompt(current, round, { workspace: this.#workspacePaths().find(w => w.id === workspaceId), actionWorkspaceBound: this.isBoundWorkspaceAction(workspaceId, round.action) })
        n = round.n
        version = round.submittedAt
        needsUser = round.risk.level === 'high'
        return setInitialReview(current, n, { status: 'running', provider, startedAt }, this.clock())
      })
    } catch (error) {
      if (error && error.details && error.details.reason === 'ALREADY_STARTED') return null
      throw error
    }
    const timeoutMs = this.reviewer.timeoutSeconds * 1000
    const controller = new AbortController()
    let timer
    let record,policyInstructions
    try {
      if (!provider) throw Object.assign(new Error('no model selected'), { code: 'NO_PROVIDER' })
      policyInstructions=await this.instructions.read({signal:controller.signal,workspaceId})
      const composed=buildInstructionPrompt('initial',policyInstructions,REVIEW_CONTEXT_CONTRACT+'\nOnly give an initial opinion, never authorize or execute. Output one JSON object {"verdict":"pass"|"concern","comment":"brief evidence-based opinion"}.', {initialReview:prompt})
      const reply = await Promise.race([
        this.modelConcurrency.run(signal=>runner({ prompt:composed, provider, route, signal, policyInstructions }),{signal:controller.signal}),
        new Promise((_resolve, reject) => {
          timer = setTimeout(() => { reject(Object.assign(new Error('timeout'), { code: 'timeout' })); controller.abort() }, timeoutMs);timer.unref?.()
        }),
      ])
      const parsed = parseReviewReply(reply)
      record = { status: 'done', provider, startedAt, finishedAt: this.clock().toISOString(), verdict: parsed.verdict, comment: parsed.comment, needsUser }
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'failed'
      const publicCode = global && ['NO_PROVIDER', 'model-unavailable', 'effort-unsupported'].includes(code) ? 'global-model-unavailable' : code
      record = { status: code === 'NO_PROVIDER' || code === 'NO_PARENT' ? 'unavailable' : 'failed', provider, startedAt, finishedAt: this.clock().toISOString(), error: publicCode, needsUser }
    } finally {
      clearTimeout(timer)
    }
    if(policyInstructions)record={...record,instructionRevision:policyInstructions.revision,instructionSource:policyInstructions.source,instructionProvider:policyInstructions.provider}
    // 这一版在等待期间被新版本取代（扫描改了版本，同一轮的提交时间变了）：结果作废
    await this.store.update(workspaceId, reviewId, (current) => (latestRound(current).n === n && latestRound(current).submittedAt === version ? setInitialReview(current, n, record, this.clock()) : current))
    return record
  }
}
