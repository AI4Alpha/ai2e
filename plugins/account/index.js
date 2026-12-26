import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import Schema from '@deepseek-ai/schemastery'
import { AccountController, publicError } from './lib/account.js'
import { IdentityController } from './lib/identity.js'
import { AccountSession, openExternal } from './lib/session.js'
import { ModelRoutes } from './lib/models.js'
import { AccountError, normalizeBase } from './lib/oauth.js'
import { migrateLegacyRecords } from './lib/migrate.js'
import { createIdentityPort, IDENTITY_PORT } from './lib/identity-port.js'
import { createAi2ePort, AI2E_PORT } from './lib/ai2e-port.js'
import { applyBalance } from './lib/balance.js'
import { createOnboarding } from './lib/onboarding.js'

const initializers = []
const METHODS = ['status', 'login', 'authorizeAi2e', 'cancel', 'logout', 'refresh', 'profile', 'openExternally']
// Remote namespace. `account` belongs to DSH's own DeepSeek account service.
export const NAMESPACE = 'workbenchAccount'
export default class WorkbenchAccount extends TypertRemoteService {
  static inject = ['credentials', 'authorization', 'connection']
  static Config = Schema.object({
    baseUrl: Schema.string().default('https://ai2e.ai4a.dev'),
    identity: Schema.object({
      issuer: Schema.string().default('https://account.ai4a.dev'),
      clientId: Schema.string().default('9add067a62984a0f06c67c9fc438ab46'),
    }).default({}),
    openBrowser: Schema.boolean().default(true),
    timeoutMs: Schema.number().min(1000).max(600000).default(300000),
    // Balance under the composer and the AI2E account page (routes /api/ai2e.balance and /api/ai2e.account).
    cacheSeconds: Schema.number().min(0).default(20),
    refreshSeconds: Schema.number().min(10).default(60),
    rechargeUrl: Schema.string(),
    renewUrl: Schema.string(),
    providers: Schema.dict(Schema.any()).default({}),
    plans: Schema.array(Schema.any()),
  })
  constructor(ctx, config) {
    super(ctx, NAMESPACE)
    for (const initialize of initializers) initialize.call(this)
    this.pluginCtx = ctx
    this.pluginConfig = config
    // Records stored under the standalone package's key names move to this component's names once.
    this.migrating = migrateLegacyRecords(ctx.credentials).catch(() => {})
    const openUrl = config.openBrowser === false ? undefined : openExternal
    const shared = { credentials: ctx.credentials, authorization: ctx.authorization, timeoutMs: config.timeoutMs, openUrl }
    // The ai2e step reuses the identity sign-in tab when it is still open.
    this.controller = new AccountController({ ...shared, baseUrl: config.baseUrl, openUrl: url => this.session.openBrowser(url) })
    this.identity = new IdentityController({ ...shared, openUrl: url => this.session.present(this.identity, url), issuer: config.identity?.issuer, clientId: config.identity?.clientId })
    // Settings is optional: without it the menu reports that routes cannot be added.
    this.routes = new ModelRoutes({ ai2e: this.controller, credentials: ctx.credentials, settings: () => ctx.get('settings') })
    this.session = new AccountSession({ identity: this.identity, ai2e: this.controller, routes: this.routes, openUrl })
    this.onboarding = createOnboarding()
    // Someone already signed in needs no first-run guide, also not after signing out later.
    void this.ready().then(async () => { if ((await this.identity.status()).connected) await this.onboarding.claim() }).catch(() => {})
    ctx.effect(() => () => this.routes.dispose(), 'account: model routes')
    // Settings emits positional (namespace, revision) after persistence. Re-read only; never infer remote writes.
    ctx.effect(() => {
      if (typeof ctx.on !== 'function') return
      return ctx.on('settings/document-updated', (namespace) => {
        if (namespace !== 'llm-pi-ai' || this.routes.syncing || this.routes.adding) return
        this.session.settingsUpdated()
      })
    }, 'account: model settings reconciliation')
    ctx.effect(() => ctx.authorization.registerFlow(this.identity.flow()), 'account: identity flow')
    ctx.effect(() => ctx.authorization.registerFlow(this.controller.flow()), 'account: ai2e flow')
    ctx.effect(() => () => this.session.dispose(), 'account: controller lifecycle')
    // Host-only token port for other components (no @Remote, so it never reaches the Client).
    ctx.provide(IDENTITY_PORT, createIdentityPort({ ready: () => this.ready(), identity: this.identity }))
    // Host-only ai2e port: the user's own subscriptions, usage and keys through this grant (A4A-2137).
    this.ai2ePort = createAi2ePort({ ready: () => this.ready(), requireAi2e: () => this.requireAi2e(), ai2e: this.controller, routes: this.routes })
    ctx.provide(AI2E_PORT, this.ai2ePort)
    // The balance under the composer and the AI2E account page read through that same port.
    applyBalance(ctx, config, { port: () => this.ai2ePort })
  }
  async ready() { await this.migrating }
  status() { return this.session.status() }
  login() { return this.session.login() }
  authorizeAi2e() { return this.session.authorizeAi2e() }
  cancel() { return this.session.cancel() }
  logout() { return this.session.logout() }
  refresh() { return this.session.refresh() }
  profile() { return this.session.refresh() }
  openExternally() { return this.session.openExternally() }
  /** Connection settings shown on the ai2e component page. */
  settingsView() {
    const editable = Boolean(this.pluginCtx.fiber?.entry && this.pluginCtx.get('configEditor'))
    return { baseUrl: this.controller.base, issuer: this.identity.issuer ?? '', clientId: this.identity.clientId ?? '', openBrowser: this.pluginConfig.openBrowser !== false, editable }
  }
  /**
   * Persist new connection settings through DSH's config editor (never by
   * rewriting the profile patch). Saving ordinary fields restarts this
   * component, so the reply may not arrive; the page re-reads afterwards.
   */
  async saveSettings(baseUrl, issuer, clientId, openBrowser) {
    const next = { baseUrl: normalizeBase(String(baseUrl ?? '').trim()), issuer: normalizeBase(String(issuer ?? '').trim()), clientId: String(clientId ?? '').trim(), openBrowser: openBrowser !== false }
    if (!/^[A-Za-z0-9._~-]{4,200}$/.test(next.clientId)) throw new AccountError('INVALID_CLIENT_ID', 'Client ID must be 4–200 letters, digits or . _ ~ -')
    const entry = this.pluginCtx.fiber?.entry, editor = this.pluginCtx.get('configEditor')
    if (!entry || !editor) throw new AccountError('SETTINGS_UNAVAILABLE', 'Settings cannot be saved in this profile')
    const current = this.settingsView()
    if (current.baseUrl === next.baseUrl && current.issuer === next.issuer && current.clientId === next.clientId && current.openBrowser === next.openBrowser) return { saved: false, ...current }
    await editor.edit(entry, config => ({ ...config, baseUrl: next.baseUrl, openBrowser: next.openBrowser, identity: { ...(config.identity ?? {}), issuer: next.issuer, clientId: next.clientId } }))
    return { saved: true, ...next, editable: true }
  }
  async requireAi2e() {
    await this.ready()
    const status = await this.session.status()
    if (!status.connected || !status.ai2e?.connected) throw new AccountError('LOGIN_REQUIRED', 'Authorize ai2e first')
  }
}
// Model-route Remote methods. The gateway reads parameter names from the
// function source, so each wrapper declares exactly the wire fields it takes.
const routeError = error => ({ error: publicError(error) })
WorkbenchAccount.prototype.modelGroups = async function modelGroups() {
  try { await this.requireAi2e(); return await this.routes.groups() }
  catch (error) { return routeError(error) }
}
WorkbenchAccount.prototype.addModelRoutes = async function addModelRoutes(groupIds) {
  try { await this.requireAi2e(); return await this.routes.add(groupIds) }
  catch (error) { return routeError(error) }
}
/** First-run guide: `show` is true once, for someone who is not signed in and has not been guided on this machine. */
WorkbenchAccount.prototype.claimOnboarding = async function claimOnboarding() {
  try { await this.ready(); const claimed = await this.onboarding.claim(); return { show: claimed && !(await this.identity.status()).connected } }
  catch { return { show: false } }
}
WorkbenchAccount.prototype.connectionSettings = async function connectionSettings() {
  try { return this.settingsView() }
  catch (error) { return routeError(error) }
}
WorkbenchAccount.prototype.updateConnectionSettings = async function updateConnectionSettings(baseUrl, issuer, clientId, openBrowser) {
  try { return await this.saveSettings(baseUrl, issuer, clientId, openBrowser) }
  catch (error) { return routeError(error) }
}
for (const name of ['claimOnboarding', 'modelGroups', 'addModelRoutes', 'connectionSettings', 'updateConnectionSettings']) {
  Remote(WorkbenchAccount.prototype[name], { kind: 'method', name, static: false, private: false, addInitializer(fn) { initializers.push(fn) } })
}
// Use the public standard decorator API without requiring a TypeScript build.
for (const name of METHODS) {
  const implementation = WorkbenchAccount.prototype[name]
  WorkbenchAccount.prototype[name] = async function () {
    try { await this.ready(); return await implementation.call(this) }
    catch (error) { return { connected: false, inFlight: false, error: publicError(error) } }
  }
  Remote(WorkbenchAccount.prototype[name], { kind: 'method', name, static: false, private: false, addInitializer(fn) { initializers.push(fn) } })
}
