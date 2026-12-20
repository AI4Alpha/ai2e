// Migration preserves profile YAML verbatim and never evaluates custom tags.
import fs from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { componentRows, SELF } from './components.js'
import { ProfileError, readProfile } from './profile.js'
/**
 * Where the Workbench bundle goes in `bundles` (which must not contain it): at `preferred` (its
 * previous index), but never before dsh-base, and always after every bundle whose rows a component
 * overrides (catalog `after`). Bundle layers apply in list order and an override whose target row
 * does not exist yet is skipped, so updating such a bundle (which re-adds it at the end) silently
 * drops the override until Workbench is moved behind it again.
 */
export function selfIndex(bundles, plugins, preferred = bundles.length) {
  const base = bundles.indexOf('@deepseek-ai/dsh-base')
  const targets = new Set(plugins.flatMap((p) => p.after || []))
  const last = Math.max(-1, ...bundles.map((name, i) => (targets.has(name) ? i : -1)))
  return Math.max(base + 1, last + 1, Math.min(preferred < 0 ? bundles.length : preferred, bundles.length))
}
/** Bundles whose rows a component overrides but that come after Workbench, so the override is skipped. */
export function misplacedTargets(bundles, plugins) {
  const self = bundles.indexOf(SELF)
  if (self < 0) return []
  const targets = new Set(plugins.flatMap((p) => p.after || []))
  return bundles.filter((name, i) => i > self && targets.has(name))
}
export function compositionPlan(profile, plugins) {
  const migrated = profile.json.dsh.profile.workbenchComposition === 1
  const own = new Set(plugins.flatMap((p) => [p.name, ...(p.legacyNames || [])]))
  const bundles = profile.bundles.filter((name) => !own.has(name))
  const index = profile.bundles.findIndex((name) => own.has(name))
  bundles.splice(selfIndex(bundles, plugins, index), 0, SELF)
  const before = [], after = []
  for (const p of plugins.filter((p) => !p.self)) {
    const names = [p.name, ...(p.legacyNames || [])]
    const selected = names.some(name => profile.bundles.includes(name))
    if (migrated && !names.slice(1).some(name => profile.bundles.includes(name))) continue
    const disabled = !migrated && names.some(name => Boolean(profile.deps[name])) && !selected
    if (disabled && !componentRows(p).length) throw new ProfileError('覆盖型配置包 ' + p.id + ' 原先未选中；未改动。请先决定是否将该配置纳入 Workbench 聚合。')
    if (disabled || (p.optional && selected)) for (const row of componentRows(p)) (disabled ? after : before).push({ ...row, disabled })
  }
  // A renamed component (package or row id): user overrides of its old row id and old module name follow the current row.
  // Every row of the package is covered, including subpath modules (`<package>/remote`) and Workbench's own row.
  const renames = plugins.filter((p) => p.legacyRowIds?.length || p.legacyNames?.length).flatMap((p) => componentRows(p).map((row, i) => ({
    ids: [row.rowId, ...(i === 0 ? p.legacyRowIds || [] : [])],
    names: (p.legacyNames || []).map((name) => (row.moduleName.startsWith(p.name) ? name + row.moduleName.slice(p.name.length) : name)),
    rowId: row.rowId,
    moduleName: row.moduleName,
  })))
  return { bundles, before, after, renames, changed: !migrated || JSON.stringify(bundles) !== JSON.stringify(profile.bundles) }
}
/**
 * Old package names of renamed components still declared as `link:`/`file:` dependencies whose directory is gone
 * (the component moved to a new directory) or now holds the package under its new name (`@dsh-local/x` → `@ai4a/x`
 * in place). The installer drops them so one directory is not linked under two names.
 */
