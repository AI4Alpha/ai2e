/**
 * ai2e 记忆 Host 入口（@ai4a/team-memory，Linear A4A-2320）。
 * 接入自部署的 cognee 定制版（cognee-ai4a），提供四种记忆：个人全局、个人项目、项目、团队。
 * - 每轮第一步带上个人全局记忆（常驻）和会话所在项目其余适用记忆的目录（标题、简介；相关的在前，agent/pre-step），超时或服务不可达时跳过目录，
 *   常驻记忆改用最近一次完整读取的本地副本（$DSH_HOME/team-memory），对话照常进行；插件加载和每个新对话开始时预读常驻记忆；
 * - AI 工具 workbench_memory_search / _read / _add / _remove；存入项目、团队记忆和删除前请用户确认（tools/pre-execute）；
 * - 页面「添加记忆」用 ai2e 全局默认模型把用户的话整理成标题、简介、正文（lib/compose.js）；记忆格式见 lib/record.js；
 * - 「记忆」页面：POST /api/team-memory（DSH 浏览器鉴权与 owner 限制之后），见 lib/route.js。
 * 每次请求从 workbenchIdentity 取 AI4A 访问令牌，只放进发往 cognee 的 Authorization 头。
 */
import { createCogneeClient, serviceBase, MemoryError } from './lib/cognee-client.js'
import { createMemoryService } from './lib/memory.js'
import { createResidentStore } from './lib/resident-store.js'
import { projectOf } from './lib/project.js'
import { createRecallStep } from './lib/recall.js'
import { createTools, confirmDecision, TOOL_SEARCH, TOOL_READ, TOOL_SAVE, TOOL_FORGET, GUIDANCE } from './lib/tools.js'
import { createActivityLog } from './lib/activity.js'
import { handleMemoryRequest } from './lib/route.js'
import { createReviewTracker, isReviewAgent, recordReviewSave, reviewSourceOf, runReview, exchangeFor, transcript } from './lib/review.js'
import { createComposer } from './lib/compose.js'

export const name = 'team-memory'
export const ROUTE_PATH = '/api/team-memory'

const DEFAULTS = Object.freeze({
  endpoint: '', autoRecall: true, topK: 6, recallTimeoutMs: 4000, residentMemory: true, residentChars: 4000, indexChars: 4000,
  autoReview: true, reviewDelayMs: 30000, reviewMinIntervalMs: 300000, reviewMaxPerSession: 20,
  reviewMaxContextChars: 24000, reviewMaxTokens: 16384,
})
const INTEGER_BOUNDS = {
  topK: [1, 20], recallTimeoutMs: [500, 30000], residentChars: [200, 8000], indexChars: [500, 20000],
  reviewDelayMs: [5000, 86400000], reviewMinIntervalMs: [0, 86400000], reviewMaxPerSession: [1, 200],
  reviewMaxContextChars: [2000, 200000], reviewMaxTokens: [1024, 65536],
}

/** Plugin Config (Standard Schema). endpoint: cognee service address (https; http only for loopback). */
export const Config = {
  '~standard': {
    version: 1,
    vendor: '@ai4a/team-memory',
    validate(input) {
      const value = input === undefined || input === null ? {} : input
      if (typeof value !== 'object' || Array.isArray(value)) return { issues: [{ message: 'config must be an object' }] }
      const out = { ...DEFAULTS }
      if (value.endpoint !== undefined && value.endpoint !== '') {
        out.endpoint = serviceBase(value.endpoint)
        if (!out.endpoint) return { issues: [{ message: 'endpoint must be an https address (http only for 127.0.0.1/localhost)', path: ['endpoint'] }] }
      }
      for (const key of ['autoRecall', 'autoReview', 'residentMemory']) {
        if (value[key] === undefined) continue
        if (typeof value[key] !== 'boolean') return { issues: [{ message: key + ' must be a boolean', path: [key] }] }
        out[key] = value[key]
      }
      for (const [key, [min, max]] of Object.entries(INTEGER_BOUNDS)) {
        if (value[key] === undefined) continue
        if (!Number.isInteger(value[key]) || value[key] < min || value[key] > max) return { issues: [{ message: `${key} must be ${min}–${max}`, path: [key] }] }
        out[key] = value[key]
      }
      return { value: out }
    },
  },
}

