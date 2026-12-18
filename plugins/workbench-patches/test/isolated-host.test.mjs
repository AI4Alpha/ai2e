import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stageIsolatedHost, guardIsolatedHost, parseHostArchive, HOST_PACKAGE, HOST_VERSION } from '../maintenance/isolated-host.mjs';
import { processPatches, PATCHES, HOST_PATCHES, main, sha256 } from '../maintenance/apply.mjs';
const archive = process.env.WORKBENCH_APPROVAL_ARCHIVE;
const entry = {pkg:HOST_PACKAGE,version:HOST_VERSION,file:'test.replace.json',files:['lib/index.js'],hashes:{'lib/index.js':{sha256:'45b7c170b6897f15a338037b1951997a1b99018c30b5fc95f7e08ad798075be2',patchedSha256:sha256('test')}}};
test('host patch remains unregistered and cannot use root/profile bypass',()=>{
 assert.deepEqual(HOST_PATCHES,[]); assert.ok(!PATCHES.some(e=>e.pkg===HOST_PACKAGE));
 for(const flags of [[],['--root','/tmp'],['--profile','web'],['--isolated-host','/tmp','--root','/tmp'],['--isolated-host','/tmp','--dsh-home','/tmp'],['--isolated-host','/tmp']]) assert.throws(()=>main(['--patch',HOST_PACKAGE,...flags]));
 assert.throws(()=>stageIsolatedHost(Buffer.from('unknown')),/unknown-source/);
 assert.equal(processPatches({roots:['/tmp'],entries:[entry]})[0].state,'scope-mismatch');
});
test('legacy single-package staging cannot authorize host mutation', {skip:!archive}, t=>{
 const bytes=fs.readFileSync(archive),root=stageIsolatedHost(bytes); t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const file=join(root,'node_modules',HOST_PACKAGE,'lib/index.js'),before=fs.readFileSync(file,'utf8'),after=before+'\n// isolated test\n';
 const e={...entry,hashes:{'lib/index.js':{...entry.hashes['lib/index.js'],patchedSha256:sha256(after)}}};
 fs.writeFileSync(join(root,e.file),JSON.stringify({file:'lib/index.js',replacements:[{from:before,to:after}]}));
 const run=(mode)=>processPatches({roots:[root],entries:[e],definitionDir:root,mode})[0];
 assert.equal(guardIsolatedHost(root,e),true);
 for(const mode of ['check','apply','revert'])assert.equal(run(mode).state,'scope-mismatch');
 assert.equal(fs.readFileSync(file,'utf8'),before);
 const bad=Buffer.from(bytes);bad[20]^=1;assert.throws(()=>stageIsolatedHost(bad),/unknown-source/);
});
test('archive parser rejects traversal, absolute names and links', {skip:!archive},()=>{
 const input=gunzipSync(fs.readFileSync(archive));
 for(const name of ['package/../escape','/absolute','package/a/../../escape']){ const b=Buffer.from(input);b.fill(0,0,100);b.write(name,0);assert.throws(()=>parseHostArchive(gzipSync(b)),/archive-member/); }
 const link=Buffer.from(input);link[156]=50;assert.throws(()=>parseHostArchive(gzipSync(link)),/archive-member/);
});
