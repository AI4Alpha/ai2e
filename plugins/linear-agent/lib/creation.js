/**
 * 周报页「+」：在 Linear 添加 issue、绑定 Linear 项目与本机工作区。只由页面用户点击触发，不作为 agent 工具暴露。
 * - createIssue：assignee 固定为插件授权的本人账号，delegate 固定为应用 dsh；必须选 Linear 项目（没有项目的 issue 不会被处理）。
 * - addWorkspace：Linear 项目不存在时先创建，本机目录不存在时创建（父目录必须已存在），再加入 DSH 工作区列表并保存绑定。
 *   Linear 创建不可逆；之后的本机步骤失败时项目保留，重试按名称复用同一个项目，不会重复创建。
 */
import { mkdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, basename } from 'node:path'
import { errorSummary, isAuthError } from './errors.js'
import { expandPortablePath, toPortablePath } from './home-path.js'

export const MAX_TITLE = 255
export const MAX_DESCRIPTION = 20_000
export const MAX_PROJECT_NAME = 80
export const MAX_LABEL_NAME = 50
export const MAX_NEW_LABELS = 10

const fail = (code, message, extra = {}) => ({ ok: false, error: { code, message, ...extra } })

async function kindOf(path) {
  try {
    return (await stat(path)).isDirectory() ? 'dir' : 'file'
  } catch (error) {
    if (error?.code === 'ENOENT') return 'none'
    throw error
  }
}

/**
 * @param {{api: object, auth: object, owner?: object|null, coordinator: object, registry?: () => object|null, home?: string, kind?: (p: string) => Promise<'dir'|'file'|'none'>, makeDir?: (p: string) => Promise<void>}} deps
 *   registry：DSH 工作区注册表（ctx.get('workspaceRegistry')）；拿不到时只保存绑定，不加入 DSH 工作区列表
 */
