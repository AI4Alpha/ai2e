import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, chmodSync, mkdtempSync, mkdirSync, writeFileSync, symlinkSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep, isAbsolute } from 'node:path';
import { parseSkill, parseYaml, splitFrontmatter, FrontmatterError } from '../lib/frontmatter.js';
import { createSkillProvider, PROVIDER_NAME, RANK } from '../lib/provider.js';
import * as plugin from '../index.js';

const ROOT = plugin.SKILLS_ROOT;
const lockedNames = Object.keys(JSON.parse(readFileSync(new URL('../skills-lock.json', import.meta.url), 'utf8')).skills).sort();
const realRoot = realpathSync(ROOT);
const within = (base, path) => {
  const rel = relative(base, path);
  return rel !== '' && !rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel);
};

function collectingLogger() {
  const warnings = [];
  return { warnings, warn: (message) => warnings.push(message) };
}

function tmpRoot(t) {
  const dir = mkdtempSync(join(tmpdir(), 'workbench-skills-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeSkill(root, dir, text, extra = {}) {
  mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, dir, 'SKILL.md'), text);
  for (const [rel, body] of Object.entries(extra)) {
    mkdirSync(join(root, dir, rel, '..'), { recursive: true });
    writeFileSync(join(root, dir, rel), body);
  }
}

const skillText = (name, more = '', body = '# Body\n\nUse it.\n') => `---\nname: ${name}\ndescription: Describe ${name}.\n${more}---\n\n${body}`;

