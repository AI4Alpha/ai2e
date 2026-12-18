// Host-only identity port for other Workbench components (Cordis service `workbenchIdentity`).
// It hands out the AI4A (Casdoor) access token of the signed-in user so a component can call a
// service that accepts that token (for example the PolyBot coordinator). The port is registered
// with `ctx.provide` and has no @Remote methods, so it never reaches the Client; callers must keep
// the token on the Host and out of configuration, logs and browser payloads.
import { AccountError } from './oauth.js'

export const IDENTITY_PORT = 'workbenchIdentity'

/**
 * @param {{ ready?: () => Promise<unknown>, identity: { validGrant(force?: boolean): Promise<any> } }} options
 * @returns {Readonly<{ accessToken(options?: { force?: boolean }): Promise<string> }>}
 */
export function createIdentityPort({ ready = async () => {}, identity }) {
  return Object.freeze({
    /**
     * A currently valid access token. Refreshed under the credential lock when close to expiry;
     * `force: true` refreshes even if it looks valid (use once after an HTTP 401).
     * Rejects with AccountError `LOGIN_REQUIRED` when nobody is signed in or the sign-in was revoked.
     */
    async accessToken(options = {}) {
      await ready()
      const grant = await identity.validGrant(options?.force === true)
      const token = grant?.accessToken
      if (typeof token !== 'string' || !token) throw new AccountError('LOGIN_REQUIRED', 'Please sign in')
      return token
    },
  })
}
