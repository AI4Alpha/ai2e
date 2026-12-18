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

function mountClient(t, fetch, language = 'zh') {
  const { window } = new JSDOM('<div id="root"></div>', { url: 'https://architecture-map.test/' });
  const { document } = window;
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
    window, document, getComputedStyle: window.getComputedStyle.bind(window), MutationObserver: window.MutationObserver,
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
  return { window, rootNode, root, component, timers };
}

for (const failed of [false, true]) test('empty map reads only, preserves navigation and manual recovery: '+failed, { skip }, async t => {
  const ops=[];
  const project={key:'empty-'+failed,title:'Example',current:true};
  const status={running:false,schedule:{enabled:true,intervalMinutes:60}};
  let fail=failed;
  const {rootNode,root,component,timers}=mountClient(t,async(_path,init)=>{
    const body=JSON.parse(init.body);ops.push(body.op);
    if(body.op==='projects')return Response.json({ok:true,projects:[project],currentKey:project.key,aiTypes:[{type:'erd',name:'ERD'}]});
    if(body.op==='ai-model')return Response.json({ok:true,model:{ready:true}});
    if(body.op==='graph'&&fail)throw Error('read failed');
    return Response.json({ok:true,graph:null,views:[],ai:[],status:body.op==='refresh'?{...status,running:true}:status});
  });
  const render=visible=>React.act(()=>root.render(React.createElement(component,{sessionId:'empty',visible})));
  await render(true);
  assert.equal(ops.includes('refresh'),false);
  assert.equal(rootNode.querySelectorAll('[role="tab"]').length,3);
  assert.ok(rootNode.querySelector('.amp-canvas-wrap'));
  assert.equal(rootNode.querySelector('.amp-ask-toggle').textContent,'让AI生成');
  assert.ok(rootNode.querySelector('.amp-schedule').textContent.includes('60')||rootNode.querySelector('.amp-schedule').textContent.includes('小时'));
  const canvas=rootNode.querySelector('.amp-frame-wrap');
  if(failed){
    assert.ok(canvas.textContent.includes('读取失败'));
    assert.ok(!canvas.textContent.includes('未生成'));
    fail=false;
    await React.act(()=>[...canvas.querySelectorAll('button')].find(b=>b.textContent==='重试').click());
  }
  assert.ok(canvas.textContent.includes('未生成'));
  await render(false);await render(true);
  for(const fn of [...timers.values()])await React.act(()=>fn());
  assert.equal(ops.includes('refresh'),false,'reopening/polling never generates');
  await React.act(()=>[...rootNode.querySelectorAll('.amp-frame-wrap button')].find(b=>b.textContent==='生成').click());
  assert.equal(ops.filter(op=>op==='refresh').length,1);
  assert.ok(rootNode.querySelector('.amp-frame-wrap').textContent.includes('正在生成'));
  assert.equal(rootNode.querySelector('[role="switch"]').getAttribute('aria-checked'),'true','schedule was preserved');
});

test('persistent legend and iframe navigation share bottom alignment and non-overlapping lanes',()=>{
 const source=readFileSync(new URL('../src/client.src.js',import.meta.url),'utf8');
 const frame=readFileSync(new URL('../lib/frame.js',import.meta.url),'utf8');
 const panel=source.match(/\.amp-legend-panel\{([^}]+)\}/)[1];
 const nav=frame.match(/body \.container \.diagram-container \.diagram-nav \{([^}]+)\}/)[1];
 assert.ok(panel.includes('bottom:16px'));
 assert.ok(panel.includes('left:16px'));
 assert.ok(!panel.includes('top:'));
 assert.ok(panel.includes('max-width:min(300px,calc(50% - 24px))'));
 assert.ok(panel.includes('max-height:calc(100% - 32px)'));
 assert.ok(panel.includes('overflow:auto;overscroll-behavior:contain'));
 assert.ok(nav.includes('right: 16px; bottom: 16px;'));
 assert.ok(nav.includes('translate: none !important'));
 assert.ok(nav.includes('max-width: calc(50% - 24px)'));
 assert.ok(nav.includes('box-sizing: border-box'));
 assert.ok(nav.includes('position: absolute'));
 assert.ok(frame.includes('height: 100vh; max-height: 100vh; overflow: hidden;'));
 assert.ok(frame.includes('--archify-nav-reserve: 0px !important'));
 assert.ok(nav.includes('transform: none !important'));
 assert.ok(nav.includes('flex-wrap: wrap; overflow: visible'));
 assert.ok(frame.includes('.diagram-nav button { flex-shrink: 0; }'));
 assert.ok(!source.includes('.amp-legend-panel summary'));
});
