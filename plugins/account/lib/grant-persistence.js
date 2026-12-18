import { AccountError } from './oauth.js'

// A rejected write has no durable-absence receipt. In particular, Host readRecord
// can be a cached read: neither absence nor an older value licenses revocation.
// Keep the new grant private and leave existing/potentially committed grants alone.
export async function persistGrant(write) {
  try { return await write() }
  catch {
    const error = new AccountError('STORAGE', 'Account credentials could not be saved; persistence is unknown', { stage: 'commit' })
    error.persistence = 'unknown'
    throw error
  }
}
