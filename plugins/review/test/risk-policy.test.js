import test from 'node:test'
import assert from 'node:assert/strict'
import {classifyHostRisk,normalizeRiskLevel,evaluateRiskPolicy} from '../lib/risk-policy.js'
import {makeFixture,AI,OWNER,COMMIT} from './helpers.js'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {RiskSettings} from '../lib/risk-settings.js'
import {ModelSettings} from '../lib/model-settings.js'
const route={provider:'acme',model:'gate'}
const progress={...COMMIT,type:'issue_mark',content:'A4A-123 bounded checklist progress',action:{description:'Update known progress',params:{issue:'A4A-123',operation:'progress',completed:true}}}
const approved=async()=>JSON.stringify({decision:'approved',comment:'bounded scope'})
async function fx(t,extra={}){const f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false,...extra});f.board.models=new ModelSettings({memory:{gate:route,reviewer:route,describer:route,session:route}});f.board.setGateRunner(approved);return f}
test('Host floor four levels preserves legacy and refuses claimed low for unknown or hard operations',()=>{
 assert.equal(normalizeRiskLevel('normal'),'low');assert.equal(normalizeRiskLevel('high'),'high')
 assert.equal(classifyHostRisk(progress).level,'low')
 for(const action of [{argv:['sql','DROP TABLE foo']},{argv:['npm','deploy','--env=production']},{argv:['git','push','--force']},{params:{sandbox:'danger-full-access'}}]){const risk=classifyHostRisk({type:'other',action,riskLevel:'low'});assert.equal(risk.hardManual,true);assert.equal(evaluateRiskPolicy(risk,{blocked:false,threshold:'critical'}).auto,false)}
 assert.equal(classifyHostRisk({type:'other',action:{argv:['unknown']},riskLevel:'low'}).level,'high')
 assert.equal(classifyHostRisk({...progress,riskLevel:'critical'}).level,'critical')
})
test('ordinary commit and nonforce push are low; exceptional Git and declared consequences stay protected',()=>{
 for(const action of [{description:'local draft',params:{changedFiles:20}},{cwd:'/fixture',argv:['git','commit','-m','verified change']}])assert.equal(classifyHostRisk({type:'commit',action}).level,'low')
 assert.equal(classifyHostRisk({type:'push',action:{cwd:'/fixture',argv:['git','push','origin','HEAD:refs/heads/develop']}}).level,'low')
 assert.equal(classifyHostRisk({type:'commit',action:{cwd:'/fixture',argv:['git','commit','-m','change']},riskLevel:'medium'}).level,'medium')
 for(const argv of [['git','push','--force'],['git','push','origin',':refs/heads/develop'],['git','commit','--amend'],['git','reset','--hard']]){const risk=classifyHostRisk({type:argv[1]==='push'?'push':'commit',action:{cwd:'/fixture',argv}});assert.equal(risk.level,'high');assert.equal(risk.hardManual,true)}
 const helper=classifyHostRisk({type:'push',action:{cwd:'/fixture',argv:['git','push','ext::sh helper','develop']}});assert.equal(helper.hardManual,true)
})

