import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDomJournal, normalizeNavigation, PANEL_GROUP, PANEL_ORDER } from '../src/navigation.js';
test('live stable identity, duplicate registration and missing optional capabilities', () => {
 const ids = [...PANEL_GROUP,...PANEL_ORDER], entries = ids.map(id => ({id,label:id}));
 let state = normalizeNavigation({entries:[...entries,entries[0]],mainIds:ids}); assert.equal(state.panels.length,4);assert.equal(state.rows.length,4);
 state=normalizeNavigation({entries,mainIds:ids.filter(id=>!['mnemon','schedules','dsh-context'].includes(id))});assert.equal(state.panels.length,4);assert.equal(state.rows.length,2);
 assert.deepEqual(normalizeNavigation().panels,[]);assert.deepEqual(normalizeNavigation({entries,mainIds:[]}).rows,[]);
 const distinct=normalizeNavigation({entries:[{id:PANEL_GROUP[0],label:'same'},{id:PANEL_GROUP[1],label:'same'}],mainIds:PANEL_GROUP});assert.equal(distinct.panels.length,2);
 const conflict=normalizeNavigation({entries:[{id:PANEL_GROUP[0],label:'a'},{id:PANEL_GROUP[0],label:'b'}],mainIds:PANEL_GROUP});assert.deepEqual(conflict.panels,[]);assert.deepEqual(conflict.conflicts,[PANEL_GROUP[0]]);
});
test('capability changes recompute deterministically without retaining late stale items', () => {
 const row={id:PANEL_GROUP[0],label:'experiment'},late={id:'mnemon',label:'memory'};
 assert.equal(normalizeNavigation({entries:[row],mainIds:[row.id]}).rows.length,0);
 assert.equal(normalizeNavigation({entries:[row,late],mainIds:[row.id,late.id]}).rows.length,1);
 assert.equal(normalizeNavigation({entries:[row,late],mainIds:[row.id]}).rows.length,0);
});
const element=initial=>{const attrs=new Map(Object.entries(initial));return {getAttribute:k=>attrs.has(k)?attrs.get(k):null,setAttribute:(k,v)=>attrs.set(k,String(v)),removeAttribute:k=>attrs.delete(k)}};
test('journal repeated writes restore original values and absent attributes', () => {
 const e=element({style:'display:block'}),j=createDomJournal();j.write(e,'style','display:none');j.write(e,'style','display:none;order:1');j.write(e,'disabled','');j.dispose();assert.equal(e.getAttribute('style'),'display:block');assert.equal(e.getAttribute('disabled'),null);j.dispose();
});
test('journal preserves later React/user writes, including between owned updates', () => {
 const e=element({style:'a'}),j=createDomJournal();j.write(e,'style','b');e.setAttribute('style','user');j.dispose();assert.equal(e.getAttribute('style'),'user');
 j.write(e,'style','b');e.setAttribute('style','react');j.write(e,'style','c');j.dispose();assert.equal(e.getAttribute('style'),'react');
});
