// Account: sign in with the identity provider (Casdoor), then authorize ai2e
// MCP. When ai2e trusts this sign-in client, the fresh ID token is exchanged for
// a read-write ai2e grant (RFC 8693) and no ai2e page opens; otherwise the ai2e
// consent page follows. The two grants are stored under separate credential
// keys and revoked separately.
import { spawn } from 'node:child_process'

/** Open an http(s) URL in the user's default browser on this machine. */
export function openExternal(value) {
  let url
  try { url = new URL(value) } catch { return }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return
  const [command, args] = process.platform === 'darwin' ? ['open', [url.href]]
    : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url.href]]
      : ['xdg-open', [url.href]]
  try {
    // No shell: the URL is passed as a single argument.
    const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true })
    child.on('error', () => {})
    child.unref()
  } catch {}
}

// How long the sign-in tab waits for the ai2e authorization link before
// falling back to the plain "code received" page.
export const HANDOFF_MS = 20000

export class AccountSession {
  constructor({ identity, ai2e, routes, openUrl, handoffMs = HANDOFF_MS }) {
    this.identity = identity
    this.ai2e = ai2e
    this.routes = routes
    this.openUrl = openUrl
    this.handoffMs = handoffMs
    // Continue straight to ai2e authorization once the user has signed in.
    identity.onAuthorized = () => { void this.connectAi2e().catch(() => { void this.releaseBrowser() }) }
    // Once ai2e is authorized, bring the model routes in line with the keys on the ai2e site.
    ai2e.onAuthorized = () => { this.syncRoutes() }
    // Keep the identity callback tab and reuse it for the ai2e step, so
    // only one authorization page is left open at the end.
    identity.onHandoff = callback => this.holdBrowser(callback)
  }
  holdBrowser(callback) {
    this.releaseBrowser()
    this.held = callback
    this.heldTimer = setTimeout(() => this.releaseBrowser(), this.handoffMs)
    this.heldTimer.unref?.()
  }
  /** Answer the held tab with the received page, if one is still waiting. */
  releaseBrowser() {
    clearTimeout(this.heldTimer)
    const callback = this.held
    this.held = undefined
    return callback ? callback.close().catch(() => {}) : Promise.resolve()
  }
  /** Open an authorization page: redirect the held sign-in tab when possible, else open a new one. */
  openBrowser(url) {
    const callback = this.held
    if (callback?.holding) {
      clearTimeout(this.heldTimer)
      this.held = undefined
      void callback.handoff(url).finally(() => callback.close()).catch(() => {})
      return
    }
    void this.releaseBrowser()
    this.present(this.ai2e, url)
  }
  /**
   * Show an authorization page that has no tab yet. A sign-in started from the account menu (the controller's own
   * pending login) is opened by the Client in DSH's in-app browser; any other flow opens the system browser.
   */
  present(controller, url) {
    if (!this.openUrl) return
    if (controller.pending) this.presentUrl = url
    else this.openUrl(url)
  }
  /** The Client has no in-app browser to show the page in: open the current one in the system browser. */
  async openExternally() {
    const status = await this.status()
    if (status.authorizationUrl) this.openUrl?.(status.authorizationUrl)
    return status
  }
  async status() {
    const [id, sub] = await Promise.all([this.identity.status(), this.ai2e.status()])
    const active = id.inFlight ? id : sub.inFlight ? sub : undefined
    const error = id.error ? { ...id.error, phase: 'identity' } : sub.error ? { ...sub.error, phase: 'ai2e' } : undefined
    const profile = { ...(id.profile?.nickname ? { nickname: id.profile.nickname } : {}), ...(id.profile?.email ? { email: id.profile.email } : {}) }
    if (id.connected && sub.connected && sub.profile?.balance !== undefined) profile.balance = sub.profile.balance
    return {
      connected: id.connected,
      inFlight: Boolean(active),
      ...(active ? { phase: active === id ? 'identity' : 'ai2e' } : {}),
      ...(active?.authorizationUrl ? { authorizationUrl: active.authorizationUrl } : {}),
      // The Client should open the page itself (it was neither redirected to nor opened here).
      ...(active?.authorizationUrl && active.authorizationUrl === this.presentUrl ? { openInApp: true } : {}),
      ...(error ? { error } : {}),
      ...(id.connected && Object.keys(profile).length ? { profile } : {}),
      ai2e: {
        connected: id.connected && sub.connected,
        ...(id.connected && sub.connected && Number.isFinite(sub.profileUpdatedAt) ? { profileUpdatedAt: sub.profileUpdatedAt } : {}),
      },
    }
  }
  /**
   * Authorize ai2e: exchange the fresh sign-in for a read-write grant when ai2e offers it, else open the consent page.
   * Resolves once the exchange is settled; the consent flow keeps running in the background.
   */
  async connectAi2e() {
    let token
    try { token = await this.identity.freshIdToken?.() } catch {}
    if (token && typeof this.ai2e.exchange === 'function' && await this.ai2e.exchange(token)) {
      // Nothing more to show in the held sign-in tab.
      void this.releaseBrowser()
      this.syncRoutes()
      void this.ai2e.refresh?.()
      return
    }
    await this.ai2e.login()
  }
  async login() {
    const id = await this.identity.status()
    if (!id.connected) await this.identity.login()
    else if (!(await this.ai2e.status()).connected) await this.connectAi2e()
    return this.status()
  }
  async authorizeAi2e() {
    if ((await this.identity.status()).connected) await this.connectAi2e()
    return this.status()
  }
  async cancel() {
    await Promise.all([this.identity.cancel(), this.ai2e.cancel()])
    return this.status()
  }
  async refresh() {
    if ((await this.identity.status()).connected && (await this.ai2e.status()).connected) {
      this.syncRoutes()
      await this.ai2e.refresh()
    }
    return this.status()
  }
  /** Background route sync with the ai2e key list; failures leave the routes as they are. */
  syncRoutes() {
    if (typeof this.routes?.syncFromServer !== 'function') return
    void this.routes.syncFromServer().catch(() => {})
  }
  /** Public post-update notification: coalesce bursts, never infer upstream edits.
   * Ignore our own projection writes (sync/add in flight); this is an origin guard,
   * not a pre-save hook. No trailing self-refresh is queued.
   */
  settingsUpdated() {
    if (this.disposed || this.settingsTimer || this.settingsRefreshing || this.routes?.syncing || this.routes?.adding) return
    this.settingsTimer = setTimeout(async () => {
      this.settingsTimer = undefined
      if (this.disposed || this.routes?.syncing || this.routes?.adding) return
      this.settingsRefreshing = true
      try {
        if ((await this.status()).ai2e.connected && !this.disposed) await this.routes.syncFromServer()
      } catch {} finally { this.settingsRefreshing = false }
    }, 150)
    this.settingsTimer.unref?.()
  }
  async logout() {
    // The keys this plugin created stay on ai2e and their model routes stay in DSH: they follow the ai2e site,
    // not the session (a key deleted there removes its route at the next sync).
    await this.ai2e.logout()
    const subError = this.ai2e.error
    await this.identity.logout()
    // Keep a revocation warning from either step; tokens are gone locally.
    if (!this.identity.error && subError) this.identity.error = subError
    this.ai2e.error = undefined
    return this.status()
  }
  async dispose() {
    this.disposed = true
    clearTimeout(this.settingsTimer)
    await Promise.allSettled([this.releaseBrowser(), this.identity.dispose(), this.ai2e.dispose()])
  }
}
