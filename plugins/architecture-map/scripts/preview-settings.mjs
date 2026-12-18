// Local fake-Host visual fixture; never loads a user profile. Requires development React and rolldown.
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'rolldown';
import { createInstallationSettings, handleSettingsRequest } from '../lib/installation-settings.js';
import { createModelSettings } from '../lib/model-settings.js';
const require=createRequire(import.meta.url), temp=mkdtempSync(join(tmpdir(),'architecture-map-preview-'));
const current={root:join(temp,'graphs'),python:'/bin/sh'};

const settings=createInstallationSettings(current,{file:join(temp,'private','installation-settings.json')});
const previewLlm={listProviders:()=>[{id:'preview',name:'Preview'}],listModels:async()=>[{id:'model',name:'Model',reasoning:{efforts:[{id:'low',name:'Low'},{id:'high',name:'High'}],defaultEffort:'low'}},{id:'plain',name:'Plain'}]};
const model=createModelSettings({file:join(temp,'private','model-settings.json'),getLlm:()=>previewLlm});
const entry=join(temp,'entry.js'), output=join(temp,'app.js');
writeFileSync(entry,
  'import React from '+JSON.stringify(require.resolve('react'))+';import {createRoot} from '+JSON.stringify(require.resolve('react-dom/client'))+';window.React=React;window.createRoot=createRoot;');
await build({input:entry,output:{file:output,format:'iife'}});
const client=readFileSync(new URL('../client.js',import.meta.url),'utf8');
const html=`<!doctype html><html><head><meta charset="utf-8"><style>body{font:14px system-ui;margin:32px;max-width:760px}input{padding:8px;font:13px monospace;border:1px solid #bbb;border-radius:6px}button{padding:8px 14px}p{line-height:1.5}details{overflow-wrap:anywhere}</style></head><body><h1>DSH · architecture-map 配置（本地假 Host）</h1><div id="root"></div><script src="/app.js"></script><script>window.__ModuleLoader__={load:p=>window.entry=p};</script><script src="/client.js"></script><script>const rows=[];const ctx={connection:{},effect:fn=>fn(),locale:{register:()=>()=>{},bind:()=>x=>x},slots:{inject:(_k,fn)=>fn(),register:(o,c)=>{rows.push({o,c});return ()=>{};}},layout:{panelInfo:{getSnapshot:()=>({})},selectPanel(){}}};entry.factory(n=>n==='react'?React:null).apply(ctx);const row=rows.find(r=>r.o.name==='plugins.row.config');createRoot(document.getElementById('root')).render(React.createElement(row.c,{...row.o.inject(),view:location.search.includes('summary')?'summary':'page'}));</script></body></html>`;
const server=createServer(async(req,res)=>{
  if(req.url==='/app.js'||req.url==='/client.js'){res.setHeader('content-type','text/javascript');return res.end(req.url==='/app.js'?readFileSync(output):client);}
  if(req.method==='POST'&&req.url==='/api/architecture-map/settings'){
    const chunks=[];for await(const c of req)chunks.push(c);
    const reply=await handleSettingsRequest(settings,new Request('http://localhost'+req.url,{method:'POST',headers:{'content-type':'application/json'},body:Buffer.concat(chunks)}),model);
    res.writeHead(reply.status,{'content-type':'application/json'});return res.end(await reply.text());
  }
  res.setHeader('content-type','text/html');res.end(html);
});
server.listen(Number(process.argv[2]||0),'127.0.0.1',()=>console.log('preview http://127.0.0.1:'+server.address().port));
const cleanup=()=>server.close(()=>{rmSync(temp,{recursive:true,force:true});process.exit(0);});
process.on('SIGTERM',cleanup);process.on('SIGINT',cleanup);
