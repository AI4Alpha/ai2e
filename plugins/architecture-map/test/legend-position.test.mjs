import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
