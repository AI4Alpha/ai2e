/**
 * Remote 方法清单（与 client/src/contract.js 一致；test/remote.test.js 断言两边相同）。
 * 每个方法一个 json 参数 input；getPendingCounts 无参数。写方法只允许面板用户（owner）。
 */
export const REMOTE_READ_METHODS = Object.freeze(['listReviews', 'getReview', 'getPendingCounts', 'getSettings', 'getScan', 'getModels', 'getRiskPolicy'])
export const REMOTE_WRITE_METHODS = Object.freeze(['decide', 'answerQuestion', 'retryNotify', 'scanNow', 'setModels', 'setRiskPolicy'])
export const REMOTE_METHODS = Object.freeze([...REMOTE_READ_METHODS, ...REMOTE_WRITE_METHODS])
export const REMOTE_NO_INPUT = Object.freeze({ getPendingCounts: true })
