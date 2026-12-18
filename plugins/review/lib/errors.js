/**
 * 领域错误。错误码：CONFLICT（状态不允许、已执行、需要最新一轮）、FORBIDDEN（只有面板用户可以通过/驳回）、
 * NOT_FOUND、INVALID、INTERNAL、UNAVAILABLE（定时扫描关闭等）。message 与 details 不放入任何凭据。
 */
export const ErrorCode = Object.freeze({
  CONFLICT: 'CONFLICT',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  INVALID: 'INVALID',
  INTERNAL: 'INTERNAL',
  UNAVAILABLE: 'UNAVAILABLE',
})

export class ReviewError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'ReviewError'
    this.code = code
    this.details = details
  }

  toJSON() {
    return { code: this.code, message: this.message, details: this.details }
  }
}

export const invalid = (message, details) => new ReviewError(ErrorCode.INVALID, message, details)
export const notFound = (message, details) => new ReviewError(ErrorCode.NOT_FOUND, message, details)
export const conflict = (message, details) => new ReviewError(ErrorCode.CONFLICT, message, details)
export const forbidden = (message, details) => new ReviewError(ErrorCode.FORBIDDEN, message, details)
export const unavailable = (message, details) => new ReviewError(ErrorCode.UNAVAILABLE, message, details)
export const internal = (message, details) => new ReviewError(ErrorCode.INTERNAL, message, details)

/** 把任意异常转成可序列化的 {code, message, details}。 */
export function toErrorPayload(error) {
  if (error instanceof ReviewError) return error.toJSON()
  return { code: ErrorCode.INTERNAL, message: '内部错误', details: {} }
}
