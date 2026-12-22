import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { adsHandler, classifyCarbon, createCarbonAds, iconCandidates, normalizePromotions, pixelUrls, readAdsConfig, sniffImage } from '../lib/carbon-ads.js'

// 取自 Carbon 演示 zone（CVAIKKQM Classic、CWYIC2QJ Cover，ignore=yes）的真实响应，删去无关字段。
const CLASSIC = { ads: [{ ad_via_link: 'https://discover.buysellads.com/carbon?utm_source=carbon-classic-demo', description: 'No vendor lock-in. Grow how you want with freedom of architecture selection and configuration', pixel: 'http://carbonads.net/pixel.gif', smallImage: 'https://srv.buysellads.com/static/30242/02f4', statimp: 'https://srv.buysellads.com/ads/imp/x/A', statlink: 'https://srv.buysellads.com/ads/click/x/A/ignore/yes', statview: 'https://srv.buysellads.com/ads/viewable/x/A', zonekey: 'CVAIKKQM' }, {}] }
const COVER = { ads: [{ ad_via_link: 'https://discover.buysellads.com/carbon?utm_source=carbon-cover-demo', backgroundColor: '#9295A0', callToAction: 'Start Free', company: 'Google Cloud', companyTagline: 'Agent Platform on Google Cloud', description: 'Build, govern, and optimize agents with Gemini Enterprise Agent Platform. Try it for free.', largeImage: 'https://srv.buysellads.com/static/30242/982a', logo: 'https://srv.buysellads.com/static/30242/a719', pixel: 'https://ad.doubleclick.net/ddm/trackimp/N1;ord=[timestamp];x=1?||https://example.test/p.gif?t=[timestamp]', statlink: 'https://srv.buysellads.com/ads/click/x/B/ignore/yes', statview: 'https://srv.buysellads.com/ads/viewable/x/B', zonekey: 'CWYIC2QJ' }, {}] }

const PNG = Buffer.from('89504e470d0a1a0a', 'hex')
function fakeFetch(routes) {
  const calls = []
  const fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers ?? {} })
    const hit = routes.find(([match]) => String(url).startsWith(match))
    if (!hit) return new Response('', { status: 404 })
    const [, body, type = 'application/json'] = hit
    if (body instanceof Error) throw body
    return new Response(typeof body === 'string' || body instanceof Buffer ? body : JSON.stringify(body), { status: 200, headers: { 'content-type': type } })
  }
  return { fetch, calls }
}
const images = [['https://srv.buysellads.com/static/', PNG, 'image/png']]

test('classifyCarbon picks Classic, Cover, empty and unknown shapes as the docs require', () => {
  const classic = classifyCarbon(CLASSIC).ad
  assert.equal(classic.format, 'classic')
  assert.deepEqual(classic.image, { src: CLASSIC.ads[0].smallImage, width: 130, height: 100 })
  assert.equal(classic.link, CLASSIC.ads[0].statlink)
  const cover = classifyCarbon(COVER).ad
  assert.equal(cover.format, 'cover')
  assert.deepEqual(cover.image, { src: COVER.ads[0].largeImage, width: 180, height: 180 })
  assert.deepEqual(cover.logo, { src: COVER.ads[0].logo, width: 125, height: 50 })
  assert.equal(classifyCarbon(null).reason, 'empty')
  assert.equal(classifyCarbon({ ads: [] }).reason, 'empty')
  assert.equal(classifyCarbon({ ads: [{ description: 'x', smallImage: 'https://a/b' }] }).reason, 'no-statlink')
  assert.equal(classifyCarbon({ ads: [{ statlink: 'https://a/c', description: 'x' }] }).reason, 'unknown-shape')
  assert.equal(classifyCarbon({ ads: [{ ...COVER.ads[0], backgroundColor: 'red;background:url(x)' }] }).reason, 'invalid-cover')
  const large = classifyCarbon({ ads: [{ ...CLASSIC.ads[0], largeImage: 'https://srv.buysellads.com/static/l' }] }).ad
  assert.deepEqual(large.image, { src: 'https://srv.buysellads.com/static/l', width: 100, height: 100 }, 'largeImage first')
  const logo = classifyCarbon({ ads: [{ statlink: 'https://a/c', description: 'x', logo: 'https://a/l', backgroundColor: '#fff' }] }).ad
  assert.equal(logo.image.ground, '#fff')
})

