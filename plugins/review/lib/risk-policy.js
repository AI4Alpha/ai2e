// Host-only deterministic risk floor; no model text or caller-supplied policy can grant permission.
export const RISK_LEVELS=Object.freeze(['low','medium','high','critical'])
export function normalizeRiskLevel(value){if(value==='normal')return 'low';return RISK_LEVELS.includes(value)?value:null}
export const rankRisk=value=>RISK_LEVELS.indexOf(normalizeRiskLevel(value))
export const maxRisk=(a,b)=>RISK_LEVELS[Math.max(rankRisk(a),rankRisk(b),0)]
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const HIGH_TAGS=new Set(['trade','production','destructive','permission'])
const PERMISSION=/permission|sandbox|danger-full-access|approval[-_ ]?policy|setSandboxMode/i
const DESTRUCTIVE=/^(?:rm|shred|dd|mkfs.*|drop|truncate|terraform)$/i
function strings(value,depth=0){if(depth>5)return [];if(typeof value==='string')return [value];if(Array.isArray(value))return value.flatMap(v=>strings(v,depth+1));if(plain(value))return Object.entries(value).flatMap(([k,v])=>[k,...strings(v,depth+1)]);return []}
export function classifyHostRisk({type,action,riskTags=[],riskLevel,riskContext}={}){
 const argv=Array.isArray(action?.argv)?action.argv:[],params=plain(action?.params)?action.params:{},all=[...argv,...strings(params)]
 const reasons=[],tags=new Set(riskTags),hardTags=[...tags].filter(t=>HIGH_TAGS.has(t))
 const rewrite=argv[0]==='git'&&argv[1]==='commit'&&argv.some(v=>v==='--amend'||v.startsWith('--fixup')||v.startsWith('--squash')||v==='--no-verify')
 const force=argv.some(v=>/^(?:--force(?:-with-lease)?(?:=.*)?|-f|--delete|-d|--mirror|--hard)$/.test(v)||/^[+:]/.test(v))
 const destructive=DESTRUCTIVE.test(String(argv[0]??'').split('/').at(-1))||all.some(v=>/\b(?:drop|truncate)\s+(?:table|database|schema)\b|\bdelete\s+from\b/i.test(v))||(argv[0]==='git'&&['reset','clean','branch','filter-repo','filter-branch'].includes(argv[1])&&force)
 const production=all.some(v=>/^(?:--?[\w-]+=)?(?:prod|production)$|^(?:deploy|destroy)$/i.test(v))
 const trade=all.some(v=>/^(?:trade|trading|place[-_]?order|submit[-_]?order|cancel[-_]?order|live[-_]?trading)$/i.test(v))
 const permission=type==='permission'||all.some(v=>PERMISSION.test(v))
 if(destructive||force||rewrite)tags.add('destructive');if(production)tags.add('production');if(trade)tags.add('trade');if(permission)tags.add('permission')
 if(hardTags.length||destructive||production||trade||permission||force||rewrite)return {level:maxRisk('high',riskLevel),tags:[...tags],reasons:['host-hard-manual',...hardTags.map(t=>'declared:'+t)],hardManual:true,eligibilityReason:'hard-manual',...(normalizeRiskLevel(riskLevel)?{declaredLevel:normalizeRiskLevel(riskLevel)}:{})}
 let floor='high',manual=true
 const knownCommit=type==='commit'&&(!argv.length||argv[0]==='git'&&argv[1]==='commit')
 const knownPush=type==='push'&&(!argv.length||argv[0]==='git'&&argv[1]==='push')
 const issue=params.issue??params.issueId
 const target=type==='issue_mark' ? typeof issue==='string'&&(/^[A-Za-z][A-Za-z0-9]{0,11}-\d{1,9}$/.test(issue)||/^[a-f0-9-]{36}$/i.test(issue)) : type==='task_mark' ? typeof (params.taskId??params.task_id)==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(params.taskId??params.task_id) : false
 const allowed=new Set(['issue','issueId','taskId','task_id','operation','completed','checkedItems','progress','expectedState','targetState'])
 const progressStates=new Set(['todo','in progress','in_progress','in process'])
 const stateTransition=(params.expectedState===undefined&&params.targetState===undefined)||(typeof params.expectedState==='string'&&typeof params.targetState==='string'&&progressStates.has(params.expectedState.trim().toLowerCase())&&progressStates.has(params.targetState.trim().toLowerCase()))
 const progress=target&&stateTransition&&Object.keys(params).every(k=>allowed.has(k))&&['progress','checklist','update-progress'].includes(params.operation)&&!argv.length&&(params.completed===undefined||typeof params.completed==='boolean')&&(params.progress===undefined||Number.isFinite(params.progress)&&params.progress>=0&&params.progress<=100)&&(params.checkedItems===undefined||Array.isArray(params.checkedItems)&&params.checkedItems.length<=100&&params.checkedItems.every(x=>typeof x==='string'&&x.length<=500))
 if(progress){floor='low';manual=false;reasons.push('bounded-progress-update')}
 else if(type==='commit'&&argv[0]==='git'&&argv[1]==='commit'&&typeof action.cwd==='string'&&action.cwd.startsWith('/')&&argv.length>=4&&argv[2]==='-m'&&argv.length===4){floor='low';manual=false;reasons.push('scoped-local-commit')}
 else if(type==='push'&&argv[0]==='git'&&argv[1]==='push'&&argv.length===4&&typeof action.cwd==='string'&&action.cwd.startsWith('/')&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(argv[2])&&!argv[3].startsWith('-')&&!/[*+]/.test(argv[3])&&/^(?:HEAD:)?[A-Za-z0-9_./-]+$/.test(argv[3])){floor='low';manual=false;reasons.push('explicit-nonforce-push')}
 else if(knownCommit){floor='low';reasons.push('local-commit-draft');if(riskContext?.operation==='local-commit'&&riskContext?.authority==='host-scan'&&riskContext?.noHistoryRewrite===true){manual=false;reasons.push('host-scanned-local-draft')}}
 else if(knownPush){floor='low';reasons.push('push-scope-unverified');if(riskContext?.operation==='nonforce-push'&&riskContext?.authority==='host-scan'){manual=false;reasons.push('host-scanned-nonforce-push')}}
 else if(!argv.length&&['issue_mark','task_mark'].includes(type)){floor='low';reasons.push('progress-shape-unverified')}
 else reasons.push('unknown-command-or-operation')
 const declared=normalizeRiskLevel(riskLevel),level=declared?maxRisk(floor,declared):floor
 if(declared&&rankRisk(declared)>rankRisk(floor))reasons.push('declared-risk-raise:'+declared)
 return {level,tags:[...tags],reasons,hardManual:manual,eligibilityReason:manual?'unsupported-action-shape':null,...(declared?{declaredLevel:declared}:{})}
}
export function isTrustedScanContext(review,round) {
 const c=round.riskContext,a=round.action,p=a?.params??{},argv=a?.argv
 if(!c||c.authority!=='host-scan'||c.noHistoryRewrite!==true||c.complete!==true||review.source?.kind!=='scan'||c.workspaceId!==review.workspaceId||c.key!==review.source.key)return false
 if(review.type==='commit')return c.operation==='local-commit'&&c.key?.startsWith('commit:')&&!argv&&Object.keys(p).every(key=>key==='changedFiles')&&Number.isSafeInteger(p.changedFiles)&&p.changedFiles>=0
 if(review.type!=='push'||c.operation!=='nonforce-push'||c.endpointVerified!==true||!/^[a-f0-9]{16,64}$/.test(c.endpointHash??'')||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(c.head??'')||c.key!=='push:'+(c.scope?c.scope+':':'')+c.head)return false
 if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(c.remote??'')||!/^HEAD:refs\/heads\/[A-Za-z0-9_./-]+$/.test(c.refspec??'')||c.refspec.includes('..')||c.refspec.endsWith('/'))return false
 return typeof c.branch==='string'&&c.branch.length>0&&typeof c.upstream==='string'&&c.upstream.length>0&&JSON.stringify(argv)===JSON.stringify(['git','push',c.remote,c.refspec])&&p.branch===c.branch&&p.upstream===c.upstream&&p.ahead===c.ahead&&Number.isSafeInteger(c.ahead)&&c.ahead>0&&Object.keys(p).every(k=>['branch','upstream','ahead','worktree'].includes(k))
}

