// 待执行动作里的对象视图：push 单的证据文本（分支、上游、未推送提交）解析成结构化数据，渲染成「分支 → 上游 ↑n」一行加提交列表。
// 纯函数可单测；证据格式对不上时返回 null，调用方退回原有的文本渲染（旧单不受影响）。
const React = require('react');

const h = React.createElement;

const COMMIT = /^([0-9a-f]{7,40})\s+(\S.*)$/;
const SUBJECT = /^([A-Za-z][\w-]*)(?:\(([^)]{1,60})\))?(!)?:\s*(\S.*)$/;
const MAX_COMMITS = 50;

/** 提交主题拆成 { type, scope, text }；不是「type(scope): 主题」形式时 type 为空、text 为整行。 */
function parseSubject(subject) {
  const match = SUBJECT.exec(subject);
  if (!match) return { type: '', scope: '', text: subject };
  return { type: match[1], scope: match[2] || '', text: match[4] };
}

/** 「sha 主题」一行 → { sha, type, scope, text }；对不上返回 null。 */
function parseCommitLine(line) {
  const match = COMMIT.exec(String(line).trim());
  return match ? Object.assign({ sha: match[1] }, parseSubject(match[2])) : null;
}

/** push 单证据 → { branch, upstream, ahead, commits }；缺分支、上游或提交时返回 null。 */
function parsePushEvidence(evidence) {
  if (typeof evidence !== 'string') return null;
  const lines = evidence.split(/\r?\n/);
  const branch = (lines.find((line) => line.startsWith('分支：')) || '').slice(3).trim();
  const upstream = (lines.find((line) => line.startsWith('上游：')) || '').slice(3).trim();
  const head = lines.findIndex((line) => /^未推送提交（/.test(line));
  if (!branch || !upstream || head < 0) return null;
  const count = /^未推送提交（(\d+)/.exec(lines[head]);
  const commits = lines.slice(head + 1, head + 1 + MAX_COMMITS).map(parseCommitLine).filter(Boolean);
  if (commits.length === 0) return null;
  return { branch, upstream, ahead: count ? Number(count[1]) : commits.length, commits };
}

/** 对象视图的数据：只有 push 单且证据能解析时才有。 */
function pushObject(type, evidence) {
  return type === 'push' ? parsePushEvidence(evidence) : null;
}

function PushObject({ t, push }) {
  return h('div', { className: 'rvw-push' },
    h('div', { className: 'rvw-refline' },
      h('code', { className: 'rvw-ref' }, push.branch),
      h('span', { className: 'rvw-ref-arrow', 'aria-hidden': true }, '→'),
      h('code', { className: 'rvw-ref' }, push.upstream),
      h('span', { className: 'wb-tag wb-tag-business rvw-ahead', title: t('d.ahead', { n: push.ahead }) }, '↑' + push.ahead)),
    h('div', { className: 'rvw-commits-title' }, t('d.commits', { n: push.ahead })),
    h('ul', { className: 'rvw-commits' }, push.commits.map((commit, index) => h('li', { key: commit.sha + ':' + index, className: 'rvw-commit' },
      h('code', { className: 'rvw-sha' }, commit.sha.slice(0, 8)),
      h('span', { className: 'rvw-subject' }, commit.subject ||
        ((commit.type ? commit.type + (commit.scope ? '(' + commit.scope + ')' : '') + ': ' : '') + (commit.text || '')))))),
    push.commits.length < push.ahead ? h('p', { className: 'rvw-muted rvw-more-line' }, t('d.commitsMore', { n: push.ahead - push.commits.length })) : null);
}

module.exports = { PushObject, pushObject, parsePushEvidence, parseCommitLine, parseSubject };
