import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url), React=require('react');
const {renderToStaticMarkup}=require('react-dom/server'), {Icon,IconButton}=require('../client/src/icons.js');
test('scan is document inspection, not QR or refresh; button retains scan action and labels',()=>{
 const html=renderToStaticMarkup(React.createElement(Icon,{name:'scan'}));
 assert.match(html,/cx="16" cy="16" r="4"/);assert.match(html,/m19 19 3 3/);assert.ok(!html.includes('M3 7V5'));assert.ok(!html.includes('M21 12a9'));
 let calls=0;const button=IconButton({name:'scan',label:'立即扫描',disabled:true,onClick:()=>calls++});
 assert.equal(button.props.title,'立即扫描');assert.equal(button.props['aria-label'],'立即扫描');assert.equal(button.props.disabled,true);button.props.onClick();assert.equal(calls,1);
});
