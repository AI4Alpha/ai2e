/**
 * Linear 委托用到的模型设置：由用户在插件设置的「模型」里单独选择路线（提供商、模型、思考等级），或显式跟随 Workbench 默认模型。
 * 两项：issue（处理 Issue 的对话，必选）、weekly（项目周报对话，可选；没选时用 issue 那一项）。
 * issue 没选时不开始新的 issue 对话（已有的继续运行），也不生成周报；选了但模型或等级已不可用时同样不开对话，也不改用别的模型。
 * 存放：<插件数据目录>/_models.json（文件 600、目录 700，原子替换）；每次读取都读文件，多个进程（web、desktop）之间立即一致。
 * 只存提供商、模型与等级，不含任何凭据。memory 参数用于测试（不落盘）。
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { checkRoute, createSlotStore, isGlobalModelChoice, normalizeRoute, readModelCatalog, routeKey } from './model-route.js'

export const MODELS_FORMAT = 'linear-agent-models@1'
export const MODEL_SLOTS = Object.freeze(['issue', 'weekly'])
export const OPTIONAL_SLOTS = Object.freeze(['weekly'])
export const MODELS_FILE = '_models.json'

export class ModelsInvalid extends Error {
  constructor(message) {
    super(message)
    this.name = 'ModelsInvalid'
    this.code = 'invalid-input'
  }
}

/** 文件读写：不存在时 read 返回 null；write 原子替换，文件 600，新建的目录 700。 */
export function fileIo(file) {
  return {
    read() {
      try {
        return readFileSync(file, 'utf8')
      } catch (error) {
        if (error?.code === 'ENOENT') return null
        throw error
      }
    },
    write(text) {
      const dir = dirname(file)
      const created = mkdirSync(dir, { recursive: true, mode: 0o700 })
      if (created) chmodSync(dir, 0o700)
      const tmp = file + '.tmp-' + randomBytes(6).toString('hex')
      writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 })
      chmodSync(tmp, 0o600)
      renameSync(tmp, file)
    },
  }
}

export function createModelStore({ root, memory, getGlobalModel } = {}) {
  const globalRoute = () => {
    try { return normalizeRoute(getGlobalModel?.()) } catch { return null }
  }
  const store = createSlotStore({
    getGlobalModel: globalRoute,
    format: MODELS_FORMAT,
    slots: [...MODEL_SLOTS],
    optional: [...OPTIONAL_SLOTS],
    ...(memory ? { memory } : root ? { io: fileIo(join(root, MODELS_FILE)) } : { memory: {} }),
    invalid: (message) => new ModelsInvalid(message),
  })
  return { ...store, globalRoute }
}

/** 周报只在未设置时才沿用 issue；显式跟随全局但无法解析时不能沿用。 */
export function conversationModel(store, slot) {
  const current = store?.read?.() ?? {}
  const effectiveSlot = slot === 'weekly' && current.weekly == null ? 'issue' : slot
  const choice = current[effectiveSlot] ?? null
  const followGlobal = isGlobalModelChoice(choice)
  return { followGlobal, route: followGlobal ? store.globalRoute?.() ?? null : choice }
}

/** 检查不通过时给用户的说明（指向模型来源对应的设置）。 */
export function routeProblem(check, route, { followGlobal = false } = {}) {
  if (followGlobal) {
    const issue = check?.code === 'no-route' ? 'Workbench 全局默认模型未配置或无效' : 'Workbench 全局默认模型当前不可用'
    return issue + '，请在「插件 → Workbench」配置可用的默认模型，或在 Linear 委托的「模型」设置里改为单独选择'
  }
  const key = routeKey(route) ?? ''
  const where = '请在插件设置的「模型」里重新选择'
  switch (check?.code) {
    case 'no-route':
      return '还没有选择模型，' + where.replace('重新选择', '选择')
    case 'no-catalog':
      return '宿主没有可用的模型目录，无法确认所选模型：' + key
    case 'effort-unsupported':
      return '所选模型 ' + key + ' 没有思考等级 ' + (route?.reasoningEffort ?? '') + '，' + where
    default:
      return '所选模型当前不可用：' + key + '，' + where
  }
}

/** 宿主有 llm 服务且列出了提供商（不读各提供商的模型，页面状态轮询用）。 */
export function catalogAvailable(getLlm) {
  try {
    const llm = getLlm?.()
    return Boolean(llm) && typeof llm.listProviders === 'function' && typeof llm.listModels === 'function' && (llm.listProviders() ?? []).length > 0
  } catch {
    return false
  }
}

/** 页面状态里的摘要：已选的路线、没选的必选项、模型目录是否可用。 */
export function modelsSummary(store, getLlm) {
  const current = store.read()
  return { issue: current.issue ?? null, weekly: current.weekly ?? null, globalRoute: store.globalRoute?.() ?? null, missing: store.missing(), catalog: { ok: catalogAvailable(getLlm) } }
}

/** 设置页用：摘要加完整模型目录（提供商、模型、各模型自己的思考等级）。 */
export async function modelsView(store, getLlm) {
  return { ...modelsSummary(store, getLlm), catalog: await readModelCatalog(getLlm) }
}

/**
 * 保存：patch 里出现的项被替换（null 清除）；自定义路线及等级必须在当前模型目录中。跟随标记不依赖当前目录。
 * 不合法抛 ModelsInvalid，什么都不写。
 */
export async function saveModels(store, patch, getLlm) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new ModelsInvalid('设置必须是对象')
  const routes = []
  for (const [slot, value] of Object.entries(patch)) {
    if (!MODEL_SLOTS.includes(slot)) throw new ModelsInvalid('未知的设置项：' + slot)
    if (value === null || isGlobalModelChoice(value)) continue
    const route = normalizeRoute(value)
    if (!route) throw new ModelsInvalid('模型设置无效：' + slot)
    routes.push(route)
  }
  if (routes.length > 0) {
    const catalog = await readModelCatalog(getLlm)
    for (const route of routes) {
      const check = checkRoute(catalog, route)
      if (!check.ok) throw new ModelsInvalid(routeProblem(check, route))
    }
  }
  return store.write(patch)
}
