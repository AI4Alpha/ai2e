import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const React = require('react');
const { JSDOM } = require('jsdom');
const { PopupCard } = require('../client/src/popup-view.js');
const { createPopupQueue } = require('../client/src/popup-queue.js');
const { zh, en } = require('../client/src/i18n.js');
const t = (key, args) => String(zh[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => args?.[k] ?? key);
const revision = n => n.repeat(64);
const row = (id = 'a', rev = revision('a')) => ({ id, workspaceId: 'w', workspace: { id: 'w', title: 'Fixture' }, title: id, type: 'confirmation', status: 'pending', round: 1, updatedAt: '2026-11-21T10:00:00Z', contentRevision: rev });
async function mount(ctx, options = {}) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://fixture.invalid', pretendToBeVisual: true });
  const saved = new Map(['window', 'document', 'navigator', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperties(globalThis, { window: { configurable: true, value: dom.window }, document: { configurable: true, value: dom.window.document }, navigator: { configurable: true, value: dom.window.navigator }, IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true } });
  const animations = [];
  dom.window.HTMLElement.prototype.animate = function (frames) {
    let resolve; const finished = new Promise(r => { resolve = r; });
    const animation = { frames, element: this, finished, resolve, cancel() {} };
    animations.push(animation); return animation;
  };
  let persisted = '';
  const storage = { getItem: () => persisted, setItem: (_key, value) => { persisted = value; } };
  const queue = createPopupQueue({ storage });
  queue.ingest([{ ...row(), ...options.row, reviewAssignment: options.reviewAssignment, gateState: options.gateState }, row('b', revision('b'))]);
  const calls = [], details = [];
  let readFails = options.readFails || 0;
  const api = { getReview: async ({ reviewId }) => {
    if (readFails-- > 0) return { ok: false, error: { code: 'UNAVAILABLE', message: 'read failed' } };
    const selected = queue.getSnapshot().current;
    return { ok: true, value: { workspace: { title: 'Fixture' }, sessions: options.sessions, sessionTitles: options.sessionTitles, review: { ...selected, id: reviewId, rounds: [{ content: '审核内容。', summary: options.summary || '', action: options.action, origin: options.origin, manualReason: options.manualReason, risk: { level: options.risk || 'normal', tags: options.riskTags || [] } }] } } };
  }, decide: async input => { calls.push(input); return options.decide ? options.decide(input) : { ok: true, value: { review: { id: input.reviewId, workspaceId: input.workspaceId, contentRevision: input.expectedRevision, status: input.decision } } }; } };
  const { createRoot } = require('react-dom/client');
  const root = createRoot(document.getElementById('root'));
  const refresh = () => {};
  function View() {
    const state = React.useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot);
    return state.current ? React.createElement(PopupCard, { key: state.current.id + state.current.contentRevision, queue, snapshot: state, api, t: options.t || t,
      refresh, openSession: options.openSession, openDetail: (...args) => details.push(args) }) : null;
  }
  await React.act(async () => root.render(React.createElement(View)));
  ctx.after(async () => { await React.act(async () => root.unmount()); queue.destroy(); dom.window.close(); for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  const click = async node => { await React.act(async () => node.click()); };
  const finish = async () => { const animation = animations.at(-1); await React.act(async () => animation.resolve()); return animation; };
  const button = name => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === name);
  return { queue, animations, calls, details, click, finish, button, dom, storage, $: selector => document.querySelector(selector) };
}

test('details expand inside the same card without navigation or clearing an opinion', async ctx => {
  const page = await mount(ctx); await page.finish();
  assert.ok(page.$('.rvw-popup-risk-icon[aria-label="低风险，绿色"]'));
  await page.click(page.button('通过'));
  const input = page.$('textarea');
  await React.act(async () => { const setter = Object.getOwnPropertyDescriptor(page.dom.window.HTMLTextAreaElement.prototype, 'value').set; setter.call(input, '保留展开前意见'); input.dispatchEvent(new page.dom.window.Event('input', { bubbles: true })); });
  await page.click(page.button('查看详情'));
  assert.ok(page.$('[data-popup-details]'));
  assert.equal(page.$('.rvw-popup-body textarea'), null, 'comment never enters the scrolling body');
  assert.ok(page.$('.rvw-popup-foot textarea'));
  const row = page.button('收起详情').closest('.rvw-popup-footer-row');
  assert.equal(page.button('确认通过').closest('.rvw-popup-footer-row'), row);
  assert.equal(page.button('取消').closest('.rvw-popup-footer-row'), row);
  assert.match(page.$('[data-popup-details]').textContent, /审核内容/);
  assert.equal(page.button('收起详情').getAttribute('aria-expanded'), 'true');
  assert.equal(page.$('textarea').value, '保留展开前意见');
  assert.deepEqual(page.details, []);
  assert.deepEqual(page.calls, []);
  await page.click(page.button('收起详情'));
  assert.equal(page.$('[data-popup-details]'), null);
  assert.equal(page.$('textarea').value, '保留展开前意见');
});

test('all risk levels keep the same shield while authoritative risk changes its color tone', async ctx => {
  const page = await mount(ctx, { risk: 'high' }); await page.finish();
  assert.equal(page.$('.rvw-popup-head').dataset.popupRisk, 'high');
  assert.ok(page.$('.rvw-popup-risk-icon[aria-label="高风险，需仔细确认"]'));
  assert.equal(page.$('.rvw-popup-head').dataset.popupRiskTone, 'high');
  assert.equal(page.$('.rvw-popup-risk-icon path').getAttribute('d'), 'M12 3 5 5.5v6c0 4.5 3 7.5 7 9.5 4-2 7-5 7-9.5v-6Z');
  assert.match(page.$('.rvw-popup-body').textContent, /请核对动作范围与影响后确认/);
});

test('explicit trading, production and destructive high risk use danger tone on the same shield', async ctx => {
  const page = await mount(ctx, { risk: 'high', riskTags: ['destructive'] }); await page.finish();
  assert.equal(page.$('.rvw-popup-head').dataset.popupRiskTone, 'high');
  assert.equal(page.$('.rvw-popup-risk-icon path').getAttribute('d'), 'M12 3 5 5.5v6c0 4.5 3 7.5 7 9.5 4-2 7-5 7-9.5v-6Z');
});

test('close moves down completely before the next card enters up, with persistent version dismissal and no decision', async ctx => {
  const page = await mount(ctx);
  assert.equal(page.queue.getSnapshot().phase, 'entering');
  assert.equal(page.animations[0].frames[0].transform, 'translateY(28px)');
  await page.finish();
  await page.click(page.$('button[aria-label="关闭本次提示"]'));
  assert.equal(page.queue.getSnapshot().phase, 'exiting');
  assert.equal(page.$('[data-popup-review]').dataset.popupReview, 'a');
  assert.equal(page.animations.at(-1).frames[1].transform, 'translateY(28px)');
  await page.finish();
  assert.equal(page.$('[data-popup-review]').dataset.popupReview, 'b');
  assert.equal(page.queue.getSnapshot().phase, 'entering');
  assert.deepEqual(page.calls, []);
  const reload = createPopupQueue({ storage: page.storage }); reload.ingest([row()]);
  assert.equal(reload.getSnapshot().current, null); reload.destroy();
});

test('approve and reject both show an optional comment form and send displayed contentRevision; rejection may skip AI', async ctx => {
  const page = await mount(ctx); await page.finish();
  await page.click(page.button('通过'));
  assert.ok(page.$('textarea'));
  assert.equal(page.calls.length, 0, 'choosing approve is not submitting');
  await page.click(page.button('确认通过'));
  assert.equal(page.calls[0].decision, 'approved');
  assert.equal(page.calls[0].comment, '');
  assert.equal(page.calls[0].expectedRevision, revision('a'));
  await page.finish(); await page.finish();
  await page.click(page.button('驳回'));
  await page.click(page.$('input[type="checkbox"]'));
  await page.click(page.button('确认驳回'));
  assert.equal(JSON.parse(page.storage.getItem()).snoozes.length, 1, 'only successful rejection starts identity cooldown');
  assert.equal(page.calls[1].decision, 'rejected');
  assert.equal(page.calls[1].comment, '');
  assert.equal(page.calls[1].rework, 'none');
  assert.equal(page.calls[1].expectedRevision, revision('b'));
});

test('failed submission keeps comment and version available for explicit retry', async ctx => {
  let attempts = 0;
  const page = await mount(ctx, { decide: async () => ++attempts === 1 ? { ok: false, error: { code: 'UNAVAILABLE', message: 'save failed' } } : { ok: true } });
  await page.finish(); await page.click(page.button('通过'));
  const input = page.$('textarea');
  await React.act(async () => { const setter = Object.getOwnPropertyDescriptor(page.dom.window.HTMLTextAreaElement.prototype, 'value').set; setter.call(input, '保留意见'); input.dispatchEvent(new page.dom.window.Event('input', { bubbles: true })); });
  await page.click(page.button('确认通过'));
  assert.equal(page.queue.getSnapshot().phase, 'visible');
  assert.equal(page.$('textarea').value, '保留意见');
  assert.ok(page.$('[role="alert"]'));
  await page.click(page.button('确认通过'));
  assert.equal(page.calls.length, 2);
  assert.equal(page.calls[1].comment, '保留意见');
  assert.equal(page.queue.getSnapshot().phase, 'exiting');
});

test('visible content update retires old card before requeue, and failed detail read has an actual retry', async ctx => {
  const page = await mount(ctx, { readFails: 1 }); await page.finish();
  assert.ok(page.$('[role="alert"]'));
  await page.click(page.button('重试'));
  await page.click(page.button('通过')); assert.ok(page.$('textarea'));
  await React.act(async () => page.queue.ingest([row('a', revision('c'))]));
  assert.equal(page.queue.getSnapshot().phase, 'exiting');
  assert.equal(page.button('确认通过').disabled, true);
  assert.equal(page.$('[data-popup-revision]').dataset.popupRevision, revision('a'));
  await page.finish();
  assert.equal(page.$('[data-popup-revision]').dataset.popupRevision, revision('c'));
  assert.equal(page.$('textarea'), null, 'replacement gets a clean draft, not an old approval');
  assert.equal(page.calls.length, 0);
});

test('successful envelope with cancelled native receipt does not count as rejection snooze', async ctx => {
  const page = await mount(ctx, {decide: async input => ({ok:true,value:{review:{id:input.reviewId,workspaceId:input.workspaceId,status:'withdrawn',nativePermission:{state:'cancelled'}}}})});await page.finish()
  await page.click(page.button('驳回'));await page.click(page.button('确认驳回'))
  assert.equal(JSON.parse(page.storage.getItem()).snoozes.length,0)
})
test('rejected receipt for a different revision does not count snooze', async ctx => {
  const page = await mount(ctx, {decide: async input => ({ok:true,value:{review:{id:input.reviewId,workspaceId:input.workspaceId,status:'rejected',contentRevision:'other-revision'}}})});await page.finish()
  await page.click(page.button('驳回'));await page.click(page.button('确认驳回'))
  assert.equal(JSON.parse(page.storage.getItem()).snoozes.length,0)
})
test('complete card keeps original header, body title, metadata, full summary and action', async ctx => {
  const summary='完整摘要第一段。\n'+'必须保留的范围说明。'.repeat(20)
  const page=await mount(ctx,{summary,action:{description:'审核通过后检查并提交指定改动。'}});await page.finish()
  assert.equal(page.$('.rvw-popup-head strong').textContent,'待审核')
  assert.equal(page.$('.rvw-popup-body h3').textContent,'a')
  assert.match(page.$('.rvw-popup-body .rvw-row').textContent,/Fixture/)
  assert.equal(page.$('.rvw-popup-summary').textContent,summary)
  assert.equal(page.$('.rvw-popup-action').textContent,'审核通过后检查并提交指定改动。')
  assert.ok(page.button('查看详情') && page.button('驳回') && page.button('通过'))
})

for (const [risk, manualReason, expected] of [['medium', 'unsupported-action-shape', '动作范围待核实'], ['low', 'gate-model-not-configured', '审核门阀模型未配置'], ['low', 'gate-unavailable', '审核门阀评估不可用'], ['low', 'gate-manual', '审核门阀要求人工确认']]) {
  test('pending ' + risk + ' keeps its risk color and shows manual reason ' + manualReason, async ctx => {
    const page = await mount(ctx, { risk, manualReason, reviewAssignment: 'human', gateState: manualReason === 'gate-manual' ? 'manual' : 'decided' }); await page.finish();
    assert.equal(page.$('.rvw-popup-head').dataset.popupRisk, risk);
    assert.match(page.$('.rvw-popup-body').textContent, new RegExp(expected));
    assert.doesNotMatch(page.$('.rvw-popup-body').textContent, /高风险动作必须|高风险，|极高风险/);
    assert.equal(page.queue.getSnapshot().current.status, 'pending');
    assert.deepEqual(page.calls, []);
  });
}
for (const native of [false, true]) {
  test('PopupCard shows current conversation title for ' + (native ? 'native SSH permission' : 'normal review'), async ctx => {
    const opened = [];
    const page = await mount(ctx, {
      row: { source: { kind: native ? 'native' : 'ai', sessionId: 'source-session', title: '旧标题' },
        ...(native ? { type: 'permission', sessionId: 'source-session', nativePermission: { state: 'pending', toolName: 'ssh_exec' } } : {}) },
      sessions: { 'source-session': true }, sessionTitles: { 'source-session': '改名后的当前标题' },
      openSession: id => opened.push(id),
    });
    const origin = page.$('[data-popup-origin]');
    assert.equal(origin.textContent, '对话来源：改名后的当前标题');
    assert.equal(origin.querySelector('button').getAttribute('aria-label'), '改名后的当前标题');
    await page.click(origin.querySelector('button'));
    assert.deepEqual(opened, ['source-session']);
    assert.deepEqual(page.calls, []);
  });
}

test('PopupCard hides conversation origin without an explicit association, even with known titles', async ctx => {
  const page = await mount(ctx, { sessionTitles: { unrelated: '不能猜测关联' }, row: { source: { kind: 'scan' }, deliveryTarget: { kind: 'existing', sessionId: 'unrelated' } } });
  assert.equal(page.$('[data-popup-origin]'), null);
});

test('PopupCard uses saved title when current title is unavailable and localizes the label', async ctx => {
  const page = await mount(ctx, { row: { source: { sessionId: 'source-session', title: 'Saved title' } }, t: key => en[key] ?? key });
  assert.equal(page.$('[data-popup-origin]').textContent, 'Conversation source:Saved title');
});

test('PopupCard supports native sessionId and explicit round origin fallbacks', async ctx => {
  const page = await mount(ctx, { row: { sessionId: 'native-session', nativePermission: { state: 'pending' } }, sessionTitles: { 'native-session': 'Native title' } });
  assert.equal(page.$('[data-popup-origin]').textContent, '对话来源：Native title');
});

test('PopupCard supports explicit round origin without inferring a handling conversation', async ctx => {
  const page = await mount(ctx, { origin: { conversation: { sessionId: 'origin-session', title: 'Origin title' } } });
  assert.equal(page.$('[data-popup-origin]').textContent, '对话来源：Origin title');
});
