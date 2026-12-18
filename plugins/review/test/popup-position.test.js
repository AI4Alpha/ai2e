import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require=createRequire(import.meta.url),{JSDOM}=require('jsdom')
const {measurePopup,observePopupPosition}=require('../client/src/popup-position')
function fixture(){
 const dom=new JSDOM('<body><div data-conversation-content data-conversation-session="s"><div data-composer-seat><div data-composer-card></div></div></div><div data-shell-bottom></div><div id="overlay"><div id="popup"></div></div></body>')
 const doc=dom.window.document,overlay=doc.querySelector('#overlay'),popup=doc.querySelector('#popup'),card=doc.querySelector('[data-composer-card]'),bar=doc.querySelector('[data-shell-bottom]')
 overlay.getBoundingClientRect=()=>({left:0,right:1440,top:0,bottom:900,width:1440,height:900})
 card.getBoundingClientRect=()=>({left:200,right:1040,top:700,bottom:870,width:840,height:170})
 bar.getBoundingClientRect=()=>({left:0,right:1440,top:880,bottom:900,width:1440,height:20})
 return {dom,doc,overlay,popup,card,bar}
}
test('balanced width ignores composer geometry while bottom follows the shell bar',()=>{
 const f=fixture();assert.deepEqual(measurePopup(f),{width:400,bottom:20,mode:'balanced'})
 f.card.getBoundingClientRect=()=>({left:0,right:1400,top:700,bottom:800,width:1400,height:100})
 assert.equal(measurePopup(f).width,400)
 f.card.remove();assert.equal(measurePopup(f).width,400);f.dom.window.close()
})
test('hidden ambiguous and missing bottom bars fall back without mutating Host DOM',async()=>{
 const f=fixture();let resize,disconnected=0
 f.dom.window.ResizeObserver=class{constructor(fn){resize=fn}observe(){}disconnect(){disconnected++}}
 const stop=observePopupPosition(f.popup,{doc:f.doc})
 assert.equal(f.popup.style.getPropertyValue('--review-popup-width'),'400px')
 f.bar.getBoundingClientRect=()=>({left:0,right:1440,top:860,bottom:900,width:1440,height:40})
 resize();await new Promise(r=>setImmediate(r));assert.equal(f.popup.style.getPropertyValue('--review-popup-bottom'),'40px')
 const clone=f.bar.cloneNode();clone.getBoundingClientRect=f.bar.getBoundingClientRect;f.bar.parentNode.append(clone)
 await new Promise(r=>setImmediate(r));assert.equal(f.popup.style.getPropertyValue('--review-popup-bottom'),'20px')
 clone.remove();f.bar.style.display='none';resize();await new Promise(r=>setImmediate(r));assert.equal(f.popup.style.getPropertyValue('--review-popup-bottom'),'20px')
 assert.equal(f.card.getAttribute('style'),null)
 stop();f.bar.style.display='';resize();await new Promise(r=>setImmediate(r))
 assert.equal(f.popup.style.getPropertyValue('--review-popup-bottom'),'20px');assert.equal(disconnected,1);f.dom.window.close()
})
