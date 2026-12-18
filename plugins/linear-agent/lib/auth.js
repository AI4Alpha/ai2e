/**
 * 应用授权（client credentials）：Client ID / Secret 与访问令牌存在 DSH 凭据记录里（一个 grant 记录，
 * payload 由本插件定义），不落明文文件、不出 Host。
 *
 * vault 端口（Host 适配器包装 ctx.credentials；测试用内存实现）：
 * - read() → payload | undefined
 * - modify(fn) → 串行读改写，fn(current) 返回新 payload（undefined 表示不改）
 * - remove()
 *
 * 状态（给页面）：unconfigured（未填）/ authorized（令牌可用）/ unauthorized（被拒绝或撤销，已暂停）/ unknown（暂时连不上）。
 * 令牌到期前 renewBeforeMs 内重新换取；遇到 401 先重换一次，仍失败即未授权并暂停获取，直到用户重新填写或点「重试授权」。
 */
import { LinearError, errorSummary, isAuthError } from './errors.js'

export const DEFAULT_SCOPES = Object.freeze(['read', 'write', 'app:assignable'])
export const RENEW_BEFORE_MS = 3 * 24 * 60 * 60 * 1000

export function normalizeScopes(value) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\s,]+/) : DEFAULT_SCOPES
  const scopes = [...new Set(list.map((s) => String(s).trim()).filter(Boolean))]
  return scopes.length > 0 ? scopes : [...DEFAULT_SCOPES]
}

const tail = (value) => (typeof value === 'string' && value.length > 4 ? value.slice(-4) : null)

export class TokenManager {
  /**
   * @param {{vault: {read: Function, modify: Function, remove: Function}, api: object, scopes?: string[],
   *   clock?: () => number, renewBeforeMs?: number}} deps
   */
  constructor(deps) {
    this.vault = deps.vault
    this.api = deps.api
    this.scopes = normalizeScopes(deps.scopes)
    this.clock = deps.clock ?? (() => Date.now())
    this.renewBeforeMs = deps.renewBeforeMs ?? RENEW_BEFORE_MS
    /** 内存中的授权状态；重启后由第一次 getToken 重新确定 */
    this.state = { status: 'unknown', reason: null, checkedAt: null }
    this.exchanging = null
  }

  async status() {
    const payload = await this.vault.read()
    if (!payload?.clientId || !payload?.clientSecret) return { status: 'unconfigured', reason: null, clientIdTail: null, expiresAt: null, appUser: null }
    const status = payload.paused ? 'unauthorized' : this.state.status
    return {
      status,
      reason: payload.paused ? payload.paused.reason : this.state.reason,
      clientIdTail: tail(payload.clientId),
      expiresAt: payload.token?.expiresAt ?? null,
      appUser: payload.appUser ?? null,
      checkedAt: this.state.checkedAt,
    }
  }

  /** 已暂停（授权被拒绝/撤销）或未填写时不获取。 */
  async canPoll() {
    const payload = await this.vault.read()
    return Boolean(payload?.clientId && payload?.clientSecret && !payload.paused)
  }

  /**
   * 填写或更换 Client ID / Secret：先换一次令牌验证；被拒绝时不保存。暂时连不上时保存，状态为 unknown。
   * @returns {Promise<{ok: true, status: string} | {ok: false, error: {code, message}}>}
   */
  async configure({ clientId, clientSecret }) {
    const id = String(clientId ?? '').trim()
    const secret = String(clientSecret ?? '').trim()
    if (id === '' || secret === '') return { ok: false, error: { code: 'invalid-input', message: '请填写 Client ID 和 Secret' } }
    let token = null
    let appUser = null
    try {
      token = await this.api.exchangeToken({ clientId: id, clientSecret: secret, scopes: this.scopes })
      appUser = await this.api.viewer(token.accessToken)
    } catch (error) {
      if (isAuthError(error) || (error instanceof LinearError && error.code === 'forbidden')) return { ok: false, error: errorSummary(error) }
      token = null
      this.state = { status: 'unknown', reason: errorSummary(error).message, checkedAt: this.clock() }
    }
    await this.vault.modify(async () => ({
      clientId: id,
      clientSecret: secret,
      scopes: this.scopes,
      token: token ? { accessToken: token.accessToken, expiresAt: token.expiresAt, scope: token.scope, obtainedAt: this.clock() } : null,
      appUser,
      paused: null,
    }))
    if (token) this.state = { status: 'authorized', reason: null, checkedAt: this.clock() }
    return { ok: true, status: token ? 'authorized' : 'unknown' }
  }

