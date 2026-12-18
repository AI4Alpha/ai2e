import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {WB_CSS} from '../../ui-kit/src/wb-css.js';
const client=readFileSync(new URL('../lib/client.js',import.meta.url),'utf8');
test('native row keys share the exact global settings form, no storage fork',()=>{
 const start=client.indexOf('    for (const bundle of ["@dsh-local/workbench", PLUGIN_ID])');
 const end=client.indexOf('    try {',start);const entries=[], SettingsPage=()=>null;
 vm.runInNewContext(client.slice(start,end),{PLUGIN_ID:'dsh-sidebar-organizer',REGISTRANT:{},SettingsPage,ctx:{slots:{inject:(_n,f)=>f(),register:(meta,form)=>{entries.push({meta,form});return()=>{}}}}});
 assert.deepEqual(entries.map(x=>x.meta.key),['@dsh-local/workbench#sidebar-organizer','dsh-sidebar-organizer#sidebar-organizer']);
 assert.ok(entries.every(x=>x.form===SettingsPage));
});
test('bundled wb controls match source; empty groups are omitted and feedback owns a stable slot',()=>{
 const begin=client.indexOf('const WB_CONTROLS_CSS = ')+24;
 const end=client.indexOf(';\n/* workbench-controls:end */',begin);
 assert.equal(JSON.parse(client.slice(begin,end)),WB_CSS);
 assert.match(client,/if \(!rows.length\) return null/);
 assert.match(client,/min-height: 18px/);
 assert.match(client,/width: 36px;\n  height: 20px/);
 assert.match(client,/"aria-label": props.titleOn/);
});
