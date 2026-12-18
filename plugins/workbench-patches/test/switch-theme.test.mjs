import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { SWITCH_SELECTOR, SWITCH_THEME_CSS, mountSwitchTheme } from '../src/switch-theme.js';

test('official Switch fixture: checked/off, disabled and unrelated controls; reversible lifecycle', () => {
  const dom = new JSDOM('<html><head></head><body></body></html>');
  const { document } = dom.window;
  document.body.innerHTML = [true,false].flatMap(checked => [false,true].map(disabled =>
    '<button class="_switch_1ik0f_5" role="switch" aria-checked="'+checked+'" '+(disabled?'disabled':'')+'><span class="_thumb_1ik0f_33"></span></button>')).join('') + '<button id="ordinary">Primary</button><button role="switch" class="future">Future</button>';
  const stop = mountSwitchTheme(document);
  assert.equal(document.querySelectorAll(SWITCH_SELECTOR).length, 4);
  assert.equal(document.querySelector('#ordinary').matches(SWITCH_SELECTOR), false);
  assert.equal(document.querySelector('.future').matches(SWITCH_SELECTOR), false);
  for (const button of document.querySelectorAll(SWITCH_SELECTOR)) {
    const checked = button.getAttribute('aria-checked') === 'true';
    assert.equal(dom.window.getComputedStyle(button).backgroundColor, checked?'rgb(22, 128, 60)':'rgb(118, 118, 118)');
    assert.equal(button.querySelector('span').className, '_thumb_1ik0f_33');
  }
  assert.equal(document.querySelectorAll('style[data-workbench-patches="official-switch-theme"]').length,1);
  stop(); stop(); assert.equal(document.querySelectorAll('style').length,0);
  mountSwitchTheme(document)(); dom.window.close();
});
test('ON and OFF retain state through hover active keyboard focus; focus token is not recolored', () => {
  assert.ok(SWITCH_THEME_CSS.includes(':is(:hover,:active,:focus-visible)'));
  assert.ok(SWITCH_THEME_CSS.includes('outline:2px solid var(--dsw-focus-ring-color'));
  assert.doesNotMatch(SWITCH_THEME_CSS, /outline:none|:root|!important/);
  assert.match(SWITCH_THEME_CSS, /forced-color-adjust:auto/);
});
