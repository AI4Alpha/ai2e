// Builds a small throwaway project covering JS, TS and Python facts, inferred relations and every exclusion rule.
import { mkdtemp, mkdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const FILES = {
  'package.json': '{"name":"demo"}',
  '.gitignore': 'results/\n*.log\n/local-only.js\n',
  'README.md': '# demo',
  'src/index.ts': [
    "import { Base, type Shape } from './shapes/base';",
    "import { helper } from './util.js';",
    "import fs from 'node:fs';",
    'export class Circle extends Base implements Shape {',
    '  radius = 1;',
    '  area(): number { return helper(this.radius); }',
    '}',
    'export class Orphan extends Unknown {}',
    '',
  ].join('\n'),
  'src/util.ts': 'export function helper(r: number) { return r * r; }\n',
  'src/factory.js': 'export function make(Base) {\n  return class Made extends Base {};\n}\nexport function make2({ Circle }) {\n  class Wrapped extends Circle {}\n  return Wrapped;\n}\n',
  'src/shapes/base.ts': [
    'export interface Shape { area(): number }',
    'export abstract class Base {',
    '  abstract area(): number;',
    '}',
    'export enum Kind { A, B }',
    '',
  ].join('\n'),
  'src/shapes/square.js': "const { Base } = require('../shapes/base');\nclass Square extends Base {}\nmodule.exports = { Square };\n",
  'src/broken.js': 'export const = ;\n',
  'src/vendor/lib.js': 'export class Vendored {}\n',
  'src/app.min.js': 'class Minified{}\n',
  'py/pkg/__init__.py': '',
  'py/pkg/models.py': 'class Model:\n    name = "m"\n    def __init__(self):\n        self.id = 1\n    def save(self):\n        pass\n',
  'py/pkg/user.py': 'from .models import Model\nimport pkg.helpers\n\nclass User(Model):\n    def greet(self):\n        return pkg.helpers.hi()\n',
  'py/pkg/helpers.py': 'def hi():\n    return "hi"\n',
  'py/pkg/admin.py': 'from pkg.user import User\n\nclass Admin(User):\n    pass\n',
  '.env': 'SECRET=1',
  '.env.local': 'SECRET=2',
  'config/id_rsa': 'PRIVATE',
  'config/server.pem': 'PRIVATE',
  'config/credentials.json': '{}',
  'node_modules/dep/index.js': 'export class Dep {}',
  '.git/HEAD': 'ref: refs/heads/main',
  '__pycache__/x.pyc': 'x',
  'results/big.csv': 'a,b',
  'debug.log': 'log',
  'local-only.js': 'export class LocalOnly {}',
  'dist/out.js': 'export class Built {}',
};

export async function makeFixture() {
  const root = await mkdtemp(join(tmpdir(), 'archmap-'));
  for (const [rel, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(root, rel)), { recursive: true });
    await writeFile(join(root, rel), text);
  }
  await symlink('/etc', join(root, 'link-out'));
  return root;
}
