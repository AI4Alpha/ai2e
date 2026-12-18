/** Fixed-source reconstruction only. Never installs or reloads an existing Host. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {parseHostArchive} from './isolated-host.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
const source=JSON.parse(await fs.readFile(path.join(here,'dsh-user-approval-source.json'),'utf8'));
const evidence=JSON.parse(await fs.readFile(path.join(here,'approval-upstream-source.json'),'utf8'));
const sha=b=>createHash('sha256').update(b).digest('hex');
function run(command,args,options={}) {const r=spawnSync(command,args,{encoding:'utf8',...options});if(r.status!==0)throw Error(command+' failed: '+r.stdout+r.stderr);return r.stdout;}
const root=await fs.mkdtemp(path.join(os.tmpdir(),'approval-upstream-verify-'));
try {
 let bytes;
 if(process.env.APPROVAL_UPSTREAM_ARCHIVE) bytes=await fs.readFile(process.env.APPROVAL_UPSTREAM_ARCHIVE);
 else {const response=await fetch(source.tarball,{signal:AbortSignal.timeout(30000)});if(!response.ok)throw Error('archive HTTP '+response.status);bytes=Buffer.from(await response.arrayBuffer());}
 if(sha(bytes)!==source.sha256||'sha512-'+createHash('sha512').update(bytes).digest('base64')!==source.integrity)throw Error('archive integrity mismatch');
 const files=parseHostArchive(bytes);
 if(Object.keys(files).length!==Object.keys(source.members).length)throw Error('member count');
 for(const [name,body]of Object.entries(files)){if(sha(body)!==source.members[name])throw Error('source member '+name);const target=path.join(root,name);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,body);}
 const pkg=JSON.parse(files['package.json']);if(pkg.name!==source.pkg||pkg.version!==source.version||pkg.license!=='MIT')throw Error('package identity/license');
 for(const [name,hashes]of Object.entries(evidence.hashes)){if(hashes.sha256===null){try{await fs.lstat(path.join(root,name));throw Error('new member already present '+name);}catch(e){if(e.code!=='ENOENT')throw e;}}else if(sha(await fs.readFile(path.join(root,name)))!==hashes.sha256)throw Error('preimage '+name);}
 const patch=await fs.readFile(path.join(here,'approval-upstream.patch'));if(sha(patch)!==evidence.patchSha256)throw Error('patch hash');
 run('patch',['--batch','-p1','-d',root,'--input='+path.join(here,'approval-upstream.patch')]);
 for(const [name,hashes]of Object.entries(evidence.hashes))if(sha(await fs.readFile(path.join(root,name)))!==hashes.patchedSha256)throw Error('postimage '+name);
 if(sha(await fs.readFile(path.join(root,'LICENSE')))!==source.members.LICENSE)throw Error('license changed');
 run(process.execPath,['--check',path.join(root,'lib/index.js')]);
 console.log(run(process.execPath,['--test',path.join(here,'../test/approval-upstream-request.test.mjs')],{env:{...process.env,APPROVAL_UPSTREAM_JS:path.join(root,'lib/index.js')}}));
 console.log('PASS pinned archive integrity/all members, MIT, absent new member, patch/pre/post hashes, fresh application, syntax and actual request tests. Not gateway E2E; bootstrap setter is not wired.');
} finally {await fs.rm(root,{recursive:true,force:true});}
