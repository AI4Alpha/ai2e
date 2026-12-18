import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {parseHostArchive} from './isolated-host.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),root=await fs.mkdtemp(path.join(os.tmpdir(),'dual-channel-'));
const read=n=>fs.readFile(path.join(here,n),'utf8').then(JSON.parse),sha=b=>createHash('sha256').update(b).digest('hex');
function run(cmd,args,options={}){const r=spawnSync(cmd,args,{encoding:'utf8',...options});if(r.status!==0)throw Error(r.stdout+r.stderr);return r.stdout}
try{
 const approval=await read('dsh-user-approval-source.json'),result=await read('approval-upstream-source.json'),presentation=await read('presentation-upstream-source.json');
 for(const source of [approval,...presentation.packages]){
  const response=await fetch(source.tarball,{signal:AbortSignal.timeout(30000)});if(!response.ok)throw Error('archive HTTP '+response.status);const bytes=Buffer.from(await response.arrayBuffer());if('sha512-'+createHash('sha512').update(bytes).digest('base64')!==source.integrity)throw Error('integrity');if(source.sha256&&sha(bytes)!==source.sha256)throw Error('archive hash');const files=parseHostArchive(bytes),name=(source.pkg??source.name).split('/')[1],dir=path.join(root,name,'package');
  for(const [file,b]of Object.entries(files)){if(source.members&&sha(b)!==source.members[file])throw Error('original member');await fs.mkdir(path.dirname(path.join(dir,file)),{recursive:true});await fs.writeFile(path.join(dir,file),b)}
  const manifest=JSON.parse(files['package.json']);if(manifest.version!=='0.2.2-rc.3'||manifest.name!==(source.pkg??source.name)||manifest.license!=='MIT')throw Error('package identity/license');if(sha(files.LICENSE)!==(source.members?.LICENSE??source.licenseSha256))throw Error('license hash');
  if(name==='dsh-user-approval'){const patch=await fs.readFile(path.join(here,'approval-upstream.patch'));if(sha(patch)!==result.patchSha256)throw Error('approval patch hash');run('patch',['--batch','-p1','-d',dir,'--input='+path.join(here,'approval-upstream.patch')]);for(const [file,h]of Object.entries(result.hashes))if(sha(await fs.readFile(path.join(dir,file)))!==h.patchedSha256)throw Error('approval post hash')}
  else for(const f of source.files)if(sha(await fs.readFile(path.join(dir,f.path)))!==f.beforeSha256)throw Error('presentation pre hash');
 }
 const flat=path.join(root,'flat');await fs.mkdir(flat);for(const p of presentation.packages){const n=p.name.split('/')[1];await fs.cp(path.join(root,n,'package'),path.join(flat,n),{recursive:true})}run('patch',['--batch','-p0','-d',flat,'--input='+path.join(here,'presentation-upstream.patch')]);for(const p of presentation.packages){const n=p.name.split('/')[1];for(const f of p.files)if(sha(await fs.readFile(path.join(flat,n,f.path)))!==f.afterSha256)throw Error('presentation post hash');await fs.cp(path.join(flat,n),path.join(root,n,'package'),{recursive:true})}
 console.log(run(process.execPath,['--test',path.join(here,'../test/dual-channel-integration.test.mjs')],{env:{...process.env,DUAL_CHANNEL_SOURCE_ROOT:root}}));
 console.log('PASS fresh fixed three-package VM method integration; no browser, live Host, network Linear or full E2E.');
}finally{await fs.rm(root,{recursive:true,force:true})}
