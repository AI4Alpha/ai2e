import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
let React, createRoot, JSDOM;
try {
  React = require('react');
  ({ createRoot } = require('react-dom/client'));
  ({ JSDOM } = require('jsdom'));
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
}

const skip = !(React?.act && createRoot && JSDOM) && 'development React and jsdom not installed';

function mountClient(t, fetch, language = 'zh', seed = {}) {
  const { window } = new JSDOM('<div id="root"></div>', { url: 'https://architecture-map.test/' });
  const { document } = window;
  for (const [key, value] of Object.entries(seed)) window.localStorage.setItem(key, JSON.stringify({v:1,at:Date.now(),value}));
  const previousWindow = globalThis.window;
  globalThis.window = window;
  const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const rootNode = document.querySelector('#root');
  const root = createRoot(rootNode);
  t.after(async () => {
    await React.act(() => root.unmount());
    window.close();
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousActEnvironment === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    else globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  });
  const timers = new Map();
  let lastTimer = 0;
  let entry, component, dictionary;
  const sandbox = {
    window, document, localStorage: window.localStorage, getComputedStyle: window.getComputedStyle.bind(window), MutationObserver: window.MutationObserver,
    ResizeObserver: class { observe() {} disconnect() {} },
    setTimeout(fn) { timers.set(++lastTimer, fn); return lastTimer; },
    clearTimeout(id) { timers.delete(id); },
    __DSH_TRANSPORT__: { fetch },
  };
  window.__ModuleLoader__ = { load: value => { entry = value; } };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), sandbox);
  entry.factory(name => name === 'react' ? React : null).apply({
    effect: fn => fn(),
    locale: { register: (_ns, values) => { dictionary = values[language]; }, bind: () => key => dictionary[key] },
    slots: { inject: (_name, fn) => fn(), register: (options, view) => { if (options.name === 'conversation.view') component = view; } },
  });
  // Conversation wrapper always stays visible; exercise the underlying shared view as the sidebar does.
  const view = props => React.cloneElement(component(props), { visible: props.visible });
  return { window, rootNode, root, component: view, timers };
}

const ready = { running:false, generatedAt:'2026-11-26T00:00:00Z', schedule:{enabled:false,intervalMinutes:60} };
const row = key => ({key,title:'Project '+key,current:true});
const reply = data => Response.json({ok:true,...data});
const canvas = node => node.querySelector('.amp-frame-wrap');

test('hanging projects times out visibly, retries read-only, and rejects its late response', {skip}, async t=>{
 const ops=[];let late,signal;let calls=0;
 const {root,rootNode,component,timers}=mountClient(t,async(_p,i)=>{
  const q=JSON.parse(i.body);ops.push(q.op);
  if(q.op==='projects') { if(++calls===1){signal=i.signal;return new Promise(r=>late=r)} return reply({projects:[row('new')],currentKey:'new'}); }
  if(q.op==='ai-model')return reply({model:{ready:true}});
  return reply({graph:null,views:[],status:ready});
 });
 await React.act(()=>root.render(React.createElement(component,{sessionId:'hang'})));
 assert.ok(!rootNode.textContent.includes('未生成'),'unknown graph must not be declared empty');
 assert.ok(rootNode.querySelector('[aria-label="项目"]').textContent.includes('读取'));
 await React.act(()=>[...timers.values()][0]());
 assert.equal(signal.aborted,true);
 assert.ok(canvas(rootNode).textContent.includes('读取失败'));
 assert.ok(!canvas(rootNode).textContent.includes('正在读取'));
 await React.act(()=>[...canvas(rootNode).querySelectorAll('button')].find(x=>x.textContent==='重试').click());
 assert.ok(canvas(rootNode).textContent.includes('未生成'));
 await React.act(()=>late(reply({projects:[row('old')],currentKey:'old'})));
 assert.ok(rootNode.querySelector('[aria-label="项目"]').textContent.includes('new'));
 assert.equal(ops.includes('refresh'),false);
});

