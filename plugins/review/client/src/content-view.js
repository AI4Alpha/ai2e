// 审核内容的结构化展示。round.content 是 Markdown，约定三段：「## 总结」（一句总述 + 至多 3 条要点）、「## 详细」（按文件一行）、「## 风险」（0–3 条）。
// parseContent 是纯函数（可单测）：把内容切成 { summary, files, notes, more, risks, acceptance }；没有这些标题的旧单（纯文本、每行「路径：说明」）
// 整段当总结，并尽量把形如「路径：说明」的行识别成文件行放进详细。渲染只用文本节点（经 md.js），没有 dangerouslySetInnerHTML。
const React = require('react');
const { Badge } = require('./ui');
const { Markdown, Inline, plainText } = require('./md');

const h = React.createElement;
const { useMemo, useState } = React;

const FOLD_FILES = 8;
const FOLD_RISKS = 3;
const MAX_LINE_CHARS = 1000;
const MAX_LINES = 400;

const SECTION = /^\s{0,3}#{1,6}\s*(总结|摘要|详细|详情|验证|验证证据|测试|风险|待验|待验证)\s*[：:]?\s*$/;
const SECTION_KEY = { 总结: 'summary', 摘要: 'summary', 详细: 'details', 详情: 'details', 验证: 'validation', 验证证据: 'validation', 测试: 'validation', 风险: 'risks', 待验: 'pending', 待验证: 'pending' };
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const BULLET = /^(?:[-*+•·]|\d{1,3}[.)）、])\s+/;
const WARN = /^(?:(?:风险|注意|警告)\s*[：:]\s*|(?=含?疑似密钥))/;
const UNDESCRIBED = /^(?:未展示内容的改动|另有\s*(\d+)\s*个改动未逐项描述)\s*[：:]\s*(.*)$/;
const UNDESCRIBED_BARE = /^另有\s*(\d+)\s*个改动未逐项描述\s*[。.]?$/;
const FILE = /^(?:\*\*)?(`)?([^\s`：:（(*]+)`?(?:\*\*)?\s*(?:[（(]\s*\+(\d+)\s*[\/／,，\s]\s*[-−–](\d+)\s*[）)])?\s*[：:]\s*(\S.*)$/;
const COUNTS = /^验收项共\s*(\d+)\s*项\s*(?:[：:]\s*已勾选\s*(\d+)\s*[，,]\s*未勾选\s*(\d+)|[，,]\s*已全部勾选)/;

function cleanLine(line) {
  return String(line).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\t/g, ' ').replace(/\s+$/, '').slice(0, MAX_LINE_CHARS);
}

function pathLike(value, quoted) {
  return value.length <= 260 && (quoted || value.includes('/') || /\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(value));
}

function splitPath(path) {
  const trimmed = path.replace(/\/+$/, '') || path;
  const index = trimmed.lastIndexOf('/');
  return index >= 0 ? { dir: trimmed.slice(0, index), name: trimmed.slice(index + 1) || trimmed } : { dir: '', name: trimmed };
}

function listPaths(value) {
  return String(value || '').replace(/[。.]\s*$/, '').replace(/\s*等\s*$/, '').split(/[、,，;；]\s*/).map((item) => item.trim().replace(/^`|`$/g, '').slice(0, 260)).filter(Boolean);
}

function fileOf(body) {
  const match = FILE.exec(body);
  if (!match || !pathLike(match[2], Boolean(match[1]))) return null;
  return Object.assign({ path: match[2], added: match[3] === undefined ? null : Number(match[3]), deleted: match[4] === undefined ? null : Number(match[4]), note: match[5].trim() }, splitPath(match[2]));
}

// 「验收项共 N 项：已勾选 a，未勾选 b。待核对：1) …；2) …；另有 n 项未列出」（Linear Human Review 单，旧格式）。
function parseAcceptance(line) {
  const at = line.indexOf('验收项共');
  if (at < 0) return null;
  const tail = line.slice(at);
  const counts = COUNTS.exec(tail);
  if (!counts) return null;
  const total = Number(counts[1]);
  const open = counts[3] === undefined ? 0 : Number(counts[3]);
  const done = counts[2] === undefined ? total : Number(counts[2]);
  const todo = /待核对\s*[：:]\s*(.*)$/.exec(tail.slice(counts[0].length));
  const items = [];
  let unlisted = 0;
  if (todo) {
    for (const part of todo[1].replace(/[。.]\s*$/, '').split(/[；;]/)) {
      const text = part.trim();
      const more = /^另有\s*(\d+)\s*项未列出/.exec(text);
      const numbered = /^\d+\s*[)）]\s*(.+)$/.exec(text);
      if (more) unlisted = Number(more[1]);
      else if (numbered) items.push(numbered[1]);
      else if (text) items.push(text);
    }
  }
  return { head: line.slice(0, at).trim(), acceptance: { items, done, open, total, unlisted } };
}

const bare = (line) => line.replace(BULLET, '').trim();

/**
 * 内容 → { structured, summary, files, notes, more, risks, acceptance }。
 * summary：Markdown 文本（总结段，或旧单里去掉文件行/风险行后的其余部分）；files：[{path,dir,name,added,deleted,note}]；
 * notes：详细里不是「路径：说明」的行；more：{count,paths}|null（未逐项描述的改动）；risks：字符串数组；acceptance：旧版验收清单|null。
 */
function parseContent(text) {
  const lines = (typeof text === 'string' ? text : '').split(/\r?\n/).slice(0, MAX_LINES).map(cleanLine);
  const out = { structured: false, summary: '', files: [], notes: [], more: null, risks: [], acceptance: null, validation: '', pending: '' };
  const addMore = (count, paths) => { out.more = out.more ? { count: out.more.count + count, paths: out.more.paths.concat(paths) } : { count, paths }; };
  const sections = { summary: [], details: [], risks: [], validation: [], pending: [] };
  let current = null;
  let fenced = null;
  const loose = [];
  for (const line of lines) {
    const fence = FENCE.exec(line);
    // 围栏代码只在总结（和标题之前）里保留；详细与风险里丢掉围栏行与其内容。
    if (fenced || fence) {
      if (fenced && fence && fence[1][0] === fenced) fenced = null;
      else if (!fenced) fenced = fence[1][0];
      if (current === null || current === 'summary' || current === 'validation' || current === 'pending') (current ? sections[current] : loose).push(line);
      continue;
    }
    const heading = SECTION.exec(line);
    if (heading) { current = SECTION_KEY[heading[1]]; out.structured = true; continue; }
    (current ? sections[current] : loose).push(line);
  }
  const detail = (line, into) => {
    const body = bare(line);
    if (!body) return;
    let match;
    if ((match = UNDESCRIBED.exec(body))) { const paths = listPaths(match[2]); addMore(match[1] ? Number(match[1]) : paths.length, paths); return; }
    if ((match = UNDESCRIBED_BARE.exec(body))) { addMore(Number(match[1]), []); return; }
    const file = fileOf(body);
    if (file) { out.files.push(file); return; }
    into.push(body);
  };
  if (out.structured) {
    out.summary = loose.concat(sections.summary).join('\n').trim();
    for (const line of sections.details) detail(line, out.notes);
    for (const line of sections.risks) { const body = bare(line); if (body) out.risks.push(body.replace(WARN, '')); }
    out.validation = sections.validation.join('\n').trim();
    out.pending = sections.pending.join('\n').trim();
    return out;
  }
  // 旧格式：整段当总结；文件行进详细，风险行进风险。
  const rest = [];
  for (const line of loose) {
    const body = bare(line);
    if (!body) { rest.push(''); continue; }
    const accept = parseAcceptance(body);
    if (accept) { if (accept.head) rest.push(accept.head); out.acceptance = accept.acceptance; continue; }
    if (WARN.test(body)) { out.risks.push(body.replace(WARN, '')); continue; }
    const before = out.files.length + (out.more ? out.more.count : 0);
    detail(line, []);
    if (out.files.length + (out.more ? out.more.count : 0) === before) rest.push(line);
  }
  out.summary = rest.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return out;
}

/** 详细项数：文件行 + 其他说明行 + 未逐项描述的改动数。 */
function detailCount(parsed) {
  return parsed.files.length + parsed.notes.length + (parsed.more ? parsed.more.count : 0);
}

/** 按目录分组，组与组内文件保持首次出现的顺序。 */
function groupFiles(files) {
  const groups = [];
  const byDir = new Map();
  for (const file of files) {
    let group = byDir.get(file.dir);
    if (!group) { group = { dir: file.dir, files: [] }; byDir.set(file.dir, group); groups.push(group); }
    group.files.push(file);
  }
  return groups;
}

/** 折叠：分组后按显示顺序只留前 limit 个文件；返回 { groups, hidden }。 */
function foldFiles(files, limit) {
  const groups = groupFiles(files);
  const flat = groups.flatMap((group) => group.files);
  if (flat.length <= limit) return { groups, hidden: 0 };
  return { groups: groupFiles(flat.slice(0, limit)), hidden: flat.length - limit };
}

function firstSentence(text) {
  const value = String(text || '').trim();
  const match = /^[^。！？!?\n]*[。！？!?]?/.exec(value);
  return (match ? match[0] : value).trim();
}

/** 总结的首句（纯文字，没有 Markdown 标记）：列表行摘要与重复判断用。 */
function summaryLead(text) {
  const parsed = parseContent(text);
  const line = parsed.summary.split('\n').map((item) => item.replace(/^\s*#{1,6}\s+/, '').trim()).find((item) => item && !/^(`{3,}|~{3,})/.test(item)) || '';
  return firstSentence(plainText(line.replace(BULLET, '')));
}

