// Recoverable retention of ended review records; never delete live work or infer age from creation.
import {isLifecycleReadable} from './lifecycle-readable.js'
export const REVIEW_RETENTION_MS=30*24*60*60*1000
export const REVIEW_PURGE_MS=180*24*60*60*1000
function strictTimestamp(value) {
 if(typeof value!=='string')return NaN
 const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:[.]\d+)?(Z|[+-](\d{2}):(\d{2}))$/.exec(value)
 if(!m)return NaN
 const [year,month,day,hour,minute,second]=m.slice(1,7).map(Number)
 if(month<1||month>12||day<1||day>new Date(Date.UTC(year,month,0)).getUTCDate()||hour>23||minute>59||second>59||m[8]!==undefined&&(Number(m[8])>23||Number(m[9])>59))return NaN
 return Date.parse(value)
}
export async function retentionEligible(review,{now,sessionHost,isBusy,ageMs=REVIEW_RETENTION_MS,allowArchived=false}={}) {
 if(!isLifecycleReadable(review)||!['executed','rejected','withdrawn'].includes(review.status)||(!allowArchived&&review.archived===true))return false
 let at=strictTimestamp(review.updatedAt)
 const collect=value=>{if(!value||typeof value!=='object')return;for(const [key,v]of Object.entries(value)){if(['at','submittedAt','startedAt','finishedAt','completedAt','updatedAt'].includes(key)&&typeof v==='string'){const n=strictTimestamp(v);if(!Number.isFinite(n)){at=NaN;return}at=Math.max(at,n)}else if(v&&typeof v==='object')collect(v)}}
 collect(review.rounds)
 if(!Number.isFinite(at)||!Number.isFinite(now)||at>=now-ageMs)return false
 if(isBusy?.(review))return false
 for(const round of review.rounds){
  if(['running','queued'].includes(round.initialReview?.status)||['running','queued','pending'].includes(round.gate?.status))return false
  for(const receipt of [round.rework,round.notify]){
   if(!receipt)continue
   if(receipt.ok!==true||typeof receipt.sessionId!=='string')return false
   const host=sessionHost?.()
   if(typeof host?.archiveMetadata!=='function')return false
   let meta;try{meta=await host.archiveMetadata(receipt.sessionId)}catch{return false}
   if(meta?.supported!==true||!(meta.archived===true||meta.idle===true))return false
  }
 }
 return true
}
export async function retainReviews({store,workspaceId,clock,sessionHost,isBusy,verify}={}) {
 const result={checked:0,retained:0,archived:0,failed:0,purgeChecked:0,purgeRetained:0,purged:0}
 let rows;try{rows=await store.list(workspaceId)}catch{result.failed++;return result}
 for(const review of rows){
  if(verify&&!(await verify()))break
  result.checked++
  const eligible=current=>retentionEligible(current,{now:clock().getTime(),sessionHost,isBusy})
  try{
   if(!(await eligible(review))){result.retained++;continue}
   const moved=await store.archiveRecord(workspaceId,review.id,{expected:review,eligible,verify})
   if(moved)result.archived++;else result.retained++
  }catch{result.failed++}
 }
 let archived;try{archived=await store.listArchived(workspaceId)}catch{result.failed++;return result}
 for(const review of archived){
  if(verify&&!(await verify()))break
  result.purgeChecked++
  const eligible=current=>retentionEligible(current,{now:clock().getTime(),sessionHost,isBusy,ageMs:REVIEW_PURGE_MS,allowArchived:true})
  try{if(!(await eligible(review))){result.purgeRetained++;continue}
   if(await store.purgeRecord(workspaceId,review.id,{expected:review,eligible,verify}))result.purged++;else result.purgeRetained++
  }catch{result.failed++}
 }
 return result
}