test('cached project and graph stay visible while project read hangs or fails; no false fresh success', {skip},async t=>{
 const graph={generatedAt:ready.generatedAt,project:row('cached'),diagrams:[{id:'architecture',nodes:[]}]};
 const view={id:'architecture',kind:'architecture',title:'Cached map',nodes:{},html:'<p>cached map</p>'};
 const seed={'wb-cache:architecture-map:v1:projects:cache':{projects:[row('cached')],currentKey:'cached'},'wb-cache:architecture-map:v1:graph:cache:cached':{graph,views:[view],status:ready}};
 const {root,rootNode,component,timers}=mountClient(t,async(_p,i)=>{
  const q=JSON.parse(i.body);
  if(q.op==='ai-model')return reply({model:{ready:true}});
  if(q.op==='view')return reply({view});
  return new Promise(()=>{});
 },'zh',seed);
 await React.act(()=>root.render(React.createElement(component,{sessionId:'cache'})));
 assert.ok(rootNode.querySelector('[aria-label="项目"]').textContent.includes('cached'));
 assert.ok(rootNode.querySelector('iframe'),'cached graph is retained');
 assert.ok(rootNode.querySelector('.amp-status').textContent.includes('读取'));
 assert.ok(!rootNode.textContent.includes('未生成'));
 for(const fn of [...timers.values()].slice(0,2))await React.act(()=>fn());
 assert.ok(rootNode.querySelector('iframe'),'timeout must not remove existing map');
 assert.ok(rootNode.querySelector('.amp-status').textContent.includes('失败'));
 assert.ok([...rootNode.querySelectorAll('button')].some(x=>x.textContent==='重试'));
});

test('session remount and visible recovery ignore old projects and graph replies', {skip},async t=>{
 let late;const ops=[];
 const {root,rootNode,component}=mountClient(t,async(_p,i)=>{
  const q=JSON.parse(i.body);ops.push(q);
  if(q.op==='projects'&&q.sessionId==='a')return new Promise(r=>late=r);
  if(q.op==='projects')return reply({projects:[row('b')],currentKey:'b'});
  if(q.op==='ai-model')return reply({model:{ready:true}});
  return reply({graph:null,views:[],status:ready});
 });
 const render=(id,visible)=>React.act(()=>root.render(React.createElement(component,{key:id,sessionId:id,visible})));
 await render('a',true);await render('b',true);
 await React.act(()=>late(reply({projects:[row('a')],currentKey:'a'})));
 assert.ok(rootNode.querySelector('[aria-label="项目"]').textContent.includes('b'));
 await render('b',false);await render('b',true);
 assert.equal(ops.filter(x=>x.op==='projects'&&x.sessionId==='b').length,2);
 assert.equal(ops.some(x=>x.op==='refresh'),false);
});

test('graph pending is unknown, times out, retries an existing map and ignores obsolete graph response', {skip},async t=>{
 let late;let requests=0;let firstSignal;const ops=[];
 const graph={generatedAt:ready.generatedAt,project:row('map'),diagrams:[{id:'architecture',nodes:[]}]};
 const view={id:'architecture',kind:'architecture',title:'Existing map',nodes:{},html:'<p>existing map</p>'};
 const {root,rootNode,component,timers}=mountClient(t,async(_p,i)=>{
  const q=JSON.parse(i.body);ops.push(q.op);
  if(q.op==='projects')return reply({projects:[row('map')],currentKey:'map'});
  if(q.op==='ai-model')return reply({model:{ready:true}});
  if(q.op==='graph'&&++requests===1){firstSignal=i.signal;return new Promise(r=>late=r)}
  if(q.op==='view')return reply({view});
  return reply({graph,views:[view],status:ready});
 });
 await React.act(()=>root.render(React.createElement(component,{sessionId:'graph-hang'})));
 assert.ok(!rootNode.textContent.includes('未生成'));
 assert.ok(canvas(rootNode).textContent.includes('正在读取'));
 await React.act(()=>[...timers.values()][0]());
 assert.equal(firstSignal.aborted,true);
 assert.ok(canvas(rootNode).textContent.includes('读取失败'));
 await React.act(()=>[...canvas(rootNode).querySelectorAll('button')].find(x=>x.textContent==='重试').click());
 assert.ok(rootNode.querySelector('iframe'));
 await React.act(()=>late(reply({graph:null,views:[],status:ready})));
 assert.ok(rootNode.querySelector('iframe'),'late empty response must not replace a recovered graph');
 assert.equal(ops.includes('refresh'),false);
});

