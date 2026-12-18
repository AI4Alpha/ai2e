import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const source=readFileSync(new URL('../../ui-kit/src/settings-icon.js',import.meta.url),'utf8').replace(/^export /gm, '') + '\nmodule.exports = { registerSettingsIcon };';
test('business icon uses public identity and gracefully degrades on rc4 or absent slot',()=>{
 for(const version of ['0.2.1-rc.4','0.2.2-rc.1','0.3.0']) {
  const box={module:{exports:{}},window:{__DSH_BOOT__:{release:{version}}}};vm.runInNewContext(source,box);
  const entries=[], Icon=()=>null;let off;
  box.module.exports.registerSettingsIcon({slots:{inject:(slot,fn)=>{assert.equal(slot,'settings.section.icon');off=fn()},register:(meta,comp)=>{entries.push({meta,comp});return()=>entries.pop()}}},'business',Icon);
  assert.equal(entries.length,version==='0.2.1-rc.4'?0:1);
  if(entries.length){assert.equal(entries[0].meta.id,'business');assert.equal(entries[0].comp,Icon);off();assert.equal(entries.length,0)}
 }
 const box={module:{exports:{}},window:{}};vm.runInNewContext(source,box);
 assert.doesNotThrow(()=>box.module.exports.registerSettingsIcon({slots:{inject(){throw Error('unknown slot')}}},'business',()=>null));
});
