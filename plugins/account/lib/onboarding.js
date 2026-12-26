// First-run guide marker: the account menu opens by itself once, for someone who has never signed in here.
// It is a file ($DSH_HOME/ai2e-account/onboarding.json) because the page origin (its port) changes between DSH starts,
// so browser storage would forget it. It holds no account data.
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

export function createOnboarding({ root, env = process.env } = {}) {
  const home = env.DSH_HOME && isAbsolute(env.DSH_HOME) ? env.DSH_HOME : join(homedir(), '.dsh')
  const dir = root ?? join(home, 'ai2e-account')
  return {
    /** Mark the guide as done. True only for the call that created the marker; false when it exists or cannot be saved. */
    async claim() {
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 })
        await writeFile(join(dir, 'onboarding.json'), JSON.stringify({ version: 1, guidedAt: new Date().toISOString() }) + '\n', { flag: 'wx', mode: 0o600 })
        return true
      } catch { return false }
    },
  }
}
