import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandPortablePath as expand, toPortablePath as portable } from '../src/home-path.js';

const here = dirname(fileURLToPath(import.meta.url));
const MAC = '/Users/alice', LINUX = '/home/bob';

test('one saved value means the same project on machines with different home directories', () => {
  assert.equal(expand('~/Project/workbench', MAC), '/Users/alice/Project/workbench');
  assert.equal(expand('~/Project/workbench', LINUX), '/home/bob/Project/workbench');
  assert.equal(portable('/Users/alice/Project/workbench', MAC), '~/Project/workbench');
  assert.equal(portable('/home/bob/Project/workbench', LINUX), '~/Project/workbench');
});

test('a plain relative path is relative to home, and every spelling normalises to the same saved form', () => {
  for (const input of ['Project/workbench', '~/Project/workbench', '~/Project//workbench/', './Project/./workbench', '/Users/alice/Project/workbench/', ' ~/Project/workbench ']) {
    assert.equal(portable(input, MAC), '~/Project/workbench', input);
    assert.equal(expand(input, MAC), '/Users/alice/Project/workbench', input);
  }
  assert.equal(expand('~', MAC), '/Users/alice');
  assert.equal(portable('/Users/alice', MAC), '~');
});

test('paths outside home stay absolute; a sibling that only shares the prefix is not inside home', () => {
  assert.equal(portable('/opt/data/repo', MAC), '/opt/data/repo');
  assert.equal(portable('/Users/alice2/Project/x', MAC), '/Users/alice2/Project/x');
  assert.equal(expand('/opt/data/repo', MAC), '/opt/data/repo');
  assert.equal(portable('C:\\work\\repo', MAC), 'C:\\work\\repo');
});

test('invalid values are null: parent segments, control characters, empty, non-strings, no usable home', () => {
  for (const bad of ['', '   ', '~/../etc', '../x', 'a/../../b', '/a/../b', 'x\u0000y', 'x\ny', '~other/x', null, undefined, 42, {}, '~/' + 'a'.repeat(1001)]) {
    assert.equal(expand(bad, MAC), null, JSON.stringify(bad));
    assert.equal(portable(bad, MAC), null, JSON.stringify(bad));
  }
  assert.equal(expand('~/x', ''), null, 'no home: a home-relative value cannot be resolved');
  assert.equal(expand('Project/x', undefined), null);
  assert.equal(expand('/abs/x', ''), '/abs/x', 'an absolute path needs no home');
  assert.equal(portable('/abs/x', ''), '/abs/x');
});

test('plugin copies of home-path.js are byte-identical to the shared source', () => {
  const source = readFileSync(join(here, '..', 'src', 'home-path.js'), 'utf8');
  for (const name of ['linear-agent', 'architecture-map', 'workflow', 'review', 'config-board', 'experiment-board']) {
    const file = join(here, '..', '..', name, 'lib', 'home-path.js');
    if (existsSync(file)) assert.equal(readFileSync(file, 'utf8'), source, file + ' differs from ui-kit/src/home-path.js');
  }
});