export function apply(ctx, config, deps = {}) {
  const resolved = Config['~standard'].validate(config)
  if (resolved.issues) throw new Error('team-memory: ' + resolved.issues.map((issue) => issue.message).join('; '))
  const settings = resolved.value
  let lastLog = ''
  const log = (message) => {
    if (message === lastLog) return
    lastLog = message
    try { ctx.logger?.warn?.(message) } catch { /* best effort */ }
  }

  const client = createCogneeClient({
    endpoint: () => settings.endpoint,
    // Resolved per request: the account component may load later or be signed out.
    identity: () => { try { return ctx.get('workbenchIdentity') } catch { return undefined } },
  })
  const memory = createMemoryService({ client, log, residentStore: deps.residentStore ?? createResidentStore({ endpoint: () => settings.endpoint }) })
  // Read resident memory ahead of the first turn (token, account, scopes, entries), so that turn does not wait on it.
  const warm = () => {
    if (settings.endpoint && settings.autoRecall && settings.residentMemory && memory.reachable()) memory.resident().catch(() => { /* the turn falls back */ })
  }
  warm()

  const agentsService = () => { try { return ctx.get('agents') } catch { return undefined } }
  const sessionIdOf = (agent) => agent?.session?.header?.id ?? agent?.id
  /** The live parent conversation of a subagent (one level). */
  function parentOf(agent) {
    const parentSession = agent?.session?.header?.parentSession
    if (typeof parentSession !== 'string' || !parentSession) return undefined
    try { return agentsService()?.get?.(parentSession) } catch { return undefined }
  }

  const projects = new Map() // directory -> { at, project }
  async function projectOfAgent(agent) {
    let directory
    try { directory = ctx.get('workingDirectory')?.get?.(agent?.session) } catch { /* fall back */ }
    directory ??= agent?.session?.header?.cwd
    if (typeof directory !== 'string' || !directory) return null
    const cached = projects.get(directory)
    if (cached && Date.now() - cached.at < 60000) return cached.project
    const project = await projectOf(directory)
    projects.set(directory, { at: Date.now(), project })
    if (projects.size > 200) projects.delete(projects.keys().next().value)
    return project
  }
  /** A subagent works for its parent conversation's project (as dsh-mnemon hands its memory view to children). */
  async function projectFor(agent) {
    let current = agent
    for (let depth = 0; depth < 4; depth += 1) {
      const parent = parentOf(current)
      if (!parent) break
      current = parent
    }
    return projectOfAgent(current)
  }

  const activity = createActivityLog()
  const currentTurn = new WeakMap() // agent -> turn of its latest step
  const lastRecallLines = new WeakMap() // agent -> recalled lines of its latest turn (inherited by its subagents)
  const trackers = new Map() // sessionId -> review tracker

  const recallStep = createRecallStep({
    memory, projectFor, enabled: () => settings.autoRecall && Boolean(settings.endpoint), settings: () => settings, log,
    inheritedFor: (agent) => {
      const parent = parentOf(agent)
      return parent ? lastRecallLines.get(parent) ?? [] : []
    },
    onContext: (agent, turn, shown) => {
      lastRecallLines.set(agent, shown.relevantLines ?? [])
      activity.context(sessionIdOf(agent), turn, shown)
    },
  })

  const review = { last: null }
  const reviewReady = () => Boolean(settings.endpoint) && memory.status().state !== 'error'
  const recordReviewWrites = (sessionId, writes, via) => {
    const turn = activity.lastTurn(sessionId)
    for (const write of writes ?? []) activity.write(sessionId, turn, { ...write, via })
  }

  // Per-agent hooks: registered on agent.ctx so they unwind with the agent; also kept here so
  // unloading the plugin removes them from agents that are still alive.
  // - memory context and guidance on every conversation except the background reviewer;
  // - conversation review only on top-level conversations (not subagents, not the reviewer itself).
  const attached = new Map()
  ctx.on('agent/created', ({ agent }) => {
    if (!agent?.ctx || typeof agent.ctx.on !== 'function' || attached.has(agent)) return
    if (isReviewAgent(agent)) return
    warm()
    const stops = [agent.ctx.on('agent/pre-step', (payload, next) => {
      if (Number.isInteger(payload?.turn)) currentTurn.set(agent, payload.turn)
      return recallStep(agent, payload, next)
    })]
    try {
      if (typeof agent.ctx.systemPrompt?.section === 'function') {
        stops.push(agent.ctx.systemPrompt.section({ name: 'workbench-memory:guidance', order: 900, interpolate: false, text: () => (settings.endpoint ? GUIDANCE : '') }))
      }
    } catch (error) { log('team-memory: guidance not installed: ' + String(error?.message ?? error)) }
    const header = agent.session?.header ?? {}
    const topLevel = header.origin === undefined && header.parentSession === undefined && (header.delegationDepth ?? 0) === 0
    if (topLevel && typeof agent.session?.snapshotEvents === 'function') {
      const sessionId = sessionIdOf(agent)
      const tracker = createReviewTracker({
        ctx, agent, memory, projectFor, settings: () => settings, ready: reviewReady, log,
        onResult: (result) => {
          review.last = { at: result.at, ok: result.ok, saved: result.saved ?? 0, summary: result.summary, error: result.error }
          if (result.ok) recordReviewWrites(sessionId, result.writes, 'review')
        },
      })
      trackers.set(sessionId, tracker)
      stops.push(agent.ctx.on('agent/turn-stopping', (payload) => { if (!payload?.signal?.aborted) tracker.turnEnded() }))
      stops.push(() => { tracker.dispose(); if (trackers.get(sessionId) === tracker) trackers.delete(sessionId) })
    }
    attached.set(agent, stops)
    try { agent.ctx.effect?.(() => () => { attached.delete(agent); for (const stop of stops) { try { stop?.() } catch { /* gone */ } } }) } catch { /* agent context already disposed */ }
  })
  ctx.effect(() => () => {
    for (const stops of attached.values()) for (const stop of stops) { try { stop?.() } catch { /* agent gone */ } }
    attached.clear()
  }, 'team-memory: agent hooks')

  // Memory tool activity: per-turn record for the memory bar; review writes are collected per review.
  ctx.on('tools/result', (execution, result) => {
    const name = execution?.name
    if (name !== TOOL_SEARCH && name !== TOOL_READ && name !== TOOL_SAVE && name !== TOOL_FORGET) return
    if (result?.isError === true) return
    const agent = execution.agent
    const value = result?.value !== null && typeof result?.value === 'object' ? result.value : {}
    const scope = typeof value.dataset_id === 'string' ? { datasetId: value.dataset_id, scope: value.scope, name: value.name } : null
    const write = name === TOOL_SAVE ? { kind: 'save', scope, text: execution.arguments?.title || execution.arguments?.content } : name === TOOL_FORGET ? { kind: 'forget', scope, text: '' } : null
    if (isReviewAgent(agent)) { if (write) recordReviewSave(agent.id, write); return }
    const turn = currentTurn.get(agent)
    if (turn === undefined) return
    if (write) activity.write(sessionIdOf(agent), turn, write)
    else activity.search(sessionIdOf(agent), turn)
  })

  /** "Save to memory" on one reply: a review Agent saves the durable facts of that reply. */
  async function saveMessage(sessionId, messageId) {
    let agent
    try { agent = agentsService()?.get?.(sessionId) } catch { /* resolve below */ }
    if (!agent) {
      const found = await ctx.get('sessionController')?.resolveAgent?.(sessionId)
      if (!found || 'error' in found) throw new MemoryError('NOT_FOUND', 'The conversation is not available')
      agent = found.agent
    }
    const exchange = exchangeFor(agent.session, messageId)
    if (!exchange) throw new MemoryError('NOT_FOUND', 'The reply is not in this conversation')
    const outcome = await runReview({
      ctx, parent: agent, memory, projectFor, explicit: true,
      text: transcript(exchange.entries, settings.reviewMaxContextChars), maxTokens: settings.reviewMaxTokens,
    })
    if (Number.isInteger(exchange.turn)) for (const write of outcome.writes) activity.write(sessionId, exchange.turn, { ...write, via: 'button' })
    return { saved: outcome.saved, writes: outcome.writes, summary: outcome.summary }
  }

  function turnActivity(sessionId, turn) {
    const value = activity.get(sessionId, turn)
    const reviewing = trackers.get(sessionId)?.pending === true && activity.lastTurn(sessionId) === turn
    return { activity: value, reviewing }
  }

  ctx.on('tools/pre-execute', async (execution, next) => {
    const decision = await next()
    if (decision?.kind !== 'allow') return decision
    // The background review may delete its own personal memories without a prompt: its tool guard
    // already limits deletions to the user's personal and personal-project scopes.
    if (isReviewAgent(execution?.agent) && execution.name === TOOL_FORGET) return decision
    return confirmDecision(execution) ?? decision
  }, { prepend: true })

  ctx.inject(['tools'], (scope) => {
    // A save records the conversation it came from; a background review records the conversation it reviews.
    const sessionOf = (agent) => (isReviewAgent(agent) ? reviewSourceOf(agent.id) : sessionIdOf(agent)) ?? null
    for (const tool of createTools({ memory, projectFor, sessionOf })) scope.effect(() => scope.tools.register(tool), 'team-memory: ' + tool.name)
  })

  // 「添加记忆」 on the page: the ai2e global default model turns the user's words into a memory draft.
  const composer = createComposer({
    memory,
    getLlm: () => { try { return ctx.get('llm') } catch { return undefined } },
    readDefaultModel: () => { try { return ctx.get('workbenchModelDefaults')?.read?.() } catch { return undefined } },
  })

  async function saveSettings(patch) {
    const entry = ctx.fiber?.entry
    const editor = ctx.get('configEditor')
    if (!entry || !editor) throw new MemoryError('SETTINGS_UNAVAILABLE', 'Settings cannot be saved in this profile')
    await editor.edit(entry, (current) => ({ ...(current ?? {}), ...patch }))
    Object.assign(settings, patch)
  }
  async function saveEndpoint(value) {
    const next = value === '' ? '' : serviceBase(value)
    if (value !== '' && !next) throw new MemoryError('BAD_REQUEST', 'invalid address')
    await saveSettings({ endpoint: next })
    return next
  }
  async function setAutoReview(enabled) {
    await saveSettings({ autoReview: enabled === true })
    return settings.autoReview
  }

  ctx.inject(['connection'], (scope) => {
    scope.effect(() => scope.connection.fetch.register({
      path: ROUTE_PATH, methods: ['POST'], requestBody: 'buffered',
      fetch: (request) => handleMemoryRequest({
        memory, endpoint: () => settings.endpoint, saveEndpoint, log,
        review: () => ({ enabled: settings.autoReview, last: review.last }), setAutoReview,
        turnActivity, saveMessage, compose: composer.compose,
      }, request),
    }), 'team-memory: route')
  })
}
