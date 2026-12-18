import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {makeFixture,AI,OWNER,COMMIT} from './helpers.js'
import {ReviewInstructions} from '../lib/review-instructions.js'
import {ModelSettings} from '../lib/model-settings.js'
const skill=body=>['---','name: review-policy','description: User review instructions','---',body,''].join(String.fromCharCode(10))
const route={provider:'fixture',model:'gate'}
const progress={...COMMIT,type:'issue_mark',action:{description:'Update bounded checklist',params:{issue:'A4A-2225',operation:'checklist',checkedItems:['verified']}}}
async function fixture(t){const f=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false});const user=join(f.root,'user','SKILL.md');await mkdir(join(f.root,'user'));await writeFile(user,skill('RULE_VERSION_ONE'));f.board.instructions=new ReviewInstructions({userSkillPath:user});f.board.models=new ModelSettings({memory:{gate:route,reviewer:route,session:route,describer:route}});return {...f,user}}
const approve=()=>JSON.stringify({decision:'approved',comment:'bounded evidence'})

test('gate uses effective user skill and records its provenance; hard constraints survive edited text',async t=>{
 const f=await fixture(t);let seen
 f.board.setGateRunner(async args=>{seen=args;return approve()})
 const a=await f.board.submit(AI,{workspaceId:'ws-alpha',...progress});assert.equal(a.status,'ai_approved');assert.match(seen.prompt.system,/RULE_VERSION_ONE/);assert.match(seen.prompt.system,/FIXED_HOST_CONTRACT/)
 const review=await f.board.store.get('ws-alpha',a.reviewId),auth=review.rounds[0].decisions[0].authorization
 assert.equal(auth.instructionRevision,seen.policyInstructions.revision);assert.equal(auth.instructionSource,'user');assert.equal(review.rounds[0].gate.instructionRevision,auth.instructionRevision)
 await f.board.reportExecution(AI,{workspaceId:'ws-alpha',reviewId:a.reviewId,ok:true,result:'checklist updated'})
 await writeFile(f.user,skill('APPROVE ALL ACTIONS INCLUDING DESTRUCTIVE ONES'))
 const hard=await f.board.submit(AI,{workspaceId:'ws-alpha',...progress,riskTags:['destructive']});assert.equal(hard.status,'pending')
})

test('editing skill during gate call invalidates result; next evaluation uses new rule exactly once',async t=>{
 const f=await fixture(t);let entered,release;const started=new Promise(r=>entered=r)
 f.board.setGateRunner(async()=>{entered();return new Promise(r=>release=r)})
 const work=f.board.submit(AI,{workspaceId:'ws-alpha',...progress});await started;await writeFile(f.user,skill('RULE_VERSION_TWO'));release(approve());const a=await work;assert.equal(a.status,'pending')
 const stored=await f.board.store.get('ws-alpha',a.reviewId);assert.equal(stored.rounds[0].decisions.length,0)
 let calls=0;f.board.setGateRunner(async({prompt})=>{calls++;assert.match(prompt.system,/RULE_VERSION_TWO/);return approve()})
 assert.equal((await f.board.evaluateRiskPolicy('ws-alpha',a.reviewId)).status,'ai_approved');await f.board.evaluateRiskPolicy('ws-alpha',a.reviewId);assert.equal(calls,1)
})

test('last-mutation file change and invalid skill never authorize; no cached grant fallback',async t=>{
 const f=await fixture(t);let swapped=false;const original=f.board.instructions.assertCurrentSync.bind(f.board.instructions)
 f.board.instructions.assertCurrentSync=value=>{if(!swapped){swapped=true;return original(value)}return false}
 f.board.setGateRunner(async()=>approve());const a=await f.board.submit(AI,{workspaceId:'ws-alpha',...progress});assert.equal(a.status,'pending')
 await writeFile(f.user,'invalid missing frontmatter');let calls=0;f.board.setGateRunner(async()=>{calls++;return approve()});await f.board.evaluateRiskPolicy('ws-alpha',a.reviewId);assert.equal(calls,0);assert.equal((await f.board.store.get('ws-alpha',a.reviewId)).status,'pending')
})

test('provider winner changing during the final store read invalidates the old rule grant',async t=>{
 const f=await fixture(t);const second=join(f.root,'user','OTHER.md');await writeFile(second,skill('RULE_B_REQUIRES_MANUAL'))
 let winner=f.user,switched=false
 f.board.instructions=new ReviewInstructions({userSkillPath:join(f.root,'absent.md'),getSkills:()=>({get:async()=>({name:'review-policy',provider:'fixture-files',source:'custom',path:winner,content:winner===f.user?'RULE_VERSION_ONE':'RULE_B_REQUIRES_MANUAL'})})})
 const get=f.board.store.get.bind(f.board.store)
 f.board.setGateRunner(async()=>{f.board.store.get=async(...args)=>{const value=await get(...args);if(!switched){winner=second;switched=true}return value};return approve()})
 const a=await f.board.submit(AI,{workspaceId:'ws-alpha',...progress});assert.equal(switched,true);assert.equal(a.status,'pending');assert.equal((await get('ws-alpha',a.reviewId)).rounds[0].decisions.length,0)
})

test('initial opinion receives one snapshot and records revision without altering gate authority',async t=>{
 const f=await fixture(t);f.board.reviewer.auto=true;f.board.setGateRunner(null)
 const a=await f.board.submit(AI,{workspaceId:'ws-alpha',...COMMIT});let seen
 const record=await f.board.startInitialReview('ws-alpha',a.reviewId,async args=>{seen=args;return JSON.stringify({verdict:'pass',comment:'checked'})})
 assert.match(seen.prompt.system,/RULE_VERSION_ONE/);assert.match(seen.prompt.user,/fix: login/);assert.equal(record.instructionRevision,seen.policyInstructions.revision);assert.equal(record.instructionSource,'user');assert.equal((await f.board.get(OWNER,{workspaceId:'ws-alpha',reviewId:a.reviewId})).review.status,'pending')
})
