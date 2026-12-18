// SKILL.md frontmatter: the `---` block at the top of the file, parsed with a small YAML subset, and the skill
// fields DSH reads from it. The rules follow @deepseek-ai/dsh-skill-filesystem (name, description, whenToUse,
// metadata, disable-model-invocation, user-invocable; strict booleans; legacy camelCase invocation keys rejected),
// so a skill behaves the same here as in a local skill directory.
//
// Supported YAML: block mappings (nested by indentation), block sequences of scalars, plain scalars (also folded over
// continuation lines), single- and double-quoted scalars on one line, block scalars `|` / `>` with `-` / `+`, comments.
// Anything else (flow collections, anchors, aliases, tags, tabs, duplicate keys) throws, and the skill is skipped.

export const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class FrontmatterError extends Error {}

/**
 * Split a Markdown file into its frontmatter source and body.
 * @param {string} raw - whole file text.
 * @returns {{ yaml: string, body: string } | undefined} undefined when the file has no `---` block.
 */
export function splitFrontmatter(raw) {
  const text = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
  const firstEnd = text.indexOf('\n');
  if (firstEnd < 0 || text.slice(0, firstEnd).replace(/\r$/, '') !== '---') return undefined;
  let lineStart = firstEnd + 1;
  while (lineStart <= text.length) {
    const next = text.indexOf('\n', lineStart);
    const lineEnd = next < 0 ? text.length : next;
    if (text.slice(lineStart, lineEnd).replace(/\r$/, '') === '---') {
      return { yaml: text.slice(firstEnd + 1, lineStart), body: next < 0 ? '' : text.slice(next + 1) };
    }
    if (next < 0) return undefined;
    lineStart = next + 1;
  }
  return undefined;
}

/**
 * Parse the YAML subset into a plain object.
 * @param {string} source - frontmatter text between the `---` lines.
 * @returns {Record<string, unknown>}
 */
export function parseYaml(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n').map((text, index) => ({ text, number: index + 1 }));
  for (const line of lines) {
    if (/^\t| \t/.test(line.text.match(/^[ \t]*/)[0])) throw new FrontmatterError(`line ${line.number}: tab indentation is not supported`);
  }
  const state = { lines, index: 0 };
  skipBlank(state);
  if (state.index >= lines.length) return {};
  const indent = indentOf(lines[state.index].text);
  if (indent !== 0) throw new FrontmatterError(`line ${lines[state.index].number}: unexpected indentation`);
  const value = parseMapping(state, 0);
  skipBlank(state);
  if (state.index < lines.length) throw new FrontmatterError(`line ${lines[state.index].number}: unexpected content`);
  return value;
}

function indentOf(text) {
  return text.length - text.trimStart().length;
}

function isBlank(text) {
  const trimmed = text.trim();
  return trimmed === '' || trimmed.startsWith('#');
}

function skipBlank(state) {
  while (state.index < state.lines.length && isBlank(state.lines[state.index].text)) state.index += 1;
}