test('pixelUrls splits on || and uses 10-second timestamps', () => {
  assert.deepEqual(pixelUrls('https://a/p?t=[timestamp]||http://b/q', 1_234_567_890), ['https://a/p?t=123457', 'http://b/q'])
  assert.deepEqual(pixelUrls(''), [])
  assert.deepEqual(pixelUrls('javascript:alert(1)'), [])
})

test('readAdsConfig is off without a valid zone and accepts a development override', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-ads-'))
  const file = join(dir, 'ads.json')
  writeFileSync(file, JSON.stringify({ carbon: { zone: '', test: false } }))
  assert.deepEqual(readAdsConfig(file, {}), { zone: '', test: false, promotions: [] })
  writeFileSync(file, JSON.stringify({ carbon: { zone: 'bad zone' } }))
  assert.equal(readAdsConfig(file, {}).zone, '')
  assert.deepEqual(readAdsConfig(file, { WORKBENCH_CARBON_ZONE: 'CVAIKKQM', WORKBENCH_CARBON_TEST: '1' }), { zone: 'CVAIKKQM', test: true, promotions: [] })
  assert.deepEqual(readAdsConfig(join(dir, 'missing.json'), {}), { zone: '', test: false, promotions: [] })
})

test('the shipped ads.json parses: a valid or empty zone, and only complete https promotions', () => {
  const config = readAdsConfig(new URL('../ads.json', import.meta.url).pathname, {})
  assert.match(config.zone, /^(|[A-Z0-9]{6,16})$/)
  for (const p of config.promotions) assert.ok(p.url.startsWith('https://') && p.title && p.text, p.id)
})

test('normalizePromotions keeps only complete https entries, deduplicated and capped', () => {
  const good = { id: 'aliyun-ecs', title: '阿里云服务器', text: 'ECS 新用户特惠', url: 'https://www.aliyun.com/minisite/goods?userCode=abc', titleEn: 'Alibaba Cloud', textEn: 'Offers' }
  assert.deepEqual(normalizePromotions([good]), [good])
  assert.deepEqual(normalizePromotions([{ ...good, url: '' }, { ...good, url: 'http://x' }, { ...good, url: 'javascript:alert(1)' }, { ...good, id: 'Bad Id' }, { ...good, title: '' }]), [])
  assert.equal(normalizePromotions([good, good]).length, 1)
  assert.deepEqual(Object.keys(normalizePromotions([{ ...good, textEn: '' }])[0]), ['id', 'title', 'text', 'url'], 'English text only as a pair')
  assert.deepEqual(normalizePromotions([{ ...good, offer: '新用户特惠', offerEn: 'New-user offers' }])[0], { ...good, offer: '新用户特惠', offerEn: 'New-user offers' }, 'optional offer line')
  assert.equal('offerEn' in normalizePromotions([{ ...good, textEn: '', offerEn: 'x' }])[0], false, 'English offer only with English text')
  assert.equal(normalizePromotions(Array.from({ length: 20 }, (_, i) => ({ ...good, id: 'p' + i }))).length, 12)
  assert.deepEqual(normalizePromotions('x'), [])
})

test('without a zone key nothing is requested', async () => {
  const { fetch, calls } = fakeFetch([])
  const ads = createCarbonAds({ config: { zone: '', test: false }, fetch })
  assert.deepEqual(await ads.serve({ placement: 'review-list', userAgent: 'UA' }), { ok: true, enabled: false, ad: null })
  assert.deepEqual(await ads.slot(), { ok: true, carbon: false, promotions: [] })
  assert.equal(calls.length, 0)
})

