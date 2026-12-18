/**
 * 审核插件用到的模型设置：没有隐式默认值。每项可在插件设置里选择模型和思考等级，或明确跟随 Workbench 全局默认模型。
 * reviewer（初审意见）、describer（扫描描述）、session（处理对话）；gate（审核门阀）可选，仅自动批复需要。
 * 每项为 null、{ followGlobal: true } 或 { provider, model, reasoningEffort? }。没有 reasoningEffort 的旧设置仍表示用模型自己的默认等级。
 * 必选项没设置，审核插件就不可用（ready() 为假）：不扫描、AI 不能提交、提示段落不出现，面板提示去设置。
 * 存放：<审核根目录>/_settings.json（文件 600、目录 700，原子替换）；每次读取都读文件，多个进程（web、desktop）之间立即一致。
 * 只存跟随标记或提供商 id、模型 id 与等级，不含任何凭据。memory 参数用于测试（不落盘）。
 * 读写与校验用共享的 model-route.js（createSlotStore），文件格式名 workbench-review-models@1 不变。
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { invalid } from './errors.js'
import { createSlotStore } from './model-route.js'

export const SETTINGS_FORMAT = 'workbench-review-models@1'
export const MODEL_SLOTS = Object.freeze(['reviewer', 'describer', 'session', 'gate'])

function fileIo(file) {
  return {
    read: () => readFileSync(file, 'utf8'),
    write(text) {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      const tmp = file + '.tmp-' + randomBytes(6).toString('hex')
      writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 })
      chmodSync(tmp, 0o600)
      renameSync(tmp, file)
    },
  }
}

export class ModelSettings {
  /** @param {{root?: string, memory?: object, optional?: string[], getGlobalModel?: () => object | null}} options optional：不要求设置的项（例如关闭了描述）。 */
  constructor({ root, memory, optional = [], getGlobalModel } = {}) {
    this.file = root ? join(root, '_settings.json') : null
    optional = [...new Set([...optional, 'gate'])]
    this.optional = new Set(optional)
    this.store = createSlotStore({ format: SETTINGS_FORMAT, slots: [...MODEL_SLOTS], optional, getGlobalModel, ...(memory ? { memory } : this.file ? { io: fileIo(this.file) } : { memory: {} }), invalid })
    this.writable = Boolean(memory || this.file)
  }

  /** 返回当前原始选择；文件不存在或损坏都按未设置。 */
  read() {
    return this.store.read()
  }

  pick(slot) {
    return this.store.pick(slot)
  }

  /** 'provider/model'（模型 id 里可以再有斜杠；不含等级，用作记录里的标签）；没设置返回 null。 */
  route(slot) {
    return this.store.route(slot)
  }

  /** 还没设置的必选项。 */
  missing() {
    return this.store.missing()
  }

  ready() {
    return this.store.ready()
  }

  /** 部分更新：patch 里出现的项被替换（null 清除），没出现的不动；校验形状后原子写入，返回新设置。 */
  write(patch) {
    if (!this.writable) throw invalid('没有可写的设置位置')
    return this.store.write(patch)
  }
}
