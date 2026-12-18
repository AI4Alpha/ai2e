import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'
import { tempDir } from './helpers.mjs'
async function fixture(feed) {
  const handlers = new Map(), effects=[]
  const ctx={ logger:{warn(){}},get:key=>key==='reviewPermissions'?feed:undefined,
    effect(fn){const stop=fn();if(typeof stop==='function')effects.push(stop)},
    provide(){return ()=>{}},inject(){},on(name,fn){handlers.set(name,fn);return ()=>handlers.delete(name)},
    connection:{fetch:{register(){return ()=>{}}}},
  }
  apply(ctx,{root:await tempDir(),enabled:false})
  return {handler:handlers.get('approval/request'),stop(){for(const fn of effects.reverse())fn()}}
}
test('native-only approval still delegates exactly once when review bridge is missing',async()=>{
  const f=await fixture(null);let calls=0
  assert.equal(await f.handler({agent:{id:'s',session:{id:'s'}}},()=>{calls++;return Promise.resolve('rejected')}),'rejected')
  assert.equal(calls,1);f.stop()
})
test('available review bridge preserves the original native outcome without extra decision',async()=>{
  const f=await fixture({list:()=>[],subscribe:()=>()=>{}});let calls=0
  assert.equal(await f.handler({agent:{id:'s',session:{id:'s'}}},()=>{calls++;return Promise.resolve('allowed-once')}),'allowed-once')
  assert.equal(calls,1);f.stop()
})
