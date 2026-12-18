// Reproducible verifier: fixed public archives only, no installed-host reads.
import fs from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {stageHostCollection} from './host-collection.mjs';
const spec=JSON.parse(fs.readFileSync(new URL('./host-collection-source.json',import.meta.url)));
const root=fs.mkdtempSync(join(fs.realpathSync((await import('node:os')).tmpdir()),'workbench-host-download-'));
try{
 const archives={},paths={};
 for(const p of spec.packages){const response=await fetch(p.tarball,{signal:AbortSignal.timeout(30000)});if(!response.ok)throw Error('archive HTTP '+response.status);const size=Number(response.headers.get('content-length'));if(size>4*1024*1024)throw Error('archive-size');const chunks=[];let total=0;for await(const chunk of response.body){total+=chunk.length;if(total>4*1024*1024)throw Error('archive-size');chunks.push(chunk);}archives[p.pkg]=Buffer.concat(chunks);paths[p.pkg]=join(root,p.pkg.split('/')[1]+'.tgz');fs.writeFileSync(paths[p.pkg],archives[p.pkg],{mode:0o600});}
 const staged=stageHostCollection(archives);fs.rmSync(staged,{recursive:true,force:true});
 const result=spawnSync(process.execPath,['--test',new URL('../test/host-collection.test.mjs',import.meta.url).pathname],{env:{...process.env,WORKBENCH_HOST_ARCHIVES:JSON.stringify(paths)},encoding:'utf8',timeout:60000,maxBuffer:1024*1024});process.stdout.write(result.stdout??'');process.stderr.write(result.stderr??'');if(result.status!==0)throw Error('transaction tests failed');
 console.log('PASS downloaded fixed three archives, SHA512/SHA256/all-member checks and atomic transaction faults; no installed host touched.');
}finally{fs.rmSync(root,{recursive:true,force:true});}
