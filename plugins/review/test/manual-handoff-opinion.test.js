import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url),{manualGateOpinion}=require('../client/src/risk-view.js')
test('only current pending human handoff exposes bounded evaluated AI opinion',()=>{
 const review={status:'pending',reviewAssignment:'human'},round={gate:{status:'manual',decision:'manual',modelEvaluated:true,comment:'AI concern',actualComment:'Host scope unavailable; owner decides'}}
 assert.equal(manualGateOpinion(review,round),'Host scope unavailable; owner decides')
 assert.equal(manualGateOpinion(review,{gate:{...round.gate,actualComment:undefined}}),'AI concern')
 assert.equal(manualGateOpinion(review,{gate:{...round.gate,modelEvaluated:false,comment:'gate-unavailable'}}),null)
 assert.equal(manualGateOpinion({...review,status:'rejected'},round),null)
 assert.equal(manualGateOpinion({...review,reviewAssignment:'gate'},round),null)
 assert.equal(manualGateOpinion(review,{gate:{...round.gate,actualComment:'<img onerror=x>'+ 'x'.repeat(3000)}}).length,2000)
})
