// 环境迁移（@ai4a/environment-transfer，Linear A4A-2226）：把本机 DSH 的插件机状态（profile 与本地插件）、
// 插件数据、工作区与对话导出为 tar.gz 迁移包，并在另一台机器导入；导入前写回滚包，导入后需要重启 DSH。
// 路由都在 /api/environment-transfer/ 下，精确路由只对本人（owner）开放。
import fs from 'node:fs'
import { hostname } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { localRoots } from './lib/paths.js'
import { findPnpm } from './lib/pnpm.js'
import { ROUTE, TransferService } from './lib/service.js'
import { withWorkspacePaths } from './lib/workspace-dirs.js'

export const name = 'environment-transfer'
export const inject = ['connection']

const MAX_JSON = 4 << 20
const MAX_UPLOAD = 256 * 2 ** 30

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
const errorBody = (e) => ({ ok: false, error: { code: e?.code || 'internal', message: String(e?.message || e).slice(0, 500) } })

/** NDJSON 流：progress 行若干，最后一行 {type:'outcome', ok, value|error}。 */
export function ndjson(run) {
  let open = true
  const enc = new TextEncoder()
  return new Response(new ReadableStream({
    start(controller) {
      const send = (line) => { if (open) { try { controller.enqueue(enc.encode(JSON.stringify(line) + '\n')) } catch {} } }
      let lastSent = 0
      const progress = (p) => {
        const now = Date.now()
        if (now - lastSent < 150 && p.phase !== 'finish') return
        lastSent = now
        send({ type: 'progress', ...p })
      }
      Promise.resolve().then(() => run(progress)).then(
        (value) => send({ type: 'outcome', ok: true, value }),
        (e) => send({ type: 'outcome', ...errorBody(e) }),
      ).finally(() => { if (open) { open = false; try { controller.close() } catch {} } })
    },
    cancel() { open = false },
  }), { status: 200, headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-content-type-options': 'nosniff' } })
}

async function readJson(request) {
  const text = await request.text()
  if (text.length > MAX_JSON) throw Object.assign(new Error('请求过大'), { code: 'too-large' })
  try { return text ? JSON.parse(text) : {} } catch { throw Object.assign(new Error('需要 JSON'), { code: 'invalid-input' }) }
}

/** 把请求体写入文件，超过上限即停止。 */
async function saveBody(request, file, limit, signal, progress) {
  const declared = Number(request.headers.get('content-length') ?? NaN)
  if (declared > limit) throw Object.assign(new Error('文件超过上传上限'), { code: 'too-large' })
  const fh = await fs.promises.open(file, 'wx', 0o600)
  let total = 0
  try {
    if (!request.body) throw Object.assign(new Error('没有上传内容'), { code: 'invalid-input' })
    const reader = request.body.getReader()
    for (let c = await reader.read(); !c.done; c = await reader.read()) {
      signal?.throwIfAborted()
      total += c.value.byteLength
      if (total > limit) { await reader.cancel(); throw Object.assign(new Error('文件超过上传上限'), { code: 'too-large' }) }
      await fh.write(c.value)
      progress?.({ phase: 'upload', done: total, total: Number.isFinite(declared) ? declared : null })
    }
  } catch (e) {
    await fh.close().catch(() => {})
    await fs.promises.rm(file, { force: true })
    throw e
  }
  await fh.close()
  return total
}

/**
 * 运行中的 DSH 版本：Host 进程不一定有 DSH_INSTALL_DIR，所以再从启动参数里找
 * 名为 @deepseek-ai/dsh 的包目录（桌面版传入 app.asar/dsh，网页版是 dsh/lib/bin.js）。
 */
export function dshVersion(env = process.env, argv = process.argv) {
  const dirs = []
  if (env.DSH_INSTALL_DIR) dirs.push(env.DSH_INSTALL_DIR)
  for (const a of argv) {
    if (typeof a !== 'string' || !path.isAbsolute(a)) continue
    dirs.push(a, path.dirname(a), path.dirname(path.dirname(a)), path.join(a, 'node_modules', '@deepseek-ai', 'dsh'))
  }
  for (const dir of dirs) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
      if (pkg.name === '@deepseek-ai/dsh' && typeof pkg.version === 'string') return pkg.version
    } catch {}
  }
  return null
}

function toolVersion() {
  try { return JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version } catch { return null }
}