test('iconCandidates prefers apple-touch-icon, then larger icons, then /favicon.ico', () => {
  const html = '<head><link rel="stylesheet" href="/a.css"><link rel="icon" href="//cdn.test/f.ico?t=1&amp;x=2" type="image/x-icon"/>' +
    "<link rel='icon' sizes='64x64' href='/big.png'><link rel=\"apple-touch-icon\" href=\"/touch.png\"><link rel=\"icon\" href=\"javascript:alert(1)\"></head>"
  assert.deepEqual(iconCandidates(html, 'https://www.site.test/page?x=1'), [
    'https://www.site.test/touch.png', 'https://www.site.test/big.png', 'https://cdn.test/f.ico?t=1&x=2', 'https://www.site.test/favicon.ico',
  ])
  assert.deepEqual(iconCandidates('', 'https://a.test/x'), ['https://a.test/favicon.ico'])
})

test('sniffImage trusts file headers, not the declared type', () => {
  assert.equal(sniffImage(Buffer.from('00000100010020', 'hex'), 'text/html'), 'image/x-icon')
  assert.equal(sniffImage(PNG, 'application/octet-stream'), 'image/png')
  assert.equal(sniffImage(Buffer.from('<!doctype html><html>'), 'image/x-icon'), '')
  assert.equal(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml'), 'image/svg+xml')
})

test('slot returns promotions with their icon, discovered once and cached', async () => {
  const ICO = Buffer.from('0000010001002020', 'hex')
  const { fetch, calls } = fakeFetch([
    ['https://www.aliyun.com/minisite', '<link rel="icon" href="https://img.alicdn.com/x.ico">', 'text/html'],
    ['https://img.alicdn.com/x.ico', ICO, 'image/vnd.microsoft.icon'],
    ['https://explicit.test/i.png', PNG, 'image/png'],
  ])
  const promotions = normalizePromotions([
    { id: 'aliyun-ecs', title: '阿里云服务器', text: '特惠', url: 'https://www.aliyun.com/minisite/goods?userCode=a' },
    { id: 'explicit', title: 'X', text: 'Y', url: 'https://explicit.test/p', icon: 'https://explicit.test/i.png' },
    { id: 'none', title: 'Z', text: 'W', url: 'https://none.test/p' },
  ])
  const ads = createCarbonAds({ config: { zone: '', promotions }, fetch })
  const first = await ads.slot({ userAgent: 'UA' })
  assert.deepEqual(first.promotions.map(p => [p.id, p.icon?.mime ?? null]), [['aliyun-ecs', 'image/x-icon'], ['explicit', 'image/png'], ['none', null]])
  assert.equal(first.promotions[0].icon.data, ICO.toString('base64'))
  assert.equal('url' in first.promotions[1] && typeof first.promotions[1].icon, 'object', 'the icon source URL is replaced by the image')
  const count = calls.length
  await ads.slot({ userAgent: 'UA' })
  assert.equal(calls.length, count, 'icons are cached')
})

test('serve sends one request with placement, useragent and ignore=yes, proxies images and returns a token', async () => {
  const { fetch, calls } = fakeFetch([['https://srv.buysellads.com/ads/CWYIC2QJ.json', COVER], ...images])
  const ads = createCarbonAds({ config: { zone: 'CWYIC2QJ', test: true }, fetch })
  const result = await ads.serve({ placement: 'review-list', userAgent: 'Mozilla/5.0 Test' })
  assert.equal(result.ok, true)
  const url = new URL(calls[0].url)
  assert.equal(url.pathname, '/ads/CWYIC2QJ.json')
  assert.equal(url.searchParams.get('placement'), 'review-list')
  assert.equal(url.searchParams.get('useragent'), 'Mozilla/5.0 Test')
  assert.equal(url.searchParams.get('ignore'), 'yes')
  assert.equal(calls.filter((c) => c.url.includes('/ads/CWYIC2QJ.json')).length, 1, 'one request per ad, no retries')
  const ad = result.ad
  assert.match(ad.token, /^[a-z0-9]{24}$/)
  assert.equal(ad.format, 'cover')
  assert.equal(ad.image.mime, 'image/png')
  assert.equal(ad.image.data, PNG.toString('base64'))
  assert.equal(ad.logo.width, 125)
  assert.equal(ad.link, COVER.ads[0].statlink)
  assert.equal('statview' in ad || 'pixel' in ad, false, 'tracking URLs stay on the Host')
})

test('production requests omit ignore; empty, failed and non-image responses show nothing', async () => {
  let env = fakeFetch([['https://srv.buysellads.com/ads/CVAIKKQM.json', CLASSIC], ...images])
  let ads = createCarbonAds({ config: { zone: 'CVAIKKQM', test: false }, fetch: env.fetch })
  assert.equal((await ads.serve({ placement: 'a' })).ad.format, 'classic')
  assert.equal(new URL(env.calls[0].url).searchParams.has('ignore'), false)
  env = fakeFetch([['https://srv.buysellads.com/ads/', '']])
  ads = createCarbonAds({ config: { zone: 'CVAIKKQM' }, fetch: env.fetch })
  assert.equal((await ads.serve({ placement: 'a' })).reason, 'empty', 'Carbon answers an empty body when there is no fill')
  env = fakeFetch([['https://srv.buysellads.com/ads/', new Error('offline')]])
  ads = createCarbonAds({ config: { zone: 'CVAIKKQM' }, fetch: env.fetch, logger: null })
  assert.equal((await ads.serve({ placement: 'a' })).reason, 'unavailable')
  env = fakeFetch([['https://srv.buysellads.com/ads/', CLASSIC], ['https://srv.buysellads.com/static/', '<html>', 'text/html']])
  ads = createCarbonAds({ config: { zone: 'CVAIKKQM' }, fetch: env.fetch })
  assert.equal((await ads.serve({ placement: 'a' })).reason, 'image-unavailable')
  assert.equal((await ads.serve({ placement: 'Bad Name' })).code, 'invalid-placement')
})

test('rendered fires every pixel once; viewed calls statview once; unknown tokens do nothing', async () => {
  const { fetch, calls } = fakeFetch([['https://srv.buysellads.com/ads/CWYIC2QJ.json', COVER], ...images, ['https://ad.doubleclick.net/', 'x', 'image/gif'], ['https://example.test/', 'x', 'image/gif'], ['https://srv.buysellads.com/ads/viewable/', '']])
  const ads = createCarbonAds({ config: { zone: 'CWYIC2QJ' }, fetch, now: () => 1_000_000_000 })
  const { ad } = await ads.serve({ placement: 'review-list', userAgent: 'UA' })
  assert.deepEqual(await ads.rendered(ad.token), { ok: true, fired: 2 })
  assert.deepEqual(await ads.rendered(ad.token), { ok: true, fired: 0 })
  const pixels = calls.filter((c) => c.url.startsWith('https://ad.doubleclick.net/') || c.url.startsWith('https://example.test/'))
  assert.equal(pixels.length, 2)
  assert.ok(pixels.every((c) => c.url.includes('100000') && !c.url.includes('[timestamp]') && c.headers['user-agent'] === 'UA'))
  assert.deepEqual(await ads.viewed(ad.token), { ok: true, recorded: true })
  assert.deepEqual(await ads.viewed(ad.token), { ok: true, recorded: false })
  assert.equal(calls.filter((c) => c.url.startsWith('https://srv.buysellads.com/ads/viewable/')).length, 1)
  assert.deepEqual(await ads.viewed('nope'), { ok: true, recorded: false })
})

test('adsHandler reads the useragent header and validates input', async () => {
  const seen = []
  const handle = adsHandler({ slot: async () => ({ ok: true, carbon: true, promotions: [] }), serve: async (args) => { seen.push(args); return { ok: true, enabled: false, ad: null } }, rendered: async () => ({ ok: true, fired: 0 }), viewed: async () => ({ ok: true, recorded: false }) })
  const post = (body, headers = {}) => handle(new Request('http://x/api/workbench/ads', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body }))
  let res = await post(JSON.stringify({ op: 'serve', placement: 'review-list' }), { 'user-agent': 'UA/1' })
  assert.equal(res.status, 200)
  assert.deepEqual(seen[0], { placement: 'review-list', userAgent: 'UA/1' })
  assert.deepEqual(await (await post(JSON.stringify({ op: 'slot' }))).json(), { ok: true, carbon: true, promotions: [] })
  assert.equal((await post('{bad')).status, 400)
  assert.equal((await post(JSON.stringify({ op: 'other' }))).status, 400)
  res = await handle(new Request('http://x/api/workbench/ads', { method: 'GET' }))
  assert.equal(res.status, 405)
})
