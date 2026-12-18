// 提示词改写：发给模型的请求在出站前按规则替换文本（纯函数，无 Host 依赖）。
// 改写范围：各角色消息的 text 块、一次性 system 字段、工具与工具历史里的 description。
// 不改：reasoning 块（可能带签名）、tool-call 参数、图片与文件引用、消息 source。

export const DEFAULT_RULES = Object.freeze([Object.freeze({ from: 'DeepSeek Harness', to: 'DSH' })])

export class RewriteConfigError extends Error {}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 规范化组件配置；不合法时抛 RewriteConfigError（message 带字段路径）。 */
export function normalizeConfig(input) {
  const value = input === undefined || input === null ? {} : input
  if (!isPlainObject(value)) throw new RewriteConfigError('配置必须是对象')
  const enabled = value.enabled === undefined ? true : value.enabled
  if (typeof enabled !== 'boolean') throw new RewriteConfigError('enabled 必须是布尔值')
  const keepPaths = value.keepPaths === undefined ? false : value.keepPaths
  if (typeof keepPaths !== 'boolean') throw new RewriteConfigError('keepPaths 必须是布尔值')
  const routes = value.routes === undefined ? [] : value.routes
  if (!Array.isArray(routes) || routes.some((r) => typeof r !== 'string' || r.trim() === '')) {
    throw new RewriteConfigError('routes 必须是非空字符串数组')
  }
  const rawRules = value.rules === undefined ? DEFAULT_RULES : value.rules
  if (!Array.isArray(rawRules)) throw new RewriteConfigError('rules 必须是数组')
  const rules = rawRules.map((rule, index) => {
    if (!isPlainObject(rule)) throw new RewriteConfigError(`rules[${index}] 必须是对象`)
    const { from, to = '', regex = false, caseSensitive = false } = rule
    if (typeof from !== 'string' || from === '') throw new RewriteConfigError(`rules[${index}].from 必须是非空字符串`)
    if (typeof to !== 'string') throw new RewriteConfigError(`rules[${index}].to 必须是字符串`)
    if (typeof regex !== 'boolean') throw new RewriteConfigError(`rules[${index}].regex 必须是布尔值`)
    if (typeof caseSensitive !== 'boolean') throw new RewriteConfigError(`rules[${index}].caseSensitive 必须是布尔值`)
    if (regex) {
      try { new RegExp(from) } catch (error) { throw new RewriteConfigError(`rules[${index}].from 不是合法正则：${error.message}`) }
    }
    return { from, to, regex, caseSensitive }
  })
  return { enabled, keepPaths, routes: routes.map((r) => r.trim()), rules }
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * 编译规则为 text => text。keepPaths 时跳过路径中的命中（紧跟在 / 后，或后面紧跟 .app），
 * 例如 /Applications/DeepSeek Harness.app/...，避免模型拿到不存在的路径。
 */
export function createRewriter({ rules, keepPaths }) {
  const compiled = rules.map((rule) => ({
    pattern: new RegExp(rule.regex ? rule.from : escapeRegExp(rule.from), rule.caseSensitive ? 'g' : 'gi'),
    to: rule.to,
    literal: !rule.regex,
  }))
  return (text) => {
    if (typeof text !== 'string' || text === '') return text
    let out = text
    for (const { pattern, to, literal } of compiled) {
      pattern.lastIndex = 0
      out = out.replace(pattern, (...args) => {
        const match = args[0]
        const groups = typeof args[args.length - 1] === 'object' && args[args.length - 1] !== null
        const offset = args[args.length - (groups ? 3 : 2)]
        const source = args[args.length - (groups ? 2 : 1)]
        if (match === '') return match
        if (keepPaths && (source[offset - 1] === '/' || source.startsWith('.app', offset + match.length))) return match
        if (literal) return to
        return to.replace(/\$(\d+|&)/g, (token, ref) => (ref === '&' ? match : (args[Number(ref)] ?? '')))
      })
    }
    return out
  }
}

/** routes 为空时对所有请求生效；否则 provider 或 model 包含任一项（不分大小写）才生效。 */
export function routeMatches(routes, options) {
  if (routes.length === 0) return true
  const haystack = `${options?.provider ?? ''}\n${options?.model ?? ''}`.toLowerCase()
  return routes.some((route) => haystack.includes(route.toLowerCase()))
}

function rewriteBlocks(content, rewrite) {
  if (!Array.isArray(content)) return content
  let changed = false
  const next = content.map((block) => {
    if (!isPlainObject(block) || block.type !== 'text' || typeof block.text !== 'string') return block
    const text = rewrite(block.text)
    if (text === block.text) return block
    changed = true
    return { ...block, text }
  })
  return changed ? next : content
}

/** 递归改写 JSON Schema 里 description 字段的值，不动属性名。 */
function rewriteDescriptions(value, rewrite) {
  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((item) => {
      const out = rewriteDescriptions(item, rewrite)
      if (out !== item) changed = true
      return out
    })
    return changed ? next : value
  }
  if (!isPlainObject(value)) return value
  let changed = false
  const next = {}
  for (const [key, item] of Object.entries(value)) {
    const out = key === 'description' && typeof item === 'string' ? rewrite(item) : rewriteDescriptions(item, rewrite)
    if (out !== item) changed = true
    next[key] = out
  }
  return changed ? next : value
}

