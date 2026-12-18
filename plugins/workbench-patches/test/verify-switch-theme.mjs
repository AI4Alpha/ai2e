// Explicit isolated browser check; reads shipped CSS, never connects to a profile.
import assert from 'node:assert/strict';
import asar from '@electron/asar';
import { chromium } from 'playwright';
import { SWITCH_THEME_CSS } from '../src/switch-theme.js';
const archive = '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar';
const css = asar.extractFile(archive, 'dsh/node_modules/@deepseek-ai/dsh-web-frontend/dist/assets/index-Jtzf36XE.css').toString();
assert.ok(css.includes('._switch_1ik0f_5[aria-checked=true]'));
const browser = await chromium.launch({ headless:true });
try {
  const page = await browser.newPage();
  for (const dark of [false,true]) {
    await page.setContent('<style>'+css+'</style><body style="background:'+(dark?'#161616':'#ffffff')+';--dsw-focus-ring-color:'+(dark?'#a9bdff':'#264abf')+';--dsw-alias-brand-primary:blue"><button id="on" class="_switch_1ik0f_5" role="switch" aria-checked="true"><span class="_thumb_1ik0f_33"></span></button><button id="off" class="_switch_1ik0f_5" role="switch" aria-checked="false"><span class="_thumb_1ik0f_33"></span></button><button id="disabled" disabled class="_switch_1ik0f_5" role="switch" aria-checked="true"></button><button id="primary" style="background:var(--dsw-alias-brand-primary)">Primary</button>');
    await page.addStyleTag({content:SWITCH_THEME_CSS});
    for (const [id, expected] of [['on','rgb(22, 128, 60)'],['off','rgb(118, 118, 118)']]) {
      const button = page.locator('#'+id);
      const color = () => button.evaluate(el=>getComputedStyle(el).backgroundColor);
      assert.equal(await color(),expected);
      await button.hover();assert.equal(await color(),expected);
      await page.mouse.down();assert.equal(await color(),expected);await page.mouse.up();
      await page.keyboard.press('Tab');await button.focus();assert.equal(await color(),expected);
      assert.equal(await button.evaluate(el=>getComputedStyle(el).outlineStyle),'solid');
      assert.equal(await button.evaluate(el=>getComputedStyle(el).outlineWidth),'2px');
    }
    assert.equal(await page.locator('#disabled').evaluate(el=>getComputedStyle(el).opacity),'0.45');
    assert.equal(await page.locator('#primary').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(0, 0, 255)');
  }
  console.log('PASS: shipped CSS fixture light/dark ON/OFF idle hover active focus, disabled, unrelated primary');
} finally {await browser.close();}
