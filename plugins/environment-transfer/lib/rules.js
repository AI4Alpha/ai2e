// 导出排除规则：秘密、机器身份、运行时与可再生内容、日志与锁文件。
// 返回排除原因（字符串）或 null。规则只看路径，不读取文件内容。

/** ~/.dsh 顶层：由其他类别负责或整体不迁移的目录/文件。 */
export const DSH_TOP_LEVEL = {
  '.credentials.yaml': 'secret',
  '.anonymous-user-id': 'identity',
  cache: 'cache',
  electron: 'runtime',
  'dsh-runtimes': 'runtime',
  'speech-to-text': 'runtime',
  telemetry: 'telemetry',
  'ssh-ops-logs': 'log',
  profiles: 'category:profile',
  sessions: 'category:sessions',
  attachments: 'category:sessions',
  'environment-transfer': 'self',
  'local-plugins': 'category:local-plugins',
}

/** ~/.dsh 下更深的固定排除。 */
export const DSH_NESTED = {
  'office/runtime': 'runtime',
  'storages/session_projcache': 'cache',
  'storages/dsh-context': 'cache',
  'storages/workspace.json': 'category:workspaces',
}

/** 主目录下额外作为插件数据导出的目录（存在才列出）。 */
export const HOME_DATA_ROOTS = ['.workbench', '.mnemon']

const SECRET_NAME = /^(\.env(\..*)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|.*\.(pem|key|p12|pfx|jks|keystore|kdbx|gpg|asc|ppk))$/i
const SECRET_WORD = /(^|[._-])(secret|secrets|credential|credentials|password|passwd|token|tokens|apikey|api-key|private-key)([._-]|$)/i
// 名称含 secret/token 等词时，只有无扩展名或配置/数据类扩展名才按秘密排除（文档、源码不按名称排除）。
const SECRET_WORD_EXT = /(^[^.]+$|\.(json|jsonc|ya?ml|txt|ini|conf|cfg|toml|secret|dat|bin|db|sqlite|properties|xml|plist)$)/i
const DEPENDENCY_DIR = /^(node_modules|\.venv|venv|site-packages|\.pnpm-store|bower_components)$/
const CACHE_DIR = /^(__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.cache|\.turbo|\.next|\.parcel-cache)$/
const NOISE_NAME = /^(\.DS_Store|Thumbs\.db|desktop\.ini)$/i
const LOCK_NAME = /\.(lock|pid|sock|socket)$/i
const LOG_NAME = /\.log$|^logs?$|\.log\.\d+$/i
const TMP_NAME = /^(tmp|temp)$|\.(tmp|partial|swp)$|~$/i
const BAK_NAME = /\.bak($|[-.])|\.orig$/i

/** 单个文件超过此大小时排除。 */
export const MAX_FILE_BYTES = 2 * 2 ** 30

/**
 * 判断一个路径段序列（相对类别根目录）是否排除。dir 表示该段是目录。
 * 适用于插件数据、profile 附加文件和工作区文件。
 */
export function excludeReason(segments, { dir = false } = {}) {
  for (let i = 0; i < segments.length; i++) {
    const name = segments[i]
    const isLast = i === segments.length - 1
    const isDir = !isLast || dir
    if (SECRET_NAME.test(name) || (SECRET_WORD.test(name) && (isDir || SECRET_WORD_EXT.test(name)))) return 'secret'
    if (isDir && DEPENDENCY_DIR.test(name)) return 'dependencies'
    if (isDir && CACHE_DIR.test(name)) return 'cache'
    if (name === '.git' && isDir) return 'git'
    if (NOISE_NAME.test(name)) return 'noise'
    if (LOG_NAME.test(name)) return 'log'
    if (TMP_NAME.test(name)) return 'temporary'
    if (!isDir && LOCK_NAME.test(name)) return 'lock'
    if (BAK_NAME.test(name)) return 'backup'
  }
  return null
}

/** 工作区文件：Git 已决定纳入的文件只再过滤秘密，其余规则（日志、临时文件）尊重项目自己的忽略设置。 */
export function workspaceExcludeReason(segments, { fromGit = false } = {}) {
  if (!fromGit) return excludeReason(segments)
  for (const name of segments) {
    if (SECRET_NAME.test(name)) return 'secret'
    if (name === '.git') return 'git'
  }
  return null
}

export const REASON_LABEL = {
  secret: '秘密或凭据',
  identity: '本机身份',
  cache: '缓存',
  runtime: '运行时',
  telemetry: '遥测',
  log: '日志',
  lock: '锁文件',
  temporary: '临时文件',
  backup: '备份文件',
  noise: '系统文件',
  dependencies: '依赖目录',
  git: 'Git 仓库数据',
  symlink: '符号链接',
  special: '非普通文件',
  'too-large': '超过单文件上限',
  unreadable: '无法读取',
  self: '迁移工具自身数据',
}
