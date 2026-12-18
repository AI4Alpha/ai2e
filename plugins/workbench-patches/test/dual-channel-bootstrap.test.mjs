import test from 'node:test';
import assert from 'node:assert/strict';
import {attachDualChannelBootstrap} from '../maintenance/dual-channel-bootstrap.mjs';
import {NativePermissionBoard} from '../../review/lib/native-permission.js';
import {createExternalPermissionAnswerer,attachExternalPermissions} from '../../review/lib/host/external-permission-host.js';
test('bootstrap injects exact public bind on same service; old host unsupported',()=>{
 const bind=()=>()=>{};let actual;const approval={configureHostPorts:p=>actual=p,registerExternalAnswerer(){}};
 const b=attachDualChannelBootstrap({approval,bindApprovalPresentation:bind});assert.equal(b.supported,true);assert.equal(actual.bindApprovalPresentation,bind);assert.equal(approval.dualChannelPresentationReady,true);b.dispose();assert.equal(approval.dualChannelPresentationReady,undefined);assert.equal(attachDualChannelBootstrap({approval:{}}).supported,false);assert.equal(attachExternalPermissions({approval:{}},{}),null);
});
test('opaque receipt rejects forged cross-board cross-request stale revision and replay',async()=>{
 for(const kind of ['valid','forged','board','request','revision','replay']){
  const board=new NativePermissionBoard(),other=new NativePermissionBoard();let consumed;
  const row=board.open({requestId:'asked',sessionId:'s',workspaceId:'w'},{respond:({authorization,revision,decision})=>{const binding={requestId:kind==='request'?'wrong':'asked',sessionId:'s',decision,revision:kind==='revision'?'wrong':revision};const use=kind==='board'?other:board;consumed=use.consumeResponseReceipt(kind==='forged'?Object.freeze({}):authorization,binding);if(kind==='replay')assert.equal(use.consumeResponseReceipt(authorization,binding),false);return {accepted:consumed,decision};}});
  await board.decide({kind:'user',via:'remote',principal:'owner'},{id:row.id,expectedRevision:row.contentRevision,decision:'approved'});assert.equal(consumed,['valid','replay'].includes(kind));board.dispose();other.dispose();
 }
});
test('external review adapter preserves askedID and validates Board receipt before host settlement',async()=>{
 const board=new NativePermissionBoard();const session={id:'s',header:{workspaceId:'w'}};const agent={id:'a',session};const ctx={agents:{get:()=>agent},approval:{effectivePolicy:()=> 'ask'},linearSessionOrigin:{ownsSession:async()=>true}};
 const adapter=createExternalPermissionAnswerer(ctx,{permissions:board});const req={agent,toolName:'test'};assert.equal(await adapter.matches(req),true);const closed=Promise.withResolvers();let count=0;
 const cap={askedID:'asked',closed:closed.promise,settle(input){assert.equal(adapter.verify(input,req),true);count++;const r={accepted:true,outcome:input.outcome,reason:'decision'};closed.resolve(r);return r;}};
 await adapter.open(req,cap);const row=board.list()[0];assert.equal(row.nativePermission.requestId,'asked');await board.decide({kind:'user',via:'remote',principal:'owner'},{id:row.id,expectedRevision:row.contentRevision,decision:'rejected'});assert.equal(count,1);assert.equal(board.list()[0].nativePermission.state,'rejected');board.dispose();
});
test('closed during hanging open releases adapter, contains settle failure and closes late projection',async()=>{
 const gate=Promise.withResolvers(),closed=Promise.withResolvers();let signal,settles=0;
 const session={id:'s',header:{workspaceId:'w'}},agent={id:'a',session};const ctx={agents:{get:()=>agent},approval:{effectivePolicy:()=> 'ask'},linearSessionOrigin:{ownsSession:async()=>true},workspaceRegistry:{list:()=>[{id:'w',sessionIds:['s']}]}};
 const permissions={consumeResponseReceipt(){},open(_input,control){signal=control.signal;return gate.promise},settle(){settles++;throw Error('projection offline')}};
 const adapter=createExternalPermissionAnswerer(ctx,{permissions});const req={agent,toolName:'t'};const opening=adapter.open(req,{askedID:'ask',closed:closed.promise,invalidate(){}});await new Promise(r=>setImmediate(r));closed.resolve({outcome:'cancelled',reason:'expired'});await opening;assert.equal(signal.aborted,true);assert.equal(settles,1);gate.resolve({});await new Promise(r=>setImmediate(r));assert.equal(settles,2);
});
test('ambiguous and moved workspace fail admission or verification',async()=>{
 let owners=[{id:'w',sessionIds:['s']},{id:'w2',sessionIds:['s']}];const session={id:'s',header:{workspaceId:'w'}},agent={id:'a',session};const ctx={agents:{get:()=>agent},approval:{effectivePolicy:()=> 'ask'},linearSessionOrigin:{ownsSession:async()=>true},workspaceRegistry:{list:()=>owners}};const adapter=createExternalPermissionAnswerer(ctx,{permissions:{consumeResponseReceipt(){return true}}});assert.equal(await adapter.matches({agent}),false);owners=[{id:'w2',sessionIds:['s']}];assert.equal(await adapter.matches({agent}),false);
});
test('unique registry workspace is authoritative when public session header omits workspaceId',async()=>{
 const session={id:'s',header:{}},agent={id:'a',session};let owners=[{id:'w',sessionIds:['s']}];const board=new NativePermissionBoard();const ctx={agents:{get:()=>agent},approval:{effectivePolicy:()=> 'ask'},linearSessionOrigin:{ownsSession:async()=>true},workspaceRegistry:{list:()=>owners}};const adapter=createExternalPermissionAnswerer(ctx,{permissions:board});assert.equal(await adapter.matches({agent}),true);const closed=Promise.withResolvers();await adapter.open({agent,toolName:'test'},{askedID:'asked',closed:closed.promise,invalidate(){}});assert.equal(board.list()[0].workspaceId,'w');session.header.workspaceId='conflict';assert.equal(await adapter.matches({agent}),false);delete session.header.workspaceId;owners=[];assert.equal(await adapter.matches({agent}),false);closed.resolve({outcome:'cancelled'});await new Promise(r=>setImmediate(r));board.dispose();
});
test('bootstrap dispose unregisters all owned adapters before clearing readiness',()=>{
 const order=[];const approval={configureHostPorts(){},registerExternalAnswerer(){return()=>{order.push(approval.dualChannelPresentationReady)}}};const original=approval.registerExternalAnswerer;const b=attachDualChannelBootstrap({approval,bindApprovalPresentation(){}});approval.registerExternalAnswerer({});b.dispose();assert.deepEqual(order,[true]);assert.equal(approval.registerExternalAnswerer,original);assert.equal(approval.dualChannelPresentationReady,undefined);
});
