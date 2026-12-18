// 图片尺寸上限：把内置附件存储（attachment-local）的规范化长边上限改为设置值，停用时恢复。
// 同时包装 readImageRequest，发给模型的请求图长边也压到该值（旧会话里已入库的长图）。
// 路由 /api/image-limits：GET 读当前状态，POST {maxDimension} 保存并立即生效（只影响之后入库的图片）。
import { DEFAULT_MAX, MAX_MAX, MIN_MAX, LimitError, policyHandle, readMax, requestHandle, settingsFile, validateMax, writeMax } from './lib/limits.js'

export const name = 'image-limits'
export const inject = ['connection', 'attachments']
const ROUTE = '/api/image-limits'
const MAX_BODY = 1024

export function apply(ctx) {
  const file = settingsFile()
  const store = ctx.get('attachments')
  const handle = policyHandle(store)
  let saved = readMax(file)
  let active = true
  ctx.effect(() => () => { active = false }, 'image-limits: lifecycle')
  const requestImages = requestHandle(store, () => saved)
  const log = ctx.logger ? ctx.logger('image-limits') : console
  ctx.effect(() => {
    if (!handle) log.warn('附件存储没有 normalizationPolicy，长边上限未生效')
    else if (!handle.set(saved)) log.warn('无法覆盖附件存储的长边上限')
    return () => handle && handle.restore()
  }, 'image-limits: attachment policy')
  ctx.effect(() => {
    if (!requestImages) log.warn('附件存储没有 readImageRequest，请求阶段的长边限制未生效')
    else if (!requestImages.install()) log.warn('无法包装附件存储的 readImageRequest')
    return () => requestImages && requestImages.restore()
  }, 'image-limits: request images')

  const status = () => ({
    ok: true, maxDimension: saved, default: DEFAULT_MAX, min: MIN_MAX, max: MAX_MAX,
    effective: handle ? handle.current() : null, builtin: handle ? handle.original : null, live: Boolean(handle && handle.current() === saved), requestLive: Boolean(requestImages && requestImages.active()),
  })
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
        const n = validateMax(body && body.maxDimension)
        // Reading a request body can outlive plugin disposal. Nothing below this
        // guard yields: a late POST must not write or reapply the restored policy.
        if (!active) return json({ ok: false, message: '图片设置已卸载' }, 503)
        writeMax(file, n)
        saved = n
        if (handle) handle.set(n)
        return json(status())
      } catch (e) {
        return json({ ok: false, message: e instanceof LimitError ? e.message : '保存失败' }, e instanceof LimitError ? 400 : 500)
      }
    },
  }), 'image-limits: route')
}