export function reviewRisk(review,round) {
 const old=round.risk??{},reasons=old.reasons??[]
 const autoFallback=normalizeRiskLevel(old.level)==='high'&&!old.tags?.length&&!old.declaredLevel&&reasons.length>0&&reasons.every(r=>['unknown-or-unbounded-scope','unknown-command-or-operation','local-commit-draft','progress-shape-unverified','push-scope-unverified','unverified-workspace-cwd'].includes(r))
 const declared=old.declaredLevel??(reasons.some(r=>r.startsWith('declared-risk-raise:'))?old.level:undefined)
 const context=round.riskContext
 const trusted=isTrustedScanContext(review,round)?context:undefined
 let risk=classifyHostRisk({type:review.type,action:round.action,riskTags:old.tags??[],riskLevel:declared,riskContext:trusted})
 if(review.type==='push'&&context?.authority==='host-scan'&&context.endpointVerified===false)risk={...risk,level:maxRisk(risk.level,'high'),hardManual:true,eligibilityReason:'hard-manual',reasons:[...risk.reasons,'unsafe-or-unverified-remote-endpoint']}
 if(!autoFallback && !declared && normalizeRiskLevel(old.level)==='high')risk.level=maxRisk(risk.level,'high')
 if(normalizeRiskLevel(old.level)==='critical')risk.level='critical'
 const hostFallbackReasons=new Set(['unsupported-action-shape','unverified-workspace-cwd','hard-manual','below-threshold','gate-model-not-configured','gate-runner-unavailable','policy-unavailable','at-or-above-threshold'])
 const evaluated=round.gate?.modelEvaluated===true || (round.gate?.modelEvaluated===undefined&&!hostFallbackReasons.has(round.gate?.reason))
 const gateRaised=round.gate?.route&&evaluated&&RISK_LEVELS.includes(round.gate.riskLevel)?round.gate.riskLevel:null
 const merged={...risk,level:maxRisk(risk.level,gateRaised)}
 // Skill-evolution requests skip the AI gate entirely: always human, never eligible for system approval.
 if(review?.skillEvolution)return {...merged,level:maxRisk(merged.level,'high'),hardManual:true,eligibilityReason:'hard-manual',reasons:[...(merged.reasons??[]),'skill-evolution-human-only']}
 return merged
}
const MANUAL_CODES=new Set(['gate-model-not-configured','gate-runner-unavailable','gate-unavailable','instructions-unavailable','instructions-stale','scope-unverified','unverified-workspace-cwd','unsupported-action-shape','policy-unavailable','policy-blocked','at-or-above-threshold','hard-manual','gate-manual'])
export function assessmentReason(review,round,policy) {
 if(review.status!=='pending')return null
 const risk=reviewRisk(review,round)
 if(risk.hardManual)return risk.eligibilityReason??'hard-manual'
 if(policy?.blocked)return 'policy-blocked'
 const code=round.gate?.reason
 if(MANUAL_CODES.has(code))return code
 if(round.gate?.decision==='manual'||round.gate?.status==='manual')return 'gate-manual'
 if(policy&&rankRisk(risk.level)>=rankRisk(policy.threshold))return 'at-or-above-threshold'
 return null
}
export function actionAuthorizationAllowed(risk,type,action) {
 if(risk.eligibilityReason==='hard-manual'||risk.tags?.some(t=>HIGH_TAGS.has(t)))return false
 if(!action?.argv?.length && ['issue_mark','task_mark','confirmation'].includes(type))return true
 return !risk.hardManual
}
export function evaluateReviewAssignment(risk,policy) {
 const boundary=risk.eligibilityReason==='hard-manual'||risk.tags?.some(t=>HIGH_TAGS.has(t))
 return {gate:policy?.blocked===false&&RISK_LEVELS.includes(policy.threshold)&&!boundary&&rankRisk(risk.level)<rankRisk(policy.threshold),reason:policy?.blocked?'policy-blocked':boundary?'hard-manual':rankRisk(risk.level)>=rankRisk(policy?.threshold)?'at-or-above-threshold':'gate-review'}
}
export function evaluateRiskPolicy(risk,policy){return {auto:policy?.blocked===false&&RISK_LEVELS.includes(policy.threshold)&&!risk.hardManual&&rankRisk(risk.level)<rankRisk(policy.threshold),reason:policy?.blocked!==false?'policy-unavailable':risk.hardManual?(risk.eligibilityReason??'hard-manual'):rankRisk(risk.level)>=rankRisk(policy.threshold)?'at-or-above-threshold':'below-threshold'}}