export function createCreation({ api, auth, owner = null, coordinator, registry = () => null, home = homedir(), kind = kindOf, makeDir = (p) => mkdir(p, { recursive: true }).then(() => undefined) }) {
  /** 创建用的目录：全部团队（含标签）与项目；force 时刷新缓存。 */
  async function catalog({ force = false } = {}) {
    const data = await coordinator.loadCatalog({ force })
    const state = await coordinator.store.load()
    const bound = new Set(Object.entries(state.projects ?? {}).filter(([, cwd]) => typeof cwd === 'string' && cwd !== '').map(([key]) => key))
    return {
      fetchedAt: data.fetchedAt ? new Date(data.fetchedAt).toISOString() : null,
      error: data.error ?? null,
      teams: [...data.teams.values()].map((t) => ({ id: t.id, key: t.key, name: t.name, labels: t.labels ?? [] })),
      projects: data.projects.map((p) => ({ id: p.id, name: p.name, bound: bound.has(p.id) || bound.has(p.name) })),
    }
  }

  async function createIssue(input) {
    const body = input && typeof input === 'object' ? input : {}
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    const description = typeof body.description === 'string' ? body.description : ''
    if (title === '') return fail('invalid-input', '请填写标题')
    if (title.length > MAX_TITLE) return fail('invalid-input', '标题不能超过 ' + MAX_TITLE + ' 个字符')
    if (description.length > MAX_DESCRIPTION) return fail('invalid-input', '正文不能超过 ' + MAX_DESCRIPTION + ' 个字符')
    const cat = await coordinator.loadCatalog()
    const team = cat.teams.get(String(body.teamId ?? ''))
    if (!team) return fail('invalid-input', '请选择团队')
    const project = cat.projects.find((p) => p.id === body.projectId)
    if (!project) return fail('invalid-input', '请选择 Linear 项目')
    const known = new Set((team.labels ?? []).map((l) => l.id))
    const labelIds = [...new Set(Array.isArray(body.labelIds) ? body.labelIds.map(String) : [])]
    if (labelIds.some((id) => !known.has(id))) return fail('invalid-input', '标签不属于所选团队')
    const names = []
    for (const raw of Array.isArray(body.newLabels) ? body.newLabels : []) {
      const name = typeof raw === 'string' ? raw.trim() : ''
      if (name === '') return fail('invalid-input', '标签名不能为空')
      if (name.length > MAX_LABEL_NAME) return fail('invalid-input', '标签名不能超过 ' + MAX_LABEL_NAME + ' 个字符')
      if (!names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name)
    }
    if (names.length > MAX_NEW_LABELS) return fail('invalid-input', '一次最多新建 ' + MAX_NEW_LABELS + ' 个标签')
    const person = owner ? await owner.current() : null
    if (!person) return fail('owner-unconfigured', '需要先在设置里确认本人账号，才能把 issue 分配给你')
    try {
      let createdLabels = 0
      const issue = await coordinator.call(async (token) => {
        const app = await api.viewer(token)
        // 新标签：团队里已有同名标签（不区分大小写）就复用，没有才创建；创建不可逆，之后失败时标签保留，重试按名称复用
        const ids = [...labelIds]
        for (const name of names) {
          const same = (team.labels ?? []).find((l) => l.name.toLowerCase() === name.toLowerCase())
          if (same) {
            if (!ids.includes(same.id)) ids.push(same.id)
            continue
          }
          const made = await api.createLabel(token, { teamId: team.id, name })
          createdLabels += 1
          team.labels = [...(team.labels ?? []), made]
          ids.push(made.id)
        }
        return api.createIssue(token, { teamId: team.id, projectId: project.id, title, description, labelIds: ids, assigneeId: person.id, delegateId: app.id })
      })
      if (createdLabels > 0) await coordinator.loadCatalog({ force: true })
      return { ok: true, issue, createdLabels }
    } catch (error) {
      if (isAuthError(error)) return fail('unauthorized', '应用授权失效，请先重新授权')
      return fail(error?.code ?? 'error', errorSummary(error).message)
    }
  }

  /** 解析本机目录：返回 {absolute, portable, exists} 或 {error}。 */
  async function resolvePath(raw) {
    const absolute = typeof raw === 'string' ? expandPortablePath(raw, home) : null
    if (absolute === null || !isAbsolute(absolute) || absolute === '/') return { error: fail('invalid-input', '请填写绝对路径，或相对主目录的路径（如 ~/Project/repo）') }
    const found = await kind(absolute)
    if (found === 'file') return { error: fail('invalid-input', '该路径是文件，不是目录') }
    // 主目录之内的路径可以连同缺失的上级一起创建（如 ~/workbench/<项目名>）；主目录之外只创建最后一级，避免路径写错时建出一串目录
    const inHome = absolute.startsWith(home.replace(/\/$/, '') + '/')
    if (found === 'none' && !inHome && (await kind(dirname(absolute))) !== 'dir') return { error: fail('invalid-input', '上级目录不存在，只会创建最后一级目录') }
    return { absolute, portable: toPortablePath(absolute, home) ?? absolute, exists: found === 'dir' }
  }

  async function addWorkspace(input) {
    const body = input && typeof input === 'object' ? input : {}
    const cat = await coordinator.loadCatalog()
    const path = await resolvePath(body.path)
    if (path.error) return path.error

    // 1. 解析或创建 Linear 项目
    let project = null
    let createdProject = false
    if (typeof body.projectId === 'string' && body.projectId !== '') {
      project = cat.projects.find((p) => p.id === body.projectId) ?? null
      if (!project) return fail('invalid-input', '找不到这个 Linear 项目，请刷新后重选')
    } else {
      const name = typeof body.newProject?.name === 'string' ? body.newProject.name.trim() : ''
      if (name === '') return fail('invalid-input', '请选择 Linear 项目，或填写要新建的项目名')
      if (name.length > MAX_PROJECT_NAME) return fail('invalid-input', '项目名不能超过 ' + MAX_PROJECT_NAME + ' 个字符')
      project = cat.projects.find((p) => p.name.toLowerCase() === name.toLowerCase()) ?? null
      if (!project) {
        const team = cat.teams.get(String(body.newProject?.teamId ?? ''))
        if (!team) return fail('invalid-input', '新建 Linear 项目需要选择团队')
        try {
          const created = await coordinator.call((token) => api.createProject(token, { name, teamIds: [team.id] }))
          project = { id: created.id, name: created.name }
          createdProject = true
          await coordinator.loadCatalog({ force: true })
        } catch (error) {
          if (isAuthError(error)) return fail('unauthorized', '应用授权失效，请先重新授权')
          return fail(error?.code ?? 'error', '创建 Linear 项目失败：' + errorSummary(error).message)
        }
      }
    }

    // 2. 已绑定的项目：同一路径视为成功，不同路径拒绝（不静默覆盖）
    const state = await coordinator.store.load()
    const current = state.projects?.[project.id] ?? state.projects?.[project.name] ?? coordinator.config.projects?.[project.id] ?? coordinator.config.projects?.[project.name] ?? null
    if (current) {
      const same = expandPortablePath(current, home) === path.absolute
      if (!same) return fail('already-bound', '这个 Linear 项目已绑定其他工作区，请先在设置里修改或移除')
    }

    // 3. 本机目录与 DSH 工作区
    let createdDirectory = false
    if (!path.exists) {
      try {
        await makeDir(path.absolute)
        createdDirectory = true
      } catch (error) {
        return fail('directory-failed', '创建目录失败：' + (error?.message ?? String(error)), { project: { id: project.id, name: project.name, created: createdProject } })
      }
    }
    let registered = false
    const workspaceRegistry = registry()
    if (workspaceRegistry && typeof workspaceRegistry.create === 'function') {
      try {
        const existing = typeof workspaceRegistry.resolveByPath === 'function' ? await workspaceRegistry.resolveByPath(path.absolute) : undefined
        if (existing === undefined) {
          await workspaceRegistry.create(path.absolute, basename(path.absolute))
          registered = true
        }
      } catch (error) {
        return fail('workspace-failed', '加入 DSH 工作区失败：' + (error?.message ?? String(error)), { project: { id: project.id, name: project.name, created: createdProject }, directoryCreated: createdDirectory })
      }
    }

    // 4. 保存绑定
    await coordinator.setProject(project.id, path.portable)
    return { ok: true, project: { id: project.id, name: project.name, created: createdProject }, directoryCreated: createdDirectory, workspaceRegistered: registered }
  }

  return { catalog, createIssue, addWorkspace }
}
