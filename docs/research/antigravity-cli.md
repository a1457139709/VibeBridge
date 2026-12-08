# 调研：Antigravity CLI 能支持哪些工作台功能

对应 [#455](https://github.com/a1457139709/VibeBridge/issues/455)，上级地图 [#434](https://github.com/a1457139709/VibeBridge/issues/434)。术语以 `plans/GLOSSARY.md` 为准。调研日期 2026-12-08。

**依据版本**：Antigravity CLI `1.5.26`（2026-12-08 发布的最新版）。

**标注**：「有来源支持」指官方文档、官方 changelog 或官方示例直接写明；「推断」指从这些资料推出，没有官方承诺；「未查到」指官方资料里没有找到。所有结论都没有经过真实运行确认。

## 结论

**按修改后的门槛，Antigravity CLI 仍然达不到。** 卡在「等待输入」和「注入」两项：

- **等待输入**：权限确认（工具审批）和产物审查（如 `/plan` 的实施计划）都没有 hook。只有模型用 `ask_question` 提问时，能用这个工具的 `PreToolUse` / `PostToolUse` 框出等待的开始和结束。
- **注入**：hook 只从 `~/.gemini/config/hooks.json`（全局，App、IDE 和 CLI 共用）、`<workspace>/.agents/hooks.json` 和已安装插件里加载。没有启动参数，也没有环境变量能只给工作台启动的这一次运行加上 hook。

「本轮结束」反而是调研过的 CLI 里最好的：`Stop` hook 直接带 `fullyIdle`，表示「所有后台命令和异步任务都已结束」；后台任务结束时还会唤醒 Agent，开始新的一轮。所以它满足原来的严格门槛，不需要降级。错误和取消也有区分（`terminationReason: ERROR / USER_CANCELED`）。会话 ID 是每个 hook 都带的 `conversationId`。

派发可以做，写法是 `/<skill名> 参数`。会话标题从终端标题拿不到：没配置标题脚本时 CLI 不改终端标题。

Antigravity CLI 和 Gemini CLI 不是同一套代码：它用 Go 写成，闭源，和 Antigravity 2.0 桌面应用共用一个 Agent 引擎。

## 来源与版本

Antigravity CLI **闭源**。官方仓库 [google-antigravity/antigravity-cli](https://github.com/google-antigravity/antigravity-cli) 只有 README、CHANGELOG、两个示例脚本和 issue 模板，没有源码，也没有 LICENSE 文件。本文依据官方文档、changelog 和示例。

| 简称 | 来源 | 固定方式 |
| --- | --- | --- |
| README | [antigravity-cli `README.md`](https://github.com/google-antigravity/antigravity-cli/blob/2e17111a93a71cc3f000fc7b1919e40083491fff/README.md?plain=1) | tag `1.5.26` = `2e17111a93a71cc3f000fc7b1919e40083491fff` |
| CL | [antigravity-cli `CHANGELOG.md`](https://github.com/google-antigravity/antigravity-cli/blob/2e17111a/CHANGELOG.md?plain=1) | 同上 |
| TITLE-SH | [`examples/title/title.sh`](https://github.com/google-antigravity/antigravity-cli/blob/2e17111a/examples/title/title.sh) | 同上 |
| HOOKS | [Hooks](https://antigravity.google/docs/hooks.md) | 文档无版本，2026-12-08 访问；[learning-index](https://antigravity.google/api/learning-index.json) 内容哈希 `c9b442c8a5d9d9a2` |
| REF | [CLI commands](https://antigravity.google/docs/cli/reference.md) | 同上，`74c9bbc55c1a72dc` |
| SET | [Settings](https://antigravity.google/docs/settings.md) | 同上，`727fd81a0333477e` |
| SL | [Status line customization](https://antigravity.google/docs/cli/statusline.md) | 同上，`e66948fb54e5a26a` |
| TTL | [Terminal title customization](https://antigravity.google/docs/cli/title.md) | 同上，`3f61bf00b521d07b` |
| CONV | [Managing conversations](https://antigravity.google/docs/cli/conversations.md) | 同上，`1e71dc9263e6d020` |
| SKILLS | [Agent skills](https://antigravity.google/docs/skills.md) | 同上，`684556a74f8a51aa` |
| PLUGINS | [Plugins](https://antigravity.google/docs/plugins.md) | 同上，`9364752cf31e2a33` |
| MIG | [Migrating from Gemini CLI](https://antigravity.google/docs/cli/gcli-migration.md) | 同上，`f584ae9ba456cc2e` |
| AUTH | [Authenticate](https://antigravity.google/docs/install.md) | 同上，`aa674f2c30c59da8` |
| BLOG | [Google 官方公告](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/)（2026-05-19） | 博客无法固定版本，2026-12-08 访问 |

说明：

- 文档页加 `.md` 即得 Markdown；「HOOKS L524」指 2026-12-08 取到的那份的第 524 行，内容哈希用来判断它后来是否改过。
- 「CL L145（1.5.22）」指 CHANGELOG 固定版本第 145 行，括号里是该记录所属版本。
- 文档站 [releases.json](https://antigravity.google/api/releases.json) 写的最新版是 `1.5.16`，落后于 GitHub 的 `1.5.26`，本文以 GitHub tag 为准。

## 1. 处理状态

Antigravity CLI 的官方事件机制是命令 hook，一共 6 个事件：`SessionStart`、`PreToolUse`、`PostToolUse`、`PreInvocation`、`PostInvocation`、`Stop`（HOOKS L116–L127）。每次输入都带 `conversationId`、`workspacePaths`、`transcriptPath`、`artifactDirectoryPath`、`modelName`、`lastUserInput`、`hookEventName` 和 `cwd`，字段用 camelCase（HOOKS L214–L237）。从 1.5.22 起还带 `rootConversationId`，子 Agent 里也带（CL L145），但 Hooks 文档里没写这个字段。**有来源支持**

Gemini CLI 的 11 个事件到这里只剩 6 个：没有 `BeforeAgent` / `UserPromptSubmit`、`Notification`、`SessionEnd`、`PreCompress` 这类事件。`agy plugin import` 也只转换 `PreToolUse`、`PostToolUse`、`Stop` 和启动时的 `SessionStart`，其他事件列为无法转换的警告（CL L476，1.5.5）。**有来源支持**

- **就绪**：`SessionStart` 在「新的对话会话开始时触发一次，在第一次调用模型之前」（HOOKS L109、L122）。**有来源支持**。这句话的意思很可能是：刚启动或 `/clear` 之后，要等用户提交第一条消息、模型被调用之前才触发，而不是一打开就触发。如果是这样，新面板在用户第一次输入前没有任何事件，按 `docs/processing-status.md` 会显示「异常」。**推断**。`SessionStart` 的输入里没有类似 `source` 的字段，分不出是启动、恢复还是 `/clear`（HOOKS L245–L249）。**有来源支持**
- **处理中**：`PreInvocation` 在每次调用模型之前触发，带 `invocationNum`（从 0 开始）（HOOKS L401–L411）。`PreToolUse` 和 `PostToolUse` 也能当作处理中的事实，两者用 `toolCall.id` 配对（HOOKS L297–L298，CL L486，1.5.4）。**有来源支持**。没有「用户提交了 prompt」的专门事件；Agent Plugins 1.1.0 格式的 `hooks.json` 里有 `UserPromptSubmit`，但 changelog 只说 `agy plugin validate` 会检查它（CL L110，1.5.23），没说 CLI 会执行它。**未查到**
- **等待输入（开始）**：
  - **权限确认**：**没有事件**。Hooks 文档的 6 个事件里没有通知或权限请求事件。`PreToolUse` 发生在工具执行之前，但它和权限提示谁先谁后、是不是每次都会弹提示，文档没说。**未查到**
  - **提问**：模型用 `ask_question` 工具提多选题（HOOKS L199–L200），所以 `PreToolUse(ask_question)` 可以当作开始等待。**推断**
  - **产物审查**：`artifactReviewPolicy` 默认 `asks-for-review`，Agent 请求审查实施计划这类产物时会停下来等（REF L202），这一步没有 hook。**未查到**
  - 对比：状态栏和标题脚本拿到的 JSON 里有 `tool_confirmation_pending` 和 `agent_state: reviewing`（SL L67、L76），但那是用户自己配置的显示脚本，不是 hook，见第 5 节。**有来源支持**
- **等待输入（解除）**：提问由同一个 `toolCall.id` 的 `PostToolUse(ask_question)` 解除。**推断**。权限确认没有开始事件，也就谈不上解除；拒绝后是否触发带 `error` 的 `PostToolUse`：**未查到**。
- **本轮结束**：**有来源支持，而且直接给出附属任务的情况。**
  - `Stop` 在执行循环结束时触发，`fullyIdle` 是必有字段：`true` 表示「Agent 完全结束，所有后台命令或异步任务都已完成」，`false` 表示还有后台任务在运行（HOOKS L513–L524）。
  - 后台任务、计时器或子 Agent 结束时会唤醒 Agent，开始新的一轮（CL L423，1.5.8；CL L200，1.5.19；CL L372，1.5.10）。所以 `fullyIdle: false` 之后，还会有新的 `PreInvocation`，以及一次新的 `Stop`。新一轮的 `Stop` 是否一定带 `fullyIdle: true`，文档没有逐字写明。**推断**
  - 映射建议：`Stop` 且 `fullyIdle: true` → 本轮结束；`fullyIdle: false` → 处理中。这和 Claude 的 `background_tasks` 判断方式一样，不需要降级。**推断**
  - 子 Agent（`invoke_subagent`）默认在后台运行（PLUGINS L52，「Automatic background delegation」），属于附属任务。**有来源支持**
  - 不确定的地方：dev server 这类常驻（daemon）后台任务。OSC 7501 终端状态和 ACP 的轮次都明确不把 daemon 任务算进去（CL L378，1.5.10；CL L270，1.5.15），但 `fullyIdle` 算不算 daemon 任务，文档只说「all background commands or asynchronous tasks」。**未查到**
- **异常**：**有来源支持。** `Stop` 的 `terminationReason` 区分 `NO_TOOL_CALL`、`ERROR`、`USER_CANCELED`、`MAX_INVOCATIONS`、`MAX_TOKEN_BUDGET_EXCEEDED` 等，出错时还带 `error`（HOOKS L522–L523）。所以出错能显示成异常，按 Esc / Ctrl+C 取消也能和正常结束分开。

`/btw` 旁支提问不运行用户和工作区的 hook（CL L792，1.3.3）。**有来源支持**

## 2. 会话

- **会话 ID**：每个 hook 输入都带 `conversationId`（HOOKS L224）。`agy --conversation <id>`、`-r` / `--resume <id>` 按 ID 恢复，`-c` / `--continue` 恢复最近一次（REF L138–L139；`-r` 别名见 releases.json 的 1.5.16 说明）。**有来源支持**
- **子 Agent**：hook 在子 Agent 里也会运行，输入带 `rootConversationId`（CL L145，1.5.22）。所以 `conversationId` 和 `rootConversationId` 不同的事件属于子 Agent，可以丢弃。**推断**（这个字段只在 changelog 里出现，Hooks 文档没写）
- **`/clear`（别名 `/new`）**：清空并重置当前对话（REF L22）。会开始一个新对话，因此应该在第一次调用模型前触发新的 `SessionStart`，带新的 `conversationId`。**推断**。没有 `SessionEnd` 事件。**有来源支持**
- **运行中 `/resume`（别名 `/switch`、`/conversation`）和 `/fork`**：`/resume` 在当前进程里切换到另一个已有对话（CONV「Resuming sessions」一节）；`/fork` 复制对话并「立即切换到新分支」（CONV「Forking workflow」第 3 步）。文档说 `SessionStart` 只在「新的」对话开始时触发，没说恢复旧对话会不会触发。**未查到**。最保守的做法是：等下一个 hook 带着新的 `conversationId` 到达，才认出会话变了，和 Gemini 的情况相同。**推断**
- **一个进程多个会话**：`/btw`、`/swarm`、子 Agent 会产生其他对话，但前台只有一个对话，没看到像 Copilot CLI 侧栏那样并排的多个前台会话。**推断**

## 3. 会话标题

**从终端标题拿不到。** 没有配置 `title` 命令时，CLI 不改终端窗口标题（TTL L13）。配置之后，标题是用户脚本的输出；官方示例脚本输出的是「表情 状态 | 目录名」（TITLE-SH L35），也不是会话标题。**有来源支持**

CLI 内部有会话标题：自动生成（CL L1169，1.1.21），也能用 `/rename` 改名（REF L47）。标题脚本和状态栏脚本拿到的 JSON 里有 `conversation_title`（SL L57；CL L1084，1.1.27）。但 hook 输入里没有标题字段。**有来源支持**。所以 `title(raw)` 应该始终返回 `undefined`，界面显示「未命名任务」。

## 4. 派发

**可以，写法是 `/<skill名> <参数>`。**

- 每个 skill 都会自动变成同名斜杠命令，例如 skill `deploy-staging` 对应 `/deploy-staging`（SKILLS「Slash command conversion」一节）。插件里的 skill 也用 `/<skill-name>` 显式调用（PLUGINS L41）。**有来源支持**
- 斜杠命令可以带参数：changelog 修过「斜杠命令的参数是粘贴进来的，命令收到的却是 `[Pasted text #N]` 占位符」的问题（CL L1339，1.1.11）。skill 文档本身没写参数怎么传给 skill。**推断**
- 运行中新加的 skill 要 `/skills reload` 或开新对话才出现（SKILLS 同一节）。**有来源支持**
- skill 名和内置命令重名时怎么处理：**未查到**。按 ADR 0017，派发不检查目标。
- 多行粘贴：在不支持 bracketed paste 的终端上，多行粘贴曾被拆成每行一次提交，已在 1.1.14 修复（CL L1269）。长粘贴会被折叠成 `[Pasted text #N]` 占位，但提交的是完整内容（CL L1375，1.1.9）。**有来源支持**
- 对应的定义写法：`writeSkillInvocation: (skill, args) => `/${skill} ${args}``，和 Claude、Gemini 一样。**推断**

## 5. 注入

**没有找到只对一次运行加载 hook 的官方方式。**

- hook 只从三个地方加载（HOOKS L25–L29；SET L140）：
  - 全局 `~/.gemini/config/hooks.json`：Antigravity App、IDE 和 CLI 共用（HOOKS L14、L28、L46），改它会影响用户所有的 Antigravity 会话，包括桌面应用。
  - 工作区 `<workspace>/.agents/hooks.json`：属于用户的项目文件。
  - 已安装插件里的 `hooks.json`：插件装在 `~/.gemini/config/plugins/` 或 `<workspace>/.agents/plugins/`（SET L142），安装就要写用户目录。

  **有来源支持**
- `~/.gemini/antigravity-cli/settings.json` 里的 `hooks` 键不会被加载（HOOKS L28；SET L140）。**有来源支持**
- 启动参数表里没有类似 `--settings`、`--plugin-dir`、`--hooks` 的参数（REF L127–L153）。**有来源支持**
- changelog 提到过一个文档里没有的 `--settings` 参数（CL L418，1.5.8；CL L282，1.5.14）。它的语义（替换还是合并用户设置）没有写明，而且就算能用，`settings.json` 本来也不加载 hook。**未查到**
- 没有找到能改配置目录的环境变量或参数（对比 Gemini 的 `GEMINI_CLI_SYSTEM_DEFAULTS_PATH`、Copilot 的 `--plugin-dir`）。**未查到**。改 `HOME` 会连带换掉用户全部配置（凭据在系统 keyring，README L64），不能用。**推断**
- 自定义 Agent 的 frontmatter 可以列 `hooks:`（CL L825，1.3.1），`--agent` 是单次参数（REF L136），但换 Agent 会换掉系统提示词和工具，改变 CLI 的行为。**推断**

**目录信任。** 工作区 `.agents/hooks.json` 要在用户信任这个目录之后才加载（CL L1489，1.1.1 修复了「信任目录后工作区 hook 不加载」的问题）。全局 hook 和插件 hook 是否也受信任限制：**未查到**。

**其他官方状态通道（不属于 hook）：**

- **状态栏 / 标题脚本**：`statusLine` 和 `title` 命令在 Agent 状态变化时运行，stdin 收到的 JSON 里有 `agent_state`（`idle`、`working`、`tool_use`、`reviewing`、`error` 等）、`tool_confirmation_pending`、`task_count`、`subagents`、`conversation_id` 和 `conversation_title`（SL L32、L48–L80）。但它只能写在用户的 `settings.json` 里，最多每 300 ms 运行一次（会合并短暂状态），输出还会替换状态栏或终端标题（SL L32、L40、L46）。**有来源支持**；能否用 `--settings` 单次注入：**未查到**
- **OSC 7501 终端状态**：1.4.0 起 CLI 在支持的终端里用 OSC 7501 报告工作中、等待输入、完成、失败，`AGY_CLI_OSC7501=on` 可强制开启；1.5.10 起等后台子 Agent 和非 daemon 任务结束才报完成（CL L730、L378）。但它走终端输出，`docs/processing-status.md` 规定处理状态不从终端输出推导，格式也没有公开文档。**有来源支持**（存在和含义）；格式：**未查到**

## 6. 约束

如果 hook 能加载，状态上报器的约束基本都能满足：

- **只观察、不加上下文、不注册工具**：命令 hook 不能注册工具；不输出 `injectSteps` 就不会加上下文（HOOKS L255、L417）。**有来源支持**
- **不改行为**：
  - `PreToolUse` 的 `decision` 是必填字段（HOOKS L308）。上报器要输出 `{"decision": "allow"}`，含义是「放行，交给下一个 hook 或默认策略」，不会自动批准。1.5.25 起，用户和工作区的 `PreToolUse` hook 执行出错（找不到程序、超时、输出不是 JSON、decision 无法识别）时一律放行（CL L38）；在这之前会拦住工具调用，所以旧版本上必须保证输出合法。**有来源支持**
  - `PostToolUse` 输出 `{}`；它执行失败只记日志，不影响工具结果（HOOKS L369；CL L700，1.4.3）。**有来源支持**
  - `Stop` 不输出 `"continue"` 就不会阻止停止（HOOKS L532）。**有来源支持**
  - `SessionStart`、`PreInvocation`、`PostInvocation` 的输出字段都是可选的，空输出即可。**有来源支持**。这几个事件的 hook 失败（非 0 退出、超时）会不会显示警告或影响执行：**未查到**
- **上报失败不影响终端**：hook 是同步执行的（PLUGINS L27「Synchronous shell commands」），默认超时 30 秒（HOOKS L212），所以要设短 `timeout`，请求也要有上限。超时或取消时会结束整个进程组（CL L297，1.5.14）。**有来源支持**
- 运行 hook 时界面会不会显示提示：**未查到**。

## 7. 其他

- **版本**：`1.5.26`（2026-12-08），几乎每天发版；安装用官方脚本 `curl -fsSL https://antigravity.google/cli/install.sh | bash`，命令名 `agy`（README L35–L58）。**有来源支持**
- **许可证 / 是否开源**：闭源。GitHub 仓库没有源码和 LICENSE，README 只链接服务条款和隐私政策，并说明默认收集交互数据、可在设置里关闭（README L75–L85）。**有来源支持**
- **和 Gemini CLI 的关系**：不是同一套代码。Gemini CLI 是 TypeScript、Apache-2.0 开源；Antigravity CLI 用 Go 写成（BLOG「Built in Go」），和 Antigravity 2.0 桌面应用共用一个 Agent 引擎，设置和权限双向同步（README L23–L31）。BLOG 说它继承了 Skills、Hooks、Subagents 和 Extensions（改名为 plugins），但上线时功能没有一一对齐。**有来源支持**
  - 核实结果：skills（SKILLS）、hooks（HOOKS）、子 Agent（`invoke_subagent`、`define_subagent`，HOOKS L182–L193）和 plugins（PLUGINS）都有。`agy plugin import gemini` 能把 Gemini 扩展转成插件（MIG「Converting extensions to plugins」）。hook 只剩 6 个事件，格式也变了（camelCase 字段、按名字分组的 `hooks.json`）。工作区 skill 目录从 `.gemini/skills/` 改为 `.agents/skills/`（MIG「Updated skills paths」）。**有来源支持**
- **Gemini 调研里的限制，在这里还在不在：**

  | Gemini CLI 的限制 | Antigravity CLI | 标注 |
  | --- | --- | --- |
  | 没有错误事件 | 不存在了：`Stop.terminationReason` 区分 `ERROR` 和 `USER_CANCELED` | 有来源支持 |
  | 拒绝权限后没有 hook | 更差：连权限请求本身都没有 hook | 有来源支持（没有该事件） |
  | hook 只在受信任目录生效 | 工作区 hook 要等目录被信任后才加载；全局 hook 是否受限没查到 | 有来源支持 / 未查到 |
  | 拿不到会话标题 | 仍然拿不到（CLI 默认不改终端标题） | 有来源支持 |
  | 后台 shell 没有结束事件 | 不存在了：`Stop.fullyIdle` 直接给出，任务结束还会唤醒 Agent | 有来源支持 |

- **面向哪些用户**：免费个人用户、Google AI Pro / Ultra 用户（AUTH L23），以及用 Gemini Enterprise 许可或 Google Cloud 项目按量付费的企业用户（AUTH L34–L45；README L70–L71）。Google Workspace 套餐不含 Antigravity（AUTH L28）。部分功能（如 `auto` 模式）不对企业账号开放（REF L133）。**有来源支持**