const squash = (text) => String(text || '').replace(/[\s，。,.；;：:！!？?、]+/g, '');

/** 提交说明与总结首句是否重复（清洗后比较前 80 个字符，取较短者的长度）；重复就只显示一次。 */
function isDuplicateSummary(summary, lead) {
  const a = squash(summary);
  const b = squash(lead);
  return a.length >= 6 && a === b;
}

// ---- 渲染 -------------------------------------------------------------------------------------------------------------------

function Chevron({ open }) {
  return h('svg', { className: 'rvw-cv-chev', width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, 'data-open': open ? 'true' : 'false' }, h('path', { d: 'm6 4 4 4-4 4' }));
}

function FoldToggle({ t, open, hidden, onToggle }) {
  return h('button', { type: 'button', className: 'wb-btn wb-btn-ghost rvw-fold', 'aria-expanded': open, onClick: onToggle }, open ? t('c.collapse') : t('c.expand', { n: hidden }));
}

function SummaryBlock({ t, parsed }) {
  const a = parsed.acceptance;
  if (!parsed.summary && !a) return null;
  const long = parsed.summary.length > 240;
  const lead = long ? firstSentence(parsed.summary) : parsed.summary;
  return h('div', { className: 'rvw-cv-summary rvw-content-text' },
    h(Markdown, { text: lead.length > 240 ? lead.slice(0, 240) + '…' : lead }),
    long ? h('details', { className: 'rvw-cv-full-summary' }, h('summary', null, t('c.fullSummary')), h(Markdown, { text: parsed.summary })) : null,
    a ? h('div', { className: 'rvw-checklist' },
      h('div', { className: 'rvw-counts' }, h(Badge, null, t('c.checked', { n: a.done })), h(Badge, null, t('c.unchecked', { n: a.open }))),
      a.items.length > 0 ? h('ol', { className: 'rvw-md-list' }, a.items.map((item, i) => h('li', { key: i }, h(Inline, { text: item })))) : null,
      a.unlisted > 0 ? h('p', { className: 'rvw-muted rvw-more-line' }, t('c.unlisted', { n: a.unlisted })) : null) : null);
}

