import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createWbLoadStatus,loadStatusModel} from '../src/wb-load-status.js';
const require=createRequire(import.meta.url),React=require('react'),{JSDOM}=require('jsdom');
test('load status normalizes timestamps and never projects sensitive errors',()=>{
 assert.equal(loadStatusModel({updatedAt:'invalid'}).updatedAt,null);
 assert.equal(loadStatusModel({updatedAt:Infinity}).updatedAt,null);
 for (const updatedAt of [Number.MAX_VALUE, 8640000000000001, -Number.MAX_VALUE]) assert.equal(loadStatusModel({updatedAt}).updatedAt,null);
 assert.equal(loadStatusModel({updatedAt:8640000000000000}).updatedAt,new Date(8640000000000000).toISOString());
 assert.equal(loadStatusModel({updatedAt:1796000000000}).updatedAt,new Date(1796000000000).toISOString());
 assert.deepEqual(loadStatusModel({error:{message:'secret'},value:{token:'secret'}}),{error:true,stale:false,refreshing:false,updatedAt:null});
});
test('fixed DOM slot hides short refresh, delays slow refresh, holds it, and retries safely',async ctx=>{
 const dom=new JSDOM('<div id="root"></div>'),saved=new Map(['window','document','IS_REACT_ACT_ENVIRONMENT'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
 for(const[k,v]of Object.entries({window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,k,{value:v,configurable:true});
 const root=require('react-dom/client').createRoot(document.getElementById('root')),Status=createWbLoadStatus(React);ctx.after(async()=>{await React.act(async()=>root.unmount());dom.window.close();for(const[k,v]of saved){if(v)Object.defineProperty(globalThis,k,v);else delete globalThis[k];}});
 const t=k=>k;let retries=0;const render=async load=>React.act(async()=>root.render(React.createElement(Status,{t,load:{reload:()=>retries++,...load}}))),wait=async ms=>React.act(async()=>new Promise(r=>setTimeout(r,ms)));
 await render({});const slot=document.querySelector('.wb-load-status');assert.equal(slot.style.height,'28px');
 await render({refreshing:true});assert.equal(slot.textContent,'');await render({});await wait(220);assert.equal(slot.textContent,'');
 await render({refreshing:true});await wait(220);assert.match(slot.textContent,/load.refreshing/);
 await render({});assert.match(slot.textContent,/load.refreshing/);await wait(420);assert.equal(slot.textContent,'');
 await render({error:{message:'secret'},stale:true,refreshing:true});assert.equal(slot.querySelector('button').disabled,true);assert.doesNotMatch(slot.textContent,/secret/);
 await render({error:{message:'secret'},stale:true});await React.act(async()=>slot.querySelector('button').click());assert.equal(retries,1);assert.equal(document.querySelector('.wb-load-status'),slot);
});
