// 小而安全的 Markdown 渲染器：纯函数，输出 React 元素，全部文本节点（没有 dangerouslySetInnerHTML，也不解析 HTML）。
// 支持：# 标题、有序/无序列表（至多两级缩进）、行内 **粗体** / *斜体* / `代码`、围栏代码块、段落、水平线、http(s) 链接。
// 不支持（按文本原样显示）：表格、HTML、图片、引用、脚注、自动链接。链接只渲染 http(s)，rel=noopener noreferrer；其余形式（javascript:、data:、相对路径…）按原文显示。
// 输入有上限：总长、行长、块数、列表层级、行内嵌套深度都有界，恶意或超长输入不会拖垮渲染。
const React = require('react');

const h = React.createElement;

const MAX_CHARS = 20000;
const MAX_LINES = 600;
const MAX_LINE_CHARS = 2000;
const MAX_BLOCKS = 300;
const MAX_CODE_LINES = 200;
const MAX_INLINE_DEPTH = 3;
const MAX_LIST_DEPTH = 2;

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const IMAGE = /^!\[[^\]\n]{0,300}\]\([^)\n]{0,2000}\)/;
const LINK = /^\[([^\]\n]{1,300})\]\(([^()\s]{1,2000})(?:[ \t]+"[^"\n]{0,200}")?\)/;
const HTTP = /^https?:\/\/[^\s<>"'`]+$/i;

const clip = (text) => (text.length > MAX_LINE_CHARS ? text.slice(0, MAX_LINE_CHARS) + '…' : text);
const indentOf = (space) => space.replace(/\t/g, '    ').length;

/** 链接白名单：只有 http(s) 且能被 URL 解析的地址。返回规范化后的地址，否则 ''。 */
function safeHref(url) {
  if (typeof url !== 'string' || !HTTP.test(url)) return '';
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : '';
  } catch {
    return '';
  }
}

// ---- 行内 -------------------------------------------------------------------------------------------------------------------

/** 行内解析 → 节点数组：字符串 | { type: 'code'|'strong'|'em'|'link', … }。纯数据，便于测试。 */
function parseInline(text, depth = 0) {
  const source = String(text);
  const out = [];
  let buffer = '';
  const flush = () => { if (buffer) { out.push(buffer); buffer = ''; } };
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\' && i + 1 < source.length && /[\\`*_[\]()#!>~|-]/.test(source[i + 1])) { buffer += source[i + 1]; i += 2; continue; }
    if (ch === '`') {
      let run = 1;
      while (source[i + run] === '`') run += 1;
      const fence = '`'.repeat(run);
      const close = source.indexOf(fence, i + run);
      if (close > i + run && source[close + run] !== '`') {
        flush();
        out.push({ type: 'code', text: source.slice(i + run, close).replace(/^ (.*\S.*) $/, '$1') });
        i = close + run;
        continue;
      }
      buffer += fence;
      i += run;
      continue;
    }
    if (ch === '!' && source[i + 1] === '[') {
      const image = IMAGE.exec(source.slice(i));
      if (image) { buffer += image[0]; i += image[0].length; continue; } // 图片不支持：原文显示
    }
    if (ch === '[') {
      const link = LINK.exec(source.slice(i));
      if (link) {
        const href = safeHref(link[2]);
        if (href && depth < MAX_INLINE_DEPTH) { flush(); out.push({ type: 'link', href, children: parseInline(link[1], depth + 1) }); } else buffer += link[0];
        i += link[0].length;
        continue;
      }
    }
    if (ch === '*' && depth < MAX_INLINE_DEPTH) {
      if (source[i + 1] === '*') {
        const close = source.indexOf('**', i + 2);
        if (close > i + 2 && !/^\s|\s$/.test(source.slice(i + 2, close))) {
          flush();
          out.push({ type: 'strong', children: parseInline(source.slice(i + 2, close), depth + 1) });
          i = close + 2;
          continue;
        }
      } else if (!/\s/.test(source[i + 1] ?? ' ')) {
        let close = i + 1;
        while ((close = source.indexOf('*', close)) >= 0 && source[close + 1] === '*') close += 2;
        if (close > i + 1 && !/\s/.test(source[close - 1])) {
          flush();
          out.push({ type: 'em', children: parseInline(source.slice(i + 1, close), depth + 1) });
          i = close + 1;
          continue;
        }
      }
    }
    buffer += ch;
    i += 1;
  }
  flush();
  return out;
}

function renderInline(nodes, prefix) {
  return nodes.map((node, index) => {
    if (typeof node === 'string') return node;
    const key = prefix + index;
    if (node.type === 'code') return h('code', { key, className: 'rvw-md-code' }, node.text);
    if (node.type === 'strong') return h('strong', { key }, renderInline(node.children, key + '.'));
    if (node.type === 'em') return h('em', { key }, renderInline(node.children, key + '.'));
    return h('a', { key, href: node.href, target: '_blank', rel: 'noopener noreferrer', className: 'rvw-md-link' }, renderInline(node.children, key + '.'));
  });
}

/** 去掉行内标记，只留文字（列表摘要、重复判断用）。 */
function plainText(text) {
  const walk = (nodes) => nodes.map((node) => (typeof node === 'string' ? node : node.type === 'code' ? node.text : walk(node.children))).join('');
  return walk(parseInline(String(text)));
}

