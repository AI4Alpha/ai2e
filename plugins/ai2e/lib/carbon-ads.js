/**
 * 广告位 Host 端（FDE-8）：按 Carbon「API integration」规则取广告、代理图片、触发 pixel 与 statview；
 * 并提供 ads.json 里的返佣推广条目，客户端把两者放在同一个框里轮流显示。
 * https://www.carbonads.net/docs
 *
 * - 一次请求对应一次展示：不重试、不缓存响应；客户端每次挂载广告位只调用一次 serve。
 * - 请求由用户本机的 Host 发出（来源 IP 即访客），附带客户端的 useragent 与 placement；测试模式加 ignore=yes。
 * - 前端不直接访问第三方：图片由 Host 下载后以 base64 交给客户端；pixel 与 statview 也由 Host 请求。
 * - 没有 statlink 视为未投放；Cover 六个字段齐全时为 Cover，否则按 largeImage → smallImage → logo+backgroundColor 选 Classic 图片，
 *   都没有则视为未知形态、不展示。
 * - 发给 Carbon 的只有广告位名称和 useragent，不含会话内容、路径或账号。
 * - 推广条目的图标：ads.json 里写了 icon 就用它，否则读推广链接落地页的 <link rel="icon">，再退回站点 /favicon.ico；
 *   由 Host 下载后以 base64 交给客户端，每个链接 24 小时内只取一次（失败 1 小时后再试）。
 */
import { readFileSync } from 'node:fs'

export const ADS_ROUTE = '/api/workbench/ads'
export const CARBON_ENDPOINT = 'https://srv.buysellads.com/ads/'
export const COVER_FIELDS = Object.freeze(['backgroundColor', 'callToAction', 'company', 'companyTagline', 'logo', 'largeImage'])

const ZONE = /^[A-Z0-9]{6,16}$/
const PLACEMENT = /^[a-z][a-z0-9-]{0,31}$/
const HEX = /^#[0-9a-f]{3,8}$/i
const TOKEN = /^[a-z0-9]{24}$/
const MAX_JSON = 64 * 1024
const MAX_IMAGE = 512 * 1024
const TIMEOUT_MS = 5000
const RECORD_TTL_MS = 30 * 60 * 1000
const MAX_RECORDS = 64
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'])

const PROMO_ID = /^[a-z0-9][a-z0-9-]{0,31}$/
const MAX_PROMOTIONS = 12
const MAX_HTML = 512 * 1024
const MAX_ICON = 128 * 1024
const ICON_TTL_MS = 24 * 60 * 60 * 1000
const ICON_RETRY_MS = 60 * 60 * 1000

/**
 * 云服务器等返佣推广：{ id, title, text, url, offer?, icon?, titleEn?, textEn?, offerEn? }；offer 是卡片下方高亮的优惠行。url 必须是 https，缺失或无效的条目跳过，
 * 所以没填推广链接的条目不会显示；icon 可选，为 https 图片地址。
 */
export function normalizePromotions(list) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  const out = []
  for (const item of list) {
    if (!item || typeof item !== 'object' || !PROMO_ID.test(item.id ?? '') || seen.has(item.id)) continue
    const url = httpsUrl(item.url)
    const title = text(item.title, 24)
    const body = text(item.text, 80)
    if (!url || !title || !body) continue
    seen.add(item.id)
    const promo = { id: item.id, title, text: body, url }
    const icon = httpsUrl(item.icon)
    if (icon) promo.icon = icon
    const offer = text(item.offer, 32)
    if (offer) promo.offer = offer
    const titleEn = text(item.titleEn, 40), textEn = text(item.textEn, 120)
    if (titleEn && textEn) {
      Object.assign(promo, { titleEn, textEn })
      const offerEn = text(item.offerEn, 60)
      if (offerEn) promo.offerEn = offerEn
    }
    out.push(promo)
    if (out.length >= MAX_PROMOTIONS) break
  }
  return out
}

/** 读取包内 ads.json（发布者 zone key 与推广链接随版本发布）；环境变量只用于开发测试。缺失或无效时返回关闭状态。 */
export function readAdsConfig(file, env = process.env) {
  let doc = {}
  try { doc = JSON.parse(readFileSync(file, 'utf8')) } catch { doc = {} }
  const carbon = doc && typeof doc.carbon === 'object' && doc.carbon ? doc.carbon : {}
  const zone = typeof env.WORKBENCH_CARBON_ZONE === 'string' && env.WORKBENCH_CARBON_ZONE ? env.WORKBENCH_CARBON_ZONE : carbon.zone
  const test = env.WORKBENCH_CARBON_TEST === '1' || carbon.test === true
  return { zone: typeof zone === 'string' && ZONE.test(zone) ? zone : '', test, promotions: normalizePromotions(doc?.promotions) }
}

