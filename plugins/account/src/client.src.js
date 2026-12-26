/* Standalone lazy Client entry. Locale JSON files mirror these dictionaries. */
window.__ModuleLoader__.load({
  id: '@ai4a/account',
  factory(require) {
    /*@@SETTINGS_ICONS@@*/
    const React = require('react');
    const h = React.createElement;
    /*@@WB_CSS@@*/
    /*@@MODULE ../ui-kit/src/wb-settings.js as WbSettings@@*/
    /*@@MODULE ../ui-kit/src/wb-tip.js as WbTipKit@@*/
    const { WbTip } = WbTipKit.createWbTip(React);
    /*@@MODULE ../ui-kit/src/wb-validate.js as WbValidate@@*/
    const NS = 'dshLocal.account';
    // Remote namespace of the Host service (index.js NAMESPACE).
    const REMOTE = 'workbenchAccount/';
    // Component row id in cordis.patch.yml, and the bundles that may show its config page.
    const ROW_ID = 'account';
    const BUNDLES = ['@ai4a/ai2e', '@ai4a/account'];
    // The AI2E account page: a main page (no sidebar entry) opened from this menu's "API management".
    const AI2E_PANEL = '@ai4a/account:ai2e';
    const en = {"account":"Account","signedOut":"Not signed in","signIn":"Sign in","signOut":"Sign out","settings":"Settings","more":"More","close":"Close account menu","menu":"Account and settings","email":"Email","balance":"Balance","unknown":"Not available","loading":"Loading account…","waiting":"Complete sign-in on the opened page","authorize":"Open the sign-in page","cancel":"Cancel sign-in","refresh":"Refresh account","error":"Unable to update your account. Please try again.","retry":"Retry","loginHint":"The sign-in page is open. Sign in with your AI4A account within 5 minutes; if you do not see it, use the link below.","secureHint":"Sign in or register on the page that opens. No password is entered here.","meta.title":"ai2e-auth","meta.description":"Open the sidebar account menu to sign in with your AI4A account (Casdoor) in DSH's in-app browser; ai2e is then authorized read-write automatically and the menu shows your nickname, email and balance (when ai2e has not enabled token exchange, the ai2e MCP authorization page opens instead; choose read-write permission). The AI2E balance shows under the composer; open it for the daily, weekly and monthly subscription limits and the wallet balance. \"API management\" in the account menu opens the \"AI2E account\" page: on its Keys tab choose an Agent protocol and the plugin creates an API key and adds it as a model route (the key is stored only in the credential store); these keys follow API Keys on the ai2e website: deleting a key on the ai2e account page deletes it on the website together with its route, a key deleted on the website takes its route with it, and a key created on the website gets a route for a group that has none; signing out keeps them. Defaults point to account.ai4a.dev and ai2e.ai4a.dev; ai2e must enable MCP_PUBLIC_URL. This bundle replaces the account menu and disables official account model routing, while retaining the official account Host required for Desktop startup. Removing it restores the prior profile configuration.","error.MCP_DISABLED":"The account server has not enabled MCP. Ask its administrator to configure MCP_PUBLIC_URL, then try again.","error.TIMEOUT":"Sign-in timed out. Start sign-in again and approve access in your browser.","error.REVOCATION_FAILED":"Signed out on this device. Server revocation could not be confirmed; revoke access on the account website if needed.","error.LOGIN_REQUIRED":"Your session has expired. Please sign in again.","error.UNAUTHORIZED":"Your session has expired. Please sign in again.","error.NETWORK":"The account server could not be reached. Check your connection and try again.","error.DENIED":"Authorization was declined. Start sign-in again if you want to connect.","error.CANCELLED":"Sign-in was cancelled.","error.INVALID_METADATA":"The account server does not provide compatible OAuth metadata. Ask its administrator to check the configuration.","diagnostic":"Error diagnostic","diagnosticHint":"Select and copy this diagnostic when reporting the problem.","error.SERVER_ERROR":"The account server could not complete the request. Try again; if it continues, share the diagnostic with its administrator.","error.INVALID_RESPONSE":"The account server returned an invalid response. Ask its administrator to check the service, then try again.","error.INVALID_TOKEN":"The account server returned an invalid or expired authorization token. Please sign in again.","error.INVALID_CLIENT":"The account server rejected the OAuth client. Use the diagnostic to distinguish registration from token exchange.","error.STORAGE":"Authorization could not be saved on this device. Check that credential storage is available, then sign in again.","error.ACCOUNT_ERROR":"The account operation could not be completed. Try again, or share the diagnostic when asking for help.","error.MCP_FAILED":"The account profile service could not complete the request. Try again; if it continues, ask its administrator to check MCP.","error.INVALID_REQUEST":"The account server rejected the authorization request. Start sign-in again; if it continues, ask its administrator to check OAuth.","error.INVALID_SCOPE":"The account server does not allow the requested permissions. Ask its administrator to check the OAuth scopes, then sign in again.","error.INVALID_TARGET":"The account server rejected the requested OAuth resource. Ask its administrator to check the resource configuration, then sign in again.","error.UNSUPPORTED_GRANT_TYPE":"The account server does not support the required OAuth grant type. Ask its administrator to check OAuth compatibility.","error.TOKEN_EXCHANGE_FAILED":"The browser callback was received, but authorization could not be exchanged for a session. Please sign in again.","error.NOT_COMMITTED":"Authorization was received, but the session was not saved. You are not signed in yet. Please sign in again.","error.INVALID_GRANT":"The authorization code or session has expired or was rejected. Please sign in again.","error.UNAUTHORIZED_CLIENT":"The account server does not allow this client to use the requested authorization flow. Ask its administrator to check OAuth.","error.UNSUPPORTED_RESPONSE_TYPE":"The account server does not support the required OAuth response type. Ask its administrator to check OAuth compatibility.","error.ACCESS_DENIED":"Authorization was declined. Start sign-in again if you want to connect.","error.TEMPORARILY_UNAVAILABLE":"The account server is temporarily unavailable. Please try again later.","error.INVALID_URL":"The account server address is not a supported HTTPS origin. Ask its administrator to check the configuration.","error.UNSUPPORTED_PROMPT":"This sign-in flow requires browser authorization. Please start sign-in again and continue in your browser.","error.INVALID_CLIENT_UNKNOWN":"The token endpoint did not recognize the registered client. Ask the administrator to check that registration, browser authorization and token exchange use the same deployment and client-signing key.","error.INVALID_CLIENT_AUTH":"The token endpoint rejected client authentication. Only public clients with no Authorization header or client_secret are accepted. Ask the administrator to check proxy-injected authentication.","waitingAi2e":"Authorize ai2e in your browser","connectingAi2e":"Connecting ai2e…","loginHintAi2e":"The ai2e MCP authorization page was opened. If it did not open, use the link below. Its Permissions setting defaults to Read-only; change it to Read-write before approving so model routes can be added.","ai2eHint":"Signed in. Authorize ai2e to show your balance here.","authorizeAi2e":"Authorize ai2e","error.IDENTITY_NOT_CONFIGURED":"Casdoor sign-in is not configured (issuer and client ID). Contact your administrator.","error.INVALID_ID_TOKEN":"The identity token could not be verified. Sign in again; if this continues, ask the administrator to check the Casdoor application.","refreshing":"Refreshing…","apiManage":"API management","routes":"Add model routes","routesHide":"Hide model routes","routesLoading":"Loading available groups…","routesNeedWrite":"The current authorization is read-only. Click \"Authorize ai2e\" below and change Permissions from Read-only to Read-write on the authorization page before approving.","routesEmpty":"No groups are available for new API keys.","routesSubscription":"Subscription","routesConfigured":"Added","routesAdd":"Create keys and add routes for selected groups","routesAdding":"Creating API keys and adding model routes…","routesAdded":"Added, {n} models","routesExists":"Route already exists, skipped","routesDone":"Pick the new route in the composer model picker, or adjust it in Settings → Models. A route follows its key on the ai2e website and is removed when the key is deleted.","platform.anthropic":"Claude","platform.openai":"Codex / GPT","platform.deepseek":"DeepSeek","error.WRITE_PERMISSION_REQUIRED":"The ai2e authorization is read-only. Re-authorize and change Permissions to Read-write on the authorization page.","error.SETTINGS_UNAVAILABLE":"Model settings cannot be written in this profile.","error.LLM_UNAVAILABLE":"The pi-ai model adapter is not loaded, so routes cannot be added.","error.GROUP_UNAVAILABLE":"This group is not available.","error.MODELS_UNAVAILABLE":"The group model list could not be read. The new key was removed.","error.NO_MODELS":"This group offers no models. The new key was removed.","error.SETTINGS_CONFLICT":"Model settings changed elsewhere. Please try again.","error.ROUTE_FAILED":"The model route could not be saved. The new key was removed.","error.ALREADY_IN_FLIGHT":"Model routes are already being added. Please wait.","error.ROUTES_CLEANUP_FAILED":"Model-route cleanup could not be completed. Signing out keeps API keys and model routes; manage unwanted routes in Settings → Models.","routeMark":"Routes starting with \"AI2E ·\" were added by the ai2e-auth plugin. A route is named after its AI2E key and follows it: it is added when the key is created, removed when the key is disabled, and deleted with the key.","error.KEYS_CLEANUP_FAILED":"API-key cleanup could not be completed. Signing out keeps API keys and model routes and does not retry key deletion; manage unwanted keys on ai2e.","cfg.summary":"Connection: ai2e, Casdoor issuer and client ID","cfg.baseUrl":"ai2e address","cfg.baseUrlHint":"HTTPS origins only (http://localhost for local testing).","cfg.issuer":"Casdoor issuer","cfg.issuerHint":"Must match the issuer in Casdoor OIDC discovery exactly.","cfg.clientId":"Casdoor client ID","cfg.clientIdHint":"The public client Casdoor created for DSH; no client secret is needed.","cfg.openBrowser":"Open the sign-in page automatically when signing in","cfg.save":"Save","cfg.saving":"Saving…","cfg.saved":"Saved. Sign in again.","cfg.unchanged":"No changes","cfg.check":"Settings sent. Reopen to confirm.","cfg.unavailable":"Cannot read the settings; make sure the component is enabled.","cfg.readonly":"This profile cannot be saved from here (no writable profile).","cfg.note":"Defaults are the production services (ai2e.ai4a.dev, account.ai4a.dev). Saving writes the DSH profile and reloads this component.","error.INVALID_CLIENT_ID":"The client ID may contain letters, digits and . _ ~ - only, 4–200 characters.","cfg.failed":"Save failed. Try again.","error.INSUFFICIENT_BALANCE":"Your balance is empty. Pay-as-you-go groups need a top-up before they can be opened; the new key was revoked.","error.SUBSCRIPTION_REQUIRED":"You have no active subscription for this group. Subscribe first; the new key was revoked.","error.USAGE_LIMIT_EXCEEDED":"This subscription has used up its current allowance. Try again after it resets; the new key was revoked.","cfg.undo":"Undo","signOutConfirm":"Sign out on this device","signOutCancel":"Stay signed in","signOutConsequences":"Removes the AI4A and ai2e sign-in authorizations saved on this device and attempts server revocation. If revocation cannot be confirmed, remote access may remain valid.","signOutRetained":"API keys and model routes are kept and may continue working. Browser website sessions and independent Linear or connector credentials are not signed out or cleared.","signOutWebsite":"Revoking access on the account website is a separate action. To stop API key access, delete the key on ai2e; removing a model route alone does not revoke its key."};
    const zh = {"account":"账号","signedOut":"尚未登录","signIn":"登录","signOut":"退出登录","settings":"设置","more":"更多","close":"关闭账号菜单","menu":"账号与设置","email":"邮箱","balance":"余额","unknown":"暂无信息","loading":"正在加载账号…","waiting":"请在打开的页面中完成登录","authorize":"打开登录页","cancel":"取消登录","refresh":"刷新账号","error":"暂时无法更新账号，请重试。","retry":"重试","loginHint":"登录页已打开，请在 5 分钟内使用 AI4A 账号登录；如未看到，请点击下方链接。","secureHint":"在打开的登录页中登录或注册，无需在这里输入密码。","meta.title":"ai2e-auth","meta.description":"点击侧栏账号入口，用 AI4A 账号（Casdoor）在 DSH 内置浏览器登录后，ai2e 自动获得读写授权并显示昵称、邮箱和余额（ai2e 未开启令牌交换时，会改为打开 ai2e MCP 授权页，请选择读写权限）。输入框下方显示 AI2E 余额，点开可看订阅日/周/月额度与钱包余额。账号菜单「API 管理」打开「AI2E 账户」页，在「密钥」标签选 Agent 协议即可自动创建 API Key 并写入模型线路（Key 只存入凭据库）；这些 Key 与 ai2e 网站「API 密钥」同步：在 ai2e 账户页删除密钥会同时删除网站上的 Key 和对应线路，网站上删除的 Key 其线路也会自动移除，网站上新建的 Key 也会为尚无线路的分组自动添加线路；退出登录不会删除它们。默认连接 account.ai4a.dev 与 ai2e.ai4a.dev；ai2e 须启用 MCP_PUBLIC_URL。启用后接管账号菜单并停用官方账号模型路由；为兼容桌面启动保留官方账号 Host。移除后恢复原 profile 配置。","error.MCP_DISABLED":"账号服务端尚未启用 MCP，请管理员配置 MCP_PUBLIC_URL 后重试。","error.TIMEOUT":"登录授权已超时，请重新登录并在浏览器中确认授权。","error.REVOCATION_FAILED":"已在本机退出登录，但未能确认服务端撤销授权；如有需要，请到账号网站撤销访问权限。","error.LOGIN_REQUIRED":"登录状态已失效，请重新登录。","error.UNAUTHORIZED":"登录状态已失效，请重新登录。","error.NETWORK":"暂时无法连接账号服务器，请检查网络后重试。","error.DENIED":"授权已被拒绝。如需连接账号，请重新登录。","error.CANCELLED":"已取消登录授权。","error.INVALID_METADATA":"账号服务端未提供兼容的 OAuth 信息，请管理员检查配置。","diagnostic":"错误诊断","diagnosticHint":"选中并复制此诊断信息，以便反馈问题。","error.SERVER_ERROR":"账号服务器未能完成请求，请重试；如持续失败，请将诊断信息提供给管理员。","error.INVALID_RESPONSE":"账号服务器返回了无效响应，请管理员检查服务后重试。","error.INVALID_TOKEN":"账号服务器返回的授权令牌无效或已过期，请重新登录。","error.INVALID_CLIENT":"账号服务器拒绝了 OAuth 客户端，请按诊断中的阶段区分注册失败或令牌交换失败。","error.STORAGE":"无法在本机保存授权，请检查凭据存储是否可用后重新登录。","error.ACCOUNT_ERROR":"账号操作未能完成，请重试，或在寻求帮助时提供诊断信息。","error.MCP_FAILED":"账号资料服务未能完成请求，请重试；如持续失败，请管理员检查 MCP 服务。","error.INVALID_REQUEST":"账号服务器拒绝了授权请求，请重新登录；如持续失败，请管理员检查 OAuth 配置。","error.INVALID_SCOPE":"账号服务器不允许请求的权限，请管理员检查 OAuth 权限范围后重新登录。","error.INVALID_TARGET":"账号服务器拒绝了请求的 OAuth 资源，请管理员检查资源配置后重新登录。","error.UNSUPPORTED_GRANT_TYPE":"账号服务器不支持所需的 OAuth 授权类型，请管理员检查 OAuth 兼容性。","error.TOKEN_EXCHANGE_FAILED":"已收到浏览器回调，但未能将授权交换为登录会话，请重新登录。","error.NOT_COMMITTED":"已收到授权，但登录会话尚未保存，当前仍未登录，请重新登录。","error.INVALID_GRANT":"授权码或登录会话已过期或被拒绝，请重新登录。","error.UNAUTHORIZED_CLIENT":"账号服务器不允许此客户端使用请求的授权流程，请管理员检查 OAuth 配置。","error.UNSUPPORTED_RESPONSE_TYPE":"账号服务器不支持所需的 OAuth 响应类型，请管理员检查 OAuth 兼容性。","error.ACCESS_DENIED":"授权已被拒绝。如需连接账号，请重新登录。","error.TEMPORARILY_UNAVAILABLE":"账号服务器暂时不可用，请稍后重试。","error.INVALID_URL":"账号服务器地址不是受支持的 HTTPS 源站，请管理员检查配置。","error.UNSUPPORTED_PROMPT":"此登录流程需要浏览器授权，请重新登录并在浏览器中继续。","error.INVALID_CLIENT_UNKNOWN":"令牌接口无法识别刚注册的客户端。请管理员检查注册、浏览器授权和令牌接口是否使用同一部署及客户端签名密钥。","error.INVALID_CLIENT_AUTH":"令牌接口拒绝了客户端认证信息。该服务只接受不含 Authorization 请求头和 client_secret 的公共客户端，请管理员检查反向代理是否注入认证。","waitingAi2e":"请在浏览器中授权 ai2e","connectingAi2e":"正在连接 ai2e…","loginHintAi2e":"已打开 ai2e MCP 授权页；如未打开，请点击下方链接。授权页的「操作权限」默认是「只读」，请改为「读写」再确认授权，才能自动添加模型线路。","ai2eHint":"已登录。授权 ai2e 后可在此查看余额。","authorizeAi2e":"授权 ai2e","error.IDENTITY_NOT_CONFIGURED":"尚未配置 Casdoor 登录（签发方地址与客户端 ID），请联系管理员。","error.INVALID_ID_TOKEN":"身份令牌校验失败，请重新登录；如持续失败，请管理员检查 Casdoor 应用配置。","refreshing":"刷新中…","apiManage":"API 管理","routes":"添加模型线路","routesHide":"收起模型线路","routesLoading":"正在读取可用分组…","routesNeedWrite":"当前授权是只读的。请点击下方「授权 ai2e」，在授权页把「操作权限」从「只读」改为「读写」后确认。","routesEmpty":"没有可用于创建 API Key 的分组。","routesSubscription":"订阅","routesConfigured":"已添加","routesAdd":"为所选分组创建 Key 并添加线路","routesAdding":"正在创建 API Key 并写入模型线路…","routesAdded":"已添加，{n} 个模型","routesExists":"线路已存在，已跳过","routesDone":"可在输入框的模型选择器中使用新线路，也可在「设置 → 模型」中调整。线路跟随 ai2e 网站上的 Key：Key 被删除时线路一并移除。","platform.anthropic":"Claude","platform.openai":"Codex / GPT","platform.deepseek":"DeepSeek","error.WRITE_PERMISSION_REQUIRED":"当前 ai2e 授权是只读的。请重新授权，并在授权页把「操作权限」改为「读写」。","error.SETTINGS_UNAVAILABLE":"当前配置不支持写入模型设置。","error.LLM_UNAVAILABLE":"未加载 pi-ai 模型适配器，无法添加线路。","error.GROUP_UNAVAILABLE":"该分组当前不可用。","error.MODELS_UNAVAILABLE":"无法读取该分组的模型列表，已撤销刚创建的 Key。","error.NO_MODELS":"该分组没有可用模型，已撤销刚创建的 Key。","error.SETTINGS_CONFLICT":"模型设置刚被其他地方修改，请重试。","error.ROUTE_FAILED":"写入模型线路失败，已撤销刚创建的 Key。","error.ALREADY_IN_FLIGHT":"正在添加模型线路，请稍候。","error.ROUTES_CLEANUP_FAILED":"模型线路清理未能完成。退出登录会保留 API Key 和模型线路；不需要的线路请在「设置 → 模型」管理。","routeMark":"「AI2E ·」开头的线路由 ai2e-auth 插件添加，名字是 AI2E 密钥的名字，跟随密钥：创建时加入，停用时移除，删除时一并删除。","error.KEYS_CLEANUP_FAILED":"API Key 清理未能完成。退出登录会保留 API Key 和模型线路，不会重试删除密钥；不需要的密钥请到 ai2e 管理。","cfg.summary":"连接地址：ai2e、Casdoor 签发方与客户端 ID","cfg.baseUrl":"ai2e 地址","cfg.baseUrlHint":"只接受 HTTPS 源站（本机联调可用 http://localhost）。","cfg.issuer":"Casdoor 签发方（issuer）","cfg.issuerHint":"必须与 Casdoor OIDC discovery 中的 issuer 完全一致。","cfg.clientId":"Casdoor 客户端 ID","cfg.clientIdHint":"Casdoor 为 DSH 创建的公开客户端，不需要 client secret。","cfg.openBrowser":"登录时自动打开登录页","cfg.save":"保存","cfg.saving":"保存中…","cfg.saved":"已保存，请重新登录。","cfg.unchanged":"未更改","cfg.check":"设置已发送，请重新打开确认。","cfg.unavailable":"读取设置失败，请确认组件已启用。","cfg.readonly":"当前配置不支持在这里保存（没有可写的 profile）。","cfg.note":"默认值即正式环境（ai2e.ai4a.dev、account.ai4a.dev）。保存会写入 DSH profile 并重新加载本组件。","error.INVALID_CLIENT_ID":"客户端 ID 只能包含字母、数字和 . _ ~ -，长度 4–200。","cfg.failed":"保存失败，请重试。","error.INSUFFICIENT_BALANCE":"余额不足：按量计费分组需要先充值才能开通，已撤销刚创建的 Key。","error.SUBSCRIPTION_REQUIRED":"没有该分组的有效订阅，订阅后才能开通，已撤销刚创建的 Key。","error.USAGE_LIMIT_EXCEEDED":"该订阅当前周期额度已用完，额度重置后再开通，已撤销刚创建的 Key。","cfg.undo":"撤销","signOutConfirm":"在本机退出登录","signOutCancel":"保持登录","signOutConsequences":"移除本机保存的 AI4A 与 ai2e 登录授权，并尝试服务端撤销。若无法确认撤销，远端访问权限可能仍然有效。","signOutRetained":"保留 API Key 和模型线路，它们可能继续可用。不会退出浏览器中的网站会话，也不会清理 Linear 或连接器的独立凭据。","signOutWebsite":"在账号网站撤销访问权限是独立操作。如需停止 API Key 访问，请到 ai2e 删除密钥；仅移除模型线路不会撤销其密钥。"};
    const css = `
.dsh-account{position:relative;min-width:0;width:100%;font:inherit;color:var(--dsw-alias-brand-text)}
.dsh-account button,.dsh-account a{font:inherit;color:inherit;box-sizing:border-box}
.dsh-account button{cursor:pointer;border:0;background:transparent}
.dsh-account button:disabled{cursor:wait;opacity:.55}
.dsh-account button:focus-visible,.dsh-account a:focus-visible{outline:2px solid var(--dsw-alias-brand-primary-new-colorprimary-new-color);outline-offset:2px}
.dsh-account-trigger{width:100%;display:flex;align-items:center;gap:10px;border-radius:12px;padding:10px;text-align:start;min-height:44px}
.dsh-account-trigger:hover,.dsh-account-action:hover{background:var(--dsw-alias-bg-module-platform)}
.dsh-account-avatar{display:grid;place-items:center;width:30px;height:30px;flex-shrink:0;border-radius:50%;background:var(--dsw-alias-bg-module-platform);border:1px solid var(--dsw-alias-border-l2);font-weight:600}
.dsh-account-summary{min-width:0;flex:1;display:grid;gap:2px}
.dsh-account-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:600}
.dsh-account-caption{font-size:12px;opacity:.7;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-account-panel{position:fixed;box-sizing:border-box;width:304px;max-width:calc(100vw - 16px);max-height:calc(100dvh - 24px);overflow:auto;z-index:1000;padding:10px;border-radius:16px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l3);box-shadow:0 12px 40px var(--dsw-alias-bg-mask-1)}
.dsh-account-panel-header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 6px 10px}
.dsh-account-panel-header strong{font-size:14px}
.dsh-account-close{border-radius:8px;width:32px;height:32px;font-size:20px!important}
.dsh-account-details{margin:0 4px 8px;padding:12px;background:var(--dsw-alias-bg-module-platform);border-radius:10px;overflow-wrap:anywhere}
.dsh-account-details dl{margin:10px 0 0;display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 14px;font-size:12px}
.dsh-account-details dt{opacity:.7}.dsh-account-details dd{margin:0;text-align:end}
.dsh-account-refreshing{opacity:.6;font-size:11px}
.dsh-account-action{display:flex;width:100%;align-items:center;gap:10px;text-decoration:none;border-radius:9px;padding:10px 12px;min-height:40px;text-align:start;font-size:13px!important}
.dsh-account-note{font-size:12px;line-height:1.5;margin:8px 10px;opacity:.8;overflow-wrap:anywhere}
.dsh-account-error{padding:10px;border:1px solid var(--dsw-alias-border-l3);border-radius:9px;font-size:12px;line-height:1.5}
.dsh-account-diagnostic{display:block;box-sizing:border-box;width:100%;margin-top:8px;border:0;padding:4px 0;background:transparent;color:inherit;font:11px monospace;user-select:all}
.dsh-account-diagnostic:focus-visible{outline:2px solid var(--dsw-alias-brand-primary-new-colorprimary-new-color);outline-offset:2px}
.dsh-account-separator{border:0;border-top:1px solid var(--dsw-alias-border-l2);margin:6px 2px}
.dsh-account-routes{margin:4px;padding:8px;border-radius:10px;background:var(--dsw-alias-bg-module-platform);display:grid;gap:4px}
.dsh-account-group{display:flex;align-items:center;gap:8px;padding:6px 4px;border-radius:8px;font-size:12px;cursor:pointer}
.dsh-account-group input{margin:0;flex-shrink:0}
.dsh-account-group span{min-width:0;overflow-wrap:anywhere}
.dsh-account-group small{display:block;opacity:.65;font-size:11px}
.dsh-account-group[aria-disabled=true]{cursor:default;opacity:.6}
.dsh-account-route-mark{display:flex;align-items:center;gap:8px;margin:6px 0 0;font-size:12px;line-height:1.5;opacity:.75;color:var(--dsw-alias-brand-text)}
.dsh-account-route-tag{flex-shrink:0;padding:1px 6px;border-radius:6px;border:1px solid var(--dsw-alias-border-l3);font-size:11px;font-weight:600}
.dsh-account-result{font-size:12px;line-height:1.5;margin:2px 4px;overflow-wrap:anywhere}
@media(prefers-reduced-motion:no-preference){.dsh-account-trigger,.dsh-account-action{transition:background .12s}}
`;
    // The config page is the shared wb-settings frame; only local tweaks live under the plugin's own root class.
    const CFG_CSS = '.dsh-account-cfg{width:100%;max-width:680px;min-width:0;container-type:inline-size}.dsh-account-cfg-heading{display:inline-flex;align-items:center;gap:6px;font-weight:600}.dsh-account-cfg .wb-settings-foot-msg{white-space:normal;line-height:18px;max-height:36px}';
    // Project only public fields, even if a future Host accidentally adds secrets.
    function publicState(value) {
      value = value && typeof value === 'object' ? value : {};
      const p = value.connected === true && value.profile;
      const text = v => typeof v === 'string' ? v.slice(0, 320) : undefined;
      const e = value.error;
      const error = e ? (typeof e.code === 'string' && e.code.length >= 1 && e.code.length <= 40 && !/[^A-Z0-9_]/.test(e.code) ? e.code : 'ACCOUNT_ERROR') : undefined;
      const errorStage = error && ['discovery', 'callback', 'registration', 'exchange', 'commit', 'profile'].includes(e.stage) ? e.stage : undefined;
      const errorHttpStatus = error && Number.isInteger(e.httpStatus) && e.httpStatus >= 100 && e.httpStatus <= 599 ? e.httpStatus : undefined;
      const phases = ['identity', 'ai2e'];
      const errorPhase = error && phases.includes(e.phase) ? e.phase : undefined;
      let authorizationUrl;
      try {
        const u = new URL(value.authorizationUrl);
        // Plain HTTP is accepted only for local development servers.
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
        if ((u.protocol === 'https:' || (u.protocol === 'http:' && local)) && !u.username && !u.password) authorizationUrl = u.href;
      } catch (_) { /* no valid authorization link */ }
      return { connected: value.connected === true, inFlight: value.inFlight === true, authorizationUrl, openInApp: value.openInApp === true && authorizationUrl !== undefined,
        identity: p ? text(p.sub) : undefined,
        phase: phases.includes(value.phase) ? value.phase : undefined,
        ai2eConnected: value.connected === true && value.ai2e?.connected === true,
        profileUpdatedAt: Number.isFinite(value.ai2e?.profileUpdatedAt) ? value.ai2e.profileUpdatedAt : undefined,
        error, errorStage, errorHttpStatus, errorPhase, profile: p ? { nickname: text(p.nickname) || text(p.username), email: text(p.email), balance: typeof p.balance === 'number' && Number.isFinite(p.balance) ? String(p.balance) : text(p.balance) } : undefined };
    }
    const ERROR_CODE = /^[A-Z0-9_]{1,40}$/;
    const code = v => typeof v === 'string' && ERROR_CODE.test(v) ? v : 'ACCOUNT_ERROR';
    const PROTOCOLS = ['anthropic-messages', 'openai-responses', 'openai-completions', 'google-generative-ai'];
    // Model-route replies: project only display fields; keys never reach the Client. A group is listed when a
    // route can speak one of the protocols it accepts.
    function publicGroups(value) {
      value = value && typeof value === 'object' ? value : {};
      if (value.error) return { error: code(value.error.code) };
      const groups = (Array.isArray(value.groups) ? value.groups : []).filter(g => g && Number.isSafeInteger(g.id) && g.id > 0 && typeof g.platform === 'string' && Array.isArray(g.protocols) && g.protocols.some(p => PROTOCOLS.includes(p))).slice(0, 200)
        .map(g => ({ id: g.id, name: typeof g.name === 'string' ? g.name.slice(0, 100) : '#' + g.id, platform: g.platform.slice(0, 40), subscription: g.subscription === true, configured: g.configured === true }));
      return { writable: value.writable === true, groups };
    }
    function publicResults(value) {
      value = value && typeof value === 'object' ? value : {};
      if (value.error) return { error: code(value.error.code) };
      return { results: (Array.isArray(value.results) ? value.results : []).slice(0, 10).map(r => ({
        groupId: Number.isSafeInteger(r?.groupId) ? r.groupId : 0, name: typeof r?.name === 'string' ? r.name.slice(0, 100) : '',
        status: ['added', 'exists', 'failed'].includes(r?.status) ? r.status : 'failed',
        models: Number.isSafeInteger(r?.models) ? r.models : undefined, code: r?.status === 'failed' ? code(r.code) : undefined })) };
    }
    /*@@BALANCE_CLIENT@@*/
    return {
      inject: [...new Set(['slots', 'locale', 'connection', ...Balance.inject])],
      // The balance and AI2E account page part (tests drive it directly).
      parts: { balance: Balance },
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'account: dictionaries');
        const t = ctx.locale.bind(NS);
        const listeners = new Set();
        let disposed = false, timer, generation = 0;
        // Plugin-local page cache (ui-kit/local-cache.js, A4A-2252). Only the three display fields (nickname, email, balance) are kept in
        // the browser; no grant, token or error detail. It seeds the name and balance shown before the first status reply; notify is the only
        // writer, and signing out clears it.
        /*@@MODULE ../ui-kit/src/local-cache.js as LocalCache@@*/
        const profileCache = LocalCache.createLocalCache({ namespace: 'account', ttlMs: 30000, sanitize: (_key, value) => ({ nickname: value && value.nickname, email: value && value.email, balance: value && value.balance }) });
        const cachedProfile = () => { const hit = profileCache.read('profile'); return hit ? hit.value : undefined; };
        let snapshot = { connected: false, inFlight: false, busy: false, loaded: false, routes: { open: false }, profile: cachedProfile() };
        const notify = patch => {
          if (disposed) return;
          const nextSnapshot = { ...snapshot, ...patch };
          if (snapshot.identity !== nextSnapshot.identity ||
              (snapshot.connected && (!nextSnapshot.connected || !nextSnapshot.ai2eConnected)) ||
              (patch.profile && snapshot.profile && (patch.profile.email !== snapshot.profile.email || patch.profile.nickname !== snapshot.profile.nickname))) Balance.invalidateAccountViews();
          snapshot = nextSnapshot;
          if (snapshot.loaded && !snapshot.connected && !snapshot.error) profileCache.remove('profile');
          else if (snapshot.connected && snapshot.profile) profileCache.write('profile', snapshot.profile);
          listeners.forEach(f => f());
        };
        const requests = new Set();
        const requestLogout = () => { if (!snapshot.busy) notify({ logoutConfirm: true }); };
        const cancelLogout = () => notify({ logoutConfirm: false });
        const confirmLogout = () => {
          if (!snapshot.logoutConfirm || snapshot.busy) return;
          notify({ logoutConfirm: false });
          void run('logout');
        };
        let profileAttempted = false, retryAction = 'status', lastProfileAt = 0, startupRetries = 0;
        // Opening the menu re-fetches the ai2e profile, at most once per interval.
        const PROFILE_REFRESH_MS = 15000;
        async function invoke(action) {
          const controller = new AbortController();
          requests.add(controller);
          const timeout = setTimeout(() => controller.abort(), 30000);
          try {
            // Official Connection carrier, with the same envelope as generated Remote calls.
            const result = await ctx.connection.rpc.call('/api', REMOTE + action, { args: {} }, controller.signal);
            if (!result || !result.ok) throw new Error('Account transport unavailable');
            return publicState(result.value);
          } finally { clearTimeout(timeout); requests.delete(controller); }
        }
        // Model routes: list groups, then create a key and a route per checked group.
        async function call(action, args, signal) {
          const controller = new AbortController();
          const abort = () => controller.abort();
          signal?.addEventListener('abort', abort, { once: true });
          if (signal?.aborted) abort();
          requests.add(controller);
          // Creating keys and listing models can take a while for several groups.
          const timeout = setTimeout(() => controller.abort(), 120000);
          try {
            const result = await ctx.connection.rpc.call('/api', REMOTE + action, { args }, controller.signal);
            if (!result || !result.ok) throw new Error('Account transport unavailable');
            return result.value;
          } finally { clearTimeout(timeout); requests.delete(controller); signal?.removeEventListener('abort', abort); }
        }
        const setRoutes = patch => notify({ routes: { ...snapshot.routes, ...patch } });
        async function loadGroups(keepResults = false) {
          setRoutes({ open: true, loading: true, error: undefined, ...(keepResults ? {} : { results: undefined }) });
          try {
            const next = publicGroups(await call('modelGroups', {}));
            setRoutes({ loading: false, error: next.error, groups: next.groups, writable: next.writable, selected: [] });
          } catch (_) { setRoutes({ loading: false, error: 'NETWORK' }); }
        }
        function toggleGroup(id) {
          const selected = snapshot.routes.selected || [];
          setRoutes({ selected: selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id].slice(0, 10) });
        }
        async function addRoutes() {
          const groupIds = snapshot.routes.selected || [];
          if (!groupIds.length || snapshot.routes.adding) return;
          setRoutes({ adding: true, error: undefined, results: undefined });
          try {
            const next = publicResults(await call('addModelRoutes', { groupIds }));
            // Collapse the group list once routes are generated; the per-group results stay visible below.
            if (next.error) setRoutes({ adding: false, error: next.error, results: undefined });
            else setRoutes({ adding: false, open: false, loading: false, error: undefined, results: next.results, groups: undefined, selected: [] });
          } catch (_) { setRoutes({ adding: false, error: 'NETWORK' }); }
        }
        // Actions that change who is signed in. A reply from before one of these is discarded.
        const AUTH_ACTIONS = ['login', 'logout', 'cancel', 'authorizeAi2e'];
        let epoch = 0, profileTicket = 0;
        // Keep the newest ai2e profile, whatever order replies arrive in.
        function newerProfile(next) {
          if (!next.connected || !next.ai2eConnected) return next;
          const current = snapshot.profileUpdatedAt;
          if (current !== undefined && (next.profileUpdatedAt === undefined || next.profileUpdatedAt < current)) return { ...next, profile: snapshot.profile, profileUpdatedAt: current };
          return next;
        }
        // Authorization pages open in DSH's in-app browser. Only the window that started the sign-in opens one, once per link.
        let opensPages = false, openedUrl;
        const openInApp = url => {
          const sidebar = ctx.get('sidebarRight');
          if (!sidebar || typeof sidebar.openTab !== 'function') throw new Error('in-app browser unavailable');
          sidebar.openTab('browser', { params: { url } });
        };
        function openAuthorization(next) {
          if (!opensPages || !next.openInApp || next.authorizationUrl === openedUrl) return;
          openedUrl = next.authorizationUrl;
          // The Host opens the system browser when no conversation is on screen, when this DSH has no in-app browser, and
          // for the ai2e consent page outside the desktop app (it refuses to be framed).
          try { if (next.phase === 'ai2e' && !globalThis.dshDesktop?.browser) throw new Error('not frameable'); openInApp(openedUrl); } catch (_) { void invoke('openExternally').catch(() => {}); }
        }
        async function run(action, background = false, refreshProfile = false) {
          const ticket = ++generation;
          if (AUTH_ACTIONS.includes(action)) { epoch++; Balance.invalidateAccountViews(); notify({ logoutConfirm: false }); }
          const requestEpoch = epoch;
          clearTimeout(timer);
          const patch = { busy: !background, error: undefined, errorStage: undefined, errorHttpStatus: undefined, errorPhase: undefined };
          if (action === 'profile') { profileAttempted = true; lastProfileAt = Date.now(); profileTicket = ticket; patch.refreshing = true; }
          if (action === 'logout' || action === 'login') profileAttempted = false;
          if (AUTH_ACTIONS.includes(action)) opensPages = action === 'login' || action === 'authorizeAi2e';
          notify(patch);
          try {
            const next = await invoke(action);
            if (disposed || requestEpoch !== epoch) return;
            const done = action === 'profile' && ticket === profileTicket ? { refreshing: false } : {};
            if (ticket !== generation) {
              // Superseded by a later request: still keep a fresher balance from this reply.
              const fresher = next.connected && next.ai2eConnected && next.profileUpdatedAt !== undefined && next.profileUpdatedAt > (snapshot.profileUpdatedAt ?? -Infinity);
              if (fresher) notify({ profile: next.profile, profileUpdatedAt: next.profileUpdatedAt, ...done });
              else if (done.refreshing === false) notify(done);
              return;
            }
            if (next.error) {
              if (next.errorPhase === 'ai2e' && next.connected) retryAction = 'authorizeAi2e';
              else if (['LOGIN_REQUIRED', 'UNAUTHORIZED', 'INVALID_TOKEN', 'INVALID_GRANT'].includes(next.error)) retryAction = 'login';
              else if (action === 'logout' || action === 'cancel') retryAction = action;
              else if (next.inFlight) retryAction = 'status';
              else if (!next.connected) retryAction = 'login';
              else retryAction = next.errorStage === 'profile' || action === 'status' ? 'profile' : action;
            }
            if (!next.connected) profileAttempted = false;
            // Signing out or losing the ai2e grant closes the model-route panel.
            if (!next.ai2eConnected && snapshot.routes.open) next.routes = { open: false };
            notify({ ...newerProfile(next), busy: false, loaded: true, ...done });
            openAuthorization(next);
            // The link follows shortly after sign-in starts: ask again soon until it is there.
            if (next.inFlight) timer = setTimeout(() => { void run('status', true); }, opensPages && !next.authorizationUrl ? 400 : 1500);
            else if (next.connected && !next.error && (!profileAttempted || (refreshProfile && next.ai2eConnected && Date.now() - lastProfileAt >= PROFILE_REFRESH_MS))) void run('profile', true);
          } catch (_) {
            if (action === 'profile' && ticket === profileTicket) notify({ refreshing: false });
            // Right after installation the Client can load before the Host
            // service is reachable: keep retrying the first status quietly.
            if (ticket === generation && action === 'status' && !snapshot.loaded && startupRetries < 20) {
              startupRetries++;
              notify({ busy: false });
              timer = setTimeout(() => { void run('status', true); }, 1500);
              return;
            }
            if (ticket === generation) { retryAction = action; notify({ busy: false, loaded: true, error: 'NETWORK', errorStage: undefined, errorHttpStatus: undefined, errorPhase: undefined }); }
          }
        }
        // Opening the menu: fetch the balance directly when ai2e is authorized
        // (the reply carries the full status too), otherwise just read the status.
        function refreshOnOpen() {
          if (snapshot.busy || snapshot.inFlight) return;
          if (snapshot.connected && snapshot.ai2eConnected && Date.now() - lastProfileAt >= PROFILE_REFRESH_MS) void run('profile', true);
          else void run('status', false, true);
        }
        // First run: open the account menu once for someone who is not signed in. The Host keeps the marker and grants it
        // once per machine. Dialogs shown at startup go first: they would cover the menu, and closing them closes it.
        const GUIDE_CHECK_MS = 700;
        let guideTimer, guideClear = 0, launchers = 0, guideAsked = false;
        function guide() {
          clearTimeout(guideTimer);
          if (disposed || guideAsked || launchers === 0 || snapshot.connected || snapshot.inFlight) return;
          const ready = snapshot.loaded && !snapshot.busy && !snapshot.error && !document.querySelector('[aria-modal="true"]');
          guideClear = ready ? guideClear + 1 : 0;
          if (guideClear < 2) { guideTimer = setTimeout(guide, GUIDE_CHECK_MS); return; }
          guideAsked = true;
          void call('claimOnboarding', {}).then(reply => { if (reply?.show === true && !snapshot.connected && !snapshot.inFlight) notify({ guide: true }); }).catch(() => {});
        }
        function Launcher(props) {
          React.useSyncExternalStore(f => { listeners.add(f); return () => listeners.delete(f); }, () => snapshot, () => snapshot);
          React.useSyncExternalStore(f => ctx.locale.subscribe(f), () => ctx.locale.getSnapshot(), () => ctx.locale.getSnapshot());
          const [open, setOpen] = React.useState(false);
          const [position, setPosition] = React.useState({ left: 8, bottom: 64 });
          const root = React.useRef(null), trigger = React.useRef(null), panel = React.useRef(null);
          const panelId = React.useId();
          const dismiss = React.useCallback(() => { cancelLogout(); setOpen(false); trigger.current?.focus(); }, []);
          React.useEffect(() => { launchers++; guide(); return () => { launchers--; }; }, []);
          React.useEffect(() => { if (snapshot.guide) { notify({ guide: false }); setOpen(true); } }, [snapshot.guide]);
          React.useEffect(() => { if (!open || props.settingsOpen) cancelLogout(); if (props.settingsOpen) setOpen(false); }, [open, props.settingsOpen]);
          // Closing the account menu collapses the model-route section; an add in progress keeps running.
          React.useEffect(() => { if (!open && (snapshot.routes.open || snapshot.routes.results || snapshot.routes.error)) setRoutes({ open: false, loading: false, results: undefined, error: undefined, groups: undefined, selected: [] }); }, [open]);
          React.useEffect(() => {
            if (!open) return;
            const place = () => {
              const rect = trigger.current?.getBoundingClientRect();
              if (rect) setPosition({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 312)), bottom: Math.max(12, window.innerHeight - rect.top + 8) });
            };
            place();
            const focus = requestAnimationFrame(() => panel.current?.querySelector('button,a[href]')?.focus());
            const outside = e => { if (!root.current?.contains(e.target)) setOpen(false); };
            const key = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismiss(); } };
            document.addEventListener('pointerdown', outside);
            document.addEventListener('keydown', key, true);
            window.addEventListener('resize', place);
            window.addEventListener('scroll', place, true);
            return () => { cancelAnimationFrame(focus); document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key, true); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
          }, [open, dismiss]);
          const s = snapshot, p = s.profile || {}, r = s.routes || {};
          const errorText = c => t(Object.hasOwn(en, 'error.' + c) ? 'error.' + c : 'error.ACCOUNT_ERROR');
          const diagnostic = s.error ? [s.errorPhase, s.error, s.errorStage, s.errorHttpStatus === undefined ? undefined : 'HTTP ' + s.errorHttpStatus].filter(Boolean).join(' · ') : '';
          const ai2eStep = s.phase === 'ai2e';
          const name = p.nickname || p.email || t(s.connected ? 'account' : 'signedOut');
          const action = (label, fn, disabled) => h('button', { type: 'button', className: 'dsh-account-action', disabled: Boolean(disabled), onClick: fn }, t(label));
          const navigate = () => { setOpen(false); props.openSettings(); };
          const keys = e => {
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
            const items = Array.from(panel.current.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled)'));
            const i = items.indexOf(document.activeElement);
            const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
            items[next]?.focus(); e.preventDefault();
          };
          return h('div', { className: 'dsh-account', ref: root, onBlur: e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); } },
            h('button', { type: 'button', ref: trigger, className: 'dsh-account-trigger', title: t('menu'), 'aria-label': t('menu'), 'aria-expanded': open, 'aria-controls': open ? panelId : undefined, 'aria-haspopup': 'dialog', onClick: () => { setOpen(v => !v); if (!open) refreshOnOpen(); }, onKeyDown: e => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); if (!open) refreshOnOpen(); setOpen(true); } } },
              h('span', { className: 'dsh-account-avatar', 'aria-hidden': true }, s.connected ? Array.from(name)[0].toUpperCase() : h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 }, h('circle', { cx: 12, cy: 8, r: 3.5 }), h('path', { d: 'M5 21v-2a7 7 0 0 1 14 0v2' }))),
              props.wide && h('span', { className: 'dsh-account-summary' }, h('span', { className: 'dsh-account-name' }, name), s.inFlight && h('span', { className: 'dsh-account-caption' }, t(ai2eStep ? (s.authorizationUrl ? 'waitingAi2e' : 'connectingAi2e') : 'waiting'))), props.wide && h('span', { 'aria-hidden': true }, '⋯')),
            open && h('section', { id: panelId, ref: panel, role: 'dialog', 'aria-label': t('menu'), className: 'dsh-account-panel', style: position, onKeyDown: keys },
              h('div', { className: 'dsh-account-panel-header' }, h('strong', null, t('account')), h('button', { className: 'dsh-account-close', type: 'button', onClick: dismiss, 'aria-label': t('close') }, '×')),
              s.connected && h('div', { className: 'dsh-account-details' }, h('strong', null, name), h('dl', null, h('dt', null, t('email')), h('dd', null, p.email || t('unknown')), h('dt', null, t('balance')), h('dd', { 'aria-busy': s.refreshing ? 'true' : undefined }, s.refreshing ? h(React.Fragment, null, p.balance ?? '', h('span', { className: 'dsh-account-refreshing' }, (p.balance !== undefined ? ' · ' : '') + t('refreshing'))) : (p.balance ?? t('unknown'))))),
              h('div', { role: 'status', 'aria-live': 'polite' }, s.busy ? h('p', { className: 'dsh-account-note' }, t('loading')) : s.inFlight ? h('p', { className: 'dsh-account-note' }, t(ai2eStep ? (s.authorizationUrl ? 'waitingAi2e' : 'connectingAi2e') : 'waiting')) : null),
              s.error && h('div', { className: 'dsh-account-error', role: 'alert' }, t(Object.hasOwn(en, 'error.' + s.error) ? 'error.' + s.error : 'error.ACCOUNT_ERROR'), h('input', { className: 'dsh-account-diagnostic', type: 'text', readOnly: true, value: diagnostic, 'aria-label': t('diagnostic'), title: t('diagnosticHint'), onFocus: e => e.currentTarget.select(), onClick: e => e.currentTarget.select() }), s.error !== 'REVOCATION_FAILED' && action('retry', () => { if (retryAction === 'logout' && snapshot.connected) requestLogout(); else void run(retryAction); }, s.busy)),
              s.inFlight ? h(React.Fragment, null, h('p', { className: 'dsh-account-note' }, t(ai2eStep ? (s.authorizationUrl ? 'loginHintAi2e' : 'connectingAi2e') : 'loginHint')), s.authorizationUrl && h('a', { className: 'dsh-account-action', href: s.authorizationUrl, target: '_blank', rel: 'noopener noreferrer', onClick: ev => {
                // The ai2e consent page refuses to be framed, so outside the desktop app it keeps the new window.
                if (ev.metaKey || ev.ctrlKey || ev.shiftKey || (ai2eStep && !globalThis.dshDesktop?.browser)) return;
                try { openInApp(s.authorizationUrl); ev.preventDefault(); } catch (_) { /* follow the link */ }
              } }, t('authorize')), action('cancel', () => { void run('cancel'); }, s.busy))
                : s.connected ? h(React.Fragment, null,
                  !s.ai2eConnected && h('p', { className: 'dsh-account-note' }, t('ai2eHint')),
                  !s.ai2eConnected && action('authorizeAi2e', () => { void run('authorizeAi2e'); }, s.busy),
                  s.ai2eConnected && action('refresh', () => { void run('profile'); }, s.busy),
                  // The AI2E account page (keys, budgets, plans, usage) is a settings section; open it directly.
                  s.ai2eConnected && action('apiManage', () => { setOpen(false); openAi2ePage(); }, s.busy),
                  s.logoutConfirm ? h('div', { role: 'group', 'aria-label': t('signOutConfirm') },
                    h('p', { className: 'dsh-account-note' }, t('signOutConsequences')),
                    h('p', { className: 'dsh-account-note' }, t('signOutRetained')),
                    h('p', { className: 'dsh-account-note' }, t('signOutWebsite')),
                    action('signOutCancel', cancelLogout, s.busy),
                    action('signOutConfirm', confirmLogout, s.busy))
                    : action('signOut', requestLogout, s.busy))
                : h(React.Fragment, null, action('signIn', () => { void run('login'); }, s.busy), h('p', { className: 'dsh-account-note' }, t('secureHint'))),
              h('hr', { className: 'dsh-account-separator' }), action('settings', navigate, false)));
        }
        // "API management" opens the AI2E account page (a main page without a sidebar entry).
        const openAi2ePage = () => { try { ctx.get('layout')?.selectPanel(AI2E_PANEL); } catch (_error) { /* no layout service */ } };
        ctx.effect(() => {
          const style = document.createElement('style');
          style.dataset.dshAccount = 'true'; style.textContent = css; document.head.appendChild(style);
          void run('status');
          const refreshOnFocus = () => { if (!snapshot.busy && !snapshot.inFlight) void run('status', true); };
          window.addEventListener('focus', refreshOnFocus);
          return () => { disposed = true; generation++; clearTimeout(timer); clearTimeout(guideTimer); requests.forEach(c => c.abort()); requests.clear(); listeners.clear(); window.removeEventListener('focus', refreshOnFocus); style.remove(); };
        }, 'account: lifecycle');
        ctx.slots.inject('settings.launcher', () => ctx.slots.register({ name: 'settings.launcher', id: '@ai4a/account:launcher', priority: -100, locale: NS }, Launcher));
        // Settings → Models: a note under the provider list explaining the
        // "AI2E ·" routes. The footer is a list slot, so it never shadows
        // another plugin's provider-card extension (a keyed slot has one cell per key).
        function RouteNote() {
          React.useSyncExternalStore(f => { listeners.add(f); return () => listeners.delete(f); }, () => snapshot, () => snapshot);
          React.useSyncExternalStore(f => ctx.locale.subscribe(f), () => ctx.locale.getSnapshot(), () => ctx.locale.getSnapshot());
          if (!snapshot.connected || !snapshot.ai2eConnected) return null;
          return h('div', { className: 'dsh-account-route-mark' }, h('span', { className: 'dsh-account-route-tag' }, 'AI4A'), h('span', null, t('routeMark')));
        }
        ctx.slots.inject('settings.models.footer', () => ctx.slots.register({ name: 'settings.models.footer', id: '@ai4a/account:route-note', locale: NS }, RouteNote));
        // Component config page (ai2e → 包含的组件 → ai2e-auth → 配置): connection addresses.
        function ConnectionSettings() {
          React.useSyncExternalStore(f => ctx.locale.subscribe(f), () => ctx.locale.getSnapshot(), () => ctx.locale.getSnapshot());
          const [view, setView] = React.useState(null);
          const [form, setForm] = React.useState(null);
          const [busy, setBusy] = React.useState(false);
          const [msg, setMsg] = React.useState('');
          const pending = React.useRef(null);
          const [tone, setTone] = React.useState('');
          const say = (text, kind) => { setMsg(text); setTone(kind || ''); };
          const start = () => { pending.current?.abort(); const next = new AbortController(); pending.current = next; return next; };
          const project = next => ({ baseUrl: next.baseUrl, issuer: next.issuer, clientId: next.clientId, openBrowser: next.openBrowser !== false });
          const load = async () => {
            const request = start(); say(''); setBusy(true);
            try {
              const next = await call('connectionSettings', {}, request.signal);
              if (request.signal.aborted) return;
              if (!next || next.error) throw new Error('unavailable');
              setView(next); setForm(project(next));
            } catch (_) { if (!request.signal.aborted) say(t('cfg.unavailable'), 'error'); }
            finally { if (!request.signal.aborted) setBusy(false); }
          };
          React.useEffect(() => { void load(); return () => pending.current?.abort(); }, []);
          const saved = view ? project(view) : null;
          // The three text fields are drafts behind the save bar; the switch is not part of the draft, it saves at once.
          const dirty = Boolean(form && saved) && ['baseUrl', 'issuer', 'clientId'].some(key => form[key] !== saved[key]);
          async function commit(payload, keepDraft) {
            const request = start(); setBusy(true); say('');
            // A switch save keeps the unsaved text drafts; a save-bar save replaces the form with what the Host stored.
            const adopt = next => { setView(next); setForm(keepDraft ? { ...form, openBrowser: project(next).openBrowser } : project(next)); };
            try {
              const reply = await call('updateConnectionSettings', payload, request.signal);
              if (request.signal.aborted) return;
              if (!reply || reply.error) throw new Error('save failed');
              if (reply.saved === false) { adopt(reply); say(t('cfg.unchanged')); return; }
              // Saving restarts the component. If it remains mounted, verify readback.
              await new Promise(resolve => setTimeout(resolve, 1500));
              if (request.signal.aborted) return;
              const after = await call('connectionSettings', {}, request.signal);
              if (request.signal.aborted) return;
              if (!after || after.error) { say(t('cfg.check')); return; }
              adopt(after);
              say(JSON.stringify(project(after)) === JSON.stringify(project(reply)) ? t('cfg.saved') : t('cfg.check'));
            } catch (_) { if (!request.signal.aborted) say(t('cfg.failed'), 'error'); }
            finally { if (!request.signal.aborted) setBusy(false); }
          }
          const locked = !form || busy || !view?.editable;
          // Same rule as the Host (index.js saveSettings).
          const clientIdError = form ? WbValidate.validateField(form.clientId, { required: true, pattern: /^[A-Za-z0-9._~-]{4,200}$/ }) : null;
          const clientIdMessage = clientIdError && dirty ? WbValidate.validateMessage(clientIdError, t('cfg.save') === 'Save' ? 'en' : 'zh') : '';
          function save(e) {
            e.preventDefault();
            if (locked || !dirty || clientIdMessage) return;
            void commit({ ...project(form), openBrowser: saved.openBrowser }, false);
          }
          function toggle() {
            if (locked) return;
            void commit({ ...saved, openBrowser: !saved.openBrowser }, true);
          }
          const tip = key => h(WbTip, { text: t(key) });
          const field = (key, label, hint) => h('div', { className: 'wb-setting-row', 'data-invalid': String(key === 'clientId' && Boolean(clientIdMessage)) },
            h('div', { className: 'wb-setting-label' }, h('label', { htmlFor: 'dsh-account-cfg-' + key }, t(label)), tip(hint)),
            h('div', { className: 'wb-setting-control' },
              h('input', { className: 'wb-input', id: 'dsh-account-cfg-' + key, type: 'text', autoComplete: 'off', value: form ? form[key] : '', disabled: locked, spellCheck: false, onChange: e => { say(''); setForm({ ...form, [key]: e.target.value }); } }),
              key === 'clientId' ? h('span', { className: 'wb-setting-err', role: 'alert' }, clientIdMessage) : null));
          const loadFailed = !view && Boolean(msg);
          const status = msg || (view && !view.editable ? t('cfg.readonly') : '');
          // Retry, the status line and the save bar are always rendered (empty or disabled), so loading and errors do not move anything.
          return h('div', { className: 'dsh-account-cfg' },
            h('style', null, WB_CSS + WbSettings.WB_SETTINGS_CSS + CFG_CSS),
            h('form', { className: 'wb-settings', noValidate: true, onSubmit: save, 'aria-busy': busy },
              h('div', { className: 'wb-settings-head' }, h('span', { className: 'dsh-account-cfg-heading' }, t('meta.title'), tip('cfg.note')),
                loadFailed ? h('button', { type: 'button', className: 'wb-btn wb-btn-sm', disabled: busy, onClick: load }, t('retry')) : null),
              h('div', { className: 'wb-settings-body' }, h('section', { className: 'wb-setting-group' },
                field('baseUrl', 'cfg.baseUrl', 'cfg.baseUrlHint'), field('issuer', 'cfg.issuer', 'cfg.issuerHint'), field('clientId', 'cfg.clientId', 'cfg.clientIdHint'),
                h('div', { className: 'wb-setting-row' },
                  h('div', { className: 'wb-setting-label' }, t('cfg.openBrowser')),
                  h('div', { className: 'wb-setting-control' },
                    h('button', { type: 'button', className: 'wb-switch', role: 'switch', 'aria-label': t('cfg.openBrowser'), 'aria-checked': saved ? saved.openBrowser : true, disabled: locked, onClick: toggle }))))),
              h('div', { className: 'wb-settings-foot', 'data-dirty': String(dirty) },
                h('span', { className: 'wb-settings-foot-msg', role: 'status', 'aria-live': 'polite', 'data-tone': msg && tone ? tone : undefined, title: status || undefined }, status),
                h('button', { type: 'button', className: 'wb-btn', disabled: locked || !dirty, onClick: () => { say(''); setForm(saved); } }, t('cfg.undo')),
                h('button', { type: 'submit', className: 'wb-btn wb-btn-primary', disabled: locked || !dirty || Boolean(clientIdMessage) }, t(busy ? 'cfg.saving' : 'cfg.save')))));
        }
        const SettingsEntry = ({ view }) => view === 'summary' ? t('cfg.summary') : h(ConnectionSettings);
        SettingsIcons.registerSettingsIcon(ctx, '@ai4a/account', function SettingsIcon({ size = 20 } = {}) { return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('circle', { cx: 11, cy: 8, r: 3.5 }), h('path', { d: 'M4.5 20v-1a6.5 6.5 0 0 1 11.2-4.5M15.5 18.5l2 2 3.5-4' })); });
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: '@ai4a/account', order: 160, locale: NS,
          label: () => t('meta.title'),
        }, SettingsEntry));
        ctx.slots.inject('workbench.component.settings', () => ctx.slots.register({ name: 'workbench.component.settings', key: ROW_ID, locale: NS }, SettingsEntry));
        for (const bundle of BUNDLES) ctx.slots.inject('plugins.row.config', () => ctx.slots.register({ name: 'plugins.row.config', key: bundle + '#' + ROW_ID, locale: NS }, SettingsEntry));
        // Balance under the composer and the AI2E account page (the former ai2e-balance component).
        Balance.apply(ctx);
      },
    };
  },
});
