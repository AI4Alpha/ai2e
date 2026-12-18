import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
import {ApprovalChannels} from '../maintenance/approval-channel.mjs';
const path = process.env.APPROVAL_UPSTREAM_JS;
if (!path) {
 test('fixed-upstream request integration requires explicit fixture opt-in', {skip:'Run node maintenance/approval-upstream-verify.mjs; no network or ignored fixture is used by the standard suite'},()=>{});
} else {
if (!fs.existsSync(path)) throw Error('Set APPROVAL_UPSTREAM_JS to patched fixed-upstream lib/index.js (isolated copy only)');
const source = fs.readFileSync(path,'utf8').replace(/^import .*;$/gm,'').replace(/^export .*;$/gm,'');
const schema = new Proxy(()=>schema,{get:()=>schema,apply:()=>schema});
class Service { static init=Symbol(); constructor(ctx){this.ctx=ctx;} }
const ApprovalService=vm.runInNewContext(source+'\nApprovalService',{Service,z:schema,z$1:schema,randomUUID,ApprovalChannels,scopeTarget:x=>x,createUserMessage:x=>x,Promise,Date,Set,WeakSet,setTimeout,clearTimeout,Error,TypeError});
function setup({policy='ask',port=true,handle=true,timeoutMs=100,appendMode,matches}={}) {
 const events=[]; let deliver,close=0,unbind=0,opened=0,cap; const native=Promise.withResolvers(); const controller=new AbortController();
 const session={append(type,data){if(type==='approval/decided'&&appendMode==='throw')throw Error('disk');const event={type,data:{...data}};events.push(event);return appendMode==='mismatch'&&type==='approval/decided'?{type,data:{id:'wrong',outcome:data.outcome}}:event;}};
 const req=Object.freeze({agent:{session},toolName:'demo',signal:controller.signal});const keys=Reflect.ownKeys(req);
 const ctx={waterfall(_scope,event,actual){assert.equal(event,'approval/request');assert.equal(actual,req);assert.equal(actual.signal,controller.signal);assert.deepEqual(Reflect.ownKeys(actual),keys);if(handle)deliver?.(()=>{close++;});return native.promise;}};
 const service=new ApprovalService(ctx,{policy});service.approvalProjectionHandle={stateOf:()=>({turnOpen:true,policy:null})};
 if(port)service.configureHostPorts({timeoutMs,bindApprovalPresentation(actual,callback){assert.equal(actual,req);deliver=callback;return()=>{unbind++;};}});
 const unregister=service.registerExternalAnswerer({matches:matches ?? (r=>r===req),open(r,c){assert.equal(r,req);opened++;cap=c;},verify:i=>i.evidence==='trusted'});
 return {service,req,events,native,controller,unregister,get cap(){return cap;},get opened(){return opened;},get close(){return close;},get unbind(){return unbind;},late(){deliver(()=>{close++;});}};
}
const tick=()=>new Promise(r=>setImmediate(r));
for(const kind of ['abort','timeout'])test('bounded async admission '+kind,async()=>{const f=setup({timeoutMs:10,matches:()=>new Promise(()=>{})});const p=f.service.request(f.req);if(kind==='abort')f.controller.abort();else setTimeout(()=>f.native.resolve('rejected'),20);assert.equal(await p,kind==='abort'?'cancelled':'rejected');assert.equal(f.opened,0);assert.equal(f.events.filter(e=>e.type==='approval/decided').length,1);});
for(const winner of ['native','external']) test(winner+' first winner sole audit',async()=>{const f=setup();const p=f.service.request(f.req);await tick();assert.equal(f.opened,1);if(winner==='native')f.native.resolve('allowed-once');else f.cap.settle({outcome:'rejected',evidence:'trusted'});assert.equal(await p,winner==='native'?'allowed-once':'rejected');f.native.resolve('allowed-once');await tick();assert.equal(f.events.filter(e=>e.type==='approval/decided').length,1);assert.equal(f.close,1);assert.equal(f.unbind,1);});
for(const scenario of ['abort','timeout','unregister','append throw','receipt mismatch'])test(scenario+' fails closed',async()=>{const f=setup({timeoutMs:10,appendMode:scenario==='append throw'?'throw':scenario==='receipt mismatch'?'mismatch':undefined});const p=f.service.request(f.req);await tick();if(scenario==='abort')f.controller.abort();else if(scenario==='unregister')f.unregister();else if(scenario!=='timeout')f.cap.settle({outcome:'allowed-once',evidence:'trusted'});assert.equal(await p,['abort','timeout'].includes(scenario)?'cancelled':'unavailable');assert.equal(f.close,1);assert.ok(f.events.filter(e=>e.type==='approval/decided').length<=1);});
for(const options of [{port:false},{handle:false},{policy:'never'}])test('ordinary path '+JSON.stringify(options),async()=>{const f=setup(options);const p=f.service.request(f.req);f.native.resolve('allowed-once');assert.equal(await p,options.policy==='never'?'rejected':'allowed-once');assert.equal(f.opened,0);assert.equal(f.events.filter(e=>e.type==='approval/decided').length,1);if(options.handle===false){f.late();assert.equal(f.opened,0);assert.equal(f.close,1);}});
}