function parseMapping(state, indent) {
  const result = {};
  while (true) {
    skipBlank(state);
    if (state.index >= state.lines.length) return result;
    const line = state.lines[state.index];
    const lineIndent = indentOf(line.text);
    if (lineIndent < indent) return result;
    if (lineIndent > indent) throw new FrontmatterError(`line ${line.number}: unexpected indentation`);
    const match = /^([^\s#'"{[\]}&*!|>%@`,?:-][^:#]*?|-[^\s:#][^:#]*?)\s*:(?:\s+(.*))?$/.exec(line.text.slice(indent));
    if (!match) throw new FrontmatterError(`line ${line.number}: expected "key: value"`);
    const key = match[1];
    if (Object.hasOwn(result, key)) throw new FrontmatterError(`line ${line.number}: duplicate key "${key}"`);
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw new FrontmatterError(`line ${line.number}: key "${key}" is not allowed`);
    state.index += 1;
    result[key] = parseValue(state, indent, match[2] ?? '', line.number);
  }
}

function parseValue(state, indent, rest, number) {
  const inline = stripComment(rest).trim();
  if (inline === '') {
    skipBlank(state);
    if (state.index >= state.lines.length) return null;
    const next = state.lines[state.index];
    const nextIndent = indentOf(next.text);
    if (next.text.slice(nextIndent).startsWith('- ') || next.text.slice(nextIndent) === '-') {
      if (nextIndent < indent) return null;
      return parseSequence(state, nextIndent);
    }
    if (nextIndent <= indent) return null;
    return parseMapping(state, nextIndent);
  }
  if (/^[|>]/.test(inline)) return parseBlockScalar(state, indent, inline, number);
  if (inline.startsWith('"')) return parseDoubleQuoted(inline, number);
  if (inline.startsWith("'")) return parseSingleQuoted(inline, number);
  if (/^[{[&*!%@`]/.test(inline)) throw new FrontmatterError(`line ${number}: flow collections, anchors, aliases and tags are not supported`);
  return plainScalar(foldPlain(state, indent, inline));
}

function parseSequence(state, indent) {
  const items = [];
  while (true) {
    skipBlank(state);
    if (state.index >= state.lines.length) return items;
    const line = state.lines[state.index];
    const lineIndent = indentOf(line.text);
    if (lineIndent < indent) return items;
    const content = line.text.slice(lineIndent);
    if (lineIndent > indent || !(content.startsWith('- ') || content === '-')) throw new FrontmatterError(`line ${line.number}: expected a "- item"`);
    state.index += 1;
    const item = stripComment(content.slice(1)).trim();
    if (item === '') throw new FrontmatterError(`line ${line.number}: nested sequence items are not supported`);
    if (item.startsWith('"')) items.push(parseDoubleQuoted(item, line.number));
    else if (item.startsWith("'")) items.push(parseSingleQuoted(item, line.number));
    else if (/^[{[&*!%@`|>]/.test(item) || /:(\s|$)/.test(item)) throw new FrontmatterError(`line ${line.number}: only scalar sequence items are supported`);
    else items.push(plainScalar(item));
  }
}

/** Plain scalars may continue on more-indented lines; YAML folds them with single spaces. */
function foldPlain(state, indent, first) {
  const parts = [first];
  while (state.index < state.lines.length) {
    const line = state.lines[state.index];
    if (line.text.trim() === '' || indentOf(line.text) <= indent) break;
    const text = stripComment(line.text).trim();
    if (text === '') break;
    parts.push(text);
    state.index += 1;
  }
  const joined = parts.join(' ');
  if (/:\s/.test(joined) || joined.endsWith(':')) throw new FrontmatterError('plain scalars must not contain ": "; quote the value');
  return joined;
}

function stripComment(text) {
  // A comment starts at "#" preceded by whitespace, outside quotes.
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\' && quote === '"') i += 1;
      else if (ch === quote) quote = '';
    } else if ((ch === '"' || ch === "'") && (i === 0 || /\s/.test(text[i - 1]))) {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(text[i - 1]))) {
      return text.slice(0, i);
    }
  }
  return text;
}

function plainScalar(text) {
  if (/^(?:true|True|TRUE)$/.test(text)) return true;
  if (/^(?:false|False|FALSE)$/.test(text)) return false;
  if (/^(?:null|Null|NULL|~)$/.test(text)) return null;
  if (/^[-+]?\d+$/.test(text)) return Number(text);
  if (/^[-+]?(?:\d+\.\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(text)) return Number(text);
  return text;
}

function parseDoubleQuoted(text, number) {
  let out = '';
  let i = 1;
  for (; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') break;
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    i += 1;
    const esc = text[i];
    const simple = { '"': '"', '\\': '\\', '/': '/', n: '\n', t: '\t', r: '\r', '0': '\0', ' ': ' ', b: '\b', f: '\f' };
    if (esc in simple) out += simple[esc];
    else if (esc === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 1, i + 5))) {
      out += String.fromCharCode(parseInt(text.slice(i + 1, i + 5), 16));
      i += 4;
    } else throw new FrontmatterError(`line ${number}: unsupported escape "\\${esc ?? ''}"`);
  }
  if (i >= text.length) throw new FrontmatterError(`line ${number}: unterminated double-quoted string`);
  if (stripComment(text.slice(i + 1)).trim() !== '') throw new FrontmatterError(`line ${number}: unexpected text after the quoted string`);
  return out;
}

