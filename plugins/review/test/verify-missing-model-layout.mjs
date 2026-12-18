// Isolated generated-bundle Chromium proof. No server, profile, credentials or real settings writes.
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { chromium } from 'playwright'
const require = createRequire(import.meta.url)
const output = resolve(process.argv[2] || '../../docs/todolist-assets/review-missing-model-layout')
mkdirSync(output, { recursive: true })
const libs = Object.entries({ react: 'react', 'react-dom': 'react-dom', 'react-dom/client': 'react-dom-client', scheduler: 'scheduler' }).map(([id, name]) => {
 const folder = dirname(require.resolve(id.startsWith('react-dom') ? 'react-dom/package.json' : id + '/package.json'))
 return JSON.stringify(id) + ':function(require,module,exports){' + readFileSync(join(folder, 'cjs', name + '.production.js'), 'utf8') + '\n}'
})

const needle = `return load("entry", '');`;
const browser = await chromium.launch({headless:true,args:['--password-store=basic','--use-mock-keychain','--disable-background-networking']});
try {
 for (const phase of ['baseline','after']) for (const [width,height] of [[1994,1614],[768,600],[390,844]]) {
  const context = await browser.newContext({viewport:{width,height}});
  await context.route('**/*', route=>route.abort());
  const page=await context.newPage(), errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setContent('<!doctype html><html><body><div id="root" style="height:100vh"></div></body></html>');
  await page.addStyleTag({content:'body{margin:0;font:13px system-ui} :root{--dsw-alias-bg-base:white;--dsw-alias-label-primary:#222;--dsw-alias-label-secondary:#666;--dsw-alias-border-l2:#ddd}'});
  await page.addScriptTag({content:'const modules={'+libs.join(',')+'};const cache={};window.fixtureRequire=function(id){if(!cache[id]){const m=cache[id]={exports:{}};modules[id](window.fixtureRequire,m,m.exports)}return cache[id].exports};window.__ModuleLoader__={load(m){window.fixture=m.factory(window.fixtureRequire)}};'});
  const savedBaseline=join(output,'backup/client.js');
  const bundle=phase==='baseline' ? (existsSync(savedBaseline) ? readFileSync(savedBaseline,'utf8') : execFileSync('git',['show','HEAD:plugins/review/client.js'],{encoding:'utf8',maxBuffer:2e6})) : readFileSync(new URL('../client.js',import.meta.url),'utf8');
  assert.ok(bundle.includes(needle));
  await page.addScriptTag({content:bundle.replace(needle,'return {app:load("app",""),zh:load("i18n","").zh};')});
  await page.evaluate(()=>{
   const h=fixtureRequire('react').createElement, app=fixture.app;window.opens=0;
   const stamp=new Date().toISOString();const row={id:'fixture-review',workspaceId:'w',workspace:{id:'w',title:'Fixture'},type:'confirmation',title:'Pending review remains visible',status:'pending',round:1,updatedAt:stamp,risk:{level:'high',tags:[]},summary:'Local deterministic fixture'};
   const api={getModels:async()=>({ok:true,value:{ready:false,missing:['reviewer','describer','session'],globalAvailable:false,settings:{reviewer:{followGlobal:true}}}}),getScan:async()=>({ok:true,value:{enabled:false}}),listReviews:async()=>({ok:true,value:{reviews:[row],workspaces:[row.workspace]}})};
   fixtureRequire('react-dom/client').createRoot(document.getElementById('root')).render(h(app.ReviewPage,{api,tBound:key=>fixture.zh[key]||key,routeStore:app.createStore({route:app.INITIAL_ROUTE}),openSettings:()=>{window.opens++;return true}}));
  });
  await page.locator('[data-review="fixture-review"]').waitFor();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const geometry=await page.evaluate(()=>{const rect=s=>{const r=document.querySelector(s).getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height,width:r.width}};const notice=document.querySelector('.rvw-setup');return {header:rect('.rvw-head'),tabs:rect('.rvw-toolbar'),notice:rect('.rvw-setup'),row:rect('.rvw-item'),overflow:notice.scrollWidth>notice.clientWidth,pageOverflow:document.documentElement.scrollWidth>innerWidth,first:document.querySelector('.rvw-content').firstElementChild.className}});
  if(phase==='after'){
   assert.ok(geometry.header.top<40);assert.ok(geometry.tabs.bottom<=geometry.notice.top);assert.ok(geometry.notice.bottom<=geometry.row.top);assert.ok(geometry.notice.height<height*.3);assert.equal(geometry.overflow,false);assert.equal(geometry.pageOverflow,false);
   assert.equal(await page.locator('[data-rvw-settings]').count(),1);
   await page.getByRole('button',{name:'去设置',exact:true}).click();assert.equal(await page.evaluate(()=>window.opens),1);
   await page.locator('[data-rvw-settings]').click();assert.equal(await page.evaluate(()=>window.opens),2);
  }
  assert.deepEqual(errors,[]);
  await page.screenshot({path:join(output,phase+'-'+width+'x'+height+'.png'),fullPage:true});
  console.log(JSON.stringify({phase,width,height,geometry,errors}));await context.close();
 }
}finally{await browser.close()}
