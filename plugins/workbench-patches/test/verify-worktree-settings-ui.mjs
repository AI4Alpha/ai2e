// Isolated browser smoke: generated client, React, synthetic Host bridge. No profile, cookies or real Host calls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';
const require = createRequire(import.meta.url);
const packages = { react: 'react', 'react-dom': 'react-dom', 'react-dom/client': 'react-dom-client', scheduler: 'scheduler' };
const libs = Object.entries(packages).map(([id, filename]) => {
  const folder = dirname(require.resolve(id.startsWith('react-dom') ? 'react-dom/package.json' : id + '/package.json'));
  return JSON.stringify(id) + ':function(require,module,exports){' + readFileSync(join(folder,'cjs',filename+'.production.js'),'utf8') + '\n}';
});
const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const [output, themePath] = process.argv.slice(2);
assert.ok(themePath, 'pass the output directory and installed dsh-client-ui-theme/src/styles/design-platform.css path');
// Read the installed Host stylesheet for the fixture; do not vendor its token definitions.
const themeCss = readFileSync(themePath, 'utf8');
const browser = await chromium.launch({ headless: true, args: ['--password-store=basic','--use-mock-keychain','--disable-background-networking'] });
try {
  for (const [width,height,mode,version,entry] of [[1440,900,'light','0.2.2-rc.3','global'],[768,900,'light','0.2.2-rc.3','global'],[390,844,'light','0.2.2-rc.3','row'],[1440,900,'dark','0.2.2-rc.3','global'],[768,900,'light','0.2.1-rc.4','row']]) {
    const page = await browser.newPage({ viewport:{ width,height }, colorScheme:mode });
    const errors=[]; page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.abort());
    await page.setContent('<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font-family:system-ui;margin:0;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);color-scheme:light dark}main{max-width:960px;margin:24px auto;padding:24px;box-sizing:border-box;background:var(--dsw-alias-bg-layer-1);border-radius:16px}header{display:flex;align-items:center;gap:8px;margin-bottom:24px;font-weight:600}@media(max-width:768px){main{margin:12px}}</style></head><body><main><header id="nav"></header><div id="root"></div></main></body></html>');
    await page.addStyleTag({ content: themeCss });
    if (mode === 'dark') await page.locator('body').evaluate(body => body.setAttribute('data-ds-dark-theme', ''));
    await page.addScriptTag({ content: 'const modules={' + libs.join(',') + '};const cache={};window.fixtureRequire=function(id){if(!cache[id]){const m=cache[id]={exports:{}};modules[id](window.fixtureRequire,m,m.exports);}return cache[id].exports;};window.__ModuleLoader__={load(m){window.plugin=m.factory(window.fixtureRequire)}};' });
    await page.evaluate(([version, entry]) => {
      window.__DSH_BOOT__ = { release: { version }, entries: [] };
      window.fixtureState = { scenario: 'missing', settings: { provider: '', model: '', level: '' }, posts: [] };
      window.__DSH_TRANSPORT__ = { async fetch(path, init) {
        const url = new URL(path, 'https://isolated.invalid');
        if (url.pathname === '/api/workbench-patches') return Response.json({ supported: true, patches: [{ pkg: 'worktree', title: 'Worktree', state: 'applied' }], note: '仅手动维护。', command: 'node plugins/patches/apply.mjs --profile desktop' });
        if (url.pathname !== '/api/workbench-patches/worktree-naming') throw Error('unexpected transport path');
        const s=window.fixtureState;
        if(s.scenario==='missing') return new Response('',{status:404});
        if(init.method==='POST'){s.settings=JSON.parse(init.body);s.posts.push(s.settings);return Response.json({settings:s.settings,runtime:'ready'});}
        if(url.searchParams.has('model')) return Response.json({levels:[{id:'high',name:'高'}]});
        if(url.searchParams.has('provider')) return Response.json({models:[{id:'demo-text',name:'示例模型'}]});
        return Response.json({settings:s.settings,providers:[{id:'demo',name:'示例提供方'}],catalog:'ready',runtime:'ready'});
      } };
      window.mountFixture = () => {
        const entries = [];
        // Apply settings slots only. Sidebar effects belong to a different feature.
        window.plugin.apply({ effect() {}, slots: { inject(_name, work) { work(); }, register(opts, render) { entries.push({opts,render}); } } });
        const nav = entries.find(r => r.opts.name==='settings.section');
        const icon = entries.find(r => r.opts.name==='settings.section.icon');
        const row = entries.find(r => r.opts.name==='plugins.row.config' && r.opts.key.startsWith('@dsh-local/workbench#'));
        if (Boolean(icon) !== version.startsWith('0.2.2') || row.render !== nav.render) throw Error('settings slot contract');
        const React = window.fixtureRequire('react'); const {createRoot}=window.fixtureRequire('react-dom/client');
        createRoot(document.querySelector('#nav')).render(React.createElement(React.Fragment,null,icon?React.createElement(icon.render,{size:16}):null,nav.opts.label()));
        createRoot(document.querySelector('#root')).render(React.createElement(entry==='global'?nav.render:row.render,{view:'page'}));
      };
    },[version,entry]);
    await page.addScriptTag({ content: client });
    await page.evaluate(() => window.mountFixture());
    const form = page.getByRole('form',{name:'Worktree 命名模型'});
    const notice = form.getByRole('status');
    await notice.getByText('命名设置尚未加载。',{exact:false}).waitFor();
    const maintenance = page.getByText('补丁维护',{exact:true});
    const oldY=(await maintenance.boundingBox()).y;
    await page.evaluate(() => {window.fixtureState.scenario='ready';});
    await form.getByRole('button',{name:'重试'}).click();
    await form.getByRole('combobox',{name:'提供方'}).click();
    await form.getByRole('option',{name:'示例提供方'}).click();
    await form.getByRole('combobox',{name:'模型',exact:true}).click();
    await form.getByRole('option',{name:'示例模型'}).click();
    await form.getByRole('combobox',{name:'推理强度'}).click();
    await form.getByRole('option',{name:'高',exact:true}).click();
    const submit = form.getByRole('button', { name: '保存', exact: true });
    const reset = form.getByRole('button', { name: '恢复默认', exact: true });
    const controlStyles = node => {
      const css = getComputedStyle(node);
      return { width: css.borderTopWidth, style: css.borderTopStyle, border: css.borderTopColor, height: css.height, background: css.backgroundColor };
    };
    const assertOutline = (css, height) => {
      assert.equal(css.style, 'solid'); assert.equal(css.width, '1px'); assert.equal(css.height, height);
      assert.notEqual(css.border, 'rgba(0, 0, 0, 0)');
    };
    for (const picker of await form.getByRole('combobox').all()) assertOutline(await picker.evaluate(controlStyles), '32px');
    assertOutline(await reset.evaluate(controlStyles), '28px');
    const primary = await submit.evaluate(controlStyles);
    assert.equal(primary.width, '1px'); assert.equal(primary.style, 'solid'); assert.equal(primary.height, '28px');
    assert.notEqual(primary.background, 'rgba(0, 0, 0, 0)', 'primary action has a visible fill');
    await submit.click();
    await notice.getByText('已保存',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(() => window.fixtureState.posts),[{provider:'demo',model:'demo-text',level:'high'}]);
    assert.equal((await maintenance.boundingBox()).y,oldY);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
    if (output && version.startsWith('0.2.2')) await page.screenshot({path:join(output,'after-worktree-'+width+'-'+mode+'.png')});
    await form.getByRole('button',{name:'恢复默认'}).click();
    await form.getByRole('button',{name:'保存',exact:true}).click();
    await notice.getByText('已保存',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(() => window.fixtureState.posts.at(-1)),{provider:'',model:'',level:''});
    assert.deepEqual(errors,[]);
    await page.close();
    console.log(version,width,mode,entry,'passed');
  }
} finally { await browser.close(); }
