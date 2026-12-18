import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, statSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInstallationSettings, readSettings, validateSettings, handleSettingsRequest, settingsFile } from '../lib/installation-settings.js';

test('owner settings: whitelist, traversal, shape, permissions, reload and preserved data', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'architecture-map-settings-')); t.after(() => rmSync(dir, {recursive:true,force:true}));
  const file = join(dir, 'private', 'installation-settings.json');
  const target = join(dir, 'data'); writeFileSync(target, 'original data', {mode:0o700});
  const current = {root:dir, python:null};
  const values = {python:target};
  const settings = createInstallationSettings(current, {file});
  assert.deepEqual(settings.snapshot().current,current);
  assert.throws(() => validateSettings({root:dir}), /设置无效/);
  for (const value of ['relative', '/tmp/../etc/passwd', '/tmp/missing-file', 'https://x/token', '/a\u0000b']) assert.throws(() => validateSettings({python:value}));
  assert.throws(() => validateSettings({token:'secret'}));
  assert.throws(() => validateSettings([]));
  const result = settings.save(values);
  assert.equal(result.applied,false); assert.equal(result.reloadRequired,true);
  assert.deepEqual(result.current,current,'active resources remain unchanged before unload');
  assert.match(result.message,/尚未应用/);
  assert.equal(statSync(file).mode & 0o777,0o600); assert.equal(statSync(join(dir,'private')).mode & 0o777,0o700);
  assert.equal(readFileSync(target,'utf8'),'original data'); assert.deepEqual(readdirSync(join(dir,'private')),['installation-settings.json']);
  const effective = {...current,...readSettings(file)};
  const restarted = createInstallationSettings(effective,{file});
  assert.equal(restarted.snapshot().reloadRequired,false);
  assert.equal(effective.python,target);
  assert.equal(effective.root,dir);
  assert.equal(settingsFile({DSH_HOME:dir}),join(dir,'architecture-map','installation-settings.json'));
  const request = body => new Request('http://host/api/architecture-map/settings',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await handleSettingsRequest(settings,request({op:'save',values:{token:'secret'}}))).status,400);
  assert.equal((await handleSettingsRequest(settings,request({op:'save',values,extra:true}))).status,400);
  assert.equal((await handleSettingsRequest(settings,request({op:'read'}))).status,200);
  const error = await (await handleSettingsRequest(settings,request({op:'save',values:{python:'/private/invalid/path'}}))).text();
  assert.ok(!error.includes('/private/invalid/path'));
  const link = join(dir,'link.json'); symlinkSync(target,link); assert.throws(() => readSettings(link));
});

test('Host reload adopts saved values, keeps data roots and owner-only exact route', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'architecture-map-reload-')); t.after(() => rmSync(dir,{recursive:true,force:true}));
  const before=process.env.DSH_HOME; process.env.DSH_HOME=join(dir,'dsh'); t.after(()=>{if(before===undefined)delete process.env.DSH_HOME;else process.env.DSH_HOME=before;});
  const {apply}=await import('../index.js'); const effects=[];
  const start=config=>{const routes=[];const services={connection:{fetch:{register:r=>{routes.push(r);return ()=>routes.splice(routes.indexOf(r),1);}}}};
    const ctx={logger:{warn(){}},effect:fn=>{const d=fn();if(typeof d==='function')effects.push(d);},get:()=>undefined,inject(names,cb){if(names.every(n=>n in services))cb({...ctx,...services});}};
    apply(ctx,config);return routes;};
  t.after(async()=>{for(const d of effects.reverse())await d();});
  const call=async(routes,path,body,principal='owner')=>{const route=routes.find(r=>r.path===path);assert.ok(route);assert.deepEqual(route.methods,['POST']);assert.equal(route.requestBody,'buffered');assert.equal(route.allowNonOwner,undefined);
    // Connection exact routes enforce this before handler dispatch (public README:49); no plugin bypass is registered.
    if(principal!=='owner')return new Response('forbidden',{status:403});
    return route.fetch(new Request('http://h'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));};
  const config={root:join(dir,'graphs'),python:'/bin/sh'};const first=start(config);
  const saved=await(await call(first,'/api/architecture-map/settings',{op:'save',values:{python:'/bin/ls'}})).json();
  assert.equal(saved.current.python,'/bin/sh');assert.equal(saved.saved.python,'/bin/ls');assert.equal(saved.applied,false);
  const second=start(config);const active=await(await call(second,'/api/architecture-map/settings',{op:'read'})).json();
  assert.equal(active.current.python,'/bin/ls');assert.equal(active.current.root,config.root);assert.equal(active.reloadRequired,false);
  assert.equal((await call(first,'/api/architecture-map/settings',{op:'save',values:{}},'guest')).status,403);
});
