// Passive execution/rework inspection; never restore agents, read messages or execute work.
import {latestRound,markProcessingFailure} from './model.js'
export const PROCESSING_IDLE_MS=30*60*1000
export async function processingFailureOf(review,{now,host,nativePending,isInFlight}={}) {
 if(!['approved','ai_approved','rejected'].includes(review.status))return null
 const round=latestRound(review),decision=round.decisions.at(-1),kind=decision?.decision==='approved'?'execution':decision?.decision==='rejected'?'rework':null
 if(!kind)return null
 const receipt=kind==='execution'?round.notify:round.rework
 if(kind==='rework'&&!receipt&&(decision.rework==='none'||decision.authorization?.gate?.startAi===false))return null
 if(!receipt){
  if(isInFlight?.(review))return null
  const decisionTime=Date.parse(decision.at)
  if(!Number.isFinite(decisionTime)||now-decisionTime<60000)return null
  if(kind==='rework'&&decision.rework!=='auto'&&decision.rework!=='original'&&decision.rework!=='new'&&decision.authorization?.gate?.startAi!==true)return null
  return {kind,reason:'dispatch_missing'}
 }
 if(nativePending?.(receipt.sessionId))return null
 if(receipt?.ok===false)return {kind,reason:'dispatch_failed',sessionId:receipt.sessionId}
 if(!receipt?.sessionId)return null
 if(nativePending?.(receipt.sessionId))return null
 const read=host?.processingMetadata??host?.archiveMetadata
 if(typeof read!=='function')return null
 let metadata;try{metadata=await read.call(host,receipt.sessionId)}catch{return null}
 if(metadata?.supported===true&&metadata.exists===false)return {kind,reason:'session_missing',sessionId:receipt.sessionId}
 if(metadata?.supported!==true||metadata.idle!==true)return null
 if(metadata.interrupted===true)return {kind,reason:'session_interrupted',sessionId:receipt.sessionId}
 const at=Math.max(Date.parse(decision.at),receipt.at?Date.parse(receipt.at):0,metadata.lastUpdatedAt)
 if(!Number.isFinite(at)||at>now||now-at<PROCESSING_IDLE_MS)return null
 return {kind,reason:'no-report',sessionId:receipt.sessionId}
}
export async function inspectProcessing({store,workspaceId,clock,sessionHost,nativePending,isInFlight,verify}={}) {
 const result={checked:0,failed:0,protected:0,errors:0}
 for(const record of await store.list(workspaceId)){
  if(!['approved','ai_approved','rejected'].includes(record.status)||!record.rounds?.at(-1)||!Array.isArray(record.rounds.at(-1).decisions))continue
  if(verify&&!(await verify()))break
  result.checked++
  try{const failure=await processingFailureOf(record,{now:clock().getTime(),host:sessionHost?.(),nativePending,isInFlight})
   if(!failure){result.protected++;continue}
   const updated=await store.update(workspaceId,record.id,async current=>{if(JSON.stringify(current)!==JSON.stringify(record)||(verify&&!(await verify())))return current;const fresh=await processingFailureOf(current,{now:clock().getTime(),host:sessionHost?.(),nativePending,isInFlight});if(!fresh||fresh.kind!==failure.kind||fresh.reason!==failure.reason||(verify&&!(await verify())))return current;return markProcessingFailure(current,{...fresh,now:clock()})})
   if(updated.status==='execution_failed')result.failed++;else result.protected++
  }catch{result.errors++}
 }
 return result
}