function FilesList({ t, files }) {
  const [open, setOpen] = useState(false);
  const folded = open ? { groups: groupFiles(files), hidden: 0 } : foldFiles(files, FOLD_FILES);
  return h('div', { className: 'rvw-files' },
    folded.groups.map((group) => h('div', { key: group.dir, className: 'rvw-fgroup' },
      group.dir ? h('div', { className: 'rvw-fdir', title: group.dir }, group.dir + '/') : null,
      h('ul', { className: 'rvw-flist' }, group.files.map((file, i) => h('li', { key: file.path + i, className: 'rvw-frow' },
        h('span', { className: 'rvw-fname', title: file.path },
          h('span', { className: 'rvw-fname-text' }, file.name),
          file.added === null ? null : h('span', { className: 'rvw-fdiff' }, '+' + file.added + ' -' + file.deleted)),
        h('span', { className: 'rvw-fnote' }, h(Inline, { text: file.note }))))))),
    files.length > FOLD_FILES ? h(FoldToggle, { t, open, hidden: files.length - FOLD_FILES, onToggle: () => setOpen(!open) }) : null);
}

function MoreLine({ t, more }) {
  const label = t('c.undescribed', { n: more.count });
  if (more.paths.length === 0) return h('p', { className: 'rvw-muted rvw-more-line' }, label);
  return h('details', { className: 'rvw-undescribed' },
    h('summary', { className: 'rvw-muted' }, label),
    h('ul', { className: 'rvw-plist' }, more.paths.map((path, i) => h('li', { key: i, className: 'rvw-mono', title: path }, path))));
}

