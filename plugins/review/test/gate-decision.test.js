import test from 'node:test'
import assert from 'node:assert/strict'
import {validateGateDecision} from '../lib/gate-decision.js'
test('approved and manual accept only a bounded trimmed comment',()=>{
 for(const decision of ['approved','manual'])assert.deepEqual(validateGateDecision({decision,comment:' opinion '}),{decision,comment:'opinion'})
})
test('rejected pending risk and rework controls are invalid and never coerced',()=>{
 for(const value of [null,[],{decision:'rejected',comment:'x'},{decision:'rejected',comment:'x',startAi:true},{decision:'pending',comment:'x'},{decision:'approve',comment:'x'},{decision:'approved',comment:'x',startAi:false},{decision:'manual',comment:'x',startAi:true},{decision:'approved',comment:'x',riskLevel:'low'},{decision:'approved',comment:'x',rework:'none'},{decision:'manual',comment:''},{decision:'approved',comment:' '},{decision:'approved',comment:'a'.repeat(2001)}])assert.throws(()=>validateGateDecision(value),/invalid-gate-output/)
})
