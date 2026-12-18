// Lifecycle eligibility only: unreadable historical records are preserved, never repaired or deleted.
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)
export function isLifecycleReadable(review) {
  if(!object(review)||typeof review.createdAt!=='string'||!Number.isFinite(Date.parse(review.createdAt)))return false
  if(review.source!==undefined && (!object(review.source) || (review.source.kind!==undefined && !['ai','scan'].includes(review.source.kind))))return false
  if(!Array.isArray(review.rounds)||!review.rounds.length)return false
  return review.rounds.every(round=>object(round)&&Array.isArray(round.decisions)&&Array.isArray(round.executions)&&typeof round.submittedAt==='string'&&Number.isFinite(Date.parse(round.submittedAt)))
}
