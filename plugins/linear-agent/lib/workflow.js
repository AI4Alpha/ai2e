/**
 * 状态流转配置（按团队）：事件 → 目标 Linear 状态，加上状态分类（处理中 / 暂停 / 结束）。
 * - 存储用状态 id（名称只用于显示）：Linear 里状态改名后配置不失效；状态被删除时标为 missing，该事件改走 needsHuman。
 * - cordis.patch.yml 的默认值按名称写（workflow.*，兼容旧的 activeStates / inProgressStateName 等），第一次拿到团队状态
 *   目录时按名称解析成 id 并保存；解析不到的保留名称（unresolved），之后同名状态出现时自动生效，页面标出。
 * - 团队状态目录（teams{states}）单独低频查询并缓存，不计入每轮 1 个请求的预算（见 coordinator.loadCatalog）。
 * 纯函数，无 I/O。
 */
export const EVENTS = Object.freeze(['start', 'completedNoPr', 'completedWithPr', 'prReady', 'prMerged', 'prNeedsChanges', 'needsHuman', 'ownerFeedback'])
export const LISTS = Object.freeze(['activeStates', 'pausedStates', 'terminalStates'])

export const DEFAULT_WORKFLOW = Object.freeze({
  transitions: Object.freeze({
    start: 'In Progress',
    completedNoPr: 'Done',
    completedWithPr: 'Auto Review',
    prReady: 'Merging',
    prMerged: 'Done',
    prNeedsChanges: 'Rework',
    needsHuman: 'Human Review',
    ownerFeedback: 'Rework',
  }),
  activeStates: Object.freeze(['Todo', 'In Progress', 'Rework']),
  pausedStates: Object.freeze(['Backlog', 'In Review', 'Release']),
  terminalStates: Object.freeze(['Done', 'Canceled', 'Duplicate']),
})

/** 事件的中文说明（页面、评论与错误信息共用）。 */
export const EVENT_LABELS = Object.freeze({
  start: '开始处理',
  completedNoPr: '完成（无关联 PR）',
  completedWithPr: '完成（有关联 PR）',
  prReady: 'PR 可合并',
  prMerged: 'PR 已合并',
  prNeedsChanges: 'PR 需要修改',
  needsHuman: '需要人处理',
  ownerFeedback: '负责人留言',
})

const TERMINAL_TYPES = ['completed', 'canceled']
/** 状态类型分组（页面下拉）：未开始 / 进行中 / 已完成 / 已取消 */
export const TYPE_GROUPS = Object.freeze({ triage: 'unstarted', backlog: 'unstarted', unstarted: 'unstarted', started: 'started', completed: 'completed', canceled: 'canceled' })
export const GROUP_ORDER = Object.freeze(['unstarted', 'started', 'completed', 'canceled'])

const norm = (v) => String(v ?? '').trim().toLowerCase()
const nameList = (value, fallback) => {
  if (value === undefined || value === null) return [...fallback]
  const list = Array.isArray(value) ? value : String(value).split(',')
  const out = []
  for (const item of list) {
    const name = String(item ?? '').trim()
    if (name !== '' && !out.some((n) => norm(n) === norm(name))) out.push(name)
  }
  return out
}
const str = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

/**
 * 按名称写的默认配置：config.workflow 优先，其次兼容旧键（activeStates、terminalStates、inProgressStateName、
 * humanReviewStateName、autoReviewStateName、reviewReturnStateName、doneStateName），最后是 DEFAULT_WORKFLOW。
 */
