// Memory scopes and how they map onto cognee datasets (one dataset per scope instance).
// Dataset names are the only metadata cognee keeps for a dataset, so they encode the scope:
//   personal          wb:me                      owned by the user; every project
//   personal_project  wb:mine:<project>:<label>  owned by the user; only that project
//   project           wb:project:<project>:<label>  shared with the project's members
//   team              wb:team:<id>:<label>       shared with the team's members; every project
// <project> is a 16-hex project key (lib/project.js); <id> a random 16-character team id.
// Access is cognee's dataset permissions; personal datasets only count when the user owns them,
// so a dataset someone else shares under a personal name is never mistaken for one's own.
import { randomBytes } from 'node:crypto'

export const SCOPES = Object.freeze(['personal', 'personal_project', 'project', 'team'])
export const SHARED_SCOPES = Object.freeze(['project', 'team'])
export const SCOPE_LABELS = Object.freeze({ personal: '个人全局', personal_project: '个人项目', project: '项目', team: '团队' })

const KEY = /^[0-9a-f]{16}$/
const TEAM_ID = /^[0-9a-z]{16}$/

/** A label safe inside a cognee dataset name: no spaces or dots (cognee rejects them), no colons. */
export function cleanLabel(value) {
  const text = String(value ?? '').normalize('NFC').trim().replace(/\s+/g, '_').replace(/\./g, '·').replace(/:/g, '-')
  return [...text].slice(0, 60).join('')
}

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'
export function newTeamId() {
  const bytes = randomBytes(16)
  return [...bytes].map((b) => ALPHABET[b % 36]).join('')
}

export const personalName = () => 'wb:me'
export const personalProjectName = (project) => `wb:mine:${project.key}:${cleanLabel(project.label) || 'project'}`
export const projectName = (project) => `wb:project:${project.key}:${cleanLabel(project.label) || 'project'}`
export const teamName = (id, label) => `wb:team:${id}:${cleanLabel(label) || 'team'}`

/** Parse a dataset name. Returns null for datasets that are not Workbench memory scopes. */
export function parseDatasetName(name) {
  if (typeof name !== 'string') return null
  if (name === 'wb:me') return { scope: 'personal', label: SCOPE_LABELS.personal }
  const match = /^wb:(mine|project|team):([^:]+):(.*)$/.exec(name)
  if (!match) return null
  const [, kind, key, label] = match
  if (kind === 'team') return TEAM_ID.test(key) ? { scope: 'team', key, label: label || key } : null
  if (!KEY.test(key)) return null
  return { scope: kind === 'mine' ? 'personal_project' : 'project', key, label: label || key }
}

/**
 * Classify the datasets the user can read.
 * @param {Array<{ id: string, name: string, ownerId?: string, owner_id?: string }>} datasets
 * @param {string} userId
 * @returns {Array<{ id: string, name: string, scope: string, key?: string, label: string, owned: boolean }>}
 */
export function classify(datasets, userId) {
  const out = []
  for (const dataset of Array.isArray(datasets) ? datasets : []) {
    const parsed = parseDatasetName(dataset?.name)
    if (!parsed || typeof dataset.id !== 'string') continue
    const owned = (dataset.ownerId ?? dataset.owner_id) === userId
    if ((parsed.scope === 'personal' || parsed.scope === 'personal_project') && !owned) continue
    out.push({ id: dataset.id, name: dataset.name, ...parsed, owned })
  }
  return out
}

/** Scopes that apply in a project: personal, the user's own project memory, the project's shared memory, every team. */
export function applicable(scopes, projectKey) {
  return scopes.filter((s) => s.scope === 'personal' || s.scope === 'team'
    || ((s.scope === 'personal_project' || s.scope === 'project') && projectKey && s.key === projectKey))
}

/** Human-readable name of one scope instance, e.g. 团队「量化组」. */
export function describe(scope) {
  if (scope.scope === 'personal') return SCOPE_LABELS.personal
  return `${SCOPE_LABELS[scope.scope]}「${scope.label}」`
}