/** 由宿主上下文组装运行环境（测试可替换）。 */
export function createEnv(ctx, overrides = {}) {
  const profile = ctx.get?.('profileContext')
  const roots = localRoots({ profileDir: typeof profile?.dir === 'string' ? profile.dir : null })
  return {
    roots,
    profileName: typeof profile?.name === 'string' ? profile.name : null,
    hostname: hostname(),
    dshVersion: dshVersion(),
    toolVersion: toolVersion(),
    persistence: () => ctx.get?.('sessionPersistence') || null,
    workspaceRegistry: () => withWorkspacePaths(ctx.get?.('workspaceRegistry')) || null,
    projectionCache: () => ctx.get?.('sessionProjectionCache') || null,
    pnpm: () => findPnpm({ published: profile?.packageManager, dshHome: roots.dshHome }),
    logger: ctx.logger ? ctx.logger('environment-transfer') : console,
    ...overrides,
  }
}

/** 路由表：path → {methods, requestBody, fetch}。 */
export function createRoutes(service) {
  const r = {}
  const route = (sub, methods, fetch, requestBody = 'buffered') => { r[ROUTE + sub] = { methods, requestBody, fetch } }
  const guard = (fn) => async (request) => {
    try { return await fn(request) } catch (e) { return json(errorBody(e), e?.code === 'busy' ? 409 : e?.code === 'invalid-input' || e?.code === 'too-large' ? 400 : 500) }
  }
  route('/state', ['GET'], guard(async () => json(await service.state())))
  route('/inventory', ['GET'], guard(async () => json(await service.inventory())))
  route('/export', ['POST'], guard(async (req) => {
    const body = await readJson(req)
    if (body.privacyAcknowledged !== true) return json({ ok: false, error: { code: 'privacy', message: '需要确认迁移包可能包含私人内容' } }, 400)
    return ndjson((progress) => service.runExport(body.selection, progress))
  }))
  route('/download', ['GET', 'HEAD'], guard(async (req) => {
    const name = new URL(req.url).searchParams.get('name')
    const file = service.exportFile(name)
    if (!file) return new Response('not found', { status: 404 })
    const st = await fs.promises.stat(file)
    const headers = {
      'content-type': 'application/gzip', 'content-length': String(st.size), 'cache-control': 'no-store',
      'content-disposition': 'attachment; filename="' + name + '"', 'x-content-type-options': 'nosniff',
    }
    if (req.method === 'HEAD') return new Response(null, { status: 200, headers })
    return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers })
  }))
  route('/upload', ['POST'], async (req) => {
    const type = req.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
    if (type !== 'application/octet-stream' && type !== 'application/gzip') {
      await req.body?.cancel().catch(() => {})
      return json({ ok: false, error: { code: 'invalid-input', message: '需要上传迁移包文件' } }, 415)
    }
    let claim
    try { claim = service.claim('upload') } catch (e) { await req.body?.cancel().catch(() => {}); return json(errorBody(e), 409) }
    return ndjson(async (progress) => {
      try {
        const file = await service.incomingFile()
        await saveBody(req, file, MAX_UPLOAD, claim.signal, progress)
        return await service.stage(file, { progress, remove: true, claim })
      } finally {
        claim.release()
      }
    })
  }, 'streaming')
  route('/stage', ['POST'], guard(async (req) => {
    const body = await readJson(req)
    const file = typeof body.path === 'string' ? body.path.trim() : ''
    if (!file || !path.isAbsolute(file) || !/\.(tar\.gz|tgz)$/i.test(file)) return json({ ok: false, error: { code: 'invalid-input', message: '请填写迁移包文件的绝对路径（.tar.gz）' } }, 400)
    return ndjson((progress) => service.stage(path.resolve(file), { progress }))
  }))
  route('/preview', ['POST'], guard(async (req) => {
    const body = await readJson(req)
    return json({ ok: true, ...(await service.preview(String(body.stageId || ''), body.options)) })
  }))
  route('/apply', ['POST'], guard(async (req) => {
    const body = await readJson(req)
    if (body.confirm !== true) return json({ ok: false, error: { code: 'confirm', message: '需要确认导入' } }, 400)
    return ndjson((progress) => service.apply(String(body.stageId || ''), body.options, progress))
  }))
  route('/discard', ['POST'], guard(async (req) => {
    const body = await readJson(req)
    return json(await service.discard(String(body.stageId || '')))
  }))
  return r
}

export function apply(ctx) {
  const env = createEnv(ctx)
  const service = new TransferService(env)
  ctx.effect(() => () => service.dispose(), 'environment-transfer: service')
  service.sweep().catch(() => {})
  for (const [p, def] of Object.entries(createRoutes(service))) {
    ctx.effect(() => ctx.connection.fetch.register({ path: p, methods: def.methods, requestBody: def.requestBody, fetch: def.fetch }), 'environment-transfer: ' + p)
  }
}
