// DSH 版本兼容：Workbench 组件必须在所有受支持的 DSH 版本上能加载，不能只按开发时用的那一版声明范围。
// 受支持范围：下限为 desktop 的 0.2.1-rc.4，上限为 0.4.0 之前（含 0.2.2-rc.x、0.2.3-alpha.x 与 0.3.0-rc.x）。
// 组件的 engines.dsh 与 @deepseek-ai/* peerDependencies 的下限不得高于 SUPPORTED_FLOOR，上限必须是 <0.4.0-0；
// 某个组件确实需要更高版本的宿主能力时，要在组件里按版本降级，而不是抬高下限（再在 Linear 记录原因）。
export const SUPPORTED_FLOOR = '0.2.1-rc.4'
export const SUPPORTED_CEILING = '<0.4.0-0'

/** 比较 semver（含预发布段，数字段按数值比较；有预发布的版本小于同号正式版）。 */
export function compareVersions(a, b) {
  const parse = (v) => {
    const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(v).trim())
    if (!m) throw new Error('不是有效版本：' + v)
    return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] }
  }
  const x = parse(a)
  const y = parse(b)
  for (let i = 0; i < 3; i += 1) if (x.core[i] !== y.core[i]) return x.core[i] < y.core[i] ? -1 : 1
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i += 1) {
    const p = x.pre[i]
    const q = y.pre[i]
    if (p === undefined) return -1
    if (q === undefined) return 1
    if (p === q) continue
    const pn = /^\d+$/.test(p)
    const qn = /^\d+$/.test(q)
    if (pn && qn) return Number(p) < Number(q) ? -1 : 1
    if (pn !== qn) return pn ? -1 : 1
    return p < q ? -1 : 1
  }
  return 0
}

/** 解析形如 ">=0.2.1-rc.4 <0.4.0-0" 的范围；返回 { floor, ceiling }，没有对应部分为 null。 */
export function parseRange(range) {
  const parts = String(range || '').trim().split(/\s+/).filter(Boolean)
  let floor = null
  let ceiling = null
  for (const part of parts) {
    const f = /^>=(.+)$/.exec(part)
    const c = /^<(?!=)(.+)$/.exec(part)
    if (f) floor = f[1]
    else if (c) ceiling = '<' + c[1]
  }
  return { floor, ceiling }
}

/**
 * 检查一个组件包清单的 DSH 版本声明。返回问题列表（空表示兼容）。
 * 检查 engines.dsh 与所有 @deepseek-ai/dsh-* 的 peerDependencies。
 */
export function compatProblems(pkg, { floor = SUPPORTED_FLOOR, ceiling = SUPPORTED_CEILING } = {}) {
  const problems = []
  const entries = []
  if (pkg?.engines?.dsh) entries.push(['engines.dsh', pkg.engines.dsh])
  for (const [name, range] of Object.entries(pkg?.peerDependencies || {})) {
    if (name.startsWith('@deepseek-ai/dsh-')) entries.push(['peerDependencies.' + name, range])
  }
  for (const [where, range] of entries) {
    let parsed
    try {
      parsed = parseRange(range)
      if (parsed.floor && compareVersions(parsed.floor, floor) > 0) problems.push(`${where} 下限 ${parsed.floor} 高于受支持的 ${floor}`)
    } catch (error) {
      problems.push(`${where} 无法解析：${range}（${error.message}）`)
      continue
    }
    if (parsed.ceiling !== ceiling) problems.push(`${where} 上限应为 ${ceiling}，现为 ${parsed.ceiling ?? '无'}`)
  }
  return problems
}
