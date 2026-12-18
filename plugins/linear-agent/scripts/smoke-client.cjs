// 客户端冒烟检查（仅开发用，不随包发布）：用替身模块加载器执行 client.js，对假 Cordis 上下文跑 apply()，
// 用真实 Host 组装（mock Linear + 内存端口）产生的页面状态，在 React 中服务端渲染各种状态，捕获渲染异常。
// 用法：NODE_PATH=<含 react 与 react-dom 的目录> node scripts/smoke-client.cjs
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const React = require('react');
const { renderToString } = require('react-dom/server');

(async () => {
  const root = path.join(__dirname, '..');
  const { createLinearAgent } = await import(path.join(root, 'index.js'));
  const { resolveConfig } = await import(path.join(root, 'lib/config.js'));
  const { createMemoryVault } = await import(path.join(root, 'lib/vault.js'));
  const { MemoryStateStore } = await import(path.join(root, 'lib/store.js'));
  const { MockLinear, MockHost, COLLEAGUE, HUMAN_KEY } = await import(path.join(root, 'test/mock-linear.mjs'));
  const { createModelStore } = await import(path.join(root, 'lib/models.js'));

  let loaded;
  const sandbox = { window: { __ModuleLoader__: { load: (m) => { loaded = m; } } }, globalThis: {}, console, setInterval, clearInterval, Date };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'client.js'), 'utf8'), sandbox);
  const mod = loaded.factory((name) => { if (name === 'react') return React; throw new Error('unexpected require ' + name); });

  const registrations = {};
  const ctx = {
    effect: () => () => {},
    locale: { register: () => () => {}, bind: () => (key) => key },
    slots: { inject: (_name, fn) => fn(), register: (opts, component) => { registrations[opts.key || opts.name] = { opts, component }; return () => {}; } },
    layout: { panelInfo: { getSnapshot: () => ({}) }, selectPanel() {} },
    get: () => undefined,
  };
  mod.apply(ctx);
  const main = registrations['@dsh-local/linear-agent:page'];
  const settings = registrations['@dsh-local/workbench#linear-agent'];
  if (!settings || !registrations['@dsh-local/linear-agent#linear-agent']) throw new Error('native config slots missing');
  const props = main.opts.inject();
  if (!registrations['sidebar.panellist']) throw new Error('sidebar icon not registered');

  const llm = { listProviders: () => [{ id: 'p1', name: 'P1' }], listModels: async () => [{ id: 'm1', name: 'M1', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' } }] };
  const linear = new MockLinear();
  const host = new MockHost();
  const agent = createLinearAgent({ logger: { warn() {} } }, resolveConfig({ projects: { workbench: '/tmp/w' } }), { api: linear, vault: createMemoryVault(), ownerVault: createMemoryVault(), store: new MemoryStateStore(), host, models: createModelStore({ memory: {} }), getLlm: () => llm });
  agent.poller.stop();
  // 服务端渲染分别选择两个业务标签，验证它们各自的可见内容。
  const render = (label, tab = 'issues') => {
    props.store.set({ featureTab: tab });
    const html = renderToString(React.createElement(main.component, props));
    if (!html.includes('lna-page')) throw new Error(label + ': page did not render');
    return html;
  };
  const renderSettings = () => renderToString(React.createElement(settings.component, { ...settings.opts.inject(), view: 'page' }));
  const taskOnly = (html) => {
    if (/type="password"|form.secret|form.apiKey|weekly.enabled|section.projects|merge.auto|wf.refresh/.test(html)) throw new Error('task page contains settings');
    if ((html.match(/role="tab"/g) || []).length !== 2) throw new Error('expected two business feature tabs');
  };
  const tabCount = (html) => (html.match(/role="tab"/g) || []).length;
  const noNative = (html, label) => { if (/<select|type="checkbox"/.test(html)) throw new Error(label + ': native select/checkbox rendered'); };

  props.store.set({ data: null });
  render('loading');
  props.store.set({ data: await agent.handle({ op: 'state' }) });
  let html = render('unconfigured');
  taskOnly(html);
  if (!html.includes('block.go')) throw new Error('unconfigured: missing native settings link');
  html = renderSettings();
  if (!html.includes('form.secret')) throw new Error('unconfigured: no credential form');

  await agent.handle({ op: 'configure', clientId: linear.app.clientId, clientSecret: linear.app.clientSecret });
  props.store.set({ data: await agent.handle({ op: 'state' }) });
  taskOnly(render('no owner'));
  html = renderSettings();
  if (!html.includes('form.apiKey') || !html.includes('owner.hint')) throw new Error('no owner: no personal key form');
  if (tabCount(html) !== 4) throw new Error('settings: expected the four settings tabs');
  await agent.handle({ op: 'setOwner', apiKey: HUMAN_KEY });
  // 没有默认模型：没选模型时任务页是 block.models，设置页有「模型」两行（提供商、模型、思考等级三个选择）
  props.store.set({ data: await agent.handle({ op: 'state' }), modelsView: (await agent.handle({ op: 'getModels' })).models });
  taskOnly(render('no models'));
  if (!render('no models').includes('block.models')) throw new Error('no models: blocker missing');
  html = renderSettings();
  for (const needle of ['section.models', 'models.issue', 'models.weekly', 'models.provider', 'models.model', 'models.level', 'models.unset']) if (!html.includes(needle)) throw new Error('models: missing ' + needle);
  const saved = await agent.handle({ op: 'setModels', models: { issue: { provider: 'p1', model: 'm1', reasoningEffort: 'high' } } });
  if (!saved.ok || saved.models.missing.length !== 0) throw new Error('models: save failed');
  props.store.set({ data: saved });
  if (render('models set').includes('block.models')) throw new Error('models set: blocker should be gone');
  if (!renderSettings().includes('models.sameAsIssue')) throw new Error('models set: weekly should show the issue label');
  linear.addIssue({ id: 'i1', identifier: 'A4A-1', title: '修复登录' });
  linear.addIssue({ id: 'i2', identifier: 'A4A-2', projectId: 'p-other' });
  linear.addIssue({ id: 'i3', identifier: 'A4A-3' });
  linear.addIssue({ id: 'i4', identifier: 'A4A-4', assignee: COLLEAGUE });
  linear.addIssue({ id: 'i5', identifier: 'A4A-5', projectId: null });
  await agent.coordinator.runRound();
  linear.setDelegate('i3', null);
  await agent.coordinator.runRound();
  props.store.set({ data: await agent.handle({ op: 'state' }) });
  props.store.set({ workflow: await agent.handle({ op: 'workflow' }) });
  html = render('authorized');
  taskOnly(html);
  const taskHtml = html;
  html = renderSettings();
  noNative(html, 'configured');
  for (const needle of ['wf.event.completedNoPr', 'wf.list.activeStates', 'section.merge', 'merge.auto', 'role="switch"', 'role="radiogroup"', 'lna-tags', 'role="combobox"']) if (!html.includes(needle)) throw new Error('workflow: missing ' + needle);
  if (!html.includes('section.projects') || !html.includes('auth.renew')) throw new Error('settings: missing projects or app row');
  // 冒烟环境没有工作区列表：就地入口是「去设置」；截图环境有列表时是工作区选择器
  for (const needle of ['missing.noProjectOne', 'work.no-project']) if (!taskHtml.includes(needle)) throw new Error('missing banner: missing ' + needle);
  for (const needle of ['A4A-1', '修复登录', 'work.waiting', 'work.needs-dir', 'work.stopped', 'work.others', 'issue.openSession']) {
    if (!taskHtml.includes(needle)) throw new Error('authorized: missing ' + needle);
  }
  // 配置标签页：项目周报设置与已配置工作区的项目行（开关、分段控件、自写选择器，不用原生控件）
  for (const needle of ['section.weekly', 'weekly.enabled', 'weekly.weekday', 'weekly.day.5', 'weekly.time']) if (!html.includes(needle)) throw new Error('weekly: missing ' + needle);
  await agent.handle({ op: 'setWeekly', settings: { enabled: true, weekday: 1, time: '09:30' } });
  props.store.set({ data: await agent.handle({ op: 'state' }) });
  taskOnly(render('weekly enabled'));
  html = renderSettings() + render('weekly runs', 'weekly');
  noNative(html, 'weekly enabled');
  for (const needle of ['weekly.next', 'weekly.status.pending', '09:30']) if (!html.includes(needle)) throw new Error('weekly enabled: missing ' + needle);
  if (html.includes(HUMAN_KEY)) throw new Error('personal key leaked into page');
  if (html.includes(linear.app.clientSecret)) throw new Error('secret leaked into page');

  linear.deleteApp();
  await agent.coordinator.runRound();
  props.store.set({ data: await agent.handle({ op: 'state' }) });
  html = render('unauthorized');
  taskOnly(html);
  if (!html.includes('block.auth')) throw new Error('unauthorized: blocker missing');
  html = renderSettings();
  if (!html.includes('auth.resume')) throw new Error('unauthorized: no retry button');

  linear.unreachable = true;
  props.store.set({ loadError: 'HTTP 500' });
  render('load error');
  console.log('client smoke ok');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
