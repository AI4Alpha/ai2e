import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url), React=require('react'), {createRoot}=require('react-dom/client'), {JSDOM}=require('jsdom');
test('actual native key dialog focuses contained control, locks busy Escape and restores invoker',async()=>{
 const dom=new JSDOM('<button id="invoke">Budget</button><div id="root"></div>',{pretendToBeVisual:true});
 const previous={window:globalThis.window,document:globalThis.document,HTMLElement:globalThis.HTMLElement,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT};
 Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
 // jsdom lacks the browser dialog engine: emulate only its show/close focus contract.
 dom.window.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');this.querySelector('button')?.focus()};
 dom.window.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open')};
 const src=fs.readFileSync(new URL('../src/ai2e-account-page.src.js',import.meta.url),'utf8');
 const body=src.slice(src.indexOf('    function KeyDialog('),src.indexOf('    /** Modal budget editor'));
 const ctx=vm.createContext({React,h:React.createElement,document:dom.window.document});vm.runInContext(body+';globalThis.KeyDialog=KeyDialog',ctx);
 const root=createRoot(document.getElementById('root'));const invoker=document.getElementById('invoke');invoker.focus();let closed=0;
 try{
  await React.act(async()=>root.render(React.createElement(ctx.KeyDialog,{title:'Budget',onClose:()=>closed++,busy:false},React.createElement('button',null,'Cancel'))));
  assert.equal(document.activeElement.textContent,'Cancel');assert.equal(document.querySelector('dialog').getAttribute('aria-label'),'Budget');
  await React.act(async()=>{const event=new dom.window.Event('cancel',{bubbles:false,cancelable:true});document.querySelector('dialog').dispatchEvent(event);assert.ok(event.defaultPrevented)});assert.equal(closed,1);
  await React.act(async()=>root.render(React.createElement(ctx.KeyDialog,{title:'Budget',onClose:()=>closed++,busy:true},React.createElement('button',null,'Cancel'))));
  await React.act(async()=>document.querySelector('dialog').dispatchEvent(new dom.window.Event('cancel',{cancelable:true})));assert.equal(closed,1);
  await React.act(async()=>root.unmount());assert.equal(document.activeElement,invoker);
 }finally{dom.window.close();Object.assign(globalThis,previous)}
});
