/**
 * 给便宜模型的输入（只读 git，不联网）：改动统计 + 每个文件截断后的 diff，总量约 24 KB。
 * - 被忽略的文件不在 git diff 里；二进制与超大文件只给名字与行数；锁文件只给名字；
 * - 疑似密钥的文件（按文件名，或 diff 内容里出现 AWS key、私钥块、常见令牌前缀）不传内容，只在描述里提醒「含疑似密钥文件：路径」；
 * - 未跟踪文件只给名字，不读内容。输入是不可信数据，由 describer 的提示词声明为数据。
 */
export const INPUT_TOTAL_BYTES = 24 * 1024
export const FILE_BYTES = 3000
export const MAX_FILES = 30
export const MAX_FILE_LINES = 2000
export const MAX_COMMITS = 20

const SENSITIVE_NAMES = [
  /(^|\/)\.env(\..+)?$/i,
  /(^|\/)\.(npmrc|netrc|pypirc|git-credentials|htpasswd)$/i,
  /\.(pem|key|p12|pfx|jks|keystore|kdbx|ovpn)$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /(^|\/)[^/]*(secret|credential|password|passwd|token|apikey|api_key|private[-_]?key)s?[^/]*\.(json|ya?ml|txt|toml|ini|conf|cfg|env|properties)$/i,
]
const SECRET_CONTENT = [
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\blin_(api|oauth)_[A-Za-z0-9]{20,}/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
  /\bAIza[0-9A-Za-z_-]{30,}/,
  /(?:api[_-]?key|secret|passwd|password|token)["']?\s*[:=]\s*["'][A-Za-z0-9_\-/+=]{20,}["']/i,
]
const BINARY = /\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|tgz|bz2|xz|7z|jar|war|woff2?|ttf|otf|eot|mp[34]|mov|avi|mkv|so|dylib|dll|exe|bin|wasm|class|o|a|sqlite3?|db|parquet|pkl|npy|onnx)$/i
const LOCK = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|composer\.lock|poetry\.lock|uv\.lock)$/

export const isSensitiveName = (path) => SENSITIVE_NAMES.some((re) => re.test(path))
export const hasSecret = (text) => SECRET_CONTENT.some((re) => re.test(text))
const safePath = (path) => typeof path === 'string' && path !== '' && !path.startsWith('-') && !path.includes('\0') && !path.includes('\n')

/** git diff --numstat（--no-renames）→ [{ path, added, deleted, binary }]。 */
export function parseNumstat(text) {
  const rows = []
  for (const line of String(text).split('\n')) {
    const match = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line)
    if (!match) continue
    rows.push({ path: match[3], added: match[1] === '-' ? 0 : Number(match[1]), deleted: match[2] === '-' ? 0 : Number(match[2]), binary: match[1] === '-' })
  }
  return rows
}

/**
 * @param {Function} git 只读 git 端口 (args, {cwd}) → {ok, stdout}
 * @param {{path: string}} workspace
 * @param {'commit'|'push'} type commit = 未提交改动（对 HEAD 的差异 + 未跟踪文件名）；push = @{u}..HEAD 的未推送提交
 * @returns {Promise<{ok: boolean, reason?: string, text: string, bytes: number, files: number, sensitive: string[], binary: number, dropped: number, truncated: boolean}>}
 */
export async function collectInput(git, workspace, type, { totalBytes = INPUT_TOTAL_BYTES, fileBytes = FILE_BYTES } = {}) {
  const cwd = workspace.path
  const run = (args) => git(args, { cwd })
  const out = { ok: true, text: '', bytes: 0, files: 0, sensitive: [], binary: 0, dropped: 0, truncated: false }
  const parts = []
  let range = null
  if (type === 'push') {
    range = '@{u}..HEAD'
    const log = await run(['log', '--format=%h %s', '--max-count=' + MAX_COMMITS, range])
    if (!log.ok) return { ...out, ok: false, reason: 'git-failed' }
    parts.push('未推送提交：\n' + log.stdout.trim())
  }
  const base = range ? ['diff', '--no-renames', range] : ['diff', '--no-renames', 'HEAD']
  let stat = await run([...base.slice(0, 2), '--numstat', ...base.slice(2)])
  if (!stat.ok && !range) stat = await run(['diff', '--no-renames', '--numstat'])
  if (!stat.ok) return { ...out, ok: false, reason: 'git-failed' }
  const rows = parseNumstat(stat.stdout)
  parts.push('改动统计（新增/删除/文件）：\n' + rows.slice(0, 80).map((row) => (row.binary ? '二进制' : row.added + '/' + row.deleted) + '\t' + (isSensitiveName(row.path) ? row.path + '（疑似密钥文件，内容未传）' : row.path)).join('\n'))
  let used = parts.join('\n\n').length
  const bodies = []
  for (const row of rows.slice().sort((x, y) => x.added + x.deleted - (y.added + y.deleted))) {
    if (bodies.length >= MAX_FILES || used >= totalBytes) { out.dropped += 1; continue }
    if (isSensitiveName(row.path)) { out.sensitive.push(row.path); continue }
    if (row.binary || BINARY.test(row.path) || LOCK.test(row.path) || row.added + row.deleted > MAX_FILE_LINES || !safePath(row.path)) { out.binary += 1; continue }
    const diff = await run([...base.slice(0, 2), ...base.slice(2), '--', row.path])
    if (!diff.ok) { out.dropped += 1; continue }
    if (hasSecret(diff.stdout)) { out.sensitive.push(row.path); continue }
    let body = diff.stdout
    if (body.length > fileBytes) { body = body.slice(0, fileBytes) + '\n…（该文件 diff 已截断）'; out.truncated = true }
    if (used + body.length > totalBytes) { out.dropped += 1; out.truncated = true; continue }
    used += body.length
    bodies.push({ path: row.path, body })
  }
  out.files = bodies.length
  if (bodies.length > 0) parts.push('文件 diff（截断后）：\n' + bodies.map((item) => '=== ' + item.path + ' ===\n' + item.body).join('\n'))
  if (type === 'commit') {
    const status = await run(['status', '--short', '--untracked-files=normal'])
    const untracked = status.ok ? status.stdout.split('\n').filter((line) => line.startsWith('?? ')).map((line) => line.slice(3).trim()).filter(Boolean) : []
    const names = []
    for (const path of untracked.slice(0, 20)) {
      if (isSensitiveName(path)) out.sensitive.push(path)
      else names.push(path)
    }
    if (names.length > 0) parts.push('未跟踪文件（只给名字）：\n' + names.join('\n') + (untracked.length > 20 ? '\n…另有 ' + (untracked.length - 20) + ' 个' : ''))
  }
  if (out.sensitive.length > 0) parts.push('含疑似密钥文件（内容未传）：\n' + [...new Set(out.sensitive)].join('\n'))
  out.sensitive = [...new Set(out.sensitive)]
  out.text = parts.join('\n\n')
  out.bytes = out.text.length
  if (rows.length === 0 && out.text.trim() === '' ) return { ...out, ok: false, reason: 'empty' }
  return out
}