function parseSingleQuoted(text, number) {
  let out = '';
  let i = 1;
  for (; i < text.length; i += 1) {
    if (text[i] === "'") {
      if (text[i + 1] === "'") {
        out += "'";
        i += 1;
        continue;
      }
      break;
    }
    out += text[i];
  }
  if (i >= text.length) throw new FrontmatterError(`line ${number}: unterminated single-quoted string`);
  if (stripComment(text.slice(i + 1)).trim() !== '') throw new FrontmatterError(`line ${number}: unexpected text after the quoted string`);
  return out;
}

function parseBlockScalar(state, indent, header, number) {
  const match = /^([|>])([-+]?)$/.exec(header);
  if (!match) throw new FrontmatterError(`line ${number}: unsupported block scalar header "${header}"`);
  const [, style, chomp] = match;
  const raw = [];
  let blockIndent;
  while (state.index < state.lines.length) {
    const text = state.lines[state.index].text;
    if (text.trim() === '') {
      raw.push('');
      state.index += 1;
      continue;
    }
    const lineIndent = indentOf(text);
    if (lineIndent <= indent) break;
    blockIndent ??= lineIndent;
    if (lineIndent < blockIndent) break;
    raw.push(text.slice(blockIndent));
    state.index += 1;
  }
  let trailing = 0;
  while (raw.length > 0 && raw[raw.length - 1] === '') {
    raw.pop();
    trailing += 1;
  }
  let body;
  if (style === '|') body = raw.join('\n');
  else {
    body = '';
    for (let i = 0; i < raw.length; i += 1) {
      if (i === 0) body = raw[0];
      else if (raw[i] === '') body += '\n';
      else body += body.endsWith('\n') || raw[i - 1] === '' ? raw[i] : ' ' + raw[i];
    }
  }
  if (raw.length === 0) return '';
  if (chomp === '-') return body;
  if (chomp === '+') return body + '\n'.repeat(trailing + 1);
  return body + '\n';
}

function frontmatterBoolean(data, key) {
  if (!Object.hasOwn(data, key)) return undefined;
  const value = data[key];
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === '1') return true;
  if (value === 0 || value === '0') return false;
  if (typeof value === 'string') {
    switch (value.toLowerCase()) {
      case 'true':
      case 'yes':
      case 'on':
        return true;
      case 'false':
      case 'no':
      case 'off':
        return false;
      default:
    }
  }
  throw new FrontmatterError(`frontmatter field "${key}" must be a boolean`);
}

/**
 * Parse a SKILL.md into the fields DSH needs.
 * @param {string} raw - whole SKILL.md text.
 * @returns {{ name: string, description: string, whenToUse?: string,
 *   invocation: { modelInvocable: boolean, userInvocable: boolean }, metadata?: object, content: string }}
 * @throws {FrontmatterError} when the frontmatter is missing, malformed or lacks required fields.
 */
export function parseSkill(raw) {
  const split = splitFrontmatter(raw);
  if (!split) throw new FrontmatterError('missing YAML frontmatter');
  const data = parseYaml(split.yaml);
  const name = data.name;
  const description = data.description;
  if (typeof name !== 'string' || name === '' || typeof description !== 'string' || description === '') {
    throw new FrontmatterError('frontmatter requires name and description');
  }
  if (!SKILL_NAME.test(name)) throw new FrontmatterError(`invalid skill name "${name}"`);
  for (const [legacy, canonical] of [['disableModelInvocation', 'disable-model-invocation'], ['modelInvocable', 'disable-model-invocation'], ['userInvocable', 'user-invocable']]) {
    if (Object.hasOwn(data, legacy)) throw new FrontmatterError(`frontmatter field "${legacy}" is unsupported; use "${canonical}"`);
  }
  const disableModel = frontmatterBoolean(data, 'disable-model-invocation');
  const userInvocable = frontmatterBoolean(data, 'user-invocable');
  const skill = {
    name,
    description,
    invocation: { modelInvocable: disableModel !== true, userInvocable: userInvocable !== false },
    content: split.body.trim(),
  };
  if (typeof data.whenToUse === 'string' && data.whenToUse !== '') skill.whenToUse = data.whenToUse;
  if (data.metadata !== null && typeof data.metadata === 'object' && !Array.isArray(data.metadata)) skill.metadata = data.metadata;
  return skill;
}