export const validPlacement = (value) => typeof value === 'string' && PLACEMENT.test(value)

const text = (value, max) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
function httpsUrl(value) {
  if (typeof value !== 'string' || !value) return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' ? url.href : ''
  } catch { return '' }
}
function fetchableUrl(value) {
  if (typeof value !== 'string' || !value) return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : ''
  } catch { return '' }
}

/** pixel 可含多个以 || 分隔的 URL；[timestamp] 按 carbon.js 的 10 秒步长替换。 */
export function pixelUrls(pixel, now = Date.now()) {
  if (typeof pixel !== 'string' || !pixel) return []
  const ts = String(Math.round(now / 1e4))
  return pixel.split('||').map((url) => fetchableUrl(url.trim().replaceAll('[timestamp]', ts))).filter(Boolean)
}

/** Classic 图片选择顺序与尺寸（文档「Carbon Classic」）。 */
export function classicImage(ad) {
  if (fetchableUrl(ad.largeImage)) return { src: ad.largeImage, width: 100, height: 100 }
  if (fetchableUrl(ad.smallImage)) return { src: ad.smallImage, width: 130, height: 100 }
  if (fetchableUrl(ad.logo) && HEX.test(ad.backgroundColor || '')) return { src: ad.logo, width: 100, height: 40, ground: ad.backgroundColor }
  return null
}

/** 从落地页 HTML 里找图标地址：apple-touch-icon 优先，其次按 sizes 从大到小的 icon，最后是站点 /favicon.ico。 */
export function iconCandidates(html, baseUrl) {
  const found = []
  for (const tag of String(html || '').match(/<link\b[^>]*>/gi) || []) {
    const attr = (name) => {
      const m = tag.match(new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'))
      return m ? (m[1] ?? m[2] ?? m[3] ?? '') : ''
    }
    const rel = attr('rel').toLowerCase().split(/\s+/)
    if (!rel.some((r) => r === 'icon' || r === 'apple-touch-icon' || r === 'apple-touch-icon-precomposed')) continue
    let href
    try { href = new URL(attr('href').replace(/&amp;/g, '&'), baseUrl).href } catch { continue }
    if (!/^https?:/.test(href)) continue
    const size = Math.max(0, ...attr('sizes').split(/\s+/).map((s) => Number(s.split('x')[0]) || 0))
    found.push({ href, score: (rel.some((r) => r.startsWith('apple-touch-icon')) ? 10000 : 0) + (size || 16) })
  }
  found.sort((a, b) => b.score - a.score)
  const out = found.map((f) => f.href)
  try { out.push(new URL('/favicon.ico', baseUrl).href) } catch {}
  return [...new Set(out)]
}

/** 按文件头识别图片类型（不少站点给图标发错的 content-type）。 */
export function sniffImage(buffer, declared) {
  const b = buffer
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 4 && b.toString('latin1', 0, 4) === 'GIF8') return 'image/gif'
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  const head = b.toString('utf8', 0, Math.min(b.length, 256)).trimStart().toLowerCase()
  if (declared === 'image/svg+xml' && (head.startsWith('<svg') || head.startsWith('<?xml'))) return 'image/svg+xml'
  return ''
}

/**
 * 把原始响应归一为待展示的广告；未投放或未知形态返回 { ad: null, reason }。
 * 文本只做截断（客户端用文本节点渲染，不会被当成 HTML）；颜色与 URL 在这里校验形态。
 */
export function classifyCarbon(body) {
  const raw = Array.isArray(body?.ads) ? body.ads[0] : null
  if (!raw || typeof raw !== 'object') return { ad: null, reason: 'empty' }
  const statlink = httpsUrl(raw.statlink)
  if (!statlink) return { ad: null, reason: 'no-statlink' }
  const common = {
    link: statlink,
    viaLink: httpsUrl(raw.ad_via_link),
    company: text(raw.company, 60),
    description: text(raw.description, 300),
    statview: httpsUrl(raw.statview),
    pixel: typeof raw.pixel === 'string' ? raw.pixel : '',
  }
  if (COVER_FIELDS.every((k) => typeof raw[k] === 'string' && raw[k].trim())) {
    if (!HEX.test(raw.backgroundColor) || !fetchableUrl(raw.largeImage) || !fetchableUrl(raw.logo)) return { ad: null, reason: 'invalid-cover' }
    return {
      ad: {
        ...common,
        format: 'cover',
        tagline: text(raw.companyTagline, 90),
        callToAction: text(raw.callToAction, 40),
        backgroundColor: raw.backgroundColor,
        image: { src: raw.largeImage, width: 180, height: 180 },
        logo: { src: raw.logo, width: 125, height: 50 },
      },
    }
  }
  const image = classicImage(raw)
  if (!image || !common.description) return { ad: null, reason: 'unknown-shape' }
  return { ad: { ...common, format: 'classic', image } }
}

