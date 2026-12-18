// Presentation only: no operation here can approve, mutate, or execute.
const React = require('react');
const h = React.createElement;
const { PushObject } = require('./object-view');

function TaskList({ t, items, count, label }) {
  if (!items.length && count === null) return null;
  return h('div', { className: 'rvw-object-tasks' },
    h('h4', null, label, count === null ? ' · ' + items.length : ' · ' + count),
    items.length ? h('ul', { className: 'rvw-object-list' }, items.map((item, index) => h('li', { key: item.id + ':' + index },
      item.title ? h('span', null, item.title) : null,
      h('code', { className: 'rvw-object-id' }, item.id)))) : null);
}

function ActionObjects({ t, projection }) {
  if (!projection) return null;
  const { push, issues, board, conflicts } = projection;
  return h('div', { className: 'rvw-action-objects' },
    push ? h('div', { className: 'rvw-object', 'data-action-object': 'push' },
      h('h4', null, t('d.pushObject')),
      push.branch && push.upstream && push.ahead !== null && push.commits.length
        ? h(PushObject, { t, push })
        : h(React.Fragment, null,
          push.branch || push.upstream ? h('div', { className: 'rvw-refline' },
            push.branch ? h('code', { className: 'rvw-ref' }, push.branch) : null,
            push.branch && push.upstream ? h('span', { 'aria-hidden': true }, '→') : null,
            push.upstream ? h('code', { className: 'rvw-ref' }, push.upstream) : null) : null,
          push.ahead !== null ? h('p', { className: 'rvw-muted' }, t('d.ahead', { n: push.ahead })) : null,
          push.commits.length ? h('ul', { className: 'rvw-commits' }, push.commits.map((commit, index) => h('li', { className: 'rvw-commit', key: commit.sha + ':' + index },
            h('code', { className: 'rvw-sha', title: commit.sha }, commit.sha.slice(0, 8)), h('span', { className: 'rvw-subject' }, commit.subject || commit.text || '')))) : null)) : null,
    issues.length ? h('div', { className: 'rvw-object', 'data-action-object': 'issues' },
      h('h4', null, t('d.issueObjects')),
      h('ul', { className: 'rvw-object-list' }, issues.map((issue, index) => h('li', { key: issue.id + ':' + index },
        h('code', null, issue.id), issue.state ? h('span', { className: 'rvw-object-target' }, '→ ', issue.state) : null)))) : null,
    board ? h('div', { className: 'rvw-object', 'data-action-object': 'tasks' },
      h('h4', null, t('d.taskObjects')),
      board.project ? h('p', { className: 'rvw-muted rvw-object-path' }, board.project) : null,
      h(TaskList, { t, items: board.completed, count: board.completedCount, label: t('d.tasksComplete') }),
      h(TaskList, { t, items: board.remainOpen, count: board.remainOpenCount, label: t('d.tasksRemain') })) : null,
    conflicts.length ? h('div', { className: 'wb-notice', 'data-tone': 'warn', role: 'note' }, h('div', { className: 'wb-notice-body' }, h('span', null, t('d.objectConflict')),
      h('ul', { className: 'rvw-object-list' }, conflicts.map((conflict, index) => h('li', { key: conflict.field + ':' + index },
        h('code', null, conflict.field), ': ', conflict.values.map(value => typeof value === 'string' ? value : JSON.stringify(value)).join(' / ')))))) : null);
}
module.exports = { ActionObjects };
