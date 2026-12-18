/** Owner settings port. Per-read, synchronous, fail-closed; no profile or credential storage. */
import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { conflict, invalid, unavailable } from './errors.js'

export const RISK_SETTINGS_FORMAT = 'workbench-review-risk-policy@1'
export const RISK_LEVELS = Object.freeze(['low', 'medium', 'high', 'critical'])
const digest = text => createHash('sha256').update(text).digest('hex')
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const exact = (value, keys) => object(value) && Object.keys(value).every(key => keys.includes(key))
export function validateRiskThreshold(value) {
  if (!RISK_LEVELS.includes(value)) throw invalid('风险阈值必须是 low、medium、high 或 critical')
  return value
}

export function validateModelConcurrency(value) {
  if (!Number.isInteger(value) || value < 1 || value > 16) throw invalid('模型并发上限必须是 1 到 16 的整数')
  return value
}

export class RiskSettings {
  /** initial is the optional row config riskPolicy; owner persistence always takes precedence. */
  constructor({ root, initial, memory = false } = {}) {
    this.root = root
    this.file = root ? join(root, '_risk-policy.json') : null
    this.initial = initial
    this.memory = memory
    this.text = null
  }

  read() {
    let text
    try { text = this.file ? readFileSync(this.file, 'utf8') : this.text }
    catch (error) {
      if (error.code !== 'ENOENT') return this.blocked('unreadable', digest('unreadable'))
      text = null
    }
    if (text !== null) {
      const revision = digest(text)
      try {
        const saved = JSON.parse(text)
        if (!exact(saved, ['format', 'version', 'source', 'threshold', 'modelConcurrency', 'nonce']) || saved.format !== RISK_SETTINGS_FORMAT || saved.version !== 1 || saved.source !== 'owner' || !/^[a-f0-9]{32}$/.test(saved.nonce)) throw new Error('invalid record')
        validateRiskThreshold(saved.threshold)
        return { threshold: saved.threshold, modelConcurrency: validateModelConcurrency(saved.modelConcurrency === undefined ? 3 : saved.modelConcurrency), revision, source: 'owner', version: 1, blocked: false }
      } catch { return this.blocked('invalid-record', revision) }
    }
    const source = this.initial === undefined ? 'default' : 'config'
    try {
      if (this.initial !== undefined && (!exact(this.initial, ['threshold', 'modelConcurrency']) || !Object.hasOwn(this.initial, 'threshold'))) throw new Error('invalid config')
      const threshold = validateRiskThreshold(this.initial === undefined ? 'high' : this.initial.threshold)
      const modelConcurrency = validateModelConcurrency(this.initial?.modelConcurrency === undefined ? 3 : this.initial.modelConcurrency)
      return { threshold, modelConcurrency, revision: digest(source + ':' + threshold + ':' + modelConcurrency), source, version: 1, blocked: false }
    } catch { return this.blocked('invalid-config', digest('invalid-config')) }
  }

  blocked(reason, revision) { return { threshold: null, modelConcurrency: 1, revision, source: 'blocked', version: 1, blocked: true, reason } }

  /** Service must requireOwner(actor) before invoking write. CAS is mandatory, including the first save. */
  write(input) {
    if (!exact(input, ['threshold', 'modelConcurrency', 'expectedRevision']) || (!Object.hasOwn(input, 'threshold') && !Object.hasOwn(input, 'modelConcurrency')) || !/^[a-f0-9]{64}$/.test(input.expectedRevision)) throw invalid('风险设置需要有效字段与当前版本')
    if (Object.hasOwn(input, 'threshold')) validateRiskThreshold(input.threshold)
    if (Object.hasOwn(input, 'modelConcurrency')) validateModelConcurrency(input.modelConcurrency)
    if (!this.file && !this.memory) throw unavailable('风险设置不可写')
    let lock, temp
    try {
      if (this.file) {
        mkdirSync(this.root, { recursive: true, mode: 0o700 })
        try { lock = openSync(this.file + '.lock', 'wx', 0o600) }
        catch (error) { if (error.code === 'EEXIST') throw conflict('风险设置正在更新，请重新读取', { reason: 'RISK_POLICY_BUSY' }); throw error }
      }
      const current = this.read()
      if (current.blocked) throw unavailable('风险配置异常，已保留原文件；自动批复已阻止', { reason: 'RISK_POLICY_BLOCKED' })
      if (current.revision !== input.expectedRevision) throw conflict('风险设置已变更，请重新读取', { reason: 'STALE_REVISION' })
      const threshold = Object.hasOwn(input, 'threshold') ? input.threshold : current.threshold
      const modelConcurrency = Object.hasOwn(input, 'modelConcurrency') ? input.modelConcurrency : current.modelConcurrency
      const text = JSON.stringify({ format: RISK_SETTINGS_FORMAT, version: 1, source: 'owner', threshold, modelConcurrency, nonce: randomBytes(16).toString('hex') }) + '\n'
      if (this.file) {
        temp = this.file + '.tmp-' + randomBytes(8).toString('hex')
        const fd = openSync(temp, 'wx', 0o600)
        try { writeFileSync(fd, text); chmodSync(temp, 0o600); fsyncSync(fd) } finally { closeSync(fd) }
        renameSync(temp, this.file)
        temp = null
      } else this.text = text
      return this.read()
    } finally {
      if (temp) { try { unlinkSync(temp) } catch {} }
      if (lock !== undefined) { closeSync(lock); unlinkSync(this.file + '.lock') }
    }
  }
}
