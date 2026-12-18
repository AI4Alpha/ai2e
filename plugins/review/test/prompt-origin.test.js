import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'
function section(origin) {let result;const ctx={get:()=>origin,review:{localService:async()=>({})},tools:{register:()=>()=>{}},effect:fn=>fn(),inject:(names,fn)=>{if(names.includes('systemPrompt'))fn({effect:fn=>fn(),systemPrompt:{section:s=>{result=s}}})}};apply(ctx);return result}
const context={agent:{session:{id:'s'}}}
test('prompt consumes ready synchronous presentation evidence only',()=>{
 for(const origin of [undefined,{}, {promptReady:false,ownsSessionForPrompt:()=>true},{promptReady:true,ownsSessionForPrompt:()=>false},{promptReady:true,ownsSessionForPrompt:()=>Promise.resolve(true)},{promptReady:true,ownsSessionForPrompt:()=>{throw Error('failed')}}]){const text=section(origin).text(context);assert.equal(typeof text,'string');assert.match(text,/Review gate/)}
 let ready=true;const text=section({get promptReady(){return ready},ownsSessionForPrompt:id=>id==='s',ownsSession:()=>{throw Error('must not query async ledger')}}).text
 assert.equal(text(context),'');assert.match(text({agent:{session:{id:'other',title:'【Linear委托】'}}}),/Review gate/);ready=false;assert.match(text(context),/Review gate/)
})
