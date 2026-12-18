import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { settingsSvg } from '../src/settings-icon.js';
const require=createRequire(import.meta.url), React=require('react'), {JSDOM}=require('jsdom');
// 只检查本项目里存在的插件。
export const plugins=['workbench','linear-agent','config-board','review','experiment-board','architecture-map','workflow','account','image-limits','workbench-patches','sidebar-organizer'].filter(name=>fs.existsSync(new URL('../../'+name+'/package.json',import.meta.url)));
export async function captureIcons() {
 const all=[];
 for(const name of plugins){
  const file=new URL('../../'+name+(name==='sidebar-organizer'?'/lib/client.js':'/client.js'),import.meta.url);
  let entry;const cleanups=[],rows=[];
  const win={__DSH_BOOT__:{release:{version:'0.2.2-rc.1'}},__ModuleLoader__:{load:e=>entry=e}};
  const noop=()=>{};win.addEventListener=noop;win.removeEventListener=noop;win.setTimeout=()=>0;win.clearTimeout=noop;win.setInterval=()=>0;win.clearInterval=noop;win.requestAnimationFrame=()=>0;win.cancelAnimationFrame=noop;win.localStorage={getItem:()=>null,setItem:noop};const store={getSnapshot:()=>({}),subscribe:()=>noop};
  const ctx={locale:{register:()=>noop,bind:()=>key=>key,subscribe:()=>noop},effect:f=>{const off=f();if(typeof off==='function')cleanups.push(off);return off},reflect:{provide:()=>noop},layout:{panelInfo:store,selectPanel:noop},get:n=>n.startsWith('remote.')?{}:undefined,on:()=>noop,inject:noop,remote:{$mount:async()=>{}},slots:{entries:()=>[],entriesOfSlot:()=>[],subscribe:()=>noop,inject:(n,f)=>{const value=f();if(typeof value==='function')cleanups.push(value);else if(value?.next)for(const off of value)if(typeof off==='function')cleanups.push(off)},register:(options,component)=>{rows.push({options,component});return noop}}};
  const dom=new JSDOM('<html lang="zh"><head></head><body></body></html>');const doc=dom.window.document;
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{window:win,document:doc,console:{info:noop,warn:noop,error:noop},setTimeout:()=>0,clearTimeout:noop,setInterval:()=>0,clearInterval:noop,queueMicrotask:noop,AbortController,fetch:async()=>({ok:false,json:async()=>({})}),MutationObserver:class{observe(){}disconnect(){}},globalThis:win});
  const plugin=entry.factory(n=>n==='react'?React:n==='react-dom'?{createPortal:noop}:{});
  await plugin.apply(ctx);
  for(const row of rows.filter(r=>r.options.name==='settings.section.icon'))all.push({name,id:row.options.id,Icon:row.component});
  for(const off of cleanups.reverse())try{off()}catch{}
  dom.window.close();
 }
 return all;
}
test('generated clients reuse icons only for their current owned settings sections',async()=>{
 const icons=await captureIcons();
 // GitHub settings moved to Workbench; config-board no longer owns a settings section.
 assert.deepEqual(icons.map(x=>x.name).sort(),plugins.filter(name=>name!=='config-board').sort());
 const dom=new JSDOM();for(const {name,Icon} of icons){const svg=settingsSvg(dom.window.document,Icon);assert.equal(svg.localName,'svg',name);assert.equal(svg.getAttribute('width'),'16',name);assert.ok(svg.children.length,name);}dom.window.close();
});
