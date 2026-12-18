import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url),React=require('react'),{JSDOM}=require('jsdom')
const {ReviewPopup}=require('../client/src/popup-view'),{createPopupQueue}=require('../client/src/popup-queue'),{zh}=require('../client/src/i18n')
test('unchanged successful periodic reads tick cooldown expiry without replacing feed; UI timer cleans up',async t=>{
 const dom=new JSDOM('<div id="root"></div>',{url:'http://fixture.invalid'}),names=['window','document','IS_REACT_ACT_ENVIRONMENT','setInterval','clearInterval'];const saved=new Map(names.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]))
 let timer,cleared=0,time=0,raw=''
 Object.defineProperties(globalThis,{window:{configurable:true,value:dom.window},document:{configurable:true,value:dom.window.document},IS_REACT_ACT_ENVIRONMENT:{configurable:true,value:true},setInterval:{configurable:true,value:fn=>{timer=fn;return 1}},clearInterval:{configurable:true,value:()=>{cleared++}}})
 const q=createPopupQueue({storage:{getItem:()=>raw,setItem:(_k,v)=>{raw=v}},now:()=>time})
 const row=rev=>({id:'a',workspaceId:'w',contentRevision:rev,round:1,status:'pending',title:'a',updatedAt:'2026-01-01T00:00:00Z'})
 q.ingest([row('v1')]);q.enterComplete(q.getSnapshot().token);q.dismiss(q.getSnapshot().token);q.exitComplete(q.getSnapshot().token);q.ingest([row('v1')])
 assert.equal(q.getSnapshot().current,null)
 const api={listReviews:async()=>({ok:true,value:{reviews:[row('v1')]}}),getReview:async()=>({ok:true,value:{review:{...row('v2'),rounds:[{content:'updated',risk:{level:'normal',tags:[]}}]}}})}
 const {createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
 t.after(async()=>{await React.act(async()=>root.unmount());q.destroy();dom.window.close();for(const [k,v]of saved){if(v)Object.defineProperty(globalThis,k,v);else delete globalThis[k]}})
 await React.act(async()=>root.render(React.createElement(ReviewPopup,{queue:q,api,tBound:k=>zh[k]||k,onSnapshot:()=>false,storageKey:'test'})))
 time=15*60000-1;await React.act(async()=>{timer();await new Promise(r=>setImmediate(r))});assert.equal(q.getSnapshot().current,null)
 time=15*60000;await React.act(async()=>{timer();await new Promise(r=>setImmediate(r))});assert.equal(q.getSnapshot().current,null,'expired consumed revision stays silent')
 await React.act(async()=>q.ingest([row('v2')]));assert.equal(q.getSnapshot().current.contentRevision,'v2')
 await React.act(async()=>root.unmount());assert.equal(cleared,1)
})
test('unchanged successful periodic reads release latest new revision at exact expiry',async t=>{
 const dom=new JSDOM('<div id="root"></div>',{url:'http://fixture.invalid'}),names=['window','document','IS_REACT_ACT_ENVIRONMENT','setInterval','clearInterval'];const saved=new Map(names.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]))
 let timer,cleared=0,time=0,raw=''
 Object.defineProperties(globalThis,{window:{configurable:true,value:dom.window},document:{configurable:true,value:dom.window.document},IS_REACT_ACT_ENVIRONMENT:{configurable:true,value:true},setInterval:{configurable:true,value:fn=>{timer=fn;return 1}},clearInterval:{configurable:true,value:()=>{cleared++}}})
 const q=createPopupQueue({storage:{getItem:()=>raw,setItem:(_k,v)=>{raw=v}},now:()=>time})
 const row=rev=>({id:'a',workspaceId:'w',contentRevision:rev,round:1,status:'pending',title:'a',updatedAt:'2026-01-01T00:00:00Z'})
 q.ingest([row('v1')]);q.enterComplete(q.getSnapshot().token);q.dismiss(q.getSnapshot().token);q.exitComplete(q.getSnapshot().token);q.ingest([row('v2')])
 assert.equal(q.getSnapshot().current,null)
 const api={listReviews:async()=>({ok:true,value:{reviews:[row('v2')]}}),getReview:async()=>({ok:true,value:{review:{...row('v2'),rounds:[{content:'updated',risk:{level:'normal',tags:[]}}]}}})}
 const {createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
 t.after(async()=>{await React.act(async()=>root.unmount());q.destroy();dom.window.close();for(const [k,v]of saved){if(v)Object.defineProperty(globalThis,k,v);else delete globalThis[k]}})
 await React.act(async()=>root.render(React.createElement(ReviewPopup,{queue:q,api,tBound:k=>zh[k]||k,onSnapshot:()=>false,storageKey:'test'})))
 time=15*60000-1;await React.act(async()=>{timer();await new Promise(r=>setImmediate(r))});assert.equal(q.getSnapshot().current,null)
 time=15*60000;await React.act(async()=>{timer();await new Promise(r=>setImmediate(r))});assert.equal(q.getSnapshot().current.contentRevision,'v2')
 await React.act(async()=>root.unmount());assert.equal(cleared,1)
})
