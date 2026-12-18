// Fixed three-package transaction. Only freshly staged temporary roots are eligible.
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { validateCliGrant } from './host-targets.mjs';
import { parseHostArchive } from './isolated-host.mjs';
const here=dirname(fileURLToPath(import.meta.url));
const raw=fs.readFileSync(join(here,'host-collection-source.json'));
const spec=JSON.parse(raw), fingerprint=hash(raw), marker='.workbench-host-collection.json';
const packages=spec.packages;
function hash(b){return createHash('sha256').update(b).digest('hex');}
function read(p,max=2*1024*1024){const fd=fs.openSync(p,'r');try{if(fs.fstatSync(fd).size>max)throw Error('size');const b=Buffer.alloc(max+1);let n=0,r;while(n<=max&&(r=fs.readSync(fd,b,n,b.length-n,null)))n+=r;if(n>max)throw Error('size');return b.subarray(0,n);}finally{fs.closeSync(fd);}}
function plain(p,file=false){const s=fs.lstatSync(p);if(fs.realpathSync(p)!==p||!(file?s.isFile()&&s.nlink===1:s.isDirectory()))throw Error('scope');}
function run(bin,args){const r=spawnSync(bin,args,{encoding:'utf8',timeout:30000,maxBuffer:1024*1024});if(r.status!==0)throw Error('transform/syntax: '+r.stderr);}
function validateDefinitions(){for(const p of [...spec.patches,...(spec.previous?[spec.previous.patch]:[])])if(hash(read(join(here,p.file)))!==p.sha256)throw Error('definition-hash');}
function layout(root,p,file){return join(root,'node_modules',p.pkg,file);}
function states(root,grant){
 if(grant)validateCliGrant(grant,root);
 const temp=fs.realpathSync(tmpdir()),rel=relative(temp,root);if(!grant&&(!rel||rel.includes('/')||isAbsolute(rel)||!rel.startsWith('workbench-host-collection-')))throw Error('scope');plain(root);
 if(!grant){plain(join(root,marker),true);if(read(join(root,marker),32768).toString()!==JSON.stringify({schema:1,fingerprint}))throw Error('source-marker');}
 const outcomes=[],prior=[];
 for(const p of packages){
  for(const d of ['node_modules','node_modules/@deepseek-ai','node_modules/'+p.pkg])plain(join(root,d));
  const files={...p.members,...Object.fromEntries(Object.entries(p.hashes).filter(([,h])=>h.sha256===null).map(([f])=>[f,null]))};
  let count=0;const walk=(d)=>{for(const item of fs.readdirSync(d,{withFileTypes:true})){if(++count>2000)throw Error('member-count');const path=join(d,item.name),name=relative(layout(root,p,''),path);if(item.isDirectory()){plain(path);if(grant&&name==='node_modules')continue;walk(path);}else{plain(path,true);if(!Object.hasOwn(files,name))throw Error('unknown-member');}}};walk(layout(root,p,''));
  for(const [f,before]of Object.entries(files)){
   const dest=layout(root,p,f);let d=dirname(dest);while(d!==layout(root,p,'')){plain(d);d=dirname(d);}
   let value=null;try{plain(dest,true);value=hash(read(dest));}catch(e){if(e.code!=='ENOENT')throw e;}
   const h=p.hashes[f];if(!h){if(value!==before)throw Error('unknown-source');continue;}
   if(h.sha256!==before)throw Error('metadata');
   outcomes.push(value===h.sha256?'original':value===h.patchedSha256?'patched':'unknown');
   prior.push(value===spec.previous?.packages.find(x=>x.pkg===p.pkg)?.hashes[f]?.patchedSha256);
  }
 }
 if(outcomes.every(s=>s==='original'))return 'original';if(outcomes.every(s=>s==='patched'))return 'patched';if(prior.length&&prior.every(Boolean))return 'previous';throw Error('mixed/unknown');
}
export function stageHostCollection(archives){
 if(Object.keys(archives).length!==packages.length)throw Error('archive-set');validateDefinitions();
 const members=packages.map(p=>{const b=archives[p.pkg];if(!Buffer.isBuffer(b)||b.length>4*1024*1024||hash(b)!==p.sha256||'sha512-'+createHash('sha512').update(b).digest('base64')!==p.integrity)throw Error('source-integrity');const files=parseHostArchive(b);if(JSON.stringify(Object.fromEntries(Object.entries(files).map(([f,b])=>[f,hash(b)])))!==JSON.stringify(p.members))throw Error('source-members');const pkg=JSON.parse(files['package.json']);if(pkg.name!==p.pkg||pkg.version!==p.version||pkg.license!=='MIT')throw Error('package');return files;});
 const root=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'workbench-host-collection-'));
 try{packages.forEach((p,i)=>{for(const [f,b]of Object.entries(members[i])){const dest=layout(root,p,f);fs.mkdirSync(dirname(dest),{recursive:true,mode:0o700});fs.writeFileSync(dest,b,{flag:'wx',mode:0o600});}});fs.writeFileSync(join(root,marker),JSON.stringify({schema:1,fingerprint}),{flag:'wx',mode:0o600});states(root);return root;}catch(e){fs.rmSync(root,{recursive:true,force:true});throw e;}
}
export function processHostCollection({root,mode='check',writeTarget=fs.writeFileSync,writeBackup=fs.writeFileSync,restoreTarget=fs.writeFileSync,targetGrant}){
 let temp,lock,backup,originalState;const saved=[];let writing=false;
 try{
  if(!['check','apply','revert'].includes(mode))throw Error('mode');validateDefinitions();const state=states(root,targetGrant);originalState=state;
  if(mode==='check')return {state:state==='original'||state==='previous'?'pending':'applied'};
  if(mode==='apply'&&state==='patched'||mode==='revert'&&state==='original')return {state:state==='patched'?'applied':'not-applied'};
  const lockPath=join(root,'.workbench-host-lock');fs.mkdirSync(lockPath,{mode:0o700});lock=lockPath;
  temp=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'workbench-host-transform-'));
  for(const p of packages){const dir=join(temp,p.pkg.split('/')[1]);for(const f of Object.keys(p.members)){const dest=join(dir,f);fs.mkdirSync(dirname(dest),{recursive:true});fs.writeFileSync(dest,read(layout(root,p,f)));}for(const [f,h]of Object.entries(p.hashes))if(h.sha256===null&&state!=='original'){fs.mkdirSync(dirname(join(dir,f)),{recursive:true});fs.writeFileSync(join(dir,f),read(layout(root,p,f)));}}
  if(state==='previous'){const p=spec.previous.patch;run('patch',['--batch','--fuzz=0','-p0','-R','-d',temp,'-i',join(here,p.file)]);}
  for(const p of spec.patches){if(state==='previous'&&((mode==='revert'&&p.kind==='presentation')||(mode==='apply'&&p.kind==='approval')))continue;const cwd=p.kind==='approval'?join(temp,'dsh-user-approval'):temp;run('patch',['--batch','--fuzz=0','-p'+(p.kind==='approval'?1:0),'-d',cwd,'-i',join(here,p.file),...(mode==='revert'?['-R']:[])]);}
  const expected=mode==='apply'?'patchedSha256':'sha256';
  for(const p of packages)for(const [f,h]of Object.entries(p.hashes)){const file=join(temp,p.pkg.split('/')[1],f);if(h[expected]===null){if(fs.existsSync(file))throw Error('absent-output');}else{if(hash(read(file))!==h[expected])throw Error('output-hash');if(/\.(mjs|js)$/.test(f))run(process.execPath,['--check',file]);}}
  if(states(root,targetGrant)!==state)throw Error('changed-before-backup');
  backup=join(root,'.workbench-host-backup-'+randomUUID());fs.mkdirSync(backup,{mode:0o700});
  for(const p of packages)for(const [f,h]of Object.entries(p.hashes)){const dest=layout(root,p,f),before=state==='previous'?spec.previous.packages.find(x=>x.pkg===p.pkg).hashes[f].patchedSha256:h[state==='original'?'sha256':'patchedSha256'];const b=before===null?null:read(dest);saved.push({dest,b});if(b){const bp=join(backup,p.pkg.split('/')[1],f);fs.mkdirSync(dirname(bp),{recursive:true});writeBackup(bp,b,{flag:'wx',mode:0o600});if(hash(read(bp))!==before)throw Error('backup-hash');}}
  fs.writeFileSync(join(backup,'manifest.json'),JSON.stringify({schema:1,fingerprint,mode,files:saved.map(x=>({file:relative(root,x.dest),sha256:x.b===null?null:hash(x.b)}))}),{mode:0o600});
  if(states(root,targetGrant)!==state)throw Error('changed-before-write');writing=true;
  for(const p of packages)for(const [f,h]of Object.entries(p.hashes)){const dest=layout(root,p,f);if(h[expected]===null)fs.unlinkSync(dest);else writeTarget(dest,read(join(temp,p.pkg.split('/')[1],f)));}
  if(states(root,targetGrant)!==(mode==='apply'?'patched':'original'))throw Error('verify');
  return {state:'done',backup};
 }catch(e){if(writing){let ok=true;for(const x of saved)try{if(x.b===null){if(fs.existsSync(x.dest))fs.unlinkSync(x.dest);}else restoreTarget(x.dest,x.b);}catch{ok=false;}
 for(const x of saved)try{if(x.b===null){try{fs.lstatSync(x.dest);ok=false;}catch(error){if(error.code!=='ENOENT')ok=false;}}else{plain(x.dest,true);if(hash(read(x.dest))!==hash(x.b))ok=false;}}catch{ok=false;}
 try{if(states(root,targetGrant)!==originalState)ok=false;}catch{ok=false;}
 return {state:'failed',reason:ok?'rolled-back':'rollback-failed',backup};}return {state:'failed',reason:e.message,...(backup?{backup}:{})};}
 finally{if(temp)fs.rmSync(temp,{recursive:true,force:true});if(lock)try{fs.rmdirSync(lock);}catch{}}
}
export const HOST_COLLECTION_PACKAGES=Object.freeze(packages.map(p=>p.pkg));