export function defaultWorkflow(config = {}) {
  const c = config ?? {}
  const w = c.workflow && typeof c.workflow === 'object' ? c.workflow : {}
  const t = { ...DEFAULT_WORKFLOW.transitions }
  if (str(c.inProgressStateName)) t.start = str(c.inProgressStateName)
  if (str(c.humanReviewStateName)) t.needsHuman = str(c.humanReviewStateName)
  if (str(c.autoReviewStateName)) t.completedWithPr = str(c.autoReviewStateName)
  if (str(c.reviewReturnStateName)) t.ownerFeedback = t.prNeedsChanges = str(c.reviewReturnStateName)
  if (str(c.doneStateName)) t.prMerged = str(c.doneStateName)
  const wt = w.transitions && typeof w.transitions === 'object' ? w.transitions : {}
  for (const event of EVENTS) if (str(wt[event])) t[event] = str(wt[event])
  return {
    transitions: t,
    activeStates: nameList(w.activeStates ?? c.activeStates, DEFAULT_WORKFLOW.activeStates),
    pausedStates: nameList(w.pausedStates ?? c.pausedStates, DEFAULT_WORKFLOW.pausedStates),
    terminalStates: nameList(w.terminalStates ?? c.terminalStates, DEFAULT_WORKFLOW.terminalStates),
  }
}

/** 按名称找状态（不区分大小写）。 */
export function stateByName(states, name) {
  return (states ?? []).find((s) => norm(s.name) === norm(name)) ?? null
}

const refFor = (states, name) => {
  const s = stateByName(states, name)
  return s ? { id: s.id, name: s.name } : { id: null, name: String(name) }
}

/** 默认配置（名称）按团队状态解析成保存格式：{transitions: {event: {id, name}}, activeStates: [{id, name}], …, custom: false}。 */
export function resolveDefaults(defaults, states) {
  const transitions = {}
  for (const event of EVENTS) transitions[event] = refFor(states, defaults.transitions[event])
  const out = { transitions, custom: false }
  for (const key of LISTS) out[key] = (defaults[key] ?? []).map((name) => refFor(states, name))
  return out
}

/**
 * 一项引用的当前情况：ok（id 存在，名称取当前名）/ missing（id 在团队里已不存在：状态被删除）/
 * unresolved（只有名称，按名称也找不到）。只有名称的项按名称重新匹配。
 */
export function resolveRef(ref, states) {
  if (!ref) return { id: null, name: null, status: 'unresolved', state: null }
  if (ref.id) {
    const s = (states ?? []).find((x) => x.id === ref.id)
    return s ? { id: s.id, name: s.name, status: 'ok', state: s } : { id: ref.id, name: ref.name ?? null, status: 'missing', state: null }
  }
  const s = stateByName(states, ref.name)
  return s ? { id: s.id, name: s.name, status: 'ok', state: s } : { id: null, name: ref.name ?? null, status: 'unresolved', state: null }
}

/**
 * 保存的配置 + 团队状态 → 运行时视图：transitions[event]、lists[key]、problems 与按 id 的分类集合。
 */
export function resolveWorkflow(stored, states) {
  const s = stored ?? {}
  const transitions = {}
  const problems = []
  for (const event of EVENTS) {
    const r = resolveRef(s.transitions?.[event], states)
    transitions[event] = r
    if (r.status !== 'ok') problems.push({ field: `transitions.${event}`, event, status: r.status, name: r.name })
  }
  const lists = {}
  const ids = {}
  for (const key of LISTS) {
    lists[key] = (s[key] ?? []).map((ref) => resolveRef(ref, states))
    ids[key] = new Set(lists[key].filter((r) => r.status === 'ok').map((r) => r.id))
    for (const r of lists[key]) if (r.status !== 'ok') problems.push({ field: key, status: r.status, name: r.name })
  }
  return { transitions, lists, ids, problems, custom: Boolean(s.custom) }
}

/** 事件的目标状态（只有 ok 时返回状态对象）。 */
export function targetOf(view, event) {
  const t = view?.transitions?.[event]
  return t && t.status === 'ok' ? t.state : null
}

/**
 * issue 当前状态的类别（按 id）：
 * terminal（completed / canceled 类型或在结束列表）/ active（处理中列表）/ inactive（暂停列表）/
 * human（needsHuman 目标）/ merging（prReady 目标）/ auto（completedWithPr 目标）/ 其余 inactive。
 */