// ---- 块 ---------------------------------------------------------------------------------------------------------------------

function buildList(rows) {
  // rows: [{ indent, ordered, text }]；至多 MAX_LIST_DEPTH 层，更深的缩进并入第二层。
  const root = { ordered: rows[0].ordered, items: [] };
  const stack = [{ indent: rows[0].indent, list: root }];
  for (const row of rows) {
    let top = stack[stack.length - 1];
    if (row.indent > top.indent && stack.length < MAX_LIST_DEPTH && top.list.items.length > 0) {
      const parent = top.list.items[top.list.items.length - 1];
      const list = { ordered: row.ordered, items: [] };
      parent.children = list;
      stack.push({ indent: row.indent, list });
      top = stack[stack.length - 1];
    } else {
      while (stack.length > 1 && row.indent < top.indent) { stack.pop(); top = stack[stack.length - 1]; }
    }
    top.list.items.push({ text: row.text, children: null });
  }
  return root;
}

/** Markdown → 块：{type:'heading',level,text} | {type:'paragraph',text} | {type:'list',ordered,items:[{text,children}]} | {type:'code',lang,text} | {type:'rule'}。 */
function parseMarkdown(markdown) {
  const raw = typeof markdown === 'string' ? markdown.slice(0, MAX_CHARS) : '';
  const lines = raw.replace(/\r\n?/g, '\n').replace(CONTROL, '').split('\n').slice(0, MAX_LINES);
  const blocks = [];
  let i = 0;
  while (i < lines.length && blocks.length < MAX_BLOCKS) {
    const line = lines[i];
    if (line.trim() === '') { i += 1; continue; }
    let match = FENCE.exec(line);
    if (match) {
      const mark = match[1];
      const closing = new RegExp('^ {0,3}' + (mark[0] === '`' ? '`' : '~') + '{' + mark.length + ',}[ \\t]*$');
      const body = [];
      i += 1;
      while (i < lines.length) {
        if (closing.test(lines[i])) { i += 1; break; }
        if (body.length < MAX_CODE_LINES) body.push(clip(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'code', lang: match[2].slice(0, 20), text: body.join('\n') });
      continue;
    }
    if ((match = HEADING.exec(line))) { blocks.push({ type: 'heading', level: match[1].length, text: clip(match[2]) }); i += 1; continue; }
    if (RULE.test(line)) { blocks.push({ type: 'rule' }); i += 1; continue; }
    if (ITEM.test(line)) {
      const rows = [];
      while (i < lines.length) {
        const current = lines[i];
        const item = ITEM.exec(current);
        if (item && !RULE.test(current)) { rows.push({ indent: indentOf(item[1]), ordered: /^\d/.test(item[2]), text: clip(item[3]) }); i += 1; continue; }
        // 紧跟列表项、缩进更深的非标记行：并入上一项（软换行）。
        if (current.trim() !== '' && rows.length > 0 && /^[ \t]+\S/.test(current) && !FENCE.test(current)) { rows[rows.length - 1].text += ' ' + clip(current.trim()); i += 1; continue; }
        break;
      }
      blocks.push(Object.assign({ type: 'list' }, buildList(rows)));
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() !== '' && !FENCE.test(lines[i]) && !HEADING.test(lines[i]) && !RULE.test(lines[i]) && !ITEM.test(lines[i])) { para.push(clip(lines[i].trim())); i += 1; }
    if (para.length === 0) { i += 1; continue; } // 防御：保证前进
    blocks.push({ type: 'paragraph', text: para.join('\n') });
  }
  return blocks;
}

function renderList(list, key, depth) {
  return h(list.ordered ? 'ol' : 'ul', { key, className: 'rvw-md-list' + (depth > 0 ? ' rvw-md-sub' : '') },
    list.items.map((item, index) => h('li', { key: index },
      renderInline(parseInline(item.text), 'i' + index + '.'),
      item.children ? renderList(item.children, 'c' + index, depth + 1) : null)));
}

/** Markdown → React 元素数组（块级）。空内容 → []。 */
function renderMarkdown(markdown) {
  return parseMarkdown(markdown).map((block, index) => {
    const key = 'b' + index;
    if (block.type === 'heading') return h('h' + Math.min(6, block.level + 2), { key, className: 'rvw-md-h' }, renderInline(parseInline(block.text), key + '.'));
    if (block.type === 'rule') return h('hr', { key, className: 'rvw-md-rule' });
    if (block.type === 'code') return h('pre', { key, className: 'rvw-md-pre' }, h('code', null, block.text));
    if (block.type === 'list') return renderList(block, key, 0);
    return h('p', { key, className: 'rvw-md-p' }, renderInline(parseInline(block.text), key + '.'));
  });
}

/** 行内渲染（不产生块）：列表项、文件说明等短文本用。 */
function Inline(props) {
  return h(React.Fragment, null, renderInline(parseInline(props.text), 'n'));
}

/** 组件形式：<Markdown text="…"/>；空内容渲染 null。 */
function Markdown(props) {
  const nodes = renderMarkdown(props.text);
  if (nodes.length === 0) return null;
  return h('div', { className: 'rvw-md' + (props.className ? ' ' + props.className : '') }, nodes);
}

module.exports = { Markdown, Inline, renderMarkdown, parseMarkdown, parseInline, plainText, safeHref, MAX_CHARS, MAX_LINE_CHARS };
