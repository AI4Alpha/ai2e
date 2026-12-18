// Fixed target discovery only; never accepts an arbitrary installation root.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
const cli='/usr/local/lib/node_modules/@deepseek-ai/dsh';
const entry='/usr/local/bin/dsh';
const archive='/Applications/DeepSeek Harness.app/Contents/Resources/app.asar';
const grants=new WeakSet();
const hash=b=>createHash('sha256').update(b).digest('hex');
function inspectCli(){
 if(fs.realpathSync(entry)!==cli+'/lib/bin.js'||fs.realpathSync(cli)!==cli)throw Error('cli-path');
 const manifest=JSON.parse(fs.readFileSync(cli+'/package.json','utf8'));
 if(manifest.name!=='@deepseek-ai/dsh'||manifest.version!=='0.2.2-rc.3')throw Error('cli-version');
 return {target:'cli-web',root:cli,version:manifest.version,entry,entrySha256:hash(fs.readFileSync(cli+'/lib/bin.js'))};
}
export function planHostTarget(target){
 if(target==='cli-web')return {...inspectCli(),action:'plan-only',restartRequired:true};
 if(target==='desktop-asar'){const stat=fs.lstatSync(archive);if(!stat.isFile()||fs.realpathSync(archive)!==archive)throw Error('asar-path');return {target,archive,size:stat.size,action:'plan-only',writable:false,reason:'Signed app: replacing ASAR invalidates sealed resources; full archive backup, rc.4 source lock, repack tool and explicit signature consequence confirmation required. No archive writer is provided.'};}
 throw Error('unknown-host-target');
}
export function authorizeCliTarget({target,optIn}){if(target!=='cli-web'||optIn!==true)throw Error('host-opt-in');const grant=Object.freeze(inspectCli());grants.add(grant);return grant;}
export function validateCliGrant(grant,root){if(!grants.has(grant)||root!==cli)throw Error('target-grant');const actual=inspectCli();if(actual.entrySha256!==grant.entrySha256)throw Error('cli-entry-changed');}
