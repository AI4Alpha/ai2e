import test from 'node:test'
import assert from 'node:assert/strict'
import {classifyHostRisk,reviewRisk,assessmentReason,isTrustedScanContext} from '../lib/risk-policy.js'
import {ModelSettings} from '../lib/model-settings.js'
import {contentRevision} from '../lib/model.js'
import {makeFixture,makeRepo,OWNER,AI,COMMIT} from './helpers.js'
const old={type:'commit',workspaceId:'w',source:{kind:'scan',key:'commit:old'},status:'pending'}
test('ordinary commit and legacy issue plans separate grade from unverified eligibility',()=>{
 assert.equal(classifyHostRisk({type:'commit',action:{description:'local draft',params:{changedFiles:95}}}).level,'low')
 for(const params of [{issue:'A4A-2221',operation:'checklist',checkedItems:['one']},{issueId:'f181-placeholder',expectedState:'Human Review',planFile:'plan.json',before:'old',afterSha256:'abc',checked:['one'],manual:[],keepState:true}]){const risk=classifyHostRisk({type:'issue_mark',action:{description:'sync progress',params}});assert.equal(risk.level,'low');if(params.issueId)assert.equal(risk.hardManual,true)}
 assert.equal(classifyHostRisk({type:'commit',action:{argv:['git','commit','--amend']}}).level,'high');assert.equal(classifyHostRisk({type:'other',action:{argv:['unknown']}}).level,'high')
})
test('legacy false-high and unmodelled fallback gate do not pin grade; real model and declared danger stay raised',()=>{
 const round={action:{description:'draft',params:{changedFiles:95}},risk:{level:'high',tags:[],reasons:['unknown-or-unbounded-scope']},gate:{decision:'rejected',rework:'none',route:null,riskLevel:'high',reason:'hard-manual'}}
 assert.equal(reviewRisk(old,round).level,'low');assert.equal(assessmentReason(old,round),'unsupported-action-shape')
 assert.equal(reviewRisk(old,{...round,gate:{...round.gate,route:{provider:'x',model:'gate'},modelEvaluated:true,reason:'real model risk raise'}}).level,'high')
 assert.equal(reviewRisk(old,{...round,risk:{...round.risk,declaredLevel:'high'}}).level,'high');assert.equal(reviewRisk(old,{...round,risk:{...round.risk,tags:['production']}}).level,'high')
 const context={authority:'host-scan',operation:'local-commit',noHistoryRewrite:true,workspaceId:'w',key:'commit:old',complete:true};assert.equal(isTrustedScanContext(old,{...round,riskContext:context}),true)
 for(const change of [{complete:false},{workspaceId:'other'},{key:'commit:new'}])assert.equal(isTrustedScanContext(old,{...round,riskContext:{...context,...change}}),false)
})
test('real scanner commit draft remains low on list/detail with trusted context and missing gate reason',async t=>{
 const repo=await makeRepo(t);await repo.write('pending.txt','change')
 const f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false,scan:{gitChanges:true},workspaces:[{id:'w',path:repo.work,title:'repo',sessionIds:['s-alpha']}]});t.after(()=>f.board.scanner.lock.release())
 await f.board.scanner.scanNow();const record=(await f.board.store.list('w')).find(r=>r.type==='commit');const rev=contentRevision(record)
 assert.equal(record.rounds[0].riskContext.authority,'host-scan');assert.equal(reviewRisk(record,record.rounds[0]).level,'low')
 const detail=(await f.board.get(OWNER,{workspaceId:'w',reviewId:record.id})).review;assert.equal(detail.rounds[0].risk.level,'low');assert.equal(detail.reviewAssignment,'human')
 const list=(await f.board.list(OWNER)).reviews.find(r=>r.id===record.id);assert.equal(list.risk.level,'low');assert.equal(list.reviewAssignment,'human');assert.equal(contentRevision(await f.board.store.get('w',record.id)),rev)
 const forged=await f.board.submit(AI,{workspaceId:'w',...COMMIT,type:'commit',riskContext:record.rounds[0].riskContext,action:{description:'draft'}});const fake=await f.board.store.get('w',forged.reviewId);assert.equal(fake.rounds[0].riskContext,undefined);assert.equal(reviewRisk(fake,fake.rounds[0]).hardManual,true)
})
test('trusted scan draft can receive exact audited gate authorization; truncated and forged remain pending',async t=>{
 const repo=await makeRepo(t);await repo.write('pending.txt','change')
 const f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false,scan:{gitChanges:true},workspaces:[{id:'w',path:repo.work,title:'repo',sessionIds:['s-alpha']}]});t.after(()=>f.board.scanner.lock.release())
 const gate={provider:'acme',model:'gate'};f.board.models=new ModelSettings({memory:{gate,reviewer:gate,describer:gate,session:gate}});f.board.setGateRunner(async()=>JSON.stringify({decision:'approved',comment:'bounded scanned local commit'}))
 await f.board.scanner.scanNow();const record=(await f.board.store.list('w')).find(r=>r.type==='commit');assert.equal(record.status,'ai_approved');assert.equal(record.rounds[0].decisions[0].by.kind,'system')
 assert.equal((await f.board.reportExecution(AI,{workspaceId:'w',reviewId:record.id,ok:true,result:'isolated receipt only, no git commit executed'})).status,'executed')
 for(const [key,complete]of [['commit:truncated',false],['commit:complete',true]]){const created=await f.board.scanSink().create('w',{...COMMIT,type:'commit',key,action:{description:'local draft',params:{changedFiles:95}},riskContext:{operation:'local-commit',noHistoryRewrite:true,complete}});const value=await f.board.store.get('w',created.reviewId);assert.equal(value.status,complete?'ai_approved':'pending')}
 const fake=await f.board.submit(AI,{workspaceId:'w',...COMMIT,type:'commit',action:{description:'local draft'},riskContext:record.rounds[0].riskContext});assert.equal(fake.status,'pending')
})
test('actual legacy issueId plan scope displays low/manual without mutating original JSON or CAS',async t=>{
 const f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false})
 const a=await f.board.submit(AI,{workspaceId:'ws-alpha',...COMMIT,type:'issue_mark',action:{description:'sync checklist',params:{issueId:'A4A-2225',expectedState:'Human Review',planFile:'plan.json',before:'f181-placeholder',afterSha256:'abc',checked:['one'],manual:[],keepState:true}}})
 const raw=await f.board.store.get('ws-alpha',a.reviewId),rev=contentRevision(raw)
 const list=(await f.board.list(OWNER)).reviews.find(r=>r.id===a.reviewId),detail=(await f.board.get(OWNER,{workspaceId:'ws-alpha',reviewId:a.reviewId})).review
 assert.equal(list.risk.level,'low');assert.equal(detail.rounds[0].risk.level,'low');assert.equal(list.reviewAssignment,'human');assert.equal(a.status,'pending');assert.equal(contentRevision(await f.board.store.get('ws-alpha',a.reviewId)),rev)
})
