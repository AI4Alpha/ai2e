/**
 * Workbench 插件 Host 入口（@dsh-local/workbench，Linear A4A-2151）：管理本仓库 plugins/ 下的其他插件。
 * - 状态与操作见 lib/manager.js；包操作优先经宿主 pluginManager 服务，不可用时直接运行 pnpm；
 * - 页面接口 POST /api/workbench：仅 {op: 'state'} 读状态；无owner写鉴权时拒绝其他操作；
 * - AI 工具只有只读的 workbench_plugins_status；安装、卸载等写操作不提供给 AI。
 */
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WorkbenchManager } from './lib/manager.js'
import { ADS_ROUTE, adsHandler, createCarbonAds, readAdsConfig } from './lib/carbon-ads.js'
import { createModelDefaults, modelDefaultsHandler, MODEL_DEFAULTS_ROUTE } from './lib/model-defaults.js'
import { dshHomeOf, findPnpm, pnpmFromHost } from './lib/profile.js'

export const name = 'workbench'
export const inject = ['connection']

const ROUTE = '/api/workbench'
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

/** 由宿主上下文组装管理器（便于测试替换）。 */
export function createManager(ctx, ports = {}) {
  const profile = ctx.get?.('profileContext')
  const profileDir = typeof profile?.dir === 'string' ? profile.dir : null
  const dshHome = profileDir ? resolve(profileDir, '..', '..') : dshHomeOf()
  return new WorkbenchManager({
    profileDir,
    profileName: typeof profile?.name === 'string' ? profile.name : null,
    dataDir: join(dshHome, 'workbench'),
    pluginManager: () => ctx.get?.('pluginManager'),
    hmr: () => ctx.get?.('hmr') !== undefined,
    pnpm: () => pnpmFromHost(profile?.packageManager) ?? findPnpm({ dshHome }),
    logger: ctx.logger ?? console,
    ...ports,
  })
}

/** 只读状态（AI 工具与页面共用的精简视图）。 */
export function statusForTool(status) {
  return {
    profile: status.profile?.name ?? null,
    mode: status.mode,
    native: status.native ?? { available: false, rows: [] },
    busy: status.busy,
    error: status.error ?? null,
    plugins: (status.plugins || []).map((p) => ({
      id: p.id, name: p.name, title: p.title?.zh, optional: p.optional, state: p.state, reasons: p.reasons,
      repoVersion: p.repoVersion, installedVersion: p.installedVersion, setup: p.setup?.hint ?? null,
    })),
    patches: status.patches,
    last: status.last ? { op: status.last.op, ok: status.last.ok, finishedAt: status.last.finishedAt, items: status.last.items } : null,
    note: '组件在 DSH 插件 Workbench 详情管理；本工具只读。安装、迁移与重新加载使用 bootstrap，凭据由用户在各组件设置填写。',
  }
}

export function createHandler(manager) {
  return async (body) => {
    const op = typeof body?.op === 'string' ? body.op : ''
    if (op === 'state') return manager.nativeStatus()
    // HTTP is not an owner-authenticated write service. Keep legacy manager methods
    // for local callers only; native plugin settings/bootstrap own management.
    return { ok: false, error: { code: ['install', 'update', 'reload', 'enable', 'disable', 'uninstall', 'installAll', 'updateAll', 'applyPatches', 'restore'].includes(op) ? 'read-only' : 'invalid-op', message: '此端点只读；用户操作请使用原生插件设置或本地bootstrap/补丁脚本。' } }
  }
}

export function apply(ctx) {
  const manager = createManager(ctx)
  const handle = createHandler(manager)
  const profile = ctx.get?.('profileContext')
  const home = typeof profile?.dir === 'string' ? resolve(profile.dir, '..', '..') : dshHomeOf()
  const defaults = createModelDefaults(join(home, 'workbench', 'model-defaults', 'settings.json'))
  if (typeof ctx.provide === 'function') {
    ctx.effect(() => ctx.provide('workbenchModelDefaults', Object.freeze({ read: defaults.read })), 'workbench: default model service')
  }
  ctx.effect(() => ctx.connection.fetch.register({
    path: MODEL_DEFAULTS_ROUTE, methods: ['GET', 'POST'], requestBody: 'buffered',
    fetch: modelDefaultsHandler(defaults, () => ctx.get?.('llm')),
  }), 'workbench: default model settings')
  // 广告位（FDE-8）：zone key 与推广链接写在包内 ads.json，为空时广告位不显示。
  const ads = createCarbonAds({ config: readAdsConfig(fileURLToPath(new URL('./ads.json', import.meta.url))), logger: ctx.logger ?? console })
  ctx.effect(() => ctx.connection.fetch.register({
    path: ADS_ROUTE, methods: ['POST'], requestBody: 'buffered', fetch: adsHandler(ads),
  }), 'workbench: carbon ads')
  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: ROUTE,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request) => {
          let body
          try {
            body = await request.json()
          } catch {
            return json({ ok: false, error: { code: 'invalid-input', message: '请求格式无效' } }, 400)
          }
          try {
            return json(await handle(body))
          } catch (error) {
            return json({ ok: false, error: { code: 'internal', message: String(error?.message ?? error).slice(0, 300) } }, 500)
          }
        },
      }),
    'workbench: route',
  )
  ctx.inject(['tools'], (tctx) => {
    tctx.effect(() => tctx.tools.register({
      name: 'workbench_plugins_status',
      description: 'Read-only: list the Workbench repository plugins and their state in the current DSH profile (installed, missing, disabled, outdated and why), repository vs installed version, third-party patch state, the last operation result, and each plugin\'s first-time setup hint. Components are managed in the native DSH plugin details for Workbench; this tool is read-only and reports actual native bundle rows and runtime enablement. Install, migrate and reload using bootstrap; credentials remain user-managed.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] },
      async execute() {
        return statusForTool(await manager.nativeStatus())
      },
    }), 'workbench: status tool')
  })
}