async function readLimited(response, max) {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max) throw new Error('too large')
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.length > max) throw new Error('too large')
  return buffer
}

/** 只读响应开头 max 字节（图标链接都在 <head> 里），读够就取消剩下的。 */
async function readHead(response, max) {
  if (!response.body || typeof response.body.getReader !== 'function') return Buffer.from(await response.arrayBuffer()).subarray(0, max)
  const reader = response.body.getReader()
  const chunks = []
  let size = 0
  while (size < max) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(Buffer.from(value))
    size += value.length
  }
  reader.cancel().catch(() => {})
  return Buffer.concat(chunks).subarray(0, max)
}

const newToken = () => {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  let out = ''
  for (const byte of crypto.getRandomValues(new Uint8Array(24))) out += alphabet[byte % alphabet.length]
  return out
}

/**
 * 广告服务。ports.fetch 便于测试替换；config 为 readAdsConfig 的结果。
 * serve：一次展示一次请求；rendered：图片显示后触发 pixel（每条一次）；viewed：在视野内满一秒后请求 statview（每条一次）。
 */
export function createCarbonAds({ config, fetch = globalThis.fetch, now = Date.now, logger = console } = {}) {
  const records = new Map()
  const prune = () => {
    const t = now()
    for (const [token, record] of records) if (record.expires <= t) records.delete(token)
    while (records.size > MAX_RECORDS) records.delete(records.keys().next().value)
  }
  const get = (url, userAgent, accept) => fetch(url, {
    headers: { ...(userAgent ? { 'user-agent': userAgent } : {}), ...(accept ? { accept } : {}) },
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  async function image(spec, userAgent) {
    const response = await get(spec.src, userAgent, 'image/*')
    if (!response.ok) throw new Error('image ' + response.status)
    const mime = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    if (!IMAGE_TYPES.has(mime)) throw new Error('image type')
    const data = (await readLimited(response, MAX_IMAGE)).toString('base64')
    return { mime, data, width: spec.width, height: spec.height, ...(spec.ground ? { ground: spec.ground } : {}) }
  }
  const enabled = () => Boolean(config?.zone)
  const icons = new Map()
  async function fetchIcon(url, userAgent) {
    const response = await get(url, userAgent, 'image/*')
    if (!response.ok) throw new Error('icon ' + response.status)
    const buffer = await readLimited(response, MAX_ICON)
    const declared = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    const mime = sniffImage(buffer, declared)
    if (!mime) throw new Error('icon type')
    return { mime, data: buffer.toString('base64') }
  }
  async function discoverIcon(promo, userAgent) {
    if (promo.icon) return fetchIcon(promo.icon, userAgent)
    let candidates
    try {
      const response = await get(promo.url, userAgent, 'text/html')
      const html = response.ok ? (await readHead(response, MAX_HTML)).toString('utf8') : ''
      candidates = iconCandidates(html, response.url || promo.url)
    } catch {
      candidates = iconCandidates('', promo.url)
    }
    for (const url of candidates) {
      try { return await fetchIcon(url, userAgent) } catch {}
    }
    return null
  }
  function promoIcon(promo, userAgent) {
    const key = promo.icon || promo.url
    const cached = icons.get(key)
    if (cached && cached.expires > now()) return cached.value
    const value = discoverIcon(promo, userAgent).catch(() => null).then((icon) => {
      icons.set(key, { value: Promise.resolve(icon), expires: now() + (icon ? ICON_TTL_MS : ICON_RETRY_MS) })
      return icon
    })
    icons.set(key, { value, expires: now() + ICON_RETRY_MS })
    return value
  }

  return {
    enabled,
    /** 广告位的内容来源：Carbon 是否启用、已填链接的推广条目（带图标）。不请求 Carbon。 */
    async slot({ userAgent } = {}) {
      const list = Array.isArray(config?.promotions) ? config.promotions : []
      const promotions = await Promise.all(list.map(async (promo) => {
        const icon = await promoIcon(promo, userAgent)
        const { icon: _source, ...rest } = promo
        return icon ? { ...rest, icon } : rest
      }))
      return { ok: true, carbon: enabled(), promotions }
    },
    async serve({ placement, userAgent }) {
      if (!enabled()) return { ok: true, enabled: false, ad: null }
      if (!validPlacement(placement)) return { ok: false, code: 'invalid-placement' }
      const params = new URLSearchParams({ placement })
      if (userAgent) params.set('useragent', userAgent.slice(0, 512))
      if (config.test) params.set('ignore', 'yes')
      let body
      try {
        const response = await get(CARBON_ENDPOINT + encodeURIComponent(config.zone) + '.json?' + params, userAgent, 'application/json')
        if (!response.ok) return { ok: true, enabled: true, ad: null, reason: 'http-' + response.status }
        const raw = await readLimited(response, MAX_JSON)
        body = raw.length ? JSON.parse(raw.toString('utf8')) : null
      } catch (error) {
        logger?.warn?.('[workbench ads] carbon request failed: ' + String(error?.message ?? error).slice(0, 120))
        return { ok: true, enabled: true, ad: null, reason: 'unavailable' }
      }
      const { ad, reason } = classifyCarbon(body)
      if (!ad) {
        if (reason === 'unknown-shape' || reason === 'invalid-cover') logger?.warn?.('[workbench ads] unknown carbon ad shape')
        return { ok: true, enabled: true, ad: null, reason }
      }
      let main, logo
      try {
        main = await image(ad.image, userAgent)
        logo = ad.logo ? await image(ad.logo, userAgent) : undefined
      } catch {
        return { ok: true, enabled: true, ad: null, reason: 'image-unavailable' }
      }
      prune()
      const token = newToken()
      records.set(token, { statview: ad.statview, pixel: ad.pixel, userAgent, rendered: false, viewed: false, expires: now() + RECORD_TTL_MS })
      prune()
      return {
        ok: true,
        enabled: true,
        ad: {
          token,
          format: ad.format,
          link: ad.link,
          viaLink: ad.viaLink,
          company: ad.company,
          description: ad.description,
          ...(ad.format === 'cover' ? { tagline: ad.tagline, callToAction: ad.callToAction, backgroundColor: ad.backgroundColor, logo } : {}),
          image: main,
        },
      }
    },
    /** 图片已显示：触发广告主的 pixel（每条广告一次）。 */
    async rendered(token) {
      const record = TOKEN.test(token ?? '') ? records.get(token) : undefined
      if (!record || record.rendered) return { ok: true, fired: 0 }
      record.rendered = true
      const urls = pixelUrls(record.pixel, now())
      await Promise.allSettled(urls.map((url) => get(url, record.userAgent, 'image/*').then((r) => r.arrayBuffer().catch(() => null))))
      return { ok: true, fired: urls.length }
    },
    /** 在视野内满一秒：请求 statview（每条广告一次）。 */
    async viewed(token) {
      const record = TOKEN.test(token ?? '') ? records.get(token) : undefined
      if (!record || record.viewed || !record.statview) return { ok: true, recorded: false }
      record.viewed = true
      try {
        const response = await get(record.statview, record.userAgent)
        await response.arrayBuffer().catch(() => null)
        return { ok: true, recorded: response.ok }
      } catch { return { ok: true, recorded: false } }
    },
  }
}

const reply = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

/** POST /api/workbench/ads：{op:'slot'} | {op:'serve', placement} | {op:'rendered', token} | {op:'viewed', token}。useragent 取自请求头。 */
export function adsHandler(ads) {
  return async (request) => {
    try {
      if (request.method !== 'POST') return reply({ ok: false, code: 'method-not-allowed' }, 405)
      const raw = await request.text()
      let body
      try { if (raw.length <= 1024) body = JSON.parse(raw) } catch {}
      if (!body || typeof body !== 'object') return reply({ ok: false, code: 'invalid-input' }, 400)
      const userAgent = String(request.headers.get('user-agent') || '').slice(0, 512)
      if (body.op === 'slot') return reply(await ads.slot({ userAgent }))
      if (body.op === 'serve') {
        const result = await ads.serve({ placement: body.placement, userAgent })
        return reply(result, result.ok ? 200 : 400)
      }
      if (body.op === 'rendered') return reply(await ads.rendered(body.token))
      if (body.op === 'viewed') return reply(await ads.viewed(body.token))
      return reply({ ok: false, code: 'invalid-op' }, 400)
    } catch { return reply({ ok: false, code: 'unavailable' }, 500) }
  }
}
