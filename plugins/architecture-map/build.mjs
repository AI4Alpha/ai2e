// Build client.js: inline the pure view-model module (src/view-model.js, ES module without imports; its `export`s
// become the members of `VM`) into the Client module. Diagrams are drawn by the Archify pages the Host renders.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));

export function inlineModule(code, name, file) {
  if (/^\s*import\s/m.test(code)) throw new Error(file + ' must not import anything to be inlined');
  const names = [];
  const body = code.replace(/^export (async function|function|const|let|class) (\w+)/gm, (_all, kind, id) => {
    names.push(id);
    return kind + ' ' + id;
  });
  if (/^export\s/m.test(body)) throw new Error(file + ': only `export function|const|let|class name` is supported');
  return 'const ' + name + ' = (function () {\n' + body + '\nreturn { ' + names.join(', ') + ' };\n})();';
}

export function buildClient() {
  let source = readFileSync(join(root, 'src/client.src.js'), 'utf8');
  source = source.replace(/\/\*@@MODULE (\S+) as (\w+)@@\*\//g, (_all, file, name) => inlineModule(readFileSync(join(root, file), 'utf8'), name, file));
  return source;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(join(root, 'client.js'), buildClient());
  console.log('client.js written');
}
