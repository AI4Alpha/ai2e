/**
 * 本机负责人：每台机器只处理负责人（assignee）是本人的 issue。
 * 用户在页面填写个人 Linear API key（Settings → Security & access → Personal API keys），插件只用它查一次
 * viewer { id name displayName email } 确认身份，保存 id 与显示名。key 存在 DSH 凭据记录 linear-agent/owner
 * （与应用凭据 linear-agent/app 分开），不出 Host、不写日志；不用于获取 issue 或写回（写回仍以应用 dsh 身份）。
 *
 * 状态：unconfigured（没填，不处理任何 issue）/ configured（按 user.id 过滤）/ invalid（key 被拒绝，暂停处理，显示原因）。
 * 每 RECHECK_MS 在获取前复查一次 key（一次个人额度内的请求）；暂时连不上不改变状态。
 */
import { errorSummary, isAuthError, LinearError } from './errors.js'

export const OWNER_KEY = 'linear-agent/owner'
export const RECHECK_MS = 6 * 60 * 60 * 1000

const publicUser = (u) => (u ? { id: u.id, name: u.name ?? '', displayName: u.displayName || u.name || '', email: u.email ?? null } : null)

export class OwnerIdentity {
  /**
   * @param {{vault: {read: Function, modify: Function, remove: Function}, api: {personalViewer: Function},
   *   clock?: () => number, recheckMs?: number}} deps
   */
  constructor(deps) {
    this.vault = deps.vault
    this.api = deps.api
    this.clock = deps.clock ?? (() => Date.now())
    this.recheckMs = deps.recheckMs ?? RECHECK_MS
    this.checking = null
  }

  /** 给页面：不含 key。 */
  async status() {
    const payload = await this.vault.read()
    if (!payload?.apiKey || !payload.user?.id) return { status: 'unconfigured', user: null, reason: null, checkedAt: null }
    return {
      status: payload.invalid ? 'invalid' : 'configured',
      user: publicUser(payload.user),
      reason: payload.invalid ? payload.invalid.reason : null,
      checkedAt: payload.checkedAt ? new Date(payload.checkedAt).toISOString() : null,
    }
  }

  /**
   * 填写或更换个人 API key：先查 viewer 确认身份，确认不了就不保存。
   * @returns {Promise<{ok: true, user: object} | {ok: false, error: {code, message}}>}
   */
  async configure(apiKey) {
    const key = String(apiKey ?? '').trim()
    if (key === '') return { ok: false, error: { code: 'invalid-input', message: '请填写个人 API key' } }
    let user
    try {
      user = await this.api.personalViewer(key)
    } catch (error) {
      const summary = errorSummary(error)
      if (isAuthError(error)) return { ok: false, error: { code: 'auth', message: '个人 API key 不被接受：请在 Linear 设置 → Security & access → Personal API keys 重新生成' } }
      return { ok: false, error: summary }
    }
    await this.vault.modify(async () => ({ apiKey: key, user: publicUser(user), checkedAt: this.clock(), invalid: null }))
    return { ok: true, user: publicUser(user) }
  }

  async clear() {
    await this.vault.remove()
  }

  /**
   * 进程内只读：给 linearReview 用的个人 API key（只用来读本人名下的 issue）。没填或已被标为失效返回 null；
   * 不复查、不改变负责人状态（被拒绝时也不标失效，避免这个只读扫描影响 Linear 委托的处理）。
   */
  async readKey() {
    const payload = await this.vault.read()
    if (!payload?.apiKey || !payload.user?.id || payload.invalid) return null
    return payload.apiKey
  }

  /**
   * 获取前调用：返回本机负责人（configured）或 null（未填写 / key 失效）。到了复查时间先复查一次。
   */
  async current() {
    const payload = await this.vault.read()
    if (!payload?.apiKey || !payload.user?.id) return null
    if (payload.invalid) return null
    if (this.clock() - (payload.checkedAt ?? 0) < this.recheckMs) return publicUser(payload.user)
    return this.recheck()
  }

  async recheck() {
    if (this.checking) return this.checking
    this.checking = (async () => {
      const payload = await this.vault.read()
      if (!payload?.apiKey || !payload.user?.id) return null
      try {
        const user = await this.api.personalViewer(payload.apiKey)
        await this.vault.modify(async (current) => (current ? { ...current, user: publicUser(user), checkedAt: this.clock(), invalid: null } : undefined))
        return publicUser(user)
      } catch (error) {
        if (isAuthError(error)) {
          const reason = errorSummary(error).message
          await this.vault.modify(async (current) => (current ? { ...current, invalid: { reason, at: this.clock() } } : undefined))
          return null
        }
        if (error instanceof LinearError) return payload.invalid ? null : publicUser(payload.user)
        throw error
      }
    })().finally(() => {
      this.checking = null
    })
    return this.checking
  }
}
