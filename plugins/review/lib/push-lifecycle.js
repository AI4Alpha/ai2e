// Cross-source push lifecycle. One current slot per workspace / existing worktree scope.
import { createHash } from 'node:crypto'
import { latestRound, createReview, revise, resubmit, withdraw, contentRevision, isApprovedStatus } from './model.js'
import { keyScope } from './scan/keys.js'
import { conflict } from './errors.js'
import { isLifecycleReadable } from './lifecycle-readable.js'
const canonical = v => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])) : v
const digest = v => createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex')
export const pushSlot = review => review.type === 'push' ? 'push:' + keyScope(review.source?.key) : null
export const pushVersion = (submission, source) => source.kind === 'scan' ? source.key : 'push:' + digest({title:submission.title,content:submission.content,summary:submission.summary,evidence:submission.evidence,action:submission.action,riskTags:submission.riskTags ?? [],reason:submission.reason,related:submission.related})
export const pushKey = review => review.lifecycle?.version ?? review.source?.key ?? pushVersion({ ...latestRound(review), title:review.title,reason:latestRound(review).origin?.reason,related:latestRound(review).origin?.related }, review.source ?? {kind:'ai'})
const first = (a,b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
export function createPushLifecycle(store, clock) {
  async function reconcile(workspaceId, slot, verify) {
    if(verify && !(await verify()))return null
    const group=(await store.list(workspaceId)).filter(r=>isLifecycleReadable(r)&&pushSlot(r)===slot && (['pending','rejected','approved','ai_approved'].includes(r.status)||r.status==='execution_failed'&&r.processingFailure)).sort(first)
    // Existing approval remains immutable and prevents a new pending expansion.
    const keep=group.find(r=>isApprovedStatus(r.status)) ?? group[0]
    if (!keep) return null
    if(keep.status==='pending' || keep.status==='rejected' || keep.status==='execution_failed') {
      const newest=group.filter(r=>r.status==='pending').sort((a,b)=>latestRound(b).submittedAt.localeCompare(latestRound(a).submittedAt)||b.createdAt.localeCompare(a.createdAt))[0]
      if(newest && newest.id!==keep.id && (keep.status==='rejected' || pushKey(newest)!==pushKey(keep))) {
        const r=latestRound(newest)
        await store.update(workspaceId,keep.id,async current=>{
          if(verify && !(await verify()))return current
          if(current.status!=='pending' && current.status!=='rejected'&&current.status!=='execution_failed')return current
          const change=current.status!=='pending'?resubmit:revise
          const next=change(current,{...r,type:'push',title:newest.title,evidence:(r.evidence??'')+'\n范围修订：采用申请 '+newest.id+' 的最新待审范围；旧动作（仅历史）：'+JSON.stringify(latestRound(current).action)},newest.source,clock(),r.origin)
          return {...next,lifecycle:{slot,version:pushKey(newest)},scopeChange:{fromReviewId:newest.id,previousAction:latestRound(current).action,at:clock().toISOString()}}
        })
      }
    }
    for(const item of group) if(item.id!==keep.id && item.status==='pending') await store.update(workspaceId,item.id,async current=>{
      if(verify && !(await verify()))return current
      if(current.status!=='pending')return current
      return { ...withdraw(current,{reason:'同一推送对象已由 '+keep.id+' 管理，旧申请已取代（superseded）',now:clock()}), supersededBy:keep.id }
    })
    return store.get(workspaceId,keep.id)
  }
  return {
    reconcile(workspaceId,{verify}={}) { return store.workspaceExclusive(workspaceId, async()=>{
      const slots=new Set((await store.list(workspaceId)).filter(r=>isLifecycleReadable(r)&&r.type==='push').map(pushSlot))
      for(const slot of slots)await reconcile(workspaceId,slot,verify)
    }) },
    upsert({workspaceId,submission,source,now,origin,reviewId,expected,verify}) { return store.workspaceExclusive(workspaceId,async()=>{
      if (verify && !(await verify())) throw conflict('扫描领导者已变更')
      if(expected && reviewId) { const current=await store.get(workspaceId,reviewId);if(contentRevision(current)!==expected.contentRevision || current.status!==expected.status)return current }
      const slot='push:'+keyScope(source.key),version=pushVersion(submission,source)
      let keep=await reconcile(workspaceId,slot,verify)
      if(reviewId){const requested=await store.get(workspaceId,reviewId);if(pushSlot(requested)!==slot)throw conflict('推送申请不属于此对象范围')}
      if(isApprovedStatus(keep?.status)) {
        if(source.kind==='ai' && pushKey(keep)!==version)throw conflict('该推送对象已批准，不能扩大或替换已批准范围',{reason:'APPROVED_SCOPE_FROZEN',reviewId:keep.id})
        return keep
      }
      if(keep && pushKey(keep)===version)return keep
      // Completed versions retain history and are never resurrected by the same observation.
      if(!keep){const same=(await store.list(workspaceId)).find(r=>isLifecycleReadable(r)&&pushSlot(r)===slot && r.status!=='withdrawn' && pushKey(r)===version);if(same)return same}
      if (verify && !(await verify())) throw conflict('扫描领导者已变更')
      const lifecycle={slot,version}
      if(!keep)return store.create(workspaceId,id=>({...createReview({id,workspaceId,submission,source,now,origin}),lifecycle}))
      return store.update(workspaceId,keep.id,async current=>{
        if (verify && !(await verify())) return current
        if(isApprovedStatus(current.status))throw conflict('推送对象已批准，不能改版本')
        const previousAction = latestRound(current).action
        const changedSource = current.source.kind !== source.kind
        const shown = changedSource ? {...submission,evidence:(submission.evidence ?? '')+'\n\n申请范围已由'+current.source.kind+'更新为'+source.kind+'；旧动作仅作历史，不代表本次批准：'+JSON.stringify(previousAction)} : submission
        const next=current.status!=='pending'?resubmit(current,shown,source,now,origin):revise(current,shown,source,now,origin)
        return {...next,lifecycle,scopeChange:{previousRevision: digest(latestRound(current).action),previousAction:latestRound(current).action,at:new Date(now).toISOString()}}
      })
    }) },
  }
}
