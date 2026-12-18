import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {parseHostArchive} from '../maintenance/isolated-host.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
const maintenance=path.join(here,'../maintenance');
const sha=b=>createHash('sha256').update(b).digest('hex');
function run(cmd,args,options={}) {const r=spawnSync(cmd,args,{encoding:'utf8',...options});assert.equal(r.status,0,r.stdout+r.stderr);return r.stdout;}
test('desktop fixed archives: identity, complete members, exact patch, main contracts, reverse',{skip:process.env.DESKTOP_APPROVAL_VERIFY!=='1'?'Set DESKTOP_APPROVAL_VERIFY=1; optional DESKTOP_APPROVAL_ARCHIVE_DIR provides pinned offline tgz files':false},async()=>{
 const metadata=JSON.parse(await fs.readFile(path.join(maintenance,'desktop-approval-source.json')));
 const patch=await fs.readFile(path.join(maintenance,metadata.patch));assert.equal(sha(patch),metadata.patchSha256);
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'desktop-approval-check-'));
 try {
  for(const p of metadata.packages){
   let bytes;
   if(process.env.DESKTOP_APPROVAL_ARCHIVE_DIR) bytes=await fs.readFile(path.join(process.env.DESKTOP_APPROVAL_ARCHIVE_DIR,p.pkg.split('/')[1]+'-0.2.1-rc.4.tgz'));
   else {const response=await fetch(p.tarball,{signal:AbortSignal.timeout(30000)});assert.equal(response.ok,true);bytes=Buffer.from(await response.arrayBuffer());}
   assert.equal(sha(bytes),p.sha256);assert.equal('sha512-'+createHash('sha512').update(bytes).digest('base64'),p.integrity);
   const files=parseHostArchive(bytes);assert.deepEqual(Object.keys(files).sort(),Object.keys(p.members).sort());
   const pkg=JSON.parse(files['package.json']);assert.equal(pkg.name,p.pkg);assert.equal(pkg.version,'0.2.1-rc.4');assert.equal(pkg.license,'MIT');
   const dir=path.join(root,p.pkg.split('/')[1]);for(const [name,body]of Object.entries(files)){assert.equal(sha(body),p.members[name]);await fs.mkdir(path.dirname(path.join(dir,name)),{recursive:true});await fs.writeFile(path.join(dir,name),body);}
  }
  run('patch',['--batch','--fuzz=0','-p0','-d',root,'--input='+path.join(maintenance,metadata.patch)]);
  for(const p of metadata.packages){const dir=path.join(root,p.pkg.split('/')[1]);for(const [file,h]of Object.entries(p.hashes))assert.equal(sha(await fs.readFile(path.join(dir,file))),h.patchedSha256,p.pkg+'/'+file);assert.equal(sha(await fs.readFile(path.join(dir,'LICENSE'))),p.members.LICENSE);run(process.execPath,['--check',path.join(dir,'lib/index.js')]);await fs.mkdir(path.join(root,'fixture',p.pkg.split('/')[1]),{recursive:true});await fs.cp(dir,path.join(root,'fixture',p.pkg.split('/')[1],'package'),{recursive:true});}
  console.log(run(process.execPath,['--test',path.join(here,'desktop-approval-integration.test.mjs')],{env:{...process.env,DESKTOP_APPROVAL_SOURCE_ROOT:path.join(root,'fixture')}}));
  run('patch',['--batch','--fuzz=0','-R','-p0','-d',root,'--input='+path.join(maintenance,metadata.patch)]);
  for(const p of metadata.packages){const dir=path.join(root,p.pkg.split('/')[1]);for(const [file,h]of Object.entries(p.members))assert.equal(sha(await fs.readFile(path.join(dir,file))),h);for(const [file,h]of Object.entries(p.hashes))if(h.sha256===null)await assert.rejects(fs.stat(path.join(dir,file)),{code:'ENOENT'});}
 } finally {await fs.rm(root,{recursive:true,force:true});}
});
