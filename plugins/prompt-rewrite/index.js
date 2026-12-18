// 提示词改写 @dsh-local/prompt-rewrite：在 llm/stream 出站前按规则改写请求文本。
// 默认把 "DeepSeek Harness"（不分大小写）改为 "DSH"。规则在组件设置页修改（存 ~/.dsh/prompt-rewrite/settings.json，
// 保存即生效）；没有设置文件时用组件行 config（cordis.patch.yml）的默认值。
// 做法：llm/stream 的 next() 固定使用原请求，组件对有命中的请求生成改写副本，
// 经 LlmRuntime.stream(副本) 重新进入同一 waterfall；副本被记下，再经过本监听器时直接放行。
// 路由 /api/prompt-rewrite：GET 读当前设置；POST {settings} 保存，POST {reset: true} 删除设置文件、回到默认。
import { RewriteConfigError, createRewriter, normalizeConfig, rewriteRequest, routeMatches } from './lib/rewrite.js'
import { readSettings, removeSettings, settingsFile, writeSettings } from './lib/settings.js'

export const name = 'prompt-rewrite'
export const inject = ['connection']
const ROUTE = '/api/prompt-rewrite'
const MAX_BODY = 64 * 1024

/** Standard Schema：enabled、keepPaths、routes、rules（见 README）。 */
export const Config = {
  '~standard': {
    version: 1,
    vendor: '@dsh-local/prompt-rewrite',
    validate(input) {
      try {
        return { value: normalizeConfig(input) }
      } catch (error) {
        if (error instanceof RewriteConfigError) return { issues: [{ message: error.message }] }
        throw error
      }
    },
  },
}

export function apply(ctx, config, options = {}) {
  const defaults = normalizeConfig(config)
  const file = options.file ?? settingsFile()
  const log = typeof ctx.logger === 'function' ? ctx.logger('prompt-rewrite') : console
  let active = true
  ctx.effect(() => () => { active = false }, 'prompt-rewrite: lifecycle')

  let state
  const use = (settings, source) => { state = { settings, source, rewrite: createRewriter(settings) } }
  try {
    const saved = readSettings(file)
    if (saved) use(saved, 'file')
    else use(defaults, 'config')
  } catch (error) {
    log.warn?.(`设置文件无效，使用默认规则：${error?.message ?? error}`)
    use(defaults, 'config')
  }

  const rewritten = new WeakSet()
  let reported = false
  ctx.on('llm/stream', function (request, next) {
    const { settings, rewrite } = state
    if (!settings.enabled || settings.rules.length === 0) return next()
    if (rewritten.has(request) || !routeMatches(settings.routes, request)) return next()
    const copy = rewriteRequest(request, rewrite)
    if (copy === request) return next()
    const llm = this && typeof this.stream === 'function' ? this : ctx.get?.('llm')
    if (!llm || typeof llm.stream !== 'function') return next()
    rewritten.add(copy)
    if (!reported) {
      reported = true
      log.info?.(`已改写发往 ${request.provider}/${request.model} 的请求文本（本进程首次）`)
    }
    return llm.stream(copy)
  }, { global: true })

  const status = () => ({ ok: true, settings: state.settings, source: state.source, defaults })
  const json = (body, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTE,
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      if (request.method === 'GET') return json(status())
      try {
        const text = await request.text()
        if (text.length > MAX_BODY) return json({ ok: false, message: '请求过大' }, 413)
        let body
        try { body = JSON.parse(text) } catch { return json({ ok: false, message: '需要 JSON' }, 400) }
        if (!active) return json({ ok: false, message: '提示词改写已卸载' }, 503)
        if (body && body.reset === true) {
          removeSettings(file)
          use(defaults, 'config')
          return json(status())
        }
        const settings = writeSettings(file, body && body.settings)
        use(settings, 'file')
        return json(status())
      } catch (error) {
        const bad = error instanceof RewriteConfigError
        return json({ ok: false, message: bad ? error.message : '保存失败' }, bad ? 400 : 500)
      }
    },
  }), 'prompt-rewrite: route')
}
