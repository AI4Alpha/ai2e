/**
 * 审核领域层入口（Linear A4A-2195）：纯模型 + 存储 + 服务。
 */
export { ReviewBoard, requireOwner, normalizeActor, reworkMessage } from './service.js'
export { ReviewStore, defaultRoot, workspaceSegment } from './store.js'
export { FORMAT, TYPES, STATUSES, RISK_TAGS, classifyRisk, normalizeSubmission, createReview, resubmit, decide, recordExecution, summarize } from './model.js'
export { buildReviewPrompt, parseReviewReply, resolveReviewerConfig } from './reviewer.js'
export { ReviewError, ErrorCode, toErrorPayload } from './errors.js'
