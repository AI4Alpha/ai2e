// Generated bundle in a fresh network-blocked browser; no profile, auth or real approval.
// Run from plugin: node test/verify-native-permission.mjs [output directory]
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname,join,resolve } from 'node:path'
import { chromium } from 'playwright'
const require=createRequire(import.meta.url)
const output=resolve(process.argv[2] || '../../docs/todolist-assets/a4a-2221')
mkdirSync(output,{recursive:true})
const libs=Object.entries({react:'react','react-dom':'react-dom','react-dom/client':'react-dom-client',scheduler:'scheduler'}).map(([id,filename])=>{
  const folder=dirname(require.resolve(id.startsWith('react-dom')?'react-dom/package.json':id+'/package.json'))
  return JSON.stringify(id)+':function(require,module,exports){'+readFileSync(join(folder,'cjs',filename+'.production.js'),'utf8')+'\n}'
})
const original=readFileSync(new URL('../client.js',import.meta.url),'utf8')
const needle=`return load("entry", '');`
assert.ok(original.includes(needle))
const client=original.replace(needle,'return { entry:load("entry",""), css:load("styles",""), zh:load("i18n","").zh };')
const browser=await chromium.launch({headless:true,args:['--password-store=basic','--use-mock-keychain','--disable-background-networking']})
try {
 for(const kind of ['native','commit']) for(const [width,height] of [[1440,900],[390,900],[1997,686]]){
  const context=await browser.newContext({viewport:{width,height},colorScheme:'dark'})
  await context.route('**/*',route=>route.abort())
  const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message))
  await page.setContent('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body data-ds-dark-theme><header id="badge"></header><div data-conversation-tabs><button role="tab">审核</button></div><div id="page"></div><div id="overlay"></div><div data-conversation-content data-conversation-session="s"><div data-composer-seat><div id="composer" data-composer-card><textarea aria-label="Mock conversation input"></textarea><button>Mock send</button></div></div></div><div data-shell-bottom></div></body></html>')
  await page.addStyleTag({content:':root{--dsw-alias-label-primary:#e5e8ef;--dsw-alias-label-secondary:#b6beca;--dsw-alias-label-tertiary:#939ead;--dsw-alias-bg-base:#20242b;--dsw-alias-bg-layer-1:#262b34;--dsw-alias-border-l1:#3d4551;--dsw-alias-border-l2:#596474;--dsw-alias-border-l3:#8694a6;--dsw-alias-interactive-bg-hover:#303844;--dsw-alias-state-business-primary:#80afff;--dsw-alias-state-error-primary:#ed7280;--dsw-alias-state-warn-primary:#d8b66a;--dsw-alias-label-primary-foreground:#12151b}body{margin:0;font:14px system-ui;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}#badge{padding:12px}#page{height:calc(100vh - 200px)}#composer{position:fixed;bottom:24px;left:16px;right:380px;height:128px;padding:12px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);display:flex;gap:8px;background:var(--dsw-alias-bg-base)}#composer textarea{flex:1;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}[data-shell-bottom]{position:fixed;bottom:0;height:24px;width:100%;border-top:1px solid var(--dsw-alias-border-l2)}.rvw-page{height:100%}@media(max-width:700px),(max-height:700px){#composer{right:16px}}'} )
  await page.addScriptTag({content:'const modules={'+libs.join(',')+'};const cache={};window.fixtureRequire=function(id){if(!cache[id]){const m=cache[id]={exports:{}};modules[id](window.fixtureRequire,m,m.exports)}return cache[id].exports};window.__ModuleLoader__={load(m){window.fixture=m.factory(window.fixtureRequire)}};'})
  await page.addScriptTag({content:client});await page.addStyleTag({content:await page.evaluate(()=>window.fixture.css)})
  await page.evaluate(async(kind)=>{
   const React=window.fixtureRequire('react'),render=window.fixtureRequire('react-dom/client').createRoot
   const stamp=new Date(Date.now()+60000).toISOString(),risk={level:'high',tags:['permission']}
   const review={id:'nativefixture001',workspaceId:'w',sessionId:'s',type:'permission',title:'当前调用申请 danger-full-access',status:'pending',round:1,createdAt:stamp,submittedAt:stamp,updatedAt:stamp,contentRevision:'a'.repeat(64),source:{kind:'native',sessionId:'s'},summary:'仅授权当前挂起调用，不重放命令。',content:'仅授权当前挂起调用，不重放命令。',risk,nativePermission:{state:'pending',requestedMode:'danger-full-access',reason:'',scopeDigest:'a'.repeat(64)},rounds:[{n:1,content:'仅授权当前挂起调用，不重放命令。',summary:'',evidence:'范围摘要：'+'a'.repeat(64),risk,submittedAt:stamp,decisions:[],executions:[],initialReview:null,action:{description:'只响应当前挂起申请，不创建执行对话。'},origin:{kind:'native',workspace:{id:'w',title:'隔离夹具'},reason:'isolated mock'}}]}
   if(kind==='commit'){delete review.nativePermission;review.type='commit';review.source.kind='scan';delete review.source.sessionId;delete review.sessionId;review.title='提交登录会话校验修复';review.content=review.summary='修复登录跳转中的会话校验，并补齐失败路径测试。保留原有会话恢复流程，对失效凭据、超时与取消分别记录明确结果；仅包含当前工作区指定文件，不提交无关改动。';review.rounds[0].summary=review.summary;review.rounds[0].action.description='审核通过后检查当前工作区差异与验证记录，再提交登录会话校验修复；不自动推送，不包含无关文件。';review.risk={level:'normal',tags:[]};review.rounds[0].risk=review.risk;review.rounds[0].content=review.content}
   const storage=new Map();Object.defineProperty(window,'localStorage',{value:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},configurable:true});
   window.calls=[];window.review=review;const entries=new Map(),disposers=[]
   const remote={listReviews:async()=>({ok:true,value:{reviews:[{...review,workspace:{id:'w',title:'隔离夹具'}}],workspaces:[{id:'w',title:'隔离夹具'}],counts:{pending:review.status==='pending'?1:0,withdrawn:review.status==='withdrawn'?1:0}}}),getReview:async()=>({ok:true,value:{review,workspace:{id:'w',title:'隔离夹具'},sessions:{}}}),getPendingCounts:async()=>({ok:true,value:{total:0}}),getModels:async()=>({ok:true,value:{ready:false,missing:[],settings:{}}}),getScan:async()=>({ok:true,value:{enabled:false}}),decide:async()=>{window.calls.push('decide');return {ok:false,error:{code:'FORBIDDEN'}}}}
   const ctx={remote:{$mount:async()=>{}},get:key=>key==='remote.review'?remote:undefined,locale:{register:()=>()=>{},bind:()=>key=>window.fixture.zh[key]||key},slots:{inject:(_name,fn)=>{const off=fn();if(off)disposers.push(off)},register:(meta,component)=>{entries.set(meta.name,{meta,component});return ()=>{}}},effect:fn=>{const off=fn();if(off)disposers.push(off)},inject(){},layout:{panelInfo:{getSnapshot:()=>({})}}}
   await window.fixture.entry.apply(ctx)
   const badge=entries.get('sidebar.panellist'),overlay=entries.get('shell.overlay'),main=entries.get('main')
   render(document.getElementById('badge')).render(React.createElement(badge.component))
   window.overlayProps=overlay.meta.inject();window.overlayRoot=render(document.getElementById('overlay'));window.overlayRoot.render(React.createElement(overlay.component,window.overlayProps))
   window.mainProps=main.meta.inject();window.mainRoot=render(document.getElementById('page'));window.mainRoot.render(React.createElement(main.component,window.mainProps))
   window.expire=()=>{review.status='withdrawn';review.nativePermission.state='expired';review.nativePermission.reason='review-timeout';review.updatedAt=new Date(Date.now()).toISOString();window.overlayProps.onSnapshot({reviews:[review]});window.overlayProps.queue.ingest([review]);window.mainProps.routeStore.set({route:{name:'detail',detailWorkspaceId:'w',reviewId:review.id,type:'',workspaceId:''}})}
  },kind)
  await page.locator('.rvw-popup[data-popup-phase="visible"]').waitFor()
  assert.equal(await page.locator('.rvw-icon-count').textContent(),'1')
  assert.equal(await page.locator('.rvw-popup').count(),1)
  assert.equal(await page.evaluate(() => { const before=window.overlayProps.queue.getSnapshot();const changed=window.overlayProps.onSnapshot({reviews:[{...window.review,workspace:{id:'w',title:'隔离夹具'}}]});return changed===false && window.overlayProps.queue.getSnapshot()===before && document.querySelector('.rvw-popup').dataset.popupPhase==='visible' }),true)
  const geometry=await page.locator('.rvw-popup').evaluate(node=>{const r=node.getBoundingClientRect(),c=document.querySelector('#composer').getBoundingClientRect();return {width:r.width,height:r.height,left:r.left,bottom:r.bottom,composerRight:c.right,composerTop:c.top,alignment:node.dataset.popupAlignment}})
  assert.equal(geometry.width,Math.min(400,width-32));assert.ok(geometry.height<=height-40,JSON.stringify(geometry));assert.equal(geometry.bottom,await page.locator('[data-shell-bottom]').evaluate(node=>node.getBoundingClientRect().top));assert.equal(geometry.alignment,'balanced')
  assert.equal(await page.locator('.rvw-popup-head strong').textContent(),'待审核');assert.equal(await page.locator('.rvw-popup-body h3').count(),1)
  if(kind==='native') assert.equal(await page.getByText('申请范围：danger-full-access',{exact:true}).isVisible(),true)
  else {assert.equal(await page.locator('.rvw-popup-body .rvw-badge').count(),1);assert.equal(await page.locator('.rvw-popup-action').count(),1)}
  await page.screenshot({path:join(output,kind+'-pending-badge-popup-'+width+'-dark.png')})
  if(kind==='commit'){console.log(JSON.stringify({kind,width,height,geometry,passed:true,approvalCalls:0}));await context.close();continue}
  await page.evaluate(()=>window.expire())
  await page.locator('.rvw-status').filter({hasText:'权限申请已过期'}).waitFor();
  await page.locator('.rvw-status').scrollIntoViewIfNeeded()
  assert.equal(await page.locator('.rvw-icon-count').count(),0)
  await page.locator('.rvw-popup').waitFor({state:'detached'})
  assert.equal(await page.locator('.rvw-decide').count(),0)
  assert.deepEqual(await page.evaluate(()=>window.calls),[])
  assert.deepEqual(errors,[])
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await page.screenshot({path:join(output,'native-expired-'+width+'-dark.png')})
  console.log(JSON.stringify({width,height,geometry,theme:'synthetic dark tokens',bundle:true,pendingBadge:1,expiredBadge:0,approvalCalls:0,passed:true}))
  await context.close()
 }
}finally{await browser.close()}