function rewriteTool(tool, rewrite) {
  if (!isPlainObject(tool)) return tool
  const description = typeof tool.description === 'string' ? rewrite(tool.description) : tool.description
  const parameters = rewriteDescriptions(tool.parameters, rewrite)
  if (description === tool.description && parameters === tool.parameters) return tool
  return { ...tool, description, parameters }
}

function rewriteList(list, map) {
  if (!Array.isArray(list)) return list
  let changed = false
  const next = list.map((item) => {
    const out = map(item)
    if (out !== item) changed = true
    return out
  })
  return changed ? next : list
}

function rewriteToolHistory(history, rewrite) {
  if (!isPlainObject(history)) return history
  const tools = rewriteList(history.tools, (tool) => rewriteTool(tool, rewrite))
  const updates = rewriteList(history.updates, (update) => {
    if (!isPlainObject(update)) return update
    const additions = rewriteList(update.additions, (tool) => rewriteTool(tool, rewrite))
    return additions === update.additions ? update : { ...update, additions }
  })
  if (tools === history.tools && updates === history.updates) return history
  return { ...history, tools, updates }
}

/** 只冻结普通对象与数组，不碰 AbortSignal 等宿主对象。 */
function freezePlain(value, seen = new Set()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return value
  const proto = Object.getPrototypeOf(value)
  if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return value
  seen.add(value)
  for (const item of Object.values(value)) freezePlain(item, seen)
  return Object.freeze(value)
}

/**
 * 返回改写后的请求副本；没有任何命中时返回原对象。原请求被冻结时，副本的普通部分同样冻结。
 */
export function rewriteRequest(options, rewrite) {
  if (!isPlainObject(options)) return options
  const messages = rewriteList(options.messages, (message) => {
    if (!isPlainObject(message)) return message
    const content = rewriteBlocks(message.content, rewrite)
    return content === message.content ? message : { ...message, content }
  })
  const system = typeof options.system === 'string' ? rewrite(options.system) : options.system
  const tools = rewriteList(options.tools, (tool) => rewriteTool(tool, rewrite))
  const toolHistory = rewriteToolHistory(options.toolHistory, rewrite)
  if (messages === options.messages && system === options.system && tools === options.tools && toolHistory === options.toolHistory) {
    return options
  }
  const copy = { ...options, messages, tools, toolHistory, system }
  for (const key of ['tools', 'toolHistory', 'system']) if (!(key in options)) delete copy[key]
  return Object.isFrozen(options) ? freezePlain(copy) : copy
}
