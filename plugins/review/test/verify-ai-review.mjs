// Generated-bundle isolated browser proof; no profile, server, credentials or live review writes.
import assert from 'node:assert/strict'
import {readFileSync,mkdirSync} from 'node:fs'
import {createRequire} from 'node:module'
import {dirname,join,resolve} from 'node:path'
import {chromium} from 'playwright'
const require=createRequire(import.meta.url)
const output=resolve(process.argv[2]||'../../docs/todolist-assets/a4a-2225/ai-workflow');mkdirSync(output,{recursive:true})
const libs=Object.entries({react:'react','react-dom':'react-dom','react-dom/client':'react-dom-client',scheduler:'scheduler'}).map(([id,name])=>{const folder=dirname(require.resolve(id.startsWith('react-dom')?'react-dom/package.json':id+'/package.json'));return JSON.stringify(id)+':function(require,module,exports){'+readFileSync(join(folder,'cjs',name+'.production.js'),'utf8')+String.fromCharCode(10)+'}'})
const bundle=readFileSync(new URL('../client.js',import.meta.url),'utf8').replace(`return load("entry", '');`,'return {css:load("styles",""),zh:load("i18n","").zh,popup:load("popup-view",""),detail:load("page-detail",""),list:load("page-list",""),feed:load("pending-feed","")};')
const browser=await chromium.launch({headless:true,args:['--password-store=basic','--use-mock-keychain','--disable-background-networking']})
try{for(const width of [1440,390])for(const scenario of ['ai-pending','ai-unavailable','ai-rejected','human']){
 const context=await browser.newContext({viewport:{width,height:1000}});await context.route('**/*',r=>r.abort());const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message))
 await page.setContent('<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="list" class="rvw-page"></div><div id="popup"></div><div id="detail" class="rvw-page"></div></body></html>')
 await page.addScriptTag({content:'const modules={'+libs.join(',')+'};const cache={};window.fixtureRequire=function(id){if(!cache[id]){const m=cache[id]={exports:{}};modules[id](window.fixtureRequire,m,m.exports)}return cache[id].exports};window.__ModuleLoader__={load(m){window.fixture=m.factory(window.fixtureRequire)}};'})
 await page.addScriptTag({content:bundle});await page.addStyleTag({content:await page.evaluate(()=>window.fixture.css)})
 await page.addStyleTag({content:'body{margin:0;font:14px system-ui}#list,#detail{padding:16px;box-sizing:border-box}.rvw-popup{position:relative!important;inset:auto!important;margin:12px!important;transform:none!important}.rvw-detail{max-width:100%;overflow:hidden}'})
 await page.evaluate(({scenario})=>{
  const h=window.fixtureRequire('react').createElement,render=window.fixtureRequire('react-dom/client').createRoot,t=(k,p)=>String(window.fixture.zh[k]||k).replace(/\{(\w+)\}/g,(_,n)=>p?.[n]??'')
  const human=scenario==='human',rejected=scenario==='ai-rejected',stamp='2026-11-23T03:57:00+08:00';const risk={level:human?'high':'low',tags:[],reasons:[]}
  const round={n:1,submittedAt:stamp,content:'核对当前开发分支的变更并执行已审核动作。',summary:'明确范围的普通开发操作。',evidence:'测试证据已在申请内。',action:{description:'执行申请中记录的精确动作。'},risk,decisions:rejected?[{decision:'rejected',by:{kind:'system'},authority:'risk-policy',comment:'请补充变更测试结果后原单重提。',at:stamp}]:[],executions:[],initialReview:null,rework:rejected?{ok:true,mode:'auto',created:true,sessionId:'repair',at:stamp}:null}
  const review={id:'fixture',workspaceId:'w',workspace:{id:'w',title:'workbench'},title:'固定程序审核流程',type:'commit',status:rejected?'rejected':'pending',round:1,contentRevision:'a'.repeat(64),createdAt:stamp,updatedAt:stamp,submittedAt:stamp,source:{kind:'scan'},summary:round.summary,content:round.content,risk,reviewAssignment:human?'human':rejected?null:'gate',gateState:scenario==='ai-unavailable'?'unavailable':rejected?'decided':'pending',rounds:[round]}
  window.writes=[];const api={getReview:async()=>({ok:true,value:{review,workspace:review.workspace,sessions:{repair:{title:'补充材料'}}}}),listReviews:async()=>({ok:true,value:{reviews:[review],workspaces:[review.workspace],counts:{[review.status]:1}}}),getScan:async()=>({ok:true,value:{enabled:false}}),decide:async()=>{window.writes.push('decide');return {ok:false,error:{code:'FORBIDDEN'}}}}
  const feed=window.fixture.feed.createPendingFeed({setCount:v=>{window.humanCount=v.total}});feed.ingest({reviews:[review]})
  render(document.getElementById('list')).render(h(window.fixture.list.ListView,{api,t,scoped:true,nav:{},view:{status:review.status},setView(){}}))
  render(document.getElementById('popup')).render(h(window.fixture.popup.PopupCard,{queue:{},snapshot:{current:review,phase:'visible',queue:[],stale:false,busy:false},api,t,refresh(){}}))
  render(document.getElementById('detail')).render(h(window.fixture.detail.DetailView,{api,t,workspaceId:'w',reviewId:'fixture',nav:{list(){}}}))
 },{scenario})
 await page.locator('.rvw-item').first().waitFor();await page.locator('.rvw-detail').waitFor()
 if(scenario.startsWith('ai-')){assert.equal(await page.locator('.rvw-popup').count(),0);assert.equal(await page.locator('.rvw-decide button').count(),0);assert.equal(await page.evaluate(()=>window.humanCount),0)}else{assert.equal(await page.locator('.rvw-popup').count(),1);assert.ok(await page.locator('.rvw-decide button').count()>0);assert.equal(await page.evaluate(()=>window.humanCount),1)}
 assert.deepEqual(await page.evaluate(()=>window.writes),[]);assert.deepEqual(errors,[]);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 await page.screenshot({path:join(output,scenario+'-'+width+'.png'),fullPage:true});console.log(JSON.stringify({scenario,width,noLiveWrites:true,passed:true}));await context.close()
}}finally{await browser.close()}
