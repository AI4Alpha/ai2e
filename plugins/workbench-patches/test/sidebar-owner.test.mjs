import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';
import { test } from 'node:test';
import { buildSidebarOwnerSource, compileSidebarOwner, planSidebarOwnerOverlay } from '../maintenance/sidebar-owner.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

test('rejects unknown sources and unrelated exact-version input', () => {
  assert.throws(() => compileSidebarOwner(Buffer.from('not sidebar'), '0.2.1-rc.4'), /fingerprint/);
  assert.throws(() => compileSidebarOwner(Buffer.alloc(0), '0.2.1-rc.5'), /version/);
});

const sidebar = Object.freeze({ id: 'ui-sidebar', name: '@deepseek-ai/dsh-client-ui-sidebar' });
const account = Object.freeze({ id: 'ui-settings-account', name: '@deepseek-ai/dsh-client-ui-settings-account', config: { sample: true } });
const workbench = Object.freeze({ id: '@dsh-local/hide-contact-feedback:main', name: '@dsh-local/workbench-patches', disabled: false });
const roster = Object.freeze([sidebar, account, workbench]);
const plan = (entries = roster, options = {}) => planSidebarOwnerOverlay({ profile: 'desktop', version: '0.2.1-rc.4', entries, ...options });

test('overlay replaces only the sidebar owner and restores the preview config on rollback', () => {
  const candidate = { id: 'workbench-sidebar-owner', name: './workbench-sidebar-owner/dsh-client-ui-sidebar/lib/index.js' };
  assert.deepEqual(plan(), {
    enable: [{ ...sidebar, disabled: true }, { insert: [candidate] }, { id: workbench.id, name: workbench.name, config: { sidebarPreview: true } }],
    rollback: [{ ...sidebar, disabled: false }, { id: workbench.id, name: workbench.name, config: {} }],
  });
  assert.deepEqual(plan([account, workbench, { ...sidebar, disabled: false }]), plan());
  assert.notEqual(plan().enable, plan().enable);
});

test('overlay refuses non-desktop releases, ambiguous owners and customized baselines', () => {
  assert.throws(() => plan(roster, { profile: 'web' }), /desktop/);
  assert.throws(() => plan(roster, { version: '0.2.1-rc.5' }), /version/);
  for (const entries of [[], [sidebar, sidebar], [{ ...sidebar, disabled: true }], [{ ...sidebar, disabled: 'unknown' }], [{ ...sidebar, config: { custom: true } }], [sidebar, { ...sidebar, id: 'shadow' }], [sidebar, { id: 'workbench-sidebar-owner', name: 'unrelated' }], [{ ...sidebar, name: '@example/changed' }]]) {
    assert.throws(() => plan(entries), /sidebar/);
  }
});

test('preview overlay retains existing config and refuses unknown or disabled Workbench rows', () => {
  const config = { sidebarPreview: false, untouched: { stage: 'fixture' } };
  const patches = plan([sidebar, { ...workbench, config }]);
  assert.deepEqual(patches.enable.at(-1).config, { ...config, sidebarPreview: true });
  assert.deepEqual(patches.rollback.at(-1).config, config);
  assert.notEqual(patches.rollback.at(-1).config.untouched, config.untouched);
  assert.deepEqual(config, { sidebarPreview: false, untouched: { stage: 'fixture' } });
  for (const entries of [[sidebar], [sidebar, workbench, workbench], [sidebar, { ...workbench, disabled: true }], [sidebar, { ...workbench, name: '@example/replaced' }], [sidebar, { ...workbench, config: { sidebarPreview: 'true' } }], [sidebar, { ...workbench, config: { expression: undefined } }], [sidebar, { ...workbench, config: null }]]) {
    assert.throws(() => plan(entries), /Workbench/);
  }
});

test('publication source refuses mismatched metadata before reading runnable files', () => {
  const reads = [];
  assert.throws(() => buildSidebarOwnerSource(path => {
    reads.push(path);
    return Buffer.from('{"name":"@deepseek-ai/dsh-client-ui-sidebar","version":"0.2.1-rc.4"}');
  }), /fingerprint.*package.json/);
  assert.deepEqual(reads, ['package.json']);
});

const fixture = process.env.WORKBENCH_SIDEBAR_OWNER_FIXTURE;
test('exact rc.4 bytes produce the reviewed sidebar client without modifying the source', { skip: !fixture }, () => {
  const source = readFileSync(fixture);
  const original = Buffer.from(source);
  const candidate = compileSidebarOwner(source, '0.2.1-rc.4');
  assert.deepEqual(source, original);
  assert.deepEqual(compileSidebarOwner(source, '0.2.1-rc.4'), candidate);
  const altered = Buffer.from(original);
  altered[altered.length - 1] ^= 1;
  assert.throws(() => compileSidebarOwner(altered, '0.2.1-rc.4'), /fingerprint/);
  assert.equal(sha256(candidate), 'd2f203aa0804c05004b32cd1da76639bf4b6c55b3dc6bb5b46c3a7556fd0914c');
  assert.doesNotThrow(() => new Script(candidate.toString('utf8')));
  assert.throws(() => compileSidebarOwner(candidate, '0.2.1-rc.4'), /fingerprint/);
  assert.throws(() => compileSidebarOwner(source, '0.2.1-rc.5'), /version/);
});