test('lists every skill shipped in the plugin with its own directory as resource base', async () => {
  const logger = collectingLogger();
  const provider = createSkillProvider({ root: ROOT, logger });
  const listed = await provider.list();
  assert.ok(Array.isArray(listed), 'complete observation is a plain array');
  const dirs = readdirSync(ROOT, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  assert.deepEqual(listed.map((c) => c.name), dirs);
  assert.deepEqual(listed.map((c) => c.name), lockedNames);
  assert.deepEqual(logger.warnings, []);
  for (const c of listed) {
    const loaded = await provider.get(c);
    assert.equal(loaded.name, c.name);
    assert.ok(loaded.content.length > 0);
    assert.deepEqual(loaded.resourceBase, c.resourceBase);
    assert.equal(c.provider, PROVIDER_NAME);
    assert.equal(c.rank, RANK);
    assert.equal(c.resourceBase.kind, 'directory');
    assert.equal(c.resourceBase.path, join(realRoot, c.name));
    assert.ok(within(realRoot, c.path) && c.path.endsWith(join(c.name, 'SKILL.md')));
    assert.equal(typeof c.description, 'string');
    assert.ok(c.description.length > 0);
    assert.equal(typeof c.invocation.modelInvocable, 'boolean');
  }
  const byName = Object.fromEntries(listed.map((c) => [c.name, c]));
  assert.equal(byName['review-animations'].invocation.modelInvocable, false);
  assert.equal(byName['review-animations'].invocation.userInvocable, true);
  assert.equal(byName['animation-vocabulary'].invocation.modelInvocable, true);
  assert.deepEqual(byName['reverse-engineer-anything'].metadata, { version: '42' });
  assert.match(byName['figma-use'].description, /^\*\*MANDATORY prerequisite\*\*/);
  assert.equal(byName['gh-fix-ci'].name, 'gh-fix-ci');
});

test('loads full bodies without frontmatter, re-reading the file on each load', async (t) => {
  const provider = createSkillProvider({ root: ROOT });
  const [candidate] = (await provider.list()).filter((c) => c.name === 'improve-animations');
  const skill = await provider.get(candidate);
  assert.equal(skill.name, 'improve-animations');
  assert.equal(skill.provider, PROVIDER_NAME);
  assert.ok(!skill.content.startsWith('---'));
  assert.ok(skill.content.length > 1000);
  assert.deepEqual(skill.resourceBase, { kind: 'directory', path: join(realRoot, 'improve-animations') });
  for (const c of await provider.list()) assert.ok((await provider.get(c)).content.length > 0, c.name);

  const root = tmpRoot(t);
  writeSkill(root, 'alpha', skillText('alpha'), { 'references/a.md': 'ref' });
  const tmp = createSkillProvider({ root });
  const [alpha] = await tmp.list();
  assert.equal((await tmp.get(alpha)).content, '# Body\n\nUse it.');
  writeSkill(root, 'alpha', skillText('alpha', '', 'Changed body.\n'));
  assert.equal((await tmp.get(alpha)).content, 'Changed body.');
  rmSync(join(root, 'alpha'), { recursive: true });
  assert.equal(await tmp.get(alpha), undefined);
});

test('skips malformed frontmatter and keeps the other skills', async (t) => {
  const root = tmpRoot(t);
  writeSkill(root, 'good', skillText('good'));
  writeSkill(root, 'no-frontmatter', '# just markdown\n');
  writeSkill(root, 'unterminated', '---\nname: unterminated\ndescription: x\n');
  writeSkill(root, 'no-description', '---\nname: no-description\n---\nbody');
  writeSkill(root, 'bad-name', '---\nname: Bad_Name\ndescription: x\n---\nbody');
  writeSkill(root, 'bad-bool', skillText('bad-bool', 'disable-model-invocation: maybe\n'));
  writeSkill(root, 'legacy-key', skillText('legacy-key', 'userInvocable: false\n'));
  writeSkill(root, 'flow-map', skillText('flow-map', 'metadata: {a: 1}\n'));
  writeSkill(root, 'bad-quote', '---\nname: bad-quote\ndescription: "open\n---\nbody');
  writeSkill(root, 'mismatch', skillText('other-name'));
  writeSkill(root, 'colon-plain', '---\nname: colon-plain\ndescription: Use when: something\n---\nbody');
  mkdirSync(join(root, 'empty-dir'));
  writeFileSync(join(root, 'loose.md'), skillText('loose'));
  const logger = collectingLogger();
  const listed = await createSkillProvider({ root, logger }).list();
  assert.deepEqual(listed.map((c) => c.name), ['good']);
  for (const dir of ['no-frontmatter', 'unterminated', 'no-description', 'bad-name', 'bad-bool', 'legacy-key', 'flow-map', 'bad-quote', 'mismatch', 'colon-plain']) {
    assert.ok(logger.warnings.some((w) => w.includes(`"${dir}"`)), `warned about ${dir}`);
  }
});

test('never resolves a skill outside the skills directory', async (t) => {
  const base = tmpRoot(t);
  const root = join(base, 'skills');
  const outside = join(base, 'outside');
  writeSkill(root, 'inside', skillText('inside'));
  writeSkill(outside, 'escape', skillText('escape'));
  writeSkill(outside, 'stolen', skillText('stolen-file'));
  symlinkSync(join(outside, 'escape'), join(root, 'escape'));
  mkdirSync(join(root, 'stolen-file'));
  symlinkSync(join(outside, 'stolen', 'SKILL.md'), join(root, 'stolen-file', 'SKILL.md'));
  writeSkill(root, 'linked-ok', skillText('linked-ok'));
  symlinkSync(join(root, 'linked-ok'), join(root, 'nested-alias'));

  const logger = collectingLogger();
  const provider = createSkillProvider({ root, logger });
  const listed = await provider.list();
  assert.deepEqual(listed.map((c) => c.name), ['inside', 'linked-ok']);
  const realBase = realpathSync(root);
  for (const c of listed) assert.ok(within(realBase, c.resourceBase.path) && within(realBase, c.path));
  assert.ok(logger.warnings.some((w) => w.includes('"escape"')));
  assert.ok(logger.warnings.some((w) => w.includes('"stolen-file"')));

  for (const dir of ['../outside/escape', '..', '.', '', 'escape', 'stolen-file', '/etc', 'inside/../../outside/escape']) {
    assert.equal(await provider.get({ name: 'x', locator: { dir } }), undefined, dir);
  }
  assert.equal(await provider.get({ name: 'x' }), undefined);
});

test('reports an unreadable skill as an incomplete observation', async (t) => {
  const root = tmpRoot(t);
  writeSkill(root, 'good', skillText('good'));
  mkdirSync(join(root, 'dir-as-file', 'SKILL.md'), { recursive: true });
  writeSkill(root, 'locked', skillText('locked'));
  chmodSync(join(root, 'locked', 'SKILL.md'), 0o000);
  const logger = collectingLogger();
  const observed = await createSkillProvider({ root, logger }).list();
  assert.equal(observed.complete, false);
  assert.deepEqual(observed.candidates.map((c) => c.name), ['good']);
  assert.ok(logger.warnings.some((w) => w.includes('"dir-as-file"') && w.includes('not a file')));
  assert.ok(logger.warnings.some((w) => w.includes('"locked"') && w.includes('unreadable')));
  await assert.rejects(createSkillProvider({ root: join(root, 'missing') }).list(), /ENOENT/);
});

test('parses the supported YAML subset', () => {
  const yaml = [
    'name: "gh-fix-ci"',
    "title: 'It''s quoted' # comment",
    'plain: C# and a#b # trailing comment',
    'escaped: "say \\"hi\\" \\u00e9\\n"',
    'folded: first line',
    '  continues here',
    'metadata:',
    '  version: "42"',
    '  nested:',
    '    deep: 1.5',
    'list:',
    '  - one',
    '  - "two"',
    'block: |',
    '  line 1',
    '  line 2',
    '',
    'fold: >-',
    '  a',
    '  b',
    '',
    '  c',
    'yes-bool: true',
    'nothing: ~',
    'empty:',
  ].join('\n');
  assert.deepEqual(parseYaml(yaml), {
    name: 'gh-fix-ci',
    title: "It's quoted",
    plain: 'C# and a#b',
    escaped: 'say "hi" é\n',
    folded: 'first line continues here',
    metadata: { version: '42', nested: { deep: 1.5 } },
    list: ['one', 'two'],
    block: 'line 1\nline 2\n',
    fold: 'a b\nc',
    'yes-bool': true,
    nothing: null,
    empty: null,
  });
  for (const bad of ['a: [1, 2]', 'a: &x 1', 'a: !tag 1', 'a: 1\na: 2', '\tname: x', 'a: "x" y', '  a: 1', 'just text', '__proto__: 1']) {
    assert.throws(() => parseYaml(bad), FrontmatterError, bad);
  }
});

test('parses skill frontmatter like the DSH filesystem provider', () => {
  const s = parseSkill('---\nname: demo\ndescription: Demo skill.\nwhenToUse: When demoing.\nuser-invocable: "no"\ndisable-model-invocation: off\nmetadata:\n  version: 3\n---\n\n  Body text.  \n');
  assert.deepEqual(s, {
    name: 'demo',
    description: 'Demo skill.',
    whenToUse: 'When demoing.',
    invocation: { modelInvocable: true, userInvocable: false },
    metadata: { version: 3 },
    content: 'Body text.',
  });
  assert.deepEqual(parseSkill('---\r\nname: crlf\r\ndescription: d\r\ndisable-model-invocation: 1\r\n---\r\nB').invocation, { modelInvocable: false, userInvocable: true });
  assert.equal(splitFrontmatter('no frontmatter'), undefined);
  assert.throws(() => parseSkill('---\nname: x\ndescription: d\ndisableModelInvocation: true\n---\n'), /unsupported/);
  assert.throws(() => parseSkill('---\nname: 12\ndescription: d\n---\n'), /requires name/);
  assert.throws(() => parseSkill('---\nname: x\ndescription: d\nuser-invocable: 2\n---\n'), /boolean/);
});

test('apply registers the provider on ctx.skills', async () => {
  const registered = [];
  const ctx = { logger: { warn() {} }, skills: { registerProvider: (create) => { registered.push(create({ signal: new AbortController().signal, invalidate() {} })); return () => {}; } } };
  plugin.apply(ctx);
  assert.equal(registered.length, 1);
  assert.equal(registered[0].name, 'workbench-skills');
  assert.deepEqual(plugin.inject, ['skills']);
  assert.deepEqual((await registered[0].list()).map((c) => c.name), lockedNames);
});
