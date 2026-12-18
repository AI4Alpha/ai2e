// Local-only lifecycle maintenance. No network, LLM opinions, execution or title matching.
import { createHash } from 'node:crypto'
import { isLifecycleReadable } from './lifecycle-readable.js'
import { latestRound, normalizeSubmission, contentRevision, withdraw, isApprovedStatus } from './model.js'
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(key=>[key,canonical(v[key])])):v
const hash=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex')
function commitIdentity(review,workspace) {
  if(review.type!=='commit')return null
  const action=latestRound(review).action
  if(action?.cwd!==workspace.path || !Array.isArray(action.argv) || action.argv[0]!=='git' || action.argv[1]!=='commit')return null
  if(action.argv.some(arg=>arg==='-C'||arg==='-c'||arg.startsWith('--git-dir')||arg.startsWith('--work-tree')))return null
  const round=latestRound(review)
  return hash({action,content:round.content,summary:round.summary,evidence:round.evidence,risk:round.risk,reason:round.origin?.reason,related:round.origin?.related})
}
function expiry(review) {
  const value=review.expiresAt ?? review.validUntil ?? review.deadline
  if(value===undefined||value===null)return null
  if(typeof value==='string') {
    const match=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(value)
    if(!match)return null
    const [year,month,day,hour,minute,second]=match.slice(1).map(Number)
    const days=new Date(Date.UTC(year,month,0)).getUTCDate()
    if(month<1||month>12||day<1||day>days||hour>23||minute>59||second>59)return null
  }
  const n=typeof value==='number' && Number.isSafeInteger(value) && value>=0 ? value : typeof value==='string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN
  return Number.isFinite(n)?n:null
}
export async function maintainWorkspace({store,pushes,workspace,clock,verify}) {
  return store.workspaceExclusive(workspace.id,async()=>{
    if(verify && !(await verify()))return {checked:0,expired:0,invalid:0,superseded:0,revised:0,skipped:0}
    const before=await store.list(workspace.id),result={checked:before.length,expired:0,invalid:0,superseded:0,revised:0,skipped:0}
    for(const review of before){
      if(!isLifecycleReadable(review)){result.skipped++;continue}
      if(review.status!=='pending')continue
      let reason
      const at=expiry(review)
      if(at!==null && clock().getTime()>=at)reason='审核申请明确期限已过，自动撤销'
      else {
        try { const r=latestRound(review);normalizeSubmission({...r,type:review.type,title:review.title,riskTags:[]}) }
        catch(error){if(error?.code==='INVALID')reason='审核申请内容不符合支持的结构契约，自动撤销';else throw error}
      }
      if(reason){const updated=await store.update(workspace.id,review.id,async current=>(!verify||await verify())&&current.status==='pending'&&contentRevision(current)===contentRevision(review)?withdraw(current,{reason,now:clock()}):current);if(updated.status==='withdrawn')result[at!==null&&clock().getTime()>=at?'expired':'invalid']++}
    }
    if(!verify||await verify())await pushes.reconcile(workspace.id,{verify})
    const commits=new Map()
    for(const review of (await store.list(workspace.id)).filter(isLifecycleReadable).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id))){
      if(!['pending','approved','ai_approved'].includes(review.status))continue
      const identity=commitIdentity(review,workspace);if(!identity)continue
      if(!commits.has(identity))commits.set(identity,[])
      commits.get(identity).push(review)
    }
    for(const group of commits.values()){
      const keep=group.find(r=>isApprovedStatus(r.status))??group[0]
      for(const row of group)if(row.id!==keep.id&&row.status==='pending')await store.update(workspace.id,row.id,async current=>(!verify||await verify())&&current.status==='pending'&&contentRevision(current)===contentRevision(row)?{...withdraw(current,{reason:'同一明确提交动作已由 '+keep.id+' 管理，旧申请已取代（superseded）',now:clock()}),supersededBy:keep.id}:current)
    }
    const after=await store.list(workspace.id),old=new Map(before.map(r=>[r.id,r]))
    result.superseded=after.filter(r=>r.status==='withdrawn'&&r.supersededBy&&old.get(r.id)?.status!=='withdrawn').length
    result.revised=after.filter(r=>old.has(r.id)&&isLifecycleReadable(r)&&isLifecycleReadable(old.get(r.id))&&contentRevision(r)!==contentRevision(old.get(r.id))).length
    return result
  })
}
