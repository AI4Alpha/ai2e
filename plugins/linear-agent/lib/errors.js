/**
 * Linear 端口的错误分类。协调器只按 code 分支，不区分真实 provider 与 mock：
 * - auth：令牌无效、过期或被撤销（HTTP 401 / GraphQL AUTHENTICATION_ERROR）；
 * - invalid-client：Client ID / Secret 不被接受（应用被删除、Secret 轮换、填错）；
 * - grant-disabled：应用没有开启 client credentials；
 * - forbidden：应用没有这项权限（例如缺少 write 权限、无权访问该团队）；
 * - unreachable：网络失败、超时、5xx，下一轮再试；
 * - rate-limited：限流，下一轮再试；
 * - invalid-response：返回内容与契约不符；
 * - not-found：对象不存在或应用看不到。
 */
export class LinearError extends Error {
  constructor(code, message, details) {
    super(message)
    this.name = 'LinearError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}

/** 这些错误说明授权本身不可用：插件显示未授权并暂停获取。 */
export const AUTH_CODES = Object.freeze(['auth', 'invalid-client', 'grant-disabled'])
/** 这些错误是暂时的：下一轮再试。 */
export const TRANSIENT_CODES = Object.freeze(['unreachable', 'rate-limited'])

export function isAuthError(error) {
  return error instanceof LinearError && AUTH_CODES.includes(error.code)
}

export function isTransient(error) {
  return error instanceof LinearError && TRANSIENT_CODES.includes(error.code)
}

/** 给页面和日志的错误摘要（不含令牌等敏感内容）。 */
export function errorSummary(error) {
  if (error instanceof LinearError) return { code: error.code, message: error.message }
  // 会话宿主的失败（模型没选 / 不可用等）保留自己的 code，页面据此显示
  if (error?.name === 'HostDeliveryError' && typeof error.code === 'string') return { code: error.code, message: String(error.message).slice(0, 300) }
  return { code: 'internal', message: String(error?.message ?? error).slice(0, 300) }
}
