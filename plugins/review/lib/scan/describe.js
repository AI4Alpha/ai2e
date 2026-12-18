/**
 * 扫描来源的审核单文字：「审核内容」与「为什么需要审核」按模板生成，要具体（提交 sha 与标题、文件数与分类、PR 编号与分支、issue 编号与项目），
 * 并写明扫描的工作区与扫描时间。对象里的标题、文件名都是不可信数据，调用方先清洗再传入。
 */
const pad = (n) => String(n).padStart(2, '0')

/** 本地时间 YYYY-MM-DD HH:mm。 */
export function formatScanTime(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
}

/** 「定时扫描于 2026-11-20 15:30 在工作区「alpha」」；工作树里的对象再写「的工作树「目录名」」（只写目录名，不写路径）。 */
export function scanLead(workspace, scannedAt, worktree = null) {
  return '定时扫描于 ' + formatScanTime(scannedAt) + ' 在工作区「' + (workspace.title || workspace.id) + '」' + (worktree ? '的工作树「' + worktree + '」' : '')
}