// 详细：默认折叠成一条 28px 的展开条，展开后按目录分组列文件行。
function DetailBlock({ t, parsed }) {
  const [open, setOpen] = useState(false);
  const count = detailCount(parsed);
  if (count === 0) return null;
  return h('div', { className: 'rvw-cv-detail' },
    h('button', { type: 'button', className: 'rvw-cv-bar', 'aria-expanded': open, onClick: () => setOpen(!open) }, h(Chevron, { open }), h('span', null, t('c.detail', { n: count }))),
    open ? h('div', { className: 'rvw-cv-detail-body' },
      parsed.notes.length > 0 ? h('ul', { className: 'rvw-md-list rvw-cv-notes' }, parsed.notes.map((note, i) => h('li', { key: i }, h(Inline, { text: note })))) : null,
      parsed.files.length > 0 ? h(FilesList, { t, files: parsed.files }) : null,
      parsed.more ? h(MoreLine, { t, more: parsed.more }) : null) : null);
}

function RiskBlock({ t, parsed }) {
  const [open, setOpen] = useState(false);
  if (parsed.risks.length === 0) return null;
  const folded = parsed.risks.length > FOLD_RISKS;
  const shown = folded && !open ? parsed.risks.slice(0, FOLD_RISKS) : parsed.risks;
  return h('div', { className: 'wb-notice rvw-cv-risks', 'data-tone': 'warn', role: 'group', 'aria-label': t('c.risks') },
    h('div', { className: 'rvw-cv-label' }, t('c.risks'), h('span', { className: 'rvw-cv-count' }, parsed.risks.length)),
    h('ul', { className: 'rvw-md-list' }, shown.map((risk, i) => h('li', { key: i }, h(Inline, { text: risk })))),
    folded ? h(FoldToggle, { t, open, hidden: parsed.risks.length - FOLD_RISKS, onToggle: () => setOpen(!open) }) : null);
}

function ContentView({ t, text }) {
  const parsed = useMemo(() => parseContent(text), [text]);
  if (!parsed.summary && !parsed.acceptance && !parsed.validation && !parsed.pending && detailCount(parsed) === 0 && parsed.risks.length === 0) return null;
  return h('div', { className: 'rvw-cv' },
    h(SummaryBlock, { t, parsed }),
    h(DetailBlock, { t, parsed }),
    parsed.validation ? h('div', { className: 'rvw-cv-validation' }, h('h4', null, t('c.validation')), h(Markdown, { text: parsed.validation })) : null,
    parsed.pending ? h('div', { className: 'rvw-cv-pending' }, h('h4', null, t('c.pending')), h(Markdown, { text: parsed.pending })) : null,
    h(RiskBlock, { t, parsed }));
}

module.exports = { ContentView, parseContent, summaryLead, detailCount, groupFiles, foldFiles, isDuplicateSummary, FOLD_FILES, FOLD_RISKS };
