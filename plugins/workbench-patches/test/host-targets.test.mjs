import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planHostTarget,authorizeCliTarget,validateCliGrant} from '../maintenance/host-targets.mjs';
import {main} from '../maintenance/apply.mjs';
test('fixed target plans never accept arbitrary roots or forged grants',()=>{
 assert.throws(()=>planHostTarget('/tmp/root'),/unknown-host-target/);
 assert.throws(()=>authorizeCliTarget({target:'cli-web',optIn:false}),/host-opt-in/);
 assert.throws(()=>validateCliGrant({},'/tmp/root'),/target-grant/);
 assert.throws(()=>main(['--host-target','cli-web','--root','/tmp','--plan']));
});
