/** 扫描里共用的小文本工具：清洗（git 输出是不可信数据）、截断、短哈希。 */
import { createHash } from 'node:crypto'

const CONTROL = /[\u0000-\u001f\u007f]/g

/** 审核内容上限 1000 字：超出时截断（提交标题、文件名来自 git，长度不可控）。 */
export const cap = (value, max = 900) => (String(value).length > max ? String(value).slice(0, max - 1) + '…' : String(value))
export const clean = (value, max = 200) => String(value ?? '').replace(CONTROL, ' ').trim().slice(0, max)
export const sha = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16)