test('dedicated gate approval below default threshold grants once as system and supports execution receipt',async t=>{
 const f=await fx(t);let calls=0;f.board.setGateRunner(async()=>{calls++;return approved()})
 const a=await f.board.submit(AI,{workspaceId:'ws-alpha',...progress});assert.equal(a.status,'ai_approved')
 const review=await f.board.store.get('ws-alpha',a.reviewId),decision=review.rounds[0].decisions[0]
 assert.equal(decision.by.kind,'system');assert.equal(decision.authority,'risk-policy');assert.equal(decision.authorization.threshold,'high')
 await f.board.reevaluateRiskPolicy();assert.equal(calls,1)
 assert.equal((await f.board.reportExecution(AI,{workspaceId:'ws-alpha',reviewId:a.reviewId,ok:true,result:'updated bounded progress'})).status,'executed')
})
test('missing malformed manual or raised-risk gate never auto grants and attempts are version keyed',async t=>{
 for(const runner of [null,async()=> 'not JSON',async()=>JSON.stringify({decision:'rejected',startAi:false,comment:'needs confirmation'}),async()=>JSON.stringify({decision:'approved',comment:'too risky',riskLevel:'high'})]){
  const f=await fx(t);f.board.setGateRunner(runner);const a=await f.board.submit(AI,{workspaceId:'ws-alpha',...progress});assert.equal(a.status,'pending');assert.equal((await f.board.store.get('ws-alpha',a.reviewId)).rounds[0].decisions.length,0)
 }
})
test('policy changes while gate model runs cannot approve stale threshold',async t=>{
 const f=await fx(t);let release,started;const wait=new Promise(r=>{started=r});f.board.setGateRunner(()=>{started();return new Promise(r=>{release=r})})
 const running=f.board.submit(AI,{workspaceId:'ws-alpha',...progress});await wait
 const old=f.board.riskPolicy.read();f.board.riskPolicy.write({threshold:'low',expectedRevision:old.revision});release(await approved())
 const a=await running;assert.equal(a.status,'pending');assert.equal((await f.board.store.get('ws-alpha',a.reviewId)).rounds[0].decisions.length,0)
})
test('forbidden gate risk override is unavailable and cannot change program risk or route',async t=>{
 const f=await fx(t);f.board.setGateRunner(async()=>JSON.stringify({decision:'approved',comment:'higher risk',riskLevel:'high'}))
 const a=await f.board.submit(AI,{workspaceId:'ws-alpha',...progress});const view=await f.board.get(OWNER,{workspaceId:'ws-alpha',reviewId:a.reviewId});assert.equal(view.review.rounds[0].risk.level,'low');assert.equal(a.status,'pending')
 const list=await f.board.list(OWNER);assert.equal(list.reviews[0].risk.level,'low');f.board.disposeModelWork()
})
test('content route and lifetime changes while gate is running invalidate authorization',async t=>{
 for(const change of ['content','route','dispose']){
  const f=await fx(t);let started,release;const wait=new Promise(r=>{started=r});f.board.setGateRunner(()=>{started();return new Promise(r=>{release=r})})
  const running=f.board.submit(AI,{workspaceId:'ws-alpha',...progress});await wait
  const stored=(await f.board.store.list('ws-alpha'))[0]
  if(change==='content')await f.board.store.update('ws-alpha',stored.id,r=>({...r,rounds:[{...r.rounds[0],content:'changed exact version'}]}))
  if(change==='route')f.board.models.write({gate:{provider:'other',model:'new'}})
  if(change==='dispose')f.board.disposeModelWork()
  release(await approved());const result=await running;assert.equal(result.status,'pending');assert.equal((await f.board.store.get('ws-alpha',stored.id)).rounds[0].decisions.length,0)
 }
})
test('dedicated gate reviewer and describer calls share one pool; no duplicate permits',async t=>{
 let active=0,peak=0;const releases=[],kinds=[]
 const work=kind=>async()=>{kinds.push(kind);active++;peak=Math.max(peak,active);await new Promise(r=>releases.push(r));active--;return kind==='gate'?approved():kind==='reviewer'?'pass: ok':{text:'description',route:'acme/gate'}}
 const f=await fx(t,{describer:{run:work('describer')}});f.board.reviewer.auto=true;f.board.setGateRunner(work('gate'));f.board.setInitialReviewRunner(work('reviewer'))
 const direct=await f.board.store.create('ws-alpha',id=>({format:'workbench-review@1',id,workspaceId:'ws-alpha',type:'other',title:'manual',status:'pending',risk:{level:'high',tags:[]},round:1,source:{kind:'ai',sessionId:null},createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),rounds:[{n:1,submittedAt:new Date().toISOString(),content:'manual',summary:'manual',evidence:'',action:{description:'unknown'},risk:{level:'high',tags:[]},decisions:[],executions:[],initialReview:null}]}))
 const jobs=[f.board.submit(AI,{workspaceId:'ws-alpha',...progress}),f.board.startInitialReview('ws-alpha',direct.id,work('reviewer')),f.board.describer.run({system:'s',user:'u'}),f.board.describer.run({system:'s',user:'v'})]
 for(let i=0;i<200&&kinds.length<3;i++)await new Promise(r=>setTimeout(r,5))
 assert.equal(kinds.length,3);assert.equal(peak,3)
 while(releases.length)releases.shift()();for(let i=0;i<200&&kinds.length<4;i++)await new Promise(r=>setTimeout(r,5));while(releases.length)releases.shift()();await Promise.all(jobs)
 assert.ok(kinds.includes('gate')&&kinds.includes('reviewer')&&kinds.includes('describer'));assert.equal(peak,3)
})
test('bounded Todo to In Progress starts receive low floor while terminal transitions stay manual',async t=>{
 const f=await fx(t);const start={...progress,action:{description:'Start A4A-123',params:{issue:'A4A-123',operation:'progress',expectedState:'Todo',targetState:'In Progress'}}}
 assert.equal(classifyHostRisk(start).level,'low');assert.equal((await f.board.submit(AI,{workspaceId:'ws-alpha',...start})).status,'ai_approved')
 const unsafe={...start,action:{...start.action,params:{...start.action.params,targetState:'Done'}}};assert.equal(classifyHostRisk(unsafe).hardManual,true)
})
test('gate timeout records failure without freeing an ignoring active model permit; rejected stays rejected',async t=>{
 const f=await fx(t,{gateTimeoutMs:10});let release;f.board.setGateRunner(()=>new Promise(r=>{release=r}));const keepAlive=setTimeout(()=>{},1000)
 try {const a=await f.board.submit(AI,{workspaceId:'ws-alpha',...progress});assert.equal(a.status,'pending');assert.equal(f.board.modelConcurrency.active,1);assert.equal((await f.board.store.get('ws-alpha',a.reviewId)).rounds[0].gate.status,'manual');release(await approved());await new Promise(r=>setImmediate(r));assert.equal((await f.board.store.get('ws-alpha',a.reviewId)).status,'pending');await f.board.decide(OWNER,{workspaceId:'ws-alpha',reviewId:a.reviewId,decision:'rejected',rework:'none'});f.board.setGateRunner(approved);await f.board.reevaluateRiskPolicy();assert.equal((await f.board.store.get('ws-alpha',a.reviewId)).status,'rejected')}finally{clearTimeout(keepAlive);f.board.disposeModelWork()}
})
test('git remote helpers URLs whitespace and foreign cwd cannot auto authorize; bound origin can',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'risk-bound-'));t.after(()=>rm(dir,{recursive:true,force:true}))
 for(const remote of ['ext::sh -c echo-placeholder','https://example.invalid/repo','origin other','/tmp/repo','origin:helper']){
  const f=await fx(t,{workspaces:[{id:'ws-alpha',path:dir,title:'test',sessionIds:['s-alpha']}]});const a=await f.board.submit(AI,{workspaceId:'ws-alpha',...COMMIT,type:'push',action:{description:'push',cwd:dir,argv:['git','push',remote,'develop']}});assert.equal(a.status,'pending');assert.equal((await f.board.store.get('ws-alpha',a.reviewId)).rounds[0].decisions.length,0);f.board.disposeModelWork()
 }
 const f=await fx(t,{workspaces:[{id:'ws-alpha',path:dir,title:'test',sessionIds:['s-alpha']}]});const foreign=await f.board.submit(AI,{workspaceId:'ws-alpha',...COMMIT,action:{description:'commit',cwd:'/secret',argv:['git','commit','-m','one']}});assert.equal(foreign.status,'pending');assert.equal((await f.board.store.get('ws-alpha',foreign.reviewId)).rounds[0].decisions.length,0)
 const ordinary=await f.board.submit(AI,{workspaceId:'ws-alpha',...COMMIT,type:'push',action:{description:'push',cwd:dir,argv:['git','push','origin','develop']}});assert.equal(ordinary.status,'ai_approved')
})
test('route changing during locked store read before final mutation blocks stale gate grant',async t=>{
 const f=await fx(t),get=f.board.store.get.bind(f.board.store);let approvedOutput=false,switched=false
 f.board.setGateRunner(async()=>{approvedOutput=true;return approved()})
 f.board.store.get=async(...args)=>{const record=await get(...args);if(approvedOutput&&!switched){switched=true;f.board.models.write({gate:{provider:'changed',model:'after-read'}})}return record}
 const a=await f.board.submit(AI,{workspaceId:'ws-alpha',...progress});assert.equal(a.status,'pending');assert.equal((await get('ws-alpha',a.reviewId)).rounds[0].decisions.length,0)
})
test('background classification never rewrites scope CAS and fixture shutdown drains pending work',async t=>{
 const f=await fx(t);f.board.setGateRunner(async()=>JSON.stringify({decision:'rejected',startAi:false,comment:'manual'}))
 const manual=await f.board.submit(AI,{workspaceId:'ws-alpha',...COMMIT,type:'push'})
 const before=await f.board.store.get('ws-alpha',manual.reviewId),snapshot=JSON.stringify(before.rounds[0].risk)
 f.board.scheduleRiskPolicy();await f.board.drainModelWork()
 const after=await f.board.store.get('ws-alpha',manual.reviewId);assert.equal(JSON.stringify(after.rounds[0].risk),snapshot)
})
test('owner-only policy edits reject AI identity and native/hard risk stay manual at any threshold',async t=>{
 const f=await fx(t);await assert.rejects(f.board.setRiskPolicy(AI,{threshold:'critical',expectedRevision:f.board.riskPolicy.read().revision}),{code:'FORBIDDEN'})
 await f.board.setRiskPolicy(OWNER,{threshold:'critical',expectedRevision:f.board.riskPolicy.read().revision})
 const a=await f.board.submit(AI,{workspaceId:'ws-alpha',...progress,riskTags:['production']});assert.equal(a.status,'pending')
})
