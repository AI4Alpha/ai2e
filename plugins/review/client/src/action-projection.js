'use strict';

// Display-only semantic projection. No I/O, React, execution, or approval semantics.
// Only the selected round's argv/params/evidence are evidence; prose is never a command.
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const field = (object, key) => record(object) && own(object, key) ? object[key] : undefined;
const text = (value) => typeof value === 'string' && value.trim() && !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() : null;
const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
const hash = (value) => typeof value === 'string' && /^[0-9a-f]{7,64}$/i.test(value) ? value.toLowerCase() : null;

function subjectParts(subject) {
  const match = subject && /^([A-Za-z][\w-]*)(?:\(([^)]{1,60})\))?(!)?:\s*(\S.*)$/.exec(subject);
  return { type: match ? match[1] : '', scope: match ? match[2] || '' : '', text: match ? match[4] : subject };
}

function commit(value) {
  let sha = null;
  let subject = null;
  if (typeof value === 'string') {
    const line = text(value);
    const match = line && /^([0-9a-f]{7,64})(?:\s+(\S.*))?$/i.exec(line);
    if (match) { sha = hash(match[1]); subject = text(match[2]); }
  } else if (record(value)) {
    sha = hash(field(value, 'sha'));
    subject = text(field(value, 'subject'));
  }
  return sha ? { sha, subject, ...subjectParts(subject) } : null;
}

// Reimplements the small legacy text grammar rather than importing object-view's React dependency.
// Stop at the first non-commit line: unrelated later evidence must not become push objects.
function legacyEvidence(evidence) {
  if (typeof evidence !== 'string') return null;
  const lines = evidence.split(/\r?\n/);
  const branches = lines.filter((line) => line.startsWith('分支：')).map((line) => text(line.slice(3))).filter(Boolean);
  const upstreams = lines.filter((line) => line.startsWith('上游：')).map((line) => text(line.slice(3))).filter(Boolean);
  const heads = lines.map((line, index) => ({ index, match: /^未推送提交（(\d+)(?:，列出前 \d+)?）：$/.exec(line) })).filter((row) => row.match);
  if (!branches.length || !upstreams.length || !heads.length) return null;
  const commits = [];
  for (const head of heads) {
    for (const line of lines.slice(head.index + 1, head.index + 51)) {
      const value = commit(line);
      if (!value || !value.subject) break;
      commits.push(value);
    }
  }
  if (!commits.length) return null;
  return { branches, upstreams, counts: heads.map((row) => count(Number(row.match[1]))).filter((value) => value !== null), commits };
}

function branchRef(value) {
  const ref = text(value);
  if (!ref || ref.startsWith('-') || /[\s:*?\[\]~^\\]/.test(ref) || ref === 'HEAD' || hash(ref)) return null;
  return ref.startsWith('refs/heads/') ? ref.slice(11) || null : ref.startsWith('refs/') ? null : ref;
}

// A deliberately narrow argv grammar, not a shell parser. Unknown options stay technical.
function pushArgv(argv) {
  if (!Array.isArray(argv) || !argv.length || !Array.from(argv).every((item) => typeof item === 'string' && item && !/[\u0000-\u001f\u007f]/.test(item))) return null;
  if (argv[0] !== 'git' && !/^\/(?:[^/]+\/)*git$/.test(argv[0])) return null;
  let index = 1;
  while (argv[index] === '-C' && text(argv[index + 1])) index += 2;
  if (argv[index] !== 'push') return null;
  const result = { branch: null, upstream: null };
  const args = [];
  for (index += 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') { args.push(...argv.slice(index + 1)); break; }
    if (['-u', '--set-upstream', '-f', '--force', '--force-with-lease', '--dry-run', '-n', '--no-verify', '--follow-tags', '--porcelain', '--verbose', '-v', '--quiet', '-q'].includes(arg)) continue;
    if (arg.startsWith('-')) return result;
    args.push(arg);
  }
  if (args.length !== 2) return result;
  const [remote, spec] = args;
  const parts = spec.split(':');
  if (parts.length > 2 || spec.startsWith('+')) return result;
  result.branch = branchRef(parts[0]);
  const destination = branchRef(parts.length === 2 ? parts[1] : parts[0]);
  // Repository URLs/paths do not establish a local upstream tracking-ref name.
  if (destination && /^[A-Za-z0-9_.-]+$/.test(remote) && !remote.startsWith('-') && remote !== '.') result.upstream = remote + '/' + destination;
  return result;
}

function agree(fieldName, candidates, conflicts) {
  const values = [...new Set(candidates.filter((value) => value !== null && value !== undefined))];
  if (values.length > 1) conflicts.push({ field: fieldName, values });
  return values.length === 1 ? values[0] : null;
}