export function classify(state, view) {
  if (!state) return 'inactive'
  if (TERMINAL_TYPES.includes(state.type) || view.ids.terminalStates.has(state.id)) return 'terminal'
  if (view.ids.activeStates.has(state.id)) return 'active'
  if (view.ids.pausedStates.has(state.id)) return 'inactive'
  if (targetOf(view, 'needsHuman')?.id === state.id) return 'human'
  if (targetOf(view, 'prReady')?.id === state.id) return 'merging'
  if (targetOf(view, 'completedWithPr')?.id === state.id) return 'auto'
  return 'inactive'
}

/** 状态在流转里的类别（按 id，用于判断目标状态之后应进入的阶段）。 */
export function classOfState(state, view) {
  return classify(state, view)
}

/**
 * 页面保存的配置（全部为状态 id）校验：
 * - 每个 id 必须是该团队现有状态；
 * - start / ownerFeedback / prNeedsChanges 必须在处理中列表里（退回后要继续处理）；
 * - needsHuman / completedWithPr / prReady 不能是处理中或结束状态（这几个阶段要暂停对话）；
 * - 三个列表互不重叠，处理中列表不能为空。
 * @returns {{ok: true, stored: object} | {ok: false, errors: {field: string, message: string}[]}}
 */
export function validateWorkflow(input, states) {
  const byId = new Map((states ?? []).map((s) => [s.id, s]))
  const errors = []
  const label = (id) => byId.get(id)?.name ?? id
  const v = input ?? {}
  const transitions = {}
  for (const event of EVENTS) {
    const id = v.transitions?.[event]
    if (!id || !byId.has(id)) {
      errors.push({ field: `transitions.${event}`, message: `「${EVENT_LABELS[event]}」的目标状态不在这个团队里` })
      continue
    }
    transitions[event] = { id, name: byId.get(id).name }
  }
  const lists = {}
  for (const key of LISTS) {
    const arr = Array.isArray(v[key]) ? [...new Set(v[key])] : []
    const bad = arr.filter((id) => !byId.has(id))
    if (bad.length > 0) errors.push({ field: key, message: `有 ${bad.length} 个状态不在这个团队里` })
    lists[key] = arr.filter((id) => byId.has(id))
  }
  if (lists.activeStates.length === 0) errors.push({ field: 'activeStates', message: '处理中状态至少选一个' })
  for (const [a, b] of [['activeStates', 'pausedStates'], ['activeStates', 'terminalStates'], ['pausedStates', 'terminalStates']]) {
    const both = lists[a].filter((id) => lists[b].includes(id))
    if (both.length > 0) errors.push({ field: b, message: `「${both.map(label).join('、')}」同时在两个分类里` })
  }
  const isActive = (id) => lists.activeStates.includes(id)
  const isTerminal = (id) => lists.terminalStates.includes(id) || TERMINAL_TYPES.includes(byId.get(id)?.type)
  for (const event of ['start', 'ownerFeedback', 'prNeedsChanges']) {
    const t = transitions[event]
    if (t && !isActive(t.id)) errors.push({ field: `transitions.${event}`, message: `「${EVENT_LABELS[event]}」的目标「${t.name}」必须是处理中状态` })
  }
  for (const event of ['needsHuman', 'completedWithPr', 'prReady']) {
    const t = transitions[event]
    if (t && (isActive(t.id) || isTerminal(t.id))) errors.push({ field: `transitions.${event}`, message: `「${EVENT_LABELS[event]}」的目标「${t.name}」不能是处理中或结束状态` })
  }
  if (errors.length > 0) return { ok: false, errors }
  const stored = { transitions, custom: true }
  for (const key of LISTS) stored[key] = lists[key].map((id) => ({ id, name: byId.get(id).name }))
  return { ok: true, stored }
}

/** 页面用：团队状态按类型分组、组内按 Linear 位置排序。 */
export function groupStates(states) {
  const groups = GROUP_ORDER.map((group) => ({ group, states: [] }))
  for (const s of [...(states ?? [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))) {
    const g = groups.find((x) => x.group === (TYPE_GROUPS[s.type] ?? 'started'))
    g.states.push(s)
  }
  return groups.filter((g) => g.states.length > 0)
}
