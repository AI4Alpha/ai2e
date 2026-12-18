import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TokenManager } from '../lib/auth.js'
import { Coordinator } from '../lib/coordinator.js'
import { MemoryStateStore } from '../lib/store.js'
import { createMemoryVault } from '../lib/vault.js'
import { OwnerIdentity } from '../lib/owner.js'
import { createModelStore } from '../lib/models.js'
import { HUMAN, MockHost, MockLinear } from './mock-linear.mjs'

export const quiet = { warn() {}, info() {} }

export const ISSUE_ROUTE = Object.freeze({ provider: 'p1', model: 'm-think', reasoningEffort: 'high' })

/** 内存里的模型设置（不碰真实的 ~/.dsh）；默认只选了 issue。 */
export function memoryModels(memory = { issue: ISSUE_ROUTE }) {
  return createModelStore({ memory })
}

export async function tempDir() {
  return mkdtemp(join(tmpdir(), 'linear-agent-test-'))
}

/** 一台「机器」：自己的凭据、状态存储与会话；可共享同一个 mock Linear。 */
/** 已确认本机负责人的凭据记录（默认是 HUMAN，key 为 mock 里的 lin_api_human）。 */
export function ownerRecord(user = HUMAN, key = 'lin_api_human', checkedAt = Date.now()) {
  return { apiKey: key, user: { id: user.id, name: user.name, displayName: user.displayName, email: null }, checkedAt, invalid: null }
}

/** 一台「机器」：自己的凭据、状态存储与会话；可共享同一个 mock Linear。owner: null 表示没填个人 key。 */
export async function machine({ linear = new MockLinear(), store = new MemoryStateStore(), host = new MockHost(), models = memoryModels(), vault, ownerVault, owner = HUMAN, config = {}, clock } = {}) {
  const v = vault ?? createMemoryVault()
  const ov = ownerVault ?? createMemoryVault(owner ? ownerRecord(owner, owner.id === HUMAN.id ? 'lin_api_human' : 'lin_api_colleague') : undefined)
  const auth = new TokenManager({ vault: v, api: linear, clock })
  const ownerIdentity = new OwnerIdentity({ vault: ov, api: linear, clock })
  const coordinator = new Coordinator({ api: linear, auth, owner: ownerIdentity, store, host, models, logger: quiet, clock, config: { projects: { workbench: '/tmp/workbench' }, ...config } })
  return { linear, store, host, models, vault: v, ownerVault: ov, owner: ownerIdentity, auth, coordinator }
}

export async function authorized(options = {}) {
  const m = await machine(options)
  const result = await m.auth.configure({ clientId: m.linear.app.clientId, clientSecret: m.linear.app.clientSecret })
  if (!result.ok) throw new Error(JSON.stringify(result))
  return m
}
