// JavaScript / TypeScript facts read from syntax: module imports (static, re-export, dynamic, require) and
// class / interface / enum declarations with members and heritage. Parsed with the vendored @babel/parser (MIT).
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let parser;
function babel() {
  if (!parser) parser = require('../vendor/babel-parser.cjs');
  return parser;
}

const MAX_NODES = 600000;
const SKIP_KEYS = new Set(['loc', 'start', 'end', 'extra', 'comments', 'leadingComments', 'trailingComments', 'innerComments', 'range', 'tokens', 'errors']);

function keyName(key) {
  if (!key) return null;
  if (key.type === 'Identifier') return key.name;
  if (key.type === 'PrivateName') return '#' + (key.id && key.id.name);
  if (key.type === 'StringLiteral' || key.type === 'NumericLiteral') return String(key.value);
  return null;
}

/** Dotted name of an Identifier / MemberExpression / TS qualified name, or null. */
function dotted(node) {
  if (!node) return null;
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression' && !node.computed) {
    const left = dotted(node.object);
    return left && node.property.type === 'Identifier' ? left + '.' + node.property.name : null;
  }
  if (node.type === 'TSQualifiedName') {
    const left = dotted(node.left);
    return left ? left + '.' + node.right.name : null;
  }
  if (node.type === 'TSExpressionWithTypeArguments' || node.type === 'TSInterfaceHeritage' || node.type === 'TSClassImplements') return dotted(node.expression);
  return null;
}

const line = (node) => (node && node.loc ? node.loc.start.line : 1);

function parserOptions(path, lang) {
  const tsx = /\.tsx$/i.test(path);
  const plugins = lang === 'ts' ? ['typescript', 'decorators-legacy'] : ['jsx', 'decorators-legacy'];
  if (tsx) plugins.push('jsx');
  return {
    sourceType: /\.cjs$|\.cts$/i.test(path) ? 'script' : 'unambiguous',
    errorRecovery: true,
    allowReturnOutsideFunction: true,
    allowImportExportEverywhere: true,
    allowAwaitOutsideFunction: true,
    allowUndeclaredExports: true,
    plugins,
  };
}

function classMembers(body) {
  const members = [];
  for (const m of body || []) {
    const name = keyName(m.key) || (m.type === 'TSIndexSignature' ? '[index]' : null);
    if (!name) continue;
    const method = /Method|TSDeclareMethod|TSMethodSignature/.test(m.type) || (m.value && /Function/.test(m.value.type));
    const kind = m.kind === 'constructor' ? 'constructor' : method ? 'method' : 'property';
    members.push({ name, kind, line: line(m), static: m.static === true });
  }
  return members;
}

function declarationOf(node, nameOverride) {
  const name = nameOverride || (node.id && node.id.name);
  if (!name) return null;
  if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
    return {
      name,
      kind: node.abstract ? 'abstract' : 'class',
      line: line(node),
      members: classMembers(node.body && node.body.body),
      extends: node.superClass ? [{ name: dotted(node.superClass), line: line(node.superClass) }].filter((h) => h.name) : [],
      implements: (node.implements || []).map((i) => ({ name: dotted(i), line: line(i) })).filter((h) => h.name),
    };
  }
  if (node.type === 'TSInterfaceDeclaration') {
    return {
      name,
      kind: 'interface',
      line: line(node),
      members: classMembers(node.body && node.body.body),
      extends: (node.extends || []).map((i) => ({ name: dotted(i), line: line(i) })).filter((h) => h.name),
      implements: [],
    };
  }
  if (node.type === 'TSEnumDeclaration') {
    const list = node.members || (node.body && node.body.members) || [];
    return {
      name,
      kind: 'enum',
      line: line(node),
      members: list.map((m) => ({ name: keyName(m.id) || '?', kind: 'property', line: line(m), static: false })),
      extends: [],
      implements: [],
    };
  }
  return null;
}

/** Names bound by a pattern (identifier, destructuring, default value, rest). */
function patternNames(node, out) {
  if (!node) return out;
  if (node.type === 'Identifier') out.add(node.name);
  else if (node.type === 'ObjectPattern') for (const p of node.properties) patternNames(p.type === 'RestElement' ? p.argument : p.value, out);
  else if (node.type === 'ArrayPattern') for (const e of node.elements) patternNames(e, out);
  else if (node.type === 'AssignmentPattern') patternNames(node.left, out);
  else if (node.type === 'RestElement') patternNames(node.argument, out);
  else if (node.type === 'TSParameterProperty') patternNames(node.parameter, out);
  return out;
}

function stringArg(node) {
  if (!node) return null;
  if (node.type === 'StringLiteral') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0 && node.quasis.length === 1) return node.quasis[0].value.cooked;
  return null;
}

