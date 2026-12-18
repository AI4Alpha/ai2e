import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mountLegacySettingsIcon, settingsSvg, registerSettingsIcon } from '../src/settings-icon.js';
const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom');
const React = require('react');
const Icon = ({size}) => React.createElement('svg', {width:size,height:size,viewBox:'0 0 24 24',stroke:'currentColor'}, React.createElement('path',{d:'M2 2h20'}));
const markup = label => '<div data-shortcut-modal="settings" role="dialog" aria-modal="true"><nav class="_77Pn0W_nav"><div class="_77Pn0W_navList"><button type="button" class="_77Pn0W_navCell"><svg class="_77Pn0W_navIcon" width="16" height="16"></svg><span class="_77Pn0W_navLabel">'+label+'</span></button></div></nav></div>';
function fixture(html=markup('业务')) {
 const dom=new JSDOM('<body>'+html+'</body>');let label='业务',entries=[{options:{id:'business',label:()=>label}}];const calls=[],listeners={};
 const ctx={slots:{entries:()=>entries,subscribe:(key,fn)=>{listeners.slot=fn;return()=>calls.push('slot')}},locale:{subscribe:fn=>{listeners.locale=fn;return()=>calls.push('locale')}}};
 return {dom,ctx,calls,listeners,setLabel:v=>label=v,setEntries:v=>entries=v,doc:dom.window.document};
}
const tick=()=>new Promise(r=>setImmediate(r));
test('rc.4 attaches only inert 16px SVG and preserves native navigation/cleanup',async()=>{
 const f=fixture(),button=f.doc.querySelector('button'),native=button.firstElementChild;let clicks=0;button.onclick=()=>clicks++;
 const off=mountLegacySettingsIcon(f.ctx,'business',Icon,f.doc,'0.2.1-rc.4');await tick();
 assert.equal(f.doc.querySelectorAll('[data-workbench-settings-icon]').length,1);assert.equal(native.style.display,'none');
 const own=button.firstElementChild;assert.equal(own.getAttribute('width'),'16');assert.equal(own.getAttribute('stroke'),'currentColor');assert.equal(own.getAttribute('aria-hidden'),'true');button.click();assert.equal(clicks,1);
 native.style.opacity='.5';off();assert.equal(button.children.length,2);assert.equal(native.style.display,'');assert.equal(native.style.opacity,'0.5');assert.deepEqual(f.calls,['locale','slot']);await tick();assert.equal(button.children.length,2);f.dom.window.close();
});
test('late dialog, reopen, locale, collision, registration withdrawal and DOM reuse',async()=>{
 const f=fixture('');const off=mountLegacySettingsIcon(f.ctx,'business',Icon,f.doc,'0.2.1-rc.4');
 f.doc.body.innerHTML=markup('业务');await tick();assert.equal(f.doc.querySelectorAll('[data-workbench-settings-icon]').length,1);
 f.setLabel('Business');f.listeners.locale();assert.equal(f.doc.querySelectorAll('[data-workbench-settings-icon]').length,0);
 f.doc.querySelector('span').textContent='Business';await tick();assert.equal(f.doc.querySelectorAll('[data-workbench-settings-icon]').length,1);
 f.setEntries([{options:{id:'business',label:'Business'}},{options:{id:'third-party',label:'Business'}}]);f.listeners.slot();assert.equal(f.doc.querySelectorAll('[data-workbench-settings-icon]').length,0);
 f.setEntries([{options:{id:'business',label:'Business'}}]);f.listeners.slot();assert.equal(f.doc.querySelectorAll('[data-workbench-settings-icon]').length,1);
 f.doc.querySelector('button').className='unrelated';await tick();assert.equal(f.doc.querySelectorAll('[data-workbench-settings-icon]').length,0);
 f.doc.body.innerHTML='';await tick();f.doc.body.innerHTML=markup('Business');await tick();assert.equal(f.doc.querySelectorAll('[data-workbench-settings-icon]').length,1);
 f.setEntries([]);f.listeners.slot();assert.equal(f.doc.querySelectorAll('[data-workbench-settings-icon]').length,0);off();f.dom.window.close();
});
test('unknown host/structure and SVG failures leave host untouched',()=>{
 for(const version of ['','0.2.1-rc.3','0.2.2']){const f=fixture();mountLegacySettingsIcon(f.ctx,'business',Icon,f.doc,version)();assert.equal(f.doc.querySelectorAll('[data-workbench-settings-icon]').length,0);f.dom.window.close();}
 const f=fixture();const off=mountLegacySettingsIcon(f.ctx,'business',()=>React.createElement('svg',{onClick(){}}),f.doc,'0.2.1-rc.4');assert.equal(f.doc.querySelector('svg').style.display,'');off();
 assert.throws(()=>settingsSvg(f.doc,()=>React.createElement('script')));f.dom.window.close();
});
test('CAS cleanup preserves newer host display and partial subscriptions release',()=>{
 const f=fixture();const off=mountLegacySettingsIcon(f.ctx,'business',Icon,f.doc,'0.2.1-rc.4');const native=f.doc.querySelector('svg._77Pn0W_navIcon');native.style.display='inline';off();assert.equal(native.style.display,'inline');
 f.ctx.locale.subscribe=()=>{throw Error('unavailable')};mountLegacySettingsIcon(f.ctx,'business',Icon,f.doc,'0.2.1-rc.4');assert.equal(f.calls.filter(x=>x==='slot').length,2);f.dom.window.close();
});
test('overlapping reapply recovers when old owner disposes and structural mutation revokes',async()=>{
 const f=fixture();const old=mountLegacySettingsIcon(f.ctx,'business',Icon,f.doc,'0.2.1-rc.4');const next=mountLegacySettingsIcon(f.ctx,'business',Icon,f.doc,'0.2.1-rc.4');old();await tick();assert.equal(f.doc.querySelectorAll('[data-workbench-settings-icon]').length,1);
 f.doc.querySelector('button').append(f.doc.createElement('i'));await tick();assert.equal(f.doc.querySelectorAll('[data-workbench-settings-icon]').length,0);next();f.dom.window.close();
});
test('new hosts use optional public slot without DOM',()=>{
 globalThis.window={__DSH_BOOT__:{release:{version:'0.2.2-rc.1'}}};let called=0;registerSettingsIcon({slots:{inject:(key,fn)=>{assert.equal(key,'settings.section.icon');fn()},register:(meta,icon)=>{assert.equal(meta.id,'business');assert.equal(icon,Icon);called++}}},'business',Icon);assert.equal(called,1);delete globalThis.window;
});