  async clear() {
    await this.vault.remove()
    this.state = { status: 'unknown', reason: null, checkedAt: this.clock() }
  }

  /** 清除暂停标记，下一次获取重新换令牌（用户点「重试授权」）。 */
  async resume() {
    await this.vault.modify(async (current) => (current ? { ...current, paused: null, token: null } : undefined))
    this.state = { status: 'unknown', reason: null, checkedAt: this.clock() }
  }

  async pause(error) {
    const reason = errorSummary(error).message
    await this.vault.modify(async (current) => (current ? { ...current, paused: { reason, at: this.clock() }, token: null } : undefined))
    this.state = { status: 'unauthorized', reason, checkedAt: this.clock() }
  }

  /** 换一个新令牌并保存（并发调用共用一次换取）。 */
  async renew() {
    if (this.exchanging) return this.exchanging
    this.exchanging = (async () => {
      const payload = await this.vault.read()
      if (!payload?.clientId || !payload?.clientSecret) throw new LinearError('invalid-client', '还没有填写 Client ID 和 Secret')
      if (payload.paused) throw new LinearError('auth', payload.paused.reason || '授权已失效')
      const token = await this.api.exchangeToken({ clientId: payload.clientId, clientSecret: payload.clientSecret, scopes: normalizeScopes(payload.scopes ?? this.scopes) })
      let appUser = payload.appUser ?? null
      if (!appUser) {
        try {
          appUser = await this.api.viewer(token.accessToken)
        } catch {
          appUser = null
        }
      }
      await this.vault.modify(async (current) => (current ? { ...current, token: { accessToken: token.accessToken, expiresAt: token.expiresAt, scope: token.scope, obtainedAt: this.clock() }, appUser } : undefined))
      this.state = { status: 'authorized', reason: null, checkedAt: this.clock() }
      return token.accessToken
    })().finally(() => {
      this.exchanging = null
    })
    return this.exchanging
  }

  async getToken() {
    const payload = await this.vault.read()
    if (!payload?.clientId || !payload?.clientSecret) throw new LinearError('invalid-client', '还没有填写 Client ID 和 Secret')
    if (payload.paused) throw new LinearError('auth', payload.paused.reason || '授权已失效')
    const token = payload.token
    const fresh = token?.accessToken && (token.expiresAt === null || token.expiresAt === undefined || token.expiresAt - this.clock() > this.renewBeforeMs)
    if (fresh) return { accessToken: token.accessToken, cached: true }
    try {
      return { accessToken: await this.renew(), cached: false }
    } catch (error) {
      if (isAuthError(error)) await this.pause(error)
      throw error
    }
  }

  /**
   * 带令牌执行一次端口调用：缓存令牌遇到授权错误时重换一次重试；仍是授权错误则暂停。
   * @template T
   * @param {(token: string) => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async withToken(fn) {
    const { accessToken, cached } = await this.getToken()
    try {
      const value = await fn(accessToken)
      if (this.state.status !== 'authorized') this.state = { status: 'authorized', reason: null, checkedAt: this.clock() }
      return value
    } catch (error) {
      if (!isAuthError(error)) throw error
      if (!cached) {
        await this.pause(error)
        throw error
      }
      let renewed
      try {
        renewed = await this.renew()
      } catch (renewError) {
        if (isAuthError(renewError)) await this.pause(renewError)
        throw renewError
      }
      try {
        return await fn(renewed)
      } catch (retryError) {
        if (isAuthError(retryError)) await this.pause(retryError)
        throw retryError
      }
    }
  }
}
