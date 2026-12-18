/**
 * 扫描结果与已有申请的对账（纯函数，便于单测）：每个对象（槽位，见 keys.js slotOf）同时只留一张未结束的申请。
 * - 同一版本（key 相同）已有申请：不动；
 * - 槽位里有待审或已驳回的申请，但对象变了（key 不同）：在原申请上改版本（revise），不再新建；
 * - 槽位里的申请已通过、还在处理：先不动，等处理结束；已执行、执行失败、已撤销的不占槽位，可以新建；
 * - 同一槽位里多余的待审申请（旧版本留下的重复）撤销；
 * - 对象已消失且本次确定检查过：撤销待审申请（withdrawRejected 为真的类型连已驳回的一起撤销）；
 *   已通过但一直没回报执行、或执行失败的申请，闲置够久（withdrawIdle 为真，见 scanner 的 IDLE_MS）也撤销——问题已经被处理了，不必再等回报或重试。已执行的永远不动。
 */
import { slotOf } from './keys.js'
import { isApprovedStatus } from '../model.js'

export const OBJECT_GONE_REASON = '对象已变化，自动撤销'
export const DUPLICATE_REASON = '同一对象已有另一张申请，自动合并撤销'
const OCCUPYING = new Set(['pending', 'rejected', 'approved', 'ai_approved'])
const newestFirst = (a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0)

/**
 * @param {{existing: {id: string, type: string, status: string, key: string, updatedAt?: string}[], objects: {key: string}[], covered?: (review: object) => boolean, withdrawRejected?: (review: object) => boolean}} input
 * @returns {{create: object[], revise: {review: object, object: object}[], withdraw: {review: object, reason: string}[]}}
 */
export function planSlots({ existing, objects, covered = () => true, withdrawRejected = () => false, withdrawIdle = () => false }) {
  const live = existing.filter((review) => review.status !== 'withdrawn').map((review) => ({ ...review, updatedAt: review.updatedAt ?? '' }))
  const bySlot = new Map()
  for (const review of live) {
    const slot = slotOf(review.key)
    if (!bySlot.has(slot)) bySlot.set(slot, [])
    bySlot.get(slot).push(review)
  }
  const plan = { create: [], revise: [], withdraw: new Map() }
  const withdraw = (review, reason) => { if (!plan.withdraw.has(review.id)) plan.withdraw.set(review.id, { review, reason }) }
  const observed = new Set()
  for (const object of objects) {
    const slot = slotOf(object.key)
    if (observed.has(slot)) continue
    observed.add(slot)
    const group = bySlot.get(slot) ?? []
    const occupants = group.filter((review) => OCCUPYING.has(review.status)).sort(newestFirst)
    const same = group.find((review) => review.key === object.key)
    // 保留的那张：同版本的优先，其次最新的占位申请
    const keep = occupants.find(review => isApprovedStatus(review.status)) ?? (same && (OCCUPYING.has(same.status) || !occupants[0]) ? same : occupants[0])
    for (const review of occupants) if (review !== keep && review.status === 'pending') withdraw(review, DUPLICATE_REASON)
    if (same) continue
    if(!keep){const failed=group.find(review=>review.status==='execution_failed'&&review.processingFailure&&review.key!==object.key);if(failed){plan.revise.push({review:failed,object});continue}}
    if (!keep) plan.create.push(object)
    else if (!isApprovedStatus(keep.status)) plan.revise.push({ review: keep, object })
  }
  for (const review of live) {
    if (observed.has(slotOf(review.key)) || !covered(review)) continue
    if (review.status === 'pending' || (review.status === 'rejected' && withdrawRejected(review)) || ((isApprovedStatus(review.status) || review.status === 'execution_failed') && withdrawIdle(review))) withdraw(review, OBJECT_GONE_REASON)
  }
  return { create: plan.create, revise: plan.revise, withdraw: [...plan.withdraw.values()] }
}
