# ai2e-auth（@ai4a/account）

ai2e 组件：用 AI4A 账号（Casdoor OIDC）登录，并由此授权 ai2e MCP；侧栏账号菜单显示昵称、邮箱和 ai2e 余额，并可一键创建 ai2e API Key、写入 DSH 模型线路。对应 Linear [A4A-2116](https://linear.app/ai4e/issue/A4A-2116)。要求 DSH 0.2.1-rc.4 至 0.4 之前（`engines.dsh: ">=0.2.1-rc.4 <0.4.0-0"`，上限与其他组件一致；下限放宽到桌面版 rc.4；已在 rc.3、rc.5 验证，rc.4 隔离实例已验证加载、账号入口与登录授权链接，真实登录未验证）。`package.json` 的 `peerDependencies` 必须声明本组件导入的 `@deepseek-ai/*` 包（`link:` 组件只有这样才能解析到 DSH 自带的包，`npm run check` 会检查）。

密钥创建与模型线路独立：`key.create` 校验当前用户的计费 / 有效订阅分组及 `user_create_api_key` 权限，以用户填写的名称写入既有 MCP `body.name` 契约。没有模型线路协议的类别（如 typesafe 或 ai2e 未登记的平台）、同分组已有线路均不阻止再创建密钥。`agent.open` / `routes.add` 保留原有添加线路行为。

创建表单只提供实际提交的名称、供应商、分组、预算，以及折叠的 5 小时 / 日 / 周限额。预算和窗口限额通过既有更新契约写到创建返回的精确 Key ID，不按分组猜测。限额或后续列表 / 模型同步失败时明确报告部分成功，保留服务端密钥，不重复创建或回滚删除。IP 限制与有效期没有已验证写入契约，仅显示简洁的能力提示；编辑表单不再展示丢弃的名称、分组、IP 或有效期草稿。所有密钥值仅在 Host 内处理，响应白名单不包含密钥。

同步失败会冷却 30 秒后允许下一次列表同步，分组 / 状态变化也会清除旧失败。创建后最多尝试 3 次同步，更新后的缺失线路最多额外尝试 2 次；不支持的协议不自动循环。密钥行的「重试同步」通过 `key.sync` 对已有精确 Key ID 重试模型导入；不会重新创建、更新或删除服务端密钥，也不删除其他线路。仍失败时保留密钥与重试入口，不要求刷新页面。

## 安装与使用

随 ai2e 组合包一起安装：`node plugins/ai2e/bootstrap.mjs`（见 [plugins/README](../README.md)），在 DSH「插件 → ai2e → 包含的组件」里开关。若之前单独安装过 `ai4a-dsh-account` 插件包，请先卸载该插件包再启用本组件（不必先退出登录），避免两个账号菜单同时存在。组件首次启动时把旧包保存的登录与 Key 记录迁到自己的键名下（见「数据与命名」），已登录的账号与已添加的线路继续有效。

侧栏账号菜单注册在 DSH 的 `settings.launcher` 单值插槽上，优先级 `-100`，比官方账号菜单（未设优先级）小，因此显示本组件的菜单；组件不修改 DSH 内置组件。在组件列表里停用本组件后，官方账号菜单自动回来。原有手动配置的 ai2e 模型不由本组件修改；组件只新增 `account-s2a-<分组ID>` 与 `account-s2a-<分组ID>-k<KeyID>` 线路。

**Host 代码更新须重载**：运行 `node plugins/ai2e/bootstrap.mjs --reload account` 或重启 DSH；首次安装后若服务端尚未就绪，菜单会自动重试读取状态。

**首次使用**：第一次打开 DSH 且尚未登录时，账号菜单自动展开一次（启动时的弹窗关闭后才展开）。标记存在 `$DSH_HOME/ai2e-account/onboarding.json`，每台机器只展开一次，重装插件不会重复；已登录过的用户不会展开。

打开侧栏底部「账号与设置」，点击「登录」：

1. **AI4A 账号登录（Casdoor OIDC）**：在 DSH 右侧内置浏览器打开 Casdoor 登录页（DSH 桌面版默认启用内置浏览器；网页版默认关闭它，此时改用系统浏览器，没有打开的对话时也一样）；登录后菜单显示昵称、邮箱。
2. **ai2e 授权（令牌交换）**：登录成功后，插件用这次登录的 ID Token 向 ai2e 的 MCP 令牌端点换取授权（RFC 8693 token exchange，`grant_type=urn:ietf:params:oauth:grant-type:token-exchange`、`subject_token_type=…:id_token`），直接得到普通用户、**读写**的 MCP 授权和 refresh token，不打开 ai2e 页面；ai2e 按 Casdoor 账号（issuer + sub，其次已验证邮箱）找到对应用户，没有时按站点注册规则自动建号。前提是 ai2e 在 discovery 的 `grant_types_supported` 中列出 token exchange，即服务端配置了 `MCP_TRUSTED_OIDC_AUDIENCES`（包含 DSH 的 Casdoor 客户端 ID，见下文「配置」）；ai2e 只接受 15 分钟内签发的 ID Token，插件只在内存中保留最近一次登录或刷新得到的 ID Token（10 分钟内使用），过期时先用 Casdoor refresh token 刷新取新的 ID Token。
3. **回退：ai2e MCP 授权页**：ai2e 未开启令牌交换、或交换被拒（站点关闭注册、拿不到新 ID Token 等）时，改为打开 ai2e 的 MCP 授权页。请选择普通用户（user），并把「操作权限」从默认的「只读」改为**「读写」**，以便自动添加模型线路；只读授权也能显示余额。若跳过或失败，菜单提供「授权 ai2e」重新发起（同样先尝试令牌交换）。

走授权页时两步共用同一个浏览器标签页：Casdoor 回调到本机后，该请求暂不返回，待 ai2e 授权链接生成后直接 302 跳转过去，因此授权结束时只留下 ai2e 的回调页。令牌交换成功或 20 秒内未拿到 ai2e 链接时，该页显示「已收到授权码」提示。

登录页未自动打开时，菜单内提供「打开登录页」链接。每次登录等待 5 分钟，超时后重新点「登录」。ai2e 授权页不允许嵌入网页版的内置浏览器，需要这一步时请点菜单里的链接在新窗口打开。退出会先移除本机保存的 ai2e 与 AI4A 登录授权，并分别尝试服务端撤销；服务端结果不能确认时不表示远端授权已失效。设置入口在未登录或登录失败时也可用。

### 退出登录与网站撤销

账号菜单点击「退出登录」先在菜单内展示影响说明，可选择「保持登录」取消（不发送退出请求），或「在本机退出登录」确认。确认只调用现有退出操作：移除本机 AI4A 与 ai2e 登录授权并尝试远端撤销；无法确认撤销时显示警告，不保证远端访问已失效。API Key 与模型线路保留且可能继续可用，浏览器网站会话、Linear 与连接器的独立凭据均不清理。

在账号网站撤销访问权限、在 ai2e 删除 API Key、在「设置 → 模型」移除线路是不同操作；仅移除线路不会撤销服务端 Key。账号菜单不提供独立的网站撤销、删除 Key 或删除线路按钮，也不新增对应接口。

### 自动创建 API Key 并添加模型线路

授权 ai2e 后，账号菜单出现「API 管理」，点击打开独立的「AI2E 账户」页（主区页面，没有侧栏入口，见下文）；侧栏左下角账号按钮的副标题是「更多」，在「密钥」标签里创建、预算和删除密钥；创建密钥时选 Agent 协议，插件对每个所选分组：

1. 调用 MCP `user_create_api_key`（带随机 `idempotency_key`，名称 `DSH · <分组名>`）创建一个属于当前用户、绑定该分组的 API Key，并把 Key 的 ID 记在凭据记录 `account/keys` 中；
2. 用新 Key 请求 `GET /v1/models` 读取该分组可用的模型；
3. 把 Key 写入 DSH 凭据库，引用名 `ACCOUNT_S2A_<分组ID>_API_KEY`；
4. 经 DSH settings 服务向 `llm-pi-ai` 写入线路 `account-s2a-<分组ID>`（显示名 `AI2E · <密钥名>`）：

**Agent 协议不固定**：可选的协议来自用户在 ai2e 可用的分组（`user_list_groups` 及有效订阅分组），按每个分组实际接受的协议列出（与 ai2e 网站「使用密钥」对话框给出的客户端一致）。创建密钥时先选供应商与分组，「Agent 协议」只列出该分组接受的协议（默认第一个，只有一个时不可改）；`key.create` 带上 `protocol`，随后的同步以所选协议写入线路：

| Agent 协议 | 线路 `api` | `baseURL`（Antigravity 分组） |
|---|---|---|
| Claude | `anthropic-messages` | `https://ai2e.ai4a.dev`（同左，`/v1/messages` 按分组平台转发） |
| Codex | `openai-responses` | `https://ai2e.ai4a.dev/v1` |
| Chat Completions | `openai-completions` | `https://ai2e.ai4a.dev/v1` |
| Gemini | `google-generative-ai` | `https://ai2e.ai4a.dev/v1beta`（`…/antigravity/v1beta`） |

| 分组平台 | 接受的协议（第一个为默认） |
|---|---|
| anthropic | Claude、Codex（`claude_code_only` 分组只接受 Claude） |
| openai | Chat Completions、Codex；分组开启 `allow_messages_dispatch` 时另有 Claude |
| gemini | Gemini、Codex |
| antigravity | Claude、Gemini、Codex |
| grok、kimi、zhipu、deepseek、minimax 等 OpenAI 兼容平台 | Chat Completions、Claude、Codex |
| composite | Claude、Codex、Chat Completions |
| typesafe 及 ai2e 未登记的平台 | 无（可创建密钥，但不写模型线路） |

账号菜单「添加模型线路」和网站上新建 Key 的自动导入使用分组的默认协议；所选协议只在本次运行内记住，插件在同步前重启时退回分组默认协议。不在分组协议列表里的协议以 `PROTOCOL_UNAVAILABLE` 拒绝，不会创建 Key。密钥列表的「Agent 协议」列显示该 Key 线路实际使用的协议。

**模型参数**：手工声明的线路不会继承 DSH 内置模型目录，只写 `id`/`name` 时模型会被当成“非推理、默认参数”的模型，新版 Claude 会因请求带 `temperature` 被拒。因此插件为每个模型从 DSH 已安装的 pi-ai 内置目录（按模型 ID 系列选择 `anthropic`/`openai`/`deepseek`/`google`，无法识别时按分组平台）补上：推理等级 `reasoningEfforts`、输入类型 `input`、`contextWindow`/`maxTokens`，以及协议相同时 DSH 允许写入的 `compat` 开关（如 `forceAdaptiveThinking`、`supportsTemperature: false`）。匹配顺序：精确 ID → 去掉发布日期后缀（`gpt-5.4-2026-03-05` → `gpt-5.4`）→ 同系列较早版本（`claude-fable-5-2` → `claude-fable-5`）→ 未知 Claude 系列按同代 Opus（`claude-mythos-5-2` → `claude-opus-5`）。仍未匹配的 Claude 模型至少设置 `supportsTemperature: false`；其他未匹配模型按非推理模型处理（可正常对话，但没有推理等级可选）。目录读取失败时退回只写 `id`/`name`，不影响添加。

**同步模型能力与上下文**：新密钥创建线路时自动从已安装的模型目录补齐思考等级；已有、启用的绑定密钥在同步时也更新模型元数据，无需删除重建或手动点击。未知模型不会虚构思考等级。普通对话模型按本地策略设置 `contextWindow: 600000`，优先于目录和 Codex 清单；旧版本写入的 `60000000` 在下次同步时改为 `600000`（分组已不在列表里、或认不出绑定密钥的线路也会改），其他已有窗口保持不变；图像生成、Review 等可识别的专用模型（目录标注，或 ID 含 `image` / `review` 段，如 `gemini-2.5-flash-image`、`codex-auto-review`）保留原窗口；早先误设的 60M 在下次同步时撤回。600K 是本地配置覆盖，不代表上游服务承诺的真实容量。同步保留线路协议、地址、凭据引用和本地启停配置。

**Codex 分组只提供官方清单里的模型**：ai2e 的 OpenAI 分组是 ChatGPT 账号上的 Codex，上游会拒绝官方 Codex 清单（`codex-rs/models-manager/models.json`）之外的模型（「not supported when using Codex with a ChatGPT account」）。创建与同步线路时只保留清单内的模型；清单读不到，或过滤后一个不剩时，保留原列表。

Key 只存于凭据库，不进入 `cordis.patch.yml`、插件配置或 Client；线路配置只记录引用名。写入即时生效，可在输入框模型选择器中直接选用，也可在「设置 → 模型」中调整模型列表或推理等级。任一步失败时回滚：删除已存的凭据并调用 `user_delete_api_key` 删除刚创建的服务端 Key，菜单逐个分组显示结果。第 2 步被 ai2e 的 Key 网关拒绝时报告原因：`INSUFFICIENT_BALANCE`（按量计费分组余额 ≤ 0）、`SUBSCRIPTION_REQUIRED`（订阅分组没有生效订阅）、`USAGE_LIMIT_EXCEEDED`（订阅本周期额度用完）、`GROUP_UNAVAILABLE`；其他失败为 `MODELS_UNAVAILABLE`。线路已存在的分组会被跳过，不会重复建 Key。

创建 Key 需要读写授权；只读授权时菜单提示并提供「授权 ai2e」重新授权。每次添加都会新建 Key；DSH 中已有线路的分组会被跳过。

「设置 → 模型」页底部（官方插槽 `settings.models.footer`）显示一条说明：「AI2E ·」开头的线路由本组件添加，名字是 AI2E 密钥的名字，跟随密钥。没有放在每张卡片标题下方，是因为卡片插槽 `settings.models.provider-card` 每个 key 只渲染一个注册者，会与同样注册在 `llm-pi-ai` 上的其他插件（如 dsh-model-think-level 的请求头设置）互相遮挡。

**Key 与 ai2e 网站同步**：插件添加的线路跟随它使用的 ai2e Key，`account/keys` 记录插件创建的 Key ID（`keys`）以及每条线路使用的 Key（`routes`，线路 → Key ID）。

- 在「ai2e 账户」页的「密钥」标签删除 Key：调用 `user_delete_api_key` 删除 ai2e 上的 Key（已不存在的按已删除处理），再删除使用它的线路与凭据库中的 Key。需要读写授权。
- 在 ai2e 网站删除 Key：授权 ai2e 后、刷新账号资料时，以及打开「密钥」标签时，插件读取完整 Key 列表（`user_list_api_keys`），移除 Key 已不存在的线路及其本地 Key。列表读取不完整或正在添加线路时不做同步。没有记录绑定的旧线路，按分组里插件创建（记录中或名称以 `DSH · `、`DeepSeek Harness · ` 开头）的 Key 补记绑定；分组里还有其他 Key 时保留线路。
- 在 ai2e 网站新建 Key：同一次同步中，每把未被线路使用、状态为启用、平台受支持的 Key 各写一条线路：分组还没有线路时，ID 最小的 Key 用分组线路 `account-s2a-<分组ID>`（显示名 `AI2E · <密钥名>`），其余 Key 用 `account-s2a-<分组ID>-k<KeyID>`（凭据 `ACCOUNT_S2A_<分组ID>_K<KeyID>_API_KEY`，显示名 `AI2E · <密钥名> · <Key 名>`，Key 名去掉 `DSH · ` 前缀）。Key 经 MCP `user_reveal_api_key`（ai2e 只对读写授权开放，每次调用都记审计）读出明文，按上面第 2–4 步读模型、存凭据、写线路，并在 `account/keys` 记下线路 → Key 绑定（不计入插件创建的 Key，删除线路时不会删网站上的 Key 以外的东西，删除 Key 仍走「密钥」标签）。读不到模型（余额不足、无有效订阅等）的 Key 不写线路，本次运行内不再重试；ai2e 没有该工具或授权只读时跳过。
- 退出登录移除本机 ai2e 与 Casdoor 登录授权，并尝试远端撤销；不删除线路和 API Key，不退出浏览器中的站点会话，也不清理 Linear 或连接器的独立凭据。再次登录后照常同步。不再需要的 API Key 应在「密钥」标签删除；只删除模型线路不等于撤销服务端 Key。

### 同步边界（不是通用双向配置同步）

- 「AI2E 账户」的启用状态、预算与 5 小时 / 日 / 周限额只提交 MCP 已支持的 `status`、`quota`、`rate_limit_5h/1d/7d`。写入成功后立即重读网站 Key 列表并同步线路，响应含 `updated`、可用的列表回读及 `sync.status`；写入成功而刷新失败时仍明确报告同步失败，不重新提交写入。
- 网站改名按 `account/keys` 的线路 → Key ID（或每 Key 线路的 ID）投影到线路显示名，重名加 Key ID；只改显示名，不替换本地模型、协议、URL 或其他 provider 字段。
- 本地别名、模型 ID、模型参数及 base URL 属于 DSH 配置，没有对应的通用上游写入契约。不能把装饰后的 displayName 解析成网站改名；通用设置编辑不能全部映射到上游。网站名称会在下次可信同步时重新投影。
- DSH 的公开 `settings/document-updated` 是保存后的通知，不是保存前拦截器。仅模型命名空间触发 150ms 合并刷新；同步自身产生的通知、未登录、正在创建与卸载状态不会递归调度。刷新仍只从网站投影，不把普通设置编辑反推为远程操作。
- 本地删除线路不会删除远程 Key；完整同步仍可能重新导入该 Key。远程删除只发生在明确的「删除密钥」操作（创建失败回滚仅删除刚创建的 Key）。列表不完整、失败或达到分页上限时不据此裁剪线路。

## 配置

在 DSH「插件 → ai2e → 包含的组件 → ai2e-auth → 配置」修改（保存经 DSH 配置编辑器写入 profile 并重新加载本组件，地址变化后需重新登录），也可直接写在 `cordis.patch.yml`。默认值即正式环境，`index.js` 与 `cordis.patch.yml` 保持一致：
- `identity.issuer`：Casdoor 签发方地址（与其 OIDC discovery 中 `issuer` 完全一致），默认 `https://account.ai4a.dev`。
- `identity.clientId`：Casdoor 中为 DSH 创建的**公开客户端** ID（Token 认证方式 `none`，回调地址 `http://127.0.0.1/callback`；Casdoor 按 RFC 8252 接受本机任意端口），默认 `9add067a62984a0f06c67c9fc438ab46`（应用 `admin/app-dsh`）。不需要、也不应配置 client secret。
- `baseUrl`：ai2e 源站，默认 `https://ai2e.ai4a.dev`。
- `openBrowser`：登录时是否自动打开登录页，默认开启。
- `timeoutMs`：一次登录最多等待的毫秒数，默认 `300000`（5 分钟）。

所有地址只接受 HTTPS；仅 `localhost`/`127.0.0.1` 本机开发地址允许 HTTP。`cordis.patch.yml` 预置的是**正式环境**（Casdoor `https://account.ai4a.dev`，组织 `ai4a`、公开应用 `app-dsh`；ai2e `https://ai2e.ai4a.dev`）。Casdoor 与 ai2e 的部署及配置脚本（`prod-casdoor/`、本地联调用的 `local-casdoor/`、`local-ai2e/`）保留在原仓库 [AI4Alpha/ai4a-dsh-account](https://github.com/AI4Alpha/ai4a-dsh-account)，不随组件分发。本地联调时把配置改回 Casdoor `http://localhost:8000`、ai2e `http://localhost:8080` 及本地客户端 ID。

身份层：Authorization Code + PKCE S256、随机 state 与 nonce，换取令牌时不发送 client secret 或 Authorization 头；ID Token 用签发方 JWKS 验签（RS/ES 系列），并校验 iss、aud/azp、exp/nbf、nonce 与 sub，刷新时拒绝 sub 变化。只保存昵称、邮箱、sub 等展示字段。身份授权保存在凭据键 `account/identity`，ai2e MCP 授权保存在 `account/ai2e`，二者独立刷新与撤销。

ai2e 层使用主线 ai2e 的 MCP OAuth，scope 为 `mcp`：先用 Casdoor ID Token 做 RFC 8693 令牌交换（每次注册一个公开客户端，授权与 refresh token 绑定该客户端；同一客户端再次交换时 ai2e 替换旧授权），不可用时走授权码 + PKCE。只把 ID Token 发给 ai2e 的令牌端点，Casdoor access / refresh token 不离开本机。调用 MCP `user_get_profile` 读取余额；用户在菜单中勾选分组后调用 `user_list_groups`、`user_create_api_key`（失败回滚时 `user_delete_api_key`）；同步时调用 `user_list_api_keys`，为网站新建的 Key 写线路时调用 `user_reveal_api_key`，在「密钥」标签删除 Key 时调用 `user_get_api_key`、`user_delete_api_key`；内置浏览器免登录打开 ai2e 页面时调用 REST 接口 `POST /api/v1/mcp/login-ticket`（同一 MCP 授权）。不调用任何管理员工具。

本机地址（localhost/127.0.0.1）的请求直连、不经代理；其余请求沿用 DSH 共享 dispatcher（含代理）。

其他组件在 Host 端经 Cordis 服务 `workbenchIdentity`（`lib/identity-port.js`，`ctx.provide` 注册，A4A-2200）取用身份令牌：`ctx.get('workbenchIdentity')?.accessToken({ force })` 返回当前 Casdoor access token，内部即 `IdentityController.validGrant()`，快过期时在凭据锁内刷新；`force: true` 强制刷新（收到 HTTP 401 后用一次）；未登录或授权已撤销时以 `LOGIN_REQUIRED` 拒绝。该服务没有 `@Remote` 方法，不进入 Client；调用方只能在 Host 端使用令牌，不得写入配置、日志或发往浏览器。部署面板的 HTTP 接口认证可使用此服务（见[部署面板](../config-board/README.md)）；独立的 PolyBot 规则组件已移除，现有本地规则与历史数据不清理。

其他组件在 Host 端经 Cordis 服务 `workbenchAi2e`（`lib/ai2e-port.js`，`ctx.provide` 注册，A4A-2137）读写当前用户自己的 ai2e 数据，令牌不交出：`base()` 返回 ai2e 源站；`session(fn)` 在一个 MCP 会话里调用 `fn(client)`，授权被拒时刷新一次再重跑（`fn` 须可重复执行），未登录或未授权 ai2e 时以 `LOGIN_REQUIRED` 拒绝；`client.read(name, args)` 只放行个人只读工具（`user_get_profile`、`user_get_platform_quotas`、`user_list_groups`、`user_list_api_keys`、`user_get_api_key`、`user_list_usage`、`user_get_usage_stats`、`user_get_dashboard`、`user_list_subscriptions`、`user_get_subscription_summary`，以及 ai2e 插件 ai4e-mcp 声明的 `user_list_subscription_plans`、`user_list_payment_orders`，站点未启用该插件时调用失败）；`client.updateKey(id, body)` 只能改本人 Key 的 `status`（active/inactive）、`quota`、`rate_limit_5h/1d/7d`，只读授权时以 `WRITE_PERMISSION_REQUIRED` 拒绝；`client.writable()` 报告授权是否为读写；`groups()` / `open(groupIds)` 即账号菜单的「添加模型线路」（建 Key + 写线路）；`ownedKeyIds()` 返回 DSH 持有的 Key ID（本组件创建的，及线路正在使用的）；`deleteKey(id)` 删除本人 Key 及使用它的线路；`syncRoutes(keys)` 按完整 Key 列表同步线路（移除 Key 已删除的线路、为网站新建的 Key 添加线路），返回 `{ removed, added }`；`webLogin(href)` 为 ai2e 页面 `href` 申请一次性免登录链接（用本组件的 MCP 授权调用 `POST /api/v1/mcp/login-ticket`，body 为站内路径 `{ redirect }`，取返回的 `login_url`，它必须仍在 ai2e 源站；收到 401 时刷新授权重试一次），ai2e 没有该接口或拒绝此授权（只读）时以 `UNSUPPORTED` 拒绝，链接约一分钟内有效、只能用一次，只交给内置浏览器。读取工具另放行 ai4e-mcp 0.2.0 起声明的 `user_get_usage_by_key`。建 Key 的其他入口和全部管理员工具都不可达。该服务同样没有 `@Remote` 方法，不进入 Client。ai2e 余额组件的「ai2e 账户」页使用此服务。

服务端须部署支持 MCP OAuth 的 ai2e 版本并配置 `MCP_PUBLIC_URL=https://ai2e.ai4a.dev/api/v1/mcp`，然后重建/重启服务。只登录 Casdoor 即授权 ai2e 还需要 ai2e 支持 RFC 8693 令牌交换的版本，并配置 `MCP_TRUSTED_OIDC_AUDIENCES` 包含 `identity.clientId`（默认 `9add067a62984a0f06c67c9fc438ab46`），且 ai2e 后台的 OIDC 登录指向同一 Casdoor issuer；未配置时自动回退到授权页。未启用时 discovery 返回 HTTP 503，插件提示管理员启用；插件不会修改服务器。请在站点确认所授权限。

OAuth 使用 PKCE S256、随机 state 和仅绑定 127.0.0.1 的临时 HTTP 回调。浏览器必须与 DSH Host 位于同一台机器；远程部署的 Host/手机浏览器不支持此 loopback 登录。登录等待默认为三分钟。

令牌通过 DSH credentials 保存，不写入插件配置、不发送至 Client。重新打开 DSH 后读取既有授权，必要时刷新令牌。退出先删除本地凭据，再尝试服务端撤销；撤销失败会明确提示。本组件不会撤销此前独立创建的 API Key，也不会退出站点浏览器会话。

## 广告位

ai2e 广告位（`workbenchAds.AdSlot`，Carbon 与云服务器推广同框轮播，Linear FDE-8）只放在「AI2E 账户」页末尾（placement `ai2e-account`）；账号菜单弹窗和输入框下方不放。ai2e 没有提供服务或没有可显示的内容时都不显示。

## 停用与恢复

停用本组件或运行 `bootstrap.mjs --uninstall` 不删除组件添加的模型线路、本地 Key 和 ai2e 中的 Key，也不撤销服务端授权；需要时先在账号菜单退出登录（撤销授权），再在「设置 → 模型」删除「AI2E ·」开头的线路。停用后官方账号菜单自动恢复。

## 兼容性说明

- **官方账号组件**：DSH Desktop 的原生欢迎/启动流程会调用官方账号 Host 的 account/getState，本组件不停用任何官方账号组件，只用插槽优先级替换侧栏菜单；官方 DeepSeek 账号的模型路由与其他入口保持原样。卸载清理使用 Cordis effect disposer，并取消和等待进行中的资料请求。桌面行为需要实际启动验收，不能以单元测试代替。
- **模型插件的认证注入**：已安装的 dsh-model-think-level 会包装全局 fetch，按同 origin 注入模型凭据，路径不匹配时也可能回退命中。若 OAuth 与模型接口共用站点，public token 请求会被加上模型 Authorization，服务端报 INVALID_CLIENT_AUTH。本组件全部账号请求改用 undici 的模块 fetch，不经过全局包装，共享 dispatcher（含 DSH 代理）仍生效。组件不自带依赖（ai2e 用 `link:` 链接组件，不安装组件自己的依赖），undici 从运行中的 DSH 安装解析（`lib/runtime.js`），仓库内测试时落到仓库根的 `node_modules`；MCP 资料请求只携带本组件自己的 OAuth access token。不停用或修改模型插件，不使用其私有 bypass API。
- **ai2e 资料结构**：主线 ai2e management MCP 的工具结果为 content[].text JSON → http_status/result → code/data → 用户资料。插件按此逐层解析，兼容直接 structuredContent/data；只保留邮箱、用户名、余额等字段（含零余额）；未知结构和失败包装报脱敏错误，不静默显示空资料。
- **余额刷新**：打开账号菜单即刷新余额（15 秒内不重复请求）。Host 为资料附带获取时间，界面始终保留最新一份，乱序到达的旧回复不会覆盖新余额；登录、退出、取消、授权变化前发出的回复一律丢弃。
- **MCP 会话**：ai2e 的 MCP 是无状态的 Streamable HTTP，握手（`initialize` + `notifications/initialized`）不改变任何回复。对同一服务器，本进程第一次连接先不握手、直接发只读的 `tools/list` 探测：有回复即记为无状态，之后的会话直接调用工具，每个会话少两次往返；被拒（非 401/503）则记为有状态，照常握手。工具列表按 access token 缓存 5 分钟，写权限检查不再单独请求。无状态服务器以后拒绝无会话请求（HTTP 400/404）时，下次重新探测。
- **凭据存储**：令牌响应缺少 refresh_token 时不写入 undefined 字段，避免被严格 JSON 凭据存储拒绝。

## 登录失败诊断

浏览器回调页仅表示收到授权码，不表示令牌交换或凭据保存成功，请返回账号菜单查看最终状态。失败时菜单显示可复制的脱敏诊断（阶段、错误码、失败环节及可用的 HTTP 状态），不显示服务器原始响应、授权码或令牌。`exchange` 表示令牌交换阶段，`commit` 表示本机凭据保存阶段。保存失败的 `STORAGE` 不证明远端授权已撤销或本机一定未写入；持久化结果按 `unknown` 处理，不自动再打开授权页，也不凭失败回执删除或撤销可能已保存的授权。反馈问题时提供这条诊断即可，不要发送地址栏中的 code/state 或凭据文件。

## 文件

| 路径 | 作用 |
|---|---|
| `index.js` | Host 入口：Config、`workbenchAccount` Remote 服务（含连接设置读写）与授权流程注册 |
| `lib/identity.js` | Casdoor OIDC 登录、ID Token 验签与刷新 |
| `lib/oauth.js` | ai2e MCP OAuth、本机回调、MCP 客户端 |
| `lib/account.js` | ai2e 授权的保存、刷新、撤销与余额读取 |
| `lib/session.js` | 登录编排（令牌交换，回退授权页）、同一标签页跳转、授权后同步线路、退出 |
| `lib/models.js` | 分组列表、创建 Key、写入与清理模型线路 |
| `lib/model-catalog.js` | 从 DSH 内置 pi-ai 目录补全模型参数 |
| `lib/runtime.js` | 从 DSH 运行时解析组件不自带的模块（undici、pi-ai 目录） |
| `lib/identity-port.js` / `lib/ai2e-port.js` | Host 专用服务 `workbenchIdentity`、`workbenchAi2e` |
| `lib/migrate.js` | 首次启动把旧独立插件包的凭据记录迁到 `account/<id>` |
| `client.js` | 侧栏账号菜单、组件配置页与「设置 → 模型」页底部说明（无构建步骤，源码即产物） |

## 数据与命名

| 用途 | 名称 |
|---|---|
| Remote 服务 | `workbenchAccount`（`account` 已被 DSH 官方账号服务使用） |
| 凭据记录 | `account/identity`（Casdoor 登录）、`account/ai2e`（ai2e MCP 授权）、`account/keys`（本组件创建的 ai2e Key ID 与线路 → Key 绑定） |
| 模型线路 / Key 引用 | 分组线路 `account-s2a-<分组ID>` / `ACCOUNT_S2A_<分组ID>_API_KEY`，显示名 `AI2E · <密钥名>`；同分组的其他 Key `account-s2a-<分组ID>-k<KeyID>` / `ACCOUNT_S2A_<分组ID>_K<KeyID>_API_KEY`，显示名 `AI2E · <密钥名> · <Key 名>`；ai2e 中的 Key 名 `DSH · <分组名>` |

旧独立插件包 `ai4a-dsh-account` 使用 `ai4a-account/identity`、`dsh-account/sub2api`、`ai4a-account/keys`，本组件改名 ai2e 之前把 MCP 授权存在 `account/sub2api`：组件首次启动时把这些记录迁到新键名（新键已有记录时以新的为准）并删除旧记录，已登录用户无需重新授权。旧包添加的 `ai4a-s2a-<分组ID>` 线路仍视为「已添加」，同样跟随 ai2e Key 同步。

## 检查

```bash
(cd plugins/account && npm run check && npm test)
(cd plugins/account && npm run smoke)   # 需在已安装 DSH 的机器上：scripts/smoke-*.mjs 用 DSH 自带运行时加载 Cordis 与凭据存储
```

协议测试使用本机 mock 服务和假凭据，覆盖 PKCE/state、取消、刷新轮换、退出竞态、建 Key 回滚、Key 删除与线路同步；不能代替真实服务端授权、DSH 重启后保持登录、界面渲染与停用恢复，这些需要在 DSH 中用真实账号验收。

## 参考

- 需求：[A4A-2116](https://linear.app/ai4e/issue/A4A-2116)
- 原仓库与历史版本：[AI4Alpha/ai4a-dsh-account](https://github.com/AI4Alpha/ai4a-dsh-account)（v0.0.1–v0.0.3 以独立插件包发布）
- ai2e 服务端基于上游 sub2api：https://github.com/Wei-Shaw/sub2api

## 余额与 AI2E 账户（原 ai2e-balance，已并入本组件）

**输入框下的余额**：当前 API Key 设了限额显示 API 额度条；未设限额且属于订阅分组显示今日订阅额度条；否则显示钱包余额。点开弹层：订阅日/周/月额度与重置时间、到期时间、API 限额（没设限额的 Key 不显示这一块）、钱包余额与「充值」，标题下是更新时间，底部「更多信息」打开「AI2E 账户」页。余额每 60 秒、每轮对话结束后刷新。钱包余额取自本组件的 ai2e 授权（`user_get_profile`），读不到时按原因提示：未授权、读取失败、账号组件未连接这条线路的站点。

**「AI2E 账户」页**（主区页面，面板 id `@ai4a/account:ai2e`，不在设置里、没有侧栏入口；由账号菜单的「API 管理」或余额弹层的「更多信息」通过 `layout.selectPanel` 打开；没有布局服务时这两个入口不显示或无效）：

- **套餐**：当前套餐与到期时间；余额与「充值」同块右置；订阅卡片并排显示日/周/月额度；「更多套餐」打开 ai2e 购买页（DSH 内置浏览器，以账号登录身份免登录；站点禁止嵌入时在新窗口打开）。站点 `payment_enabled` 不为 true 时只提示支付暂不可用。
- **用量**：今天 / 7 天 / 30 天，服务端合计与按模型、按密钥、按天明细；套餐与余额扣减分开，价格未知的模型单独计数不显示为 $0。
- **密钥**：一把一行（名称、协议标签、状态、预算进度、启用开关、「预算」「删除」）；「创建密钥」选供应商、分组、Agent 协议、名称和可选预算 / 限额。同一分组只能有一把 DSH 密钥。

Host 路由（已认证）：`GET /api/ai2e.balance?provider=<id>[&force=1]`，`GET|POST /api/ai2e.account`（`view=overview|agents|usage`；`agent.update`、`agent.open`、`agent.delete`、`web.login`）。错误只返回固定原因，不转发上游信息。令牌与 Key 不进入浏览器。

可选配置（组件「配置」或 `cordis.patch.yml`）：`refreshSeconds`、`cacheSeconds`、`rechargeUrl`、`renewUrl`、`providers`、`plans`，见该文件内的注释。

**密钥与模型设置**：每把启用中的密钥对应一条模型线路，显示名是 `AI2E · <密钥名>`（密钥名是唯一标识；与已有线路重名时追加 `#密钥ID`）。创建密钥时加入，密钥停用后读取密钥列表时移除（线路和本地存的密钥），再启用时重新取回并加回，删除密钥时一并删除。早先以 `AI4A · ` 开头的线路在下次同步时改成 `AI2E · `。
