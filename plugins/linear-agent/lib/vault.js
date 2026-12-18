/**
 * 凭据适配：把 Client ID / Secret / 令牌存成 DSH 凭据里的一个 grant 记录（键 linear-agent/app），
 * 存取经 ctx.credentials（与 ai2e-balance 相同的凭据服务；记录接口见 @deepseek-ai/dsh-credentials）。
 * 不访问系统钥匙串，不写本插件自己的文件。
 */
export const CREDENTIAL_KEY = 'linear-agent/app'

export function createCredentialVault(getCredentials, key = CREDENTIAL_KEY) {
  const credentials = () => {
    const service = getCredentials()
    if (!service) throw new Error('宿主未提供凭据服务（credentials）')
    return service
  }
  return {
    async read() {
      const record = await credentials().readRecord(key)
      return record?.kind === 'grant' && record.payload && typeof record.payload === 'object' ? record.payload : undefined
    },
    async modify(fn) {
      const record = await credentials().modifyRecord(key, async (current) => {
        const next = await fn(current?.kind === 'grant' ? current.payload : undefined)
        return next === undefined ? undefined : { kind: 'grant', payload: next }
      })
      return record?.kind === 'grant' ? record.payload : undefined
    },
    async remove() {
      await credentials().deleteRecord(key)
    },
  }
}

/** 测试与本地试运行用的内存实现。 */
export function createMemoryVault(initial) {
  let payload = initial === undefined ? undefined : structuredClone(initial)
  let queue = Promise.resolve()
  return {
    async read() {
      return payload === undefined ? undefined : structuredClone(payload)
    },
    modify(fn) {
      const run = queue.then(async () => {
        const next = await fn(payload === undefined ? undefined : structuredClone(payload))
        if (next !== undefined) payload = structuredClone(next)
        return payload
      })
      queue = run.catch(() => {})
      return run
    },
    async remove() {
      payload = undefined
    },
    peek() {
      return payload
    },
  }
}
