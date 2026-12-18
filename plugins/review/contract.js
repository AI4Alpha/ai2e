/**
 * Typert Remote 契约（Host 侧，ESM）。namespace / 方法名 / 参数与 client/src/contract.js 一致：
 * 每个方法一个 json 参数 `input`，getPendingCounts 无参数（test/remote.test.js 断言两边一致）。
 * 不依赖 zod：Host 网关对严格 codec 只调用 `codec.create().parse(value)`。
 * listReviews 的行与 getReview/decide 的 review 均含 contentRevision（64 位 SHA-256）。
 * decide.input.expectedRevision 可选：提供时由 Host 在存储修改锁内比较；不匹配返回 CONFLICT / STALE_REVISION。
 * 旧客户端可以省略该字段；展示具体内容后作决定的新客户端应传展示时的 contentRevision。
 */
import { validateRiskThreshold, validateModelConcurrency } from './lib/risk-settings.js'
import { REMOTE_METHODS, REMOTE_NO_INPUT, REMOTE_READ_METHODS, REMOTE_WRITE_METHODS } from './lib/remote-shape.js'

export const PACKAGE = '@dsh-local/review'
export const NAMESPACE = 'review'
export const METHODS = REMOTE_METHODS
export const READ_METHODS = REMOTE_READ_METHODS
export const WRITE_METHODS = REMOTE_WRITE_METHODS
export const NO_INPUT = REMOTE_NO_INPUT
const MAX_INPUT_BYTES = 256 * 1024

/** 严格 codec：同时带 create()（新宿主）与 schema（旧宿主读 codec.schema.parse）。 */
export function strictCodec(typeSymbol, parse) {
  const schema = { parse }
  return { mode: 'strict', typeSymbol, create: () => schema, schema }
}

export const inputCodec = strictCodec('ReviewInput', (value) => {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) throw new TypeError('review: input 必须是 JSON 对象')
  let size
  try {
    size = Buffer.byteLength(JSON.stringify(value), 'utf8')
  } catch {
    throw new TypeError('review: input 不是合法 JSON')
  }
  if (size > MAX_INPUT_BYTES) throw new TypeError('review: input 超过 ' + MAX_INPUT_BYTES + ' 字节')
  return value
})

export const riskPolicyInputCodec = strictCodec('ReviewRiskPolicyInput', (value) => {
  const input = inputCodec.create().parse(value)
  if (Object.keys(input).some(key => !['threshold', 'modelConcurrency', 'expectedRevision'].includes(key)) || (!Object.hasOwn(input, 'threshold') && !Object.hasOwn(input, 'modelConcurrency')) || typeof input.expectedRevision !== 'string' || !/^[a-f0-9]{64}$/.test(input.expectedRevision)) throw new TypeError('review: 风险设置需要有效字段和 expectedRevision')
  if (Object.hasOwn(input, 'threshold')) validateRiskThreshold(input.threshold)
  if (Object.hasOwn(input, 'modelConcurrency')) validateModelConcurrency(input.modelConcurrency)
  return input
})

/** 结果 codec：网关只在存在 encode() 时调用它，parse 原样返回。 */
const resultCodec = strictCodec('ReviewResult', (value) => value)

export function descriptor(method) {
  return {
    id: PACKAGE + '#' + NAMESPACE + '/' + method,
    service: NAMESPACE,
    namespace: NAMESPACE,
    method,
    invocation: { kind: 'direct' },
    parameters: NO_INPUT[method] ? [] : [{ name: 'input', wire: 'input', source: 'json', codec: method === 'setRiskPolicy' ? riskPolicyInputCodec : inputCodec }],
    result: resultCodec,
  }
}

export const DESCRIPTORS = METHODS.map(descriptor)

/** `ctx.typert.register()` 的严格贡献；网关优先读它。 */
export const TYPERT = {
  package: PACKAGE,
  face: 'host',
  schemas: [],
  model: { services: [], events: [], objects: [] },
  invocations: DESCRIPTORS,
}