/**
 * Extract facts from one JS/TS file.
 * @param {{ path: string, lang: 'js'|'ts', text: string }} file
 * @returns {{ status: 'parsed'|'invalid', error?: { message: string, line: number }, imports: object[], declarations: object[] }}
 */
export function analyzeJs(file) {
  let ast;
  try {
    ast = babel().parse(file.text, parserOptions(file.path, file.lang));
  } catch (error) {
    return { status: 'invalid', error: { message: String(error && error.message || error).slice(0, 200), line: (error && error.loc && error.loc.line) || 1 }, imports: [], declarations: [], values: [] };
  }
  const imports = [];
  const declarations = [];
  const values = new Set(); // runtime bindings (parameters, variables, functions): never matched to a class by name
  const stack = [ast.program];
  let count = 0;
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node.type !== 'string') continue;
    if (++count > MAX_NODES) break;
    switch (node.type) {
      case 'ImportDeclaration': {
        const spec = stringArg(node.source);
        if (spec !== null) {
          imports.push({
            spec, line: line(node), kind: 'import', typeOnly: node.importKind === 'type',
            names: (node.specifiers || []).map((s) => ({
              local: s.local && s.local.name,
              imported: s.type === 'ImportDefaultSpecifier' ? 'default' : s.type === 'ImportNamespaceSpecifier' ? '*' : keyName(s.imported),
            })),
          });
        }
        break;
      }
      case 'ExportAllDeclaration':
      case 'ExportNamedDeclaration': {
        const spec = stringArg(node.source);
        if (spec !== null) imports.push({ spec, line: line(node), kind: 'export', typeOnly: node.exportKind === 'type', names: [] });
        break;
      }
      case 'ImportExpression': {
        const spec = stringArg(node.source);
        if (spec !== null) imports.push({ spec, line: line(node), kind: 'dynamic', names: [] });
        break;
      }
      case 'CallExpression': {
        if (node.callee && node.callee.type === 'Import') {
          const spec = stringArg(node.arguments[0]);
          if (spec !== null) imports.push({ spec, line: line(node), kind: 'dynamic', names: [] });
        } else if (node.callee && node.callee.type === 'Identifier' && node.callee.name === 'require' && node.arguments.length === 1) {
          const spec = stringArg(node.arguments[0]);
          if (spec !== null && !node.__bound) imports.push({ spec, line: line(node), kind: 'require', names: [] });
        }
        break;
      }
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
      case 'ClassMethod':
      case 'ClassPrivateMethod':
      case 'ObjectMethod':
        for (const p of node.params || []) patternNames(p, values);
        if (node.type === 'FunctionDeclaration' && node.id) values.add(node.id.name);
        break;
      case 'VariableDeclarator': {
        if (!(node.init && node.init.type === 'ClassExpression')) patternNames(node.id, values);
        const init = node.init;
        if (init && init.type === 'CallExpression' && init.callee && init.callee.type === 'Identifier' && init.callee.name === 'require' && init.arguments.length === 1) {
          const spec = stringArg(init.arguments[0]);
          if (spec !== null) {
            const names = [];
            if (node.id.type === 'Identifier') names.push({ local: node.id.name, imported: 'default' });
            else if (node.id.type === 'ObjectPattern') {
              for (const p of node.id.properties) if (p.type === 'ObjectProperty' && p.value.type === 'Identifier') names.push({ local: p.value.name, imported: keyName(p.key) });
            }
            imports.push({ spec, line: line(init), kind: 'require', names });
            init.__bound = true;
          }
        }
        if (init && init.type === 'ClassExpression' && node.id.type === 'Identifier') {
          const d = declarationOf(init, node.id.name);
          if (d) declarations.push(d);
          init.__declared = true;
        }
        break;
      }
      case 'ClassDeclaration':
      case 'TSInterfaceDeclaration':
      case 'TSEnumDeclaration': {
        const d = declarationOf(node);
        if (d) declarations.push(d);
        break;
      }
      default:
        break;
    }
    const keys = Object.keys(node);
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i];
      if (SKIP_KEYS.has(key)) continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (let j = value.length - 1; j >= 0; j--) if (value[j] && typeof value[j].type === 'string') stack.push(value[j]);
      } else if (value && typeof value.type === 'string') stack.push(value);
    }
  }
  imports.sort((a, b) => a.line - b.line);
  declarations.sort((a, b) => a.line - b.line);
  const errors = ast.errors && ast.errors.length ? ast.errors : null;
  return {
    status: 'parsed',
    ...(errors ? { error: { message: String(errors[0].message || errors[0]).slice(0, 200), line: (errors[0].loc && errors[0].loc.line) || 1, recovered: true } } : {}),
    imports,
    declarations,
    values: [...values],
  };
}