function mergeCommits(values, conflicts) {
  const groups = new Map();
  for (const value of values) {
    if (!value) continue;
    if (!groups.has(value.sha)) groups.set(value.sha, []);
    groups.get(value.sha).push(value.subject);
  }
  return [...groups].map(([sha, subjects]) => {
    const subject = agree('push.commits.' + sha + '.subject', subjects, conflicts);
    return { sha, subject, ...subjectParts(subject) };
  });
}

function issuesFrom(params, conflicts) {
  const many = field(params, 'issues');
  const issues = Array.isArray(many) ? many.slice() : [];
  const single = text(field(params, 'issue'));
  if (single) issues.push({ id: single, state: field(params, 'state') });
  const groups = new Map();
  for (const value of issues) {
    const id = text(field(value, 'id'));
    if (!id) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(text(field(value, 'state')));
  }
  return [...groups].map(([id, states]) => ({ id, state: agree('issues.' + id + '.state', states, conflicts) }));
}

function boardItems(value, fieldName, conflicts) {
  if (!Array.isArray(value)) return [];
  const groups = new Map();
  for (const item of value) {
    const id = text(typeof item === 'string' ? item : field(item, 'id'));
    if (!id) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(text(field(item, 'title')));
  }
  return [...groups].map(([id, titles]) => ({ id, title: agree(fieldName + '.' + id + '.title', titles, conflicts) }));
}

/**
 * projectAction(review, round) -> { push, issues, board, conflicts, technical }.
 * Null scalars mean unknown/invalid/conflicting, never success, approval, or a default.
 * Omitting round selects the last round; passing one never combines different rounds.
 * All normalized text is untrusted plain text. Consumers must escape it, never execute it.
 * Lossless fallback guarantee: technical.action and technical.evidence retain the exact
 * original values by identity, including unknown keys, malformed entries and conflicting
 * facts. Projection never mutates inputs; do not mutate those shared originals either.
 */
function projectAction(review, round) {
  if (round === undefined) {
    const rounds = field(review, 'rounds');
    round = Array.isArray(rounds) ? rounds[rounds.length - 1] : undefined;
  }
  const action = field(round, 'action');
  const evidence = field(round, 'evidence');
  const params = field(action, 'params');
  const conflicts = [];
  const legacy = legacyEvidence(evidence);
  const argv = pushArgv(field(action, 'argv'));
  const paramBranch = text(field(params, 'branch'));
  const expectedBranch = text(field(params, 'expectedBranch'));
  const paramUpstream = text(field(params, 'upstream'));
  const paramAhead = count(field(params, 'ahead'));
  const paramCommits = field(params, 'commits');
  const commits = Array.isArray(paramCommits) ? paramCommits.map(commit).filter(Boolean) : [];
  const singleCommit = commit(field(params, 'commit'));
  if (singleCommit) commits.push(singleCommit);
  const explicitParams = paramBranch !== null || expectedBranch !== null || paramUpstream !== null || paramAhead !== null || commits.length > 0;
  const type = field(review, 'type');
  const compositePush = type === 'other' && ((paramBranch !== null && paramUpstream !== null) || (expectedBranch !== null && commits.length > 0));
  const isPush = argv !== null || legacy !== null || (explicitParams && (type === 'push' || compositePush));
  let push = null;
  if (isPush) {
    push = {
      branch: agree('push.branch', [paramBranch, expectedBranch, argv && argv.branch, ...(legacy ? legacy.branches : [])], conflicts),
      upstream: agree('push.upstream', [paramUpstream, argv && argv.upstream, ...(legacy ? legacy.upstreams : [])], conflicts),
      ahead: agree('push.ahead', [paramAhead, ...(legacy ? legacy.counts : [])], conflicts),
      commits: mergeCommits([...commits, ...(legacy ? legacy.commits : [])], conflicts),
    };
    if (push.ahead !== null && push.ahead < push.commits.length) {
      conflicts.push({ field: 'push.ahead', values: [push.ahead, push.commits.length] });
      push.ahead = null;
    }
  }
  const issues = issuesFrom(params, conflicts);
  const completed = field(params, 'boardCompleted');
  const remainOpen = field(params, 'boardRemainOpen');
  const hasBoard = Array.isArray(completed) || Array.isArray(remainOpen) || count(completed) !== null || count(remainOpen) !== null;
  const board = hasBoard ? {
    project: agree('board.project', [text(field(params, 'boardProject')), text(field(params, 'project'))], conflicts),
    completed: boardItems(completed, 'board.completed', conflicts),
    remainOpen: boardItems(remainOpen, 'board.remainOpen', conflicts),
    completedCount: Array.isArray(completed) ? null : count(completed),
    remainOpenCount: Array.isArray(remainOpen) ? null : count(remainOpen),
  } : null;
  if (board) {
    const retained = new Set(board.remainOpen.map((item) => item.id));
    for (const item of board.completed) if (retained.has(item.id)) conflicts.push({ field: 'board.' + item.id, values: ['completed', 'remainOpen'] });
  }
  return { push, issues, board, conflicts, technical: { action, evidence } };
}

module.exports = { projectAction };
