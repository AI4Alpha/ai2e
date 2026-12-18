/**
 * Linear Human Review issue 的来源：只通过进程内的只读服务 `linearReview`（linear-agent 注册，不经 Remote/网关暴露，不返回令牌）取得列表：
 *   await service.listHumanReview({ signal }) → { ok: true, issues: [{ identifier, title, description, url, state, updatedAt, projectName, projectPath, assigneeName }], fetchedAt }
 *                                             | { ok: false, code: 'not-configured' | 'unauthorized' | 'unavailable', message }
 * 服务缺失（旧版、没装）、调用抛错或超时都当作不可用跳过，不报错；ok:false 记录原因，一律不撤销。issue 里的标题、项目名都是不可信数据，清洗后才使用。
 * projectPath（该 issue 的 Linear 项目对应的本机目录，绝对路径或 null，linear-agent 按「项目 → 目录」映射解析）只用来决定审核单登记在哪个工作区：
 * inspectLinear 返回的对象带 projectPath / projectName 两个仅供归属的临时字段，登记前必须经 finishLinearObject 去掉（并写出 reason），
 * 所以路径不会出现在审核单、扫描状态或 getScan 的返回里。归属规则见 scanner.js 的 #scanLinear。
 * key 为 issue:<identifier>@<updatedAt 的 UTC 时间戳>：issue 再次被更新（回到 Human Review 且 updatedAt 变化）就是新对象，驳回过的旧单不挡它。
 */
import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { cap, clean } from './inspect.js'
import { formatScanTime } from './describe.js'

export const LINEAR_TIMEOUT_MS = 30_000
export const MAX_ISSUES = 500
const CODES = new Set(['not-configured', 'unauthorized', 'unavailable'])
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9]{0,11}-\d{1,9}$/

/** updatedAt → 20261120T071500Z（UTC，秒精度）；不可解析为 unknown。 */
export function versionOf(updatedAt) {
  const ms = Date.parse(updatedAt)
  return Number.isFinite(ms) ? new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z') : 'unknown'
}

/**
 * issue 描述里的验收项清单（Markdown 任务列表）：返回每一项的文字与是否已勾选。描述是不可信文本：逐项清洗、限长、限条数。
 * 嵌套的子项也算一项（缩进不影响）；不是任务列表的行忽略。
 */