export function staleLegacyDeps(profileDir, profile, plugins) {
  const stale = []
  for (const p of plugins) for (const name of p.legacyNames || []) {
    const spec = profile.deps[name]
    if (typeof spec !== 'string' || !/^(link|file):/.test(spec)) continue
    const target = resolve(profileDir, spec.replace(/^(link|file):/, '').replace(/^~(?=$|[\\/])/, homedir()))
    let actual
    try { actual = JSON.parse(fs.readFileSync(join(target, 'package.json'), 'utf8')).name } catch { actual = undefined }
    if (actual !== name) stale.push(name)
  }
  return stale
}
export function writeManifest(profileDir, update) {
  const p = readProfile(profileDir)
  update(p.json)
  const indent = (p.text.match(/^\{\r?\n([ \t]+)"/) || [])[1] || 2
  const text = JSON.stringify(p.json, null, indent) + (p.text.endsWith('\n') ? '\n' : '')
  const tmp = p.file + '.tmp-' + process.pid
  fs.writeFileSync(tmp, text, { mode: fs.statSync(p.file).mode & 0o777 })
  fs.renameSync(tmp, p.file)
}
const overrides = (rows) => rows.map((r) => '- id: ' + JSON.stringify(r.rowId) + '\n  name: ' + JSON.stringify(r.moduleName) + '\n  disabled: ' + r.disabled + '\n').join('')
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
/** Rewrite top-level row blocks of renamed rows: the id line, and a `name:` line naming an old module. Quotes and line endings stay. */
function renameRows(text, renames = []) {
  for (const r of renames) for (const id of r.ids) {
    const head = '^- id: ([\'"]?)' + escape(id) + '\\1(\\r?)'
    text = text.replace(new RegExp(head + '\\n[\\s\\S]*?(?=^- |$(?![\\s\\S]))', 'gm'), (block) => {
      let out = block.replace(new RegExp(head + '$', 'm'), (_, q, cr) => '- id: ' + q + r.rowId + q + cr)
      for (const name of r.names) out = out.replace(new RegExp('^(  name: )([\'"]?)' + escape(name) + '\\2(\\r?)$', 'm'), (_, key, q, cr) => key + q + r.moduleName + q + cr)
      return out
    })
  }
  return text
}
export function migratedPatch(original, plan) {
  // Same row identity: old profile name assertions must follow the replacement module.
  // Restrict rewrites to known top-level row blocks, never parse/evaluate user YAML tags.
  let body = original.replace(/(^- id: ['"]?@(?:dsh-local|ai4a)\/hide-contact-feedback:main['"]?\r?\n)([\s\S]*?)(?=^- |$(?![\s\S]))/gm, (block) => block.replace(/^(  name: )(['"]?)@dsh-local\/hide-contact-feedback\2(\r?)$/m, '$1"@ai4a/workbench-patches"$3'))
  body = renameRows(body, plan.renames)
  // An empty flow list, alone or under the comment header DSH writes into new profiles, is an empty patch.
  if (/^(?:\s*#.*\r?\n|\s*\r?\n)*\s*\[\s*\]\s*$/.test(body)) body = body.replace(/^\s*\[\s*\]\s*$/m, '').replace(/\s+$/, '\n')
  const first = body.split('\n').find((l) => l.trim() && !l.trimStart().startsWith('#'))
  if ((first && !/^-\s/.test(first)) || /^(?:---|\.\.\.|%|[&*]|-\s+[&*])/m.test(body)) throw new ProfileError('profile patch 不是可安全拼接的顶层 YAML 列表；未改动。', '请将 profile patch 转换为单文档 block 列表后重试。')
  // Nothing to add to an empty patch: keep the original `[]` so the file stays a valid list.
  if (!plan.before.length && !plan.after.length) return body.replace(/^\s*#.*$/gm, '').trim() === '' ? original : body
  return overrides(plan.before) + body + (body && !body.endsWith('\n') ? '\n' : '') + overrides(plan.after)
}
export function readPatch(profileDir) {
  const file = join(profileDir, 'cordis.patch.yml')
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
}
export function savePatch(profileDir, text) {
  const file = join(profileDir, 'cordis.patch.yml')
  const tmp = file + '.tmp-' + process.pid
  fs.writeFileSync(tmp, text, { mode: 0o600 })
  fs.renameSync(tmp, file)
}
