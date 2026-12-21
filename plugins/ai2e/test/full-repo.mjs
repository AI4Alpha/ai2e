// 有些测试拿本仓库的真实插件（部署面板、工作流、实验面板等）当夹具，并核对完整组件数。
// 本项目不含这些面板插件，这些测试跳过。
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const plugins = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const FIXTURE_PLUGINS = ['config-board', 'experiment-board', 'workflow', 'connector', 'monitor-panel', 'ledger']
export const missingFixtures = FIXTURE_PLUGINS.filter((id) => !existsSync(join(plugins, id, 'package.json')))
export const FULL_REPO = { skip: missingFixtures.length > 0 && '缺少作夹具的插件：' + missingFixtures.join('、') }