export function parseChecklist(description, { maxItems = 60, itemChars = 120 } = {}) {
  const items = []
  for (const line of String(description ?? '').split(/\r?\n/)) {
    const match = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.+?)\s*$/.exec(line)
    if (!match) continue
    const text = clean(match[2].replace(/[*_`]+/g, ''), itemChars)
    if (text) items.push({ done: match[1] !== ' ', text })
    if (items.length >= maxItems) break
  }
  return items
}

const firstLines = (description, max) => clean(String(description ?? '').replace(/^#+\s*/gm, '').replace(/\s*\n+\s*/g, ' '), max)

/** 审核内容与待执行动作里写出的「具体要核对什么」：未勾选的验收项（前几条）与已勾选数量；没有清单时用描述开头。 */
export function describeAcceptance(description) {
  const items = parseChecklist(description)
  if (items.length === 0) {
    const head = firstLines(description, 160)
    return { items, open: [], text: head ? '描述里没有验收项清单；描述开头：' + head : 'issue 描述为空，没有验收项清单', actionText: head ? '按 issue 描述核对是否完成' : '描述为空，由 AI 先向你确认要核对什么，再收尾' }
  }
  const open = items.filter((item) => !item.done)
  const done = items.length - open.length
  const shown = open.slice(0, 6).map((item, index) => (index + 1) + ') ' + clean(item.text, 70))
  const more = open.length > shown.length ? '；另有 ' + (open.length - shown.length) + ' 项未列出' : ''
  const text = open.length === 0
    ? '验收项共 ' + items.length + ' 项，已全部勾选，待你确认可否关闭'
    : '验收项共 ' + items.length + ' 项：已勾选 ' + done + '，未勾选 ' + open.length + '。待核对：' + shown.join('；') + more
  return { items, open, text, actionText: open.length === 0 ? '确认全部验收项都有依据后改状态' : '逐项核对未勾选的 ' + open.length + ' 项（' + shown.slice(0, 3).map((x) => x.replace(/^\d+\) /, '')).join('、') + (open.length > 3 ? ' 等' : '') + '），能证实的勾选并写明依据，全部满足才改状态；证据不足的保持未勾选并说明缺什么' }
}

export const issueKey = (identifier, updatedAt) => 'issue:' + identifier + '@' + versionOf(updatedAt)

function skipped(reason, message) {
  return { status: 'skipped', reason, ...(message ? { message } : {}), issues: 0, objects: [] }
}

/** 服务给的 projectPath：只收绝对路径字符串（限长、无控制字符），其它一律当作没有。 */
export function pathOf(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 1000 && !/[\u0000-\u001f\u007f]/.test(value) && isAbsolute(value) ? value : null
}

/** 路径规范化：优先 realpath（解 symlink、去末尾斜杠），失败（目录不存在等）退回字符串规范化（resolve）。 */
export async function normalizePath(path, realpathFn = realpath) {
  try {
    return await realpathFn(path)
  } catch {
    return resolve(path)
  }
}

const inside = (child, parent) => {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * 项目目录 → 工作区：路径相同的优先；其次包含关系（工作区在项目目录之下，或项目目录在工作区之下），多个时取工作区路径最长的，同长按工作区顺序。
 * 两边都先规范化（realpath，失败退回字符串规范化）。找不到返回 null。
 * @param {string|null} projectPath
 * @param {{id: string, path: string}[]} workspaces
 */
export async function matchWorkspace(projectPath, workspaces, { realpathFn } = {}) {
  const project = pathOf(projectPath)
  if (!project) return null
  const target = await normalizePath(project, realpathFn)
  let best = null
  for (const workspace of workspaces) {
    const path = pathOf(workspace?.path)
    if (!path) continue
    const here = await normalizePath(path, realpathFn)
    if (here === target) return workspace
    if ((inside(here, target) || inside(target, here)) && (!best || here.length > best.length)) best = { workspace, length: here.length }
  }
  return best?.workspace ?? null
}

/**
 * 去掉仅供归属的临时字段（projectPath / projectName），并按归属结果写出 reason（说明映射来源，不含路径）。
 * @param {object} object inspectLinear 返回的对象
 * @param {{workspace: {id: string, title: string}, scannedAt: number, via: 'project'|'default'}} route via=project：项目目录匹配到了工作区
 */
export function finishLinearObject(object, { workspace, scannedAt, via }) {
  const { projectPath, projectName, ...rest } = object
  const name = workspace.title || workspace.id
  let where
  if (via === 'project') where = '审核单登记在 Linear 项目「' + projectName + '」对应的工作区「' + name + '」'
  else if (!projectName) where = '该 issue 没有所属项目，登记在默认工作区「' + name + '」'
  else if (projectPath) where = '项目「' + projectName + '」的本机目录没有登记为工作区，登记在默认工作区「' + name + '」'
  else where = '项目「' + projectName + '」没有配置本机目录，登记在默认工作区「' + name + '」'
  return { ...rest, reason: '定时扫描于 ' + formatScanTime(scannedAt) + ' 通过 Linear 读取（' + where + '）：负责人名下的这个 issue 在 Human Review 等待确认；收尾会修改 Linear 上的验收项与状态，需要你确认后再由 AI 执行。' }
}

/**
 * @param {() => {listHumanReview?: Function} | undefined} getService
 * @param {{scannedAt?: number, timeoutMs?: number}} options
 * @returns objects 带临时字段 projectPath（string|null）与 projectName（清洗后的字符串，可为空），没有 reason：登记前用 finishLinearObject 收尾。
 */
export async function inspectLinear(getService, { timeoutMs = LINEAR_TIMEOUT_MS } = {}) {
  let service
  try {
    service = typeof getService === 'function' ? getService() : undefined
  } catch {
    service = undefined
  }
  if (!service || typeof service.listHumanReview !== 'function') return skipped('linear-unavailable')
  const controller = new AbortController()
  let timer
  let outcome
  try {
    outcome = await Promise.race([
      service.listHumanReview({ signal: controller.signal, fresh: true }),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error('timeout')) }, Math.max(1, timeoutMs))
        timer.unref?.()
      }),
    ])
  } catch {
    return skipped('linear-unavailable')
  } finally {
    clearTimeout(timer)
  }
  if (!outcome || typeof outcome !== 'object') return skipped('linear-unavailable')
  if (outcome.ok === false) return skipped('linear-' + (CODES.has(outcome.code) ? outcome.code : 'unavailable'), clean(outcome.message, 200))
  if (outcome.ok !== true || !Array.isArray(outcome.issues)) return skipped('linear-unavailable')

  const objects = []
  const seen = new Set()
  for (const issue of outcome.issues.slice(0, MAX_ISSUES)) {
    if (!issue || typeof issue !== 'object' || typeof issue.identifier !== 'string' || !IDENTIFIER.test(issue.identifier) || typeof issue.title !== 'string') continue
    if (typeof issue.state === 'string' && issue.state.trim().toLowerCase() !== 'human review') continue
    const key = issueKey(issue.identifier, issue.updatedAt)
    if (seen.has(key)) continue
    seen.add(key)
    const id = issue.identifier.toUpperCase()
    const title = clean(issue.title, 100)
    const project = issue.projectName ? clean(issue.projectName, 80) : ''
    const url = typeof issue.url === 'string' && /^https?:\/\/\S+$/i.test(issue.url) ? issue.url.slice(0, 500) : ''
    const updated = Number.isFinite(Date.parse(issue.updatedAt)) ? formatScanTime(issue.updatedAt) : '未知'
    const acceptance = describeAcceptance(issue.description)
    objects.push({
      type: 'issue_mark',
      key,
      title: 'Human Review：' + id + ' ' + title,
      summary: ['Linear issue ' + id + '「' + title + '」状态 Human Review', '项目：' + (project || '无'), ...(issue.assigneeName ? ['负责人：' + clean(issue.assigneeName, 60)] : []), '更新于 ' + updated, ...(url ? ['链接：' + url] : [])].join('；') + '。',
      evidence: '',
      content: cap('Linear issue ' + id + '「' + title + '」' + (project ? '（项目 ' + project + '）' : '') + '处于 Human Review。' + acceptance.text + '。', 1000),
      related: [{ kind: 'issue', label: id, ...(url ? { url } : {}) }],
      action: { description: cap('通过后由 AI ' + acceptance.actionText + '；以 issue 当前内容为准。', 1000), params: { issue: id, ...(url ? { url } : {}) } },
      projectPath: pathOf(issue.projectPath),
      projectName: project,
    })
  }
  return { status: 'ok', fresh: outcome.fresh, complete: outcome.complete !== false && outcome.issues.length <= MAX_ISSUES && outcome.issues.every(issue=>issue && typeof issue.identifier==='string' && IDENTIFIER.test(issue.identifier) && typeof issue.title==='string' && typeof issue.state==='string'), issues: objects.length, objects, ...(typeof outcome.fetchedAt === 'string' ? { fetchedAt: outcome.fetchedAt } : {}) }
}
