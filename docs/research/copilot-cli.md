# 调研：GitHub Copilot CLI 能支持哪些工作台功能

对应 [#451](https://github.com/a1457139709/VibeBridge/issues/451)，上级地图 [#434](https://github.com/a1457139709/VibeBridge/issues/434)。调研日期 2026-12-08。

## 结论

**Copilot CLI 达不到“能上报处理状态”的门槛**，卡在“本轮结束”和“当前会话”两项上：

- 只用命令 hook 时，`agentStop` 只说主 Agent 停了。停止时 hook 不告诉你附属任务还在不在跑，事后的完成通知（`agent_completed`、`shell_completed`）也不带任务 ID；用户还能用快捷键把正在跑的任务转到后台，这一步没有任何 hook。所以用 hook 拼不出“本轮结束”。
- CLI 内部其实有正好对应的事件 `session.idle`（含义是“没有后台 agent，也没有附着的 shell 命令在跑”），但只能通过 extension 订阅。extension 是实验功能，开启后会给模型加上管理 extension 的工具，每个 extension 启动前还要用户批准，违反状态上报器的约束。
- 一个 Copilot CLI 进程可以同时跑多个会话（侧栏、`/resume`、`/fork`），切换前台会话时没有 hook，所以认不出面板当前显示的是哪个会话。

就绪、处理中、等待输入、异常和会话 ID 都有官方来源可以对上。派发（`/技能名 参数`）和按单次运行注入（`--plugin-dir`）也都有来源。

## 来源与版本

所有链接都固定到具体的 tag 或 commit。正文里的“HOOKS L842”指该来源固定版本的第 842 行；在 github.com 上可以给表中链接加 `#L842` 定位（Markdown 文件要先加 `?plain=1`）。

| 简称 | 来源 | 固定到 |
| --- | --- | --- |
| CHANGELOG | [github/copilot-cli `changelog.md`](https://github.com/github/copilot-cli/blob/cacfc26a2e3196a4ac29c713859a020c8b9de518/changelog.md?plain=1) | tag `v1.0.122` = `cacfc26a2e3196a4ac29c713859a020c8b9de518`（这个 tag 下的文件最新只写到 1.0.121） |
| REL | [Release v1.0.122 说明](https://github.com/github/copilot-cli/releases/tag/v1.0.122) | tag `v1.0.122` |
| LICENSE | [github/copilot-cli `LICENSE.md`](https://github.com/github/copilot-cli/blob/cacfc26a2e3196a4ac29c713859a020c8b9de518/LICENSE.md) | 同上 |
| NPM | npm `@github/copilot@1.0.122`（`buildMetadata.gitCommit` = `6b45437956f`）及 `@github/copilot-darwin-arm64@1.0.122` | 版本号 |
| HOOKS | [Hooks reference](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1)（docs.github.com/copilot/reference/hooks-reference） | github/docs `4f48d8d1f0fc9323ae11b88bac6a459ec057b55b`，2026-12-08 访问 |
| CMD | [CLI command reference](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/copilot-cli-reference/cli-command-reference.md?plain=1) | 同上 |
| CFG | [CLI config dir reference](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/copilot-cli-reference/cli-config-dir-reference.md?plain=1) | 同上 |
| PLUGIN | [CLI plugin reference](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/copilot-cli-reference/cli-plugin-reference.md?plain=1) | 同上 |
| SESSIONS | [Work with multiple sessions](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/how-tos/copilot-cli/use-copilot-cli/work-with-multiple-sessions.md?plain=1) | 同上 |
| EXT | [Extensions concept](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/concepts/customizations/extensions.md?plain=1)、[Create an extension](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/tutorials/create-an-extension.md?plain=1) | 同上 |
| SDK | [github/copilot-sdk `nodejs/src/generated/session-events.ts`](https://github.com/github/copilot-sdk/blob/d225d979c6b21c01bc9a2a34339f72d983caaab3/nodejs/src/generated/session-events.ts) | tag `v2.0.10-preview.2` = `d225d979c6b21c01bc9a2a34339f72d983caaab3`（MIT） |

关于这些来源：

- Copilot CLI 闭源。npm 主包只是一个加载器，各平台包是一个编译好的可执行文件（darwin-arm64 版约 213 MB），用 `strings` 找不到可读的 JS 或 schema，所以本次不从二进制取证。
- SDK 的事件类型是从 CLI runtime 生成的，但 SDK 的版本号和 CLI 的版本号不一一对应，这里只把它当作“CLI 内部有哪些事件”的佐证。
- hook 的事件和 payload 以 HOOKS 为准。
- 本文所有结论都没有经过真实运行确认。

## 逐项结论

### 处理状态

下面按状态逐项说明。hook 的事件名用 camelCase 写法：配置时用 camelCase 事件名，payload 字段也是 camelCase；如果用 PascalCase 事件名，payload 会改成 snake_case 字段，并带上 `hook_event_name`（HOOKS L313–L326）。每个 payload 都带 `sessionId`。

**就绪 —— 有来源支持**

- 会话开始时触发 `sessionStart`，`source` 取 `"startup" | "resume" | "new"`（HOOKS L328–L351）。
- 交互模式下每个会话只触发一次（CHANGELOG L4846，1.0.22）。

**处理中 —— 有来源支持**

- 用户提交 prompt 时触发 `userPromptSubmitted`（HOOKS L395–L432）。工具执行期间还有 `preToolUse`、`postToolUse` 和 `postToolUseFailure`。
- 后台任务结束后，系统通知会唤醒空闲的主 Agent，开始新的一轮（SDK L977；CHANGELOG L67）。
- 这种被唤醒的轮次会不会触发 `userPromptSubmitted`，**未查到**。文档只说 `userPromptTransformed` 不会被系统通知触发。

**等待输入 —— 开始有来源支持；何时解除只有一部分有来源，其余是推断**

- 开始等待：`notification` hook 的 `notification_type` 为 `permission_prompt`（请求工具权限）或 `elicitation_dialog`（Agent 向用户要更多信息）（HOOKS L842–L884）。
  - `permission_prompt` 只在真的弹出提示时触发；被 Assisted Permissions 自动批准的请求不会触发（CHANGELOG L4774、L989）。
  - 这个 hook 是异步的，发出后不等结果（fire-and-forget）。payload 只有 `message`、`title` 和 `notification_type`，没有工具 ID 或请求 ID。
- 何时解除：
  - **提问**：`ask_user` 工具的 `preToolUse` 和 `postToolUse` 能清楚地框出提问的开始和结束（工具名见 HOOKS L899–L912）。
  - **权限**：批准后这个工具会有 `postToolUse` 或 `postToolUseFailure`；拒绝后会不会触发 `postToolUseFailure`，**未查到**。因为 `permission_prompt` 不带工具 ID，只能用“同一会话里下一个工具结果、新的 prompt 或 `agentStop`”来解除等待（**推断**），跟 Claude 的 PermissionRequest 一样会有误差。
  - **MCP elicitation**：hook 里没有“已回答”的事件，**未查到**。SDK 里有 `elicitation.completed` 和 `permission.completed`，但只有 extension 能收到（见“约束”）。
  - **Esc**：在 hook 权限提示上按 Esc 会结束这一轮（CHANGELOG L460）。这时会不会触发 `agentStop`，**未查到**（`agentStop` 的 `stopReason` 只列了 `"end_turn"`）。

**本轮结束 —— hook 拼不出来（有来源支持），门槛不满足**

- 主 Agent 结束一轮时触发 `agentStop`（HOOKS L298、L584–L611）。payload 只有 `transcriptPath`、`stopReason: "end_turn"` 和 `stop_hook_active`，**没有后台任务列表**。
- 附属任务结束后会发通知（HOOKS L863–L872）：`shell_completed`（后台 async shell 结束）、`shell_detached_completed`、`agent_completed`（后台 subagent 完成或失败）、`agent_idle`（后台 agent 一轮结束，等待 `write_agent`）。
- 用这些拼“本轮结束”行不通，原因有四：
  1. **hook 通知不带任务 ID**，只有给人看的 `message` 和 `title`，没法和开始事件一一对应。SDK 里同一种通知带 `agentId`（SDK L13249），但 hook payload 里没有。
  2. **开始事件没有官方说法**。要知道某次 `task` 或 `bash` 调用是不是转后台，只能读 `preToolUse` 的 `toolArgs`，而文档把它的类型写成 `unknown`，没有说明哪个字段表示后台或 async 模式。
  3. **转后台没有 hook**。用户按 <kbd>Ctrl</kbd>+<kbd>X</kbd> 再按 `b`，或在 `/tasks` 里按 <kbd>B</kbd>，就能把正在跑的任务或 shell 转到后台（CMD L378、L419），这一步不经过任何 `preToolUse`。
  4. **内置的 `general-purpose` agent 不发 `subagentStart` 或 `subagentStop`**（HOOKS L616），所以 subagent 事件也不完整。
- CLI 内部有现成的判断，但 hook 拿不到：
  - SDK 里的 `assistant.idle` 在“主循环空闲、但后台工作还没完”时也会发（SDK L9925）。
  - `session.idle` 表示“没有后台 agent，也没有附着的 shell 命令在跑”（SDK L3098–L3150），正好对应“本轮结束”，只是不包括 detached shell。
  - 这两个是 extension 事件，不是 hook 事件，而 extension 不满足约束（见下文）。

**异常 —— 有来源支持；怎么映射是推断**

- 执行出错时触发 `errorOccurred`，带 `errorContext`（`model_call`、`tool_execution`、`system` 或 `user_input`）和 `recoverable`（HOOKS L685–L720）。
- 建议把 `recoverable: false` 映射为“异常”，`recoverable: true` 保持当前状态（**推断**）。
- `sessionEnd` 的 `reason` 里有 `"error"`，但在交互模式下 `sessionEnd` 只在会话关闭时触发。

### 会话

**会话 ID —— 有来源支持**

- 每个 hook payload 都带 `sessionId`（HOOKS 各 payload 定义）。
- 交互里可以用 `/session id` 查看（SESSIONS L187）。

**`/clear` 和新建会话 —— 有来源支持**

- `/clear`、`/new` 和 `/reset` 都是开始新对话（CMD L571）。
- `/clear` 会关闭旧会话，旧会话的 `sessionEnd` 以 `reason: "user_exit"` 在后台异步触发（detached），新会话有自己的生命周期（HOOKS L369–L372；CHANGELOG L3136）。
- 新会话的 `sessionStart` 是否是 `source: "new"`，属于**推断**：文档列出了这个值，但没有逐条写明对应 `/clear`。
- 因为旧会话的 `sessionEnd` 是异步发出的，它可能比新会话的 `sessionStart` 晚到，需要按 `sessionId` 丢掉过时的事实。

**恢复和多会话 —— 有来源支持，而且这是问题所在**

- 一个 CLI 进程可以同时有多个**活动**会话。切到别的会话后，原来的会话继续运行（SESSIONS L157–L166）。
- 侧栏可以随时切换前台会话或新开会话，默认开启，由用户设置 `sidebar.enabled` 控制（CFG L820）。
- 用 `/resume` 按 ID 或名字切换时，离开的会话留在后台继续跑，不发 `sessionEnd`（CHANGELOG L1182）。切换会话也不会重建 hook 状态（CHANGELOG L3390）。
- 文档里没有“前台会话切换”的 hook（**未查到**）。后台会话的 hook 照常带着自己的 `sessionId` 上报。
- 所以切换前台以后，工作台没法知道面板当前显示的是哪个会话。`/fork` 同样会让原会话留在后台继续工作（CMD L656）。
- 补充：恢复一个**非活动**会话会触发 `sessionStart`，`source` 为 `"resume"`（HOOKS）。

### 会话标题 —— 能从终端标题拿到（有来源支持）；具体格式是推断

- CLI 默认会写终端标题：设置 `updateTerminalTitle` 默认为 `true`，作用是“在终端标签或窗口标题里显示当前意图”（CFG L841）。
- CHANGELOG 里的相关记录：
  - 0.0.385：在终端标签标题里显示当前意图（L5813）。
  - 0.0.407：空闲时终端标签显示会话标题（L5544）。
  - 1.0.5：`/clear` 或 `/new` 之后终端标题恢复默认（L5132）。
  - 1.0.66：终端标题的格式改为“会话标题 + GitHub Copilot 后缀”（L3812）。
  - 1.0.118：第一条消息有多行时，标题里的单词仍保持分隔（L215）。
  - 1.0.28：环境变量 `COPILOT_DISABLE_TERMINAL_TITLE` 可以关闭终端标题（L4757）。
- 以下属于推断或未查到：
  - 后缀的确切文字和分隔符**未查到**。二进制里没有可读字符串，只能等真实运行时抓取。
  - 忙碌时标题显示的是“当前意图”而不是会话标题，所以 `title(raw)` 需要区分这两种（**推断**）。
  - 用户可以关掉标题，这时显示“未命名任务”。
- 另外，SDK 里有 `session.title_changed` 事件，但同样只有 extension 能收到。

### 派发 —— 有来源支持

- 用户可以用 `/SKILL-NAME` 调用 skill（CMD L1357）。
- frontmatter 里的 `argument-hint` 描述参数怎么写，`user-invocable` 默认为 `true`（CMD L1365–L1367）。
- 插件里的 skill 名字可以带命名空间，比如 `my-plugin:search`（L1363）。
- 写法和 Claude Code 一样，是 `/${skill} ${args}`。参数直接接在名字后面、用空格隔开，这一点是**推断**：文档只说有 `argument-hint`，没有给出带参数的完整示例。

### 注入 —— 有来源支持

- `--plugin-dir=DIRECTORY` 从本地目录加载一个插件，可以重复使用（CMD L754）。
- 它只对这一次运行生效：
  - `--plugin-dir` 的挂载没有持久化的启用状态（PLUGIN L32）。
  - CHANGELOG 里写的是“for that run”（L443）。
- 插件自带的 hook 放在 `hooks.json` 或 `hooks/hooks.json`，也可以写在 manifest 的 `hooks` 字段里（PLUGIN L215、L397）。
- 插件 hook 和其他来源的 hook 合并执行（HOOKS L40）。
- 在不受信任的目录里，`--plugin-dir` 的 hook 也会运行（CHANGELOG L162）。
- 具体做法：工作台每次启动时，在私有临时目录里生成一个只含 `plugin.json` 和 `hooks.json` 的插件，再加上 `--plugin-dir` 参数。用户的 `~/.copilot` 和仓库配置都不动。
- 有以下几个风险：
  - **企业策略**：`allowManagedHooksOnly` 会屏蔽“用户自己启用的插件”的 hook（HOOKS L64–L75）。`--plugin-dir` 是否也算在内是**推断**（大概率算）。
  - **`disableAllHooks`**：写在仓库 `settings.json` 顶层时，会跳过所有来源的 hook，包括插件（HOOKS L951）。这种情况下工作台收不到事件，面板会一直是“异常”。
  - **沙箱**：开启会话沙箱后，插件的命令 hook 也在沙箱里运行，网络受沙箱策略约束（HOOKS L216–L227）。能不能连到 loopback **未查到**。
  - **备选的 HTTP hook**：设置 `COPILOT_HOOK_ALLOW_LOCALHOST=1` 后，HTTP hook 可以直接 POST 到 `http://127.*`（HOOKS L234）。但在 header 里展开环境变量（`allowedEnvVars`）要求 https，所以 token 只能写进每次生成的 URL 里（**推断**）。
- 命令 hook 在 CLI 所在的 shell 里运行（HOOKS L31），所以能继承启动环境里的 `VIBEBRIDGE_STATUS_CONTEXT`（**推断**）。

### 约束 —— 用 hook 能满足（推断，依据如下）；用 extension 不能满足（有来源支持）

**用命令 hook 时：**

- **不加上下文**：
  - `sessionStart`、`notification` 和 `subagentStart` 只有在返回 `additionalContext` 时才会注入内容，返回空就什么都不做。
  - 命令或 HTTP 配置的 `userPromptSubmitted` 输出会被丢弃。
  - `agentStop` 只有返回 `decision: "block"` 时才会继续下一轮，不返回就不影响。
  - 依据是 HOOKS 中各事件的 Output 说明。
- **不做决定**：不要注册 `preToolUse`、`permissionRequest` 和 `postToolUse`。这几个事件本来也不是判断状态所必需的；如果要用工具边界来解除等待，可以只注册 `postToolUse` 和 `postToolUseFailure`，并且输出为空。
- **上报失败不影响终端**：
  - 大多数事件的 hook 失败或超时都只记日志，CLI 照常继续（fail-open）。
  - 但**命令型 `preToolUse` 是 fail-closed**：崩溃或非零退出会直接拒绝这次工具调用（HOOKS L516、L916–L925）。所以状态上报器**不能注册 `preToolUse`**，否则一次启动失败就会改变 CLI 的行为。
  - 另外，在沙箱里失败的 hook 会在每个会话里显示一次警告，用户能看到，但不影响继续操作。
- **只上报**：不要输出 `{"type":"progress"}` 进度行，否则会出现在时间线里。

**用 extension 时（为了拿到 `session.idle`）：**

- extension 是实验功能，要加 `--experimental`，而这个参数对应持久设置 `experimental`（CFG L776）。
- 开启后，**Agent 会多出管理 extension 的工具**（CMD L1439）。
- 每个 extension 启动前都要用户批准（CMD L1432）。
- 这违反了“不注册工具、不改行为”，所以排除。

### 其他

**版本 —— 有来源支持**

- npm `@github/copilot` 的最新稳定版是 `1.0.122`（2026-12-07 发布），预发布版到 `1.0.123-2`。

**许可证 —— 有来源支持**

- 专有许可证 “GitHub Copilot CLI License”（LICENSE），npm 上写的是 `SEE LICENSE IN LICENSE.md`。
- 允许安装运行，也允许把未修改的副本作为应用的一部分再分发；不允许修改或做衍生作品。
- 源码不公开，仓库里只有 changelog、README、install 脚本和 LICENSE。

## 如果以后要接入，可用的事件映射（草案，没有经过真实运行确认）

| 原生事件 | 投影 |
| --- | --- |
| `sessionStart`（startup / new / resume） | 就绪 |
| `userPromptSubmitted`；`postToolUse` / `postToolUseFailure` | 处理中（还有未解除的等待时保持） |
| `notification`：`permission_prompt`、`elicitation_dialog` | 等待输入 |
| `ask_user` 的 `postToolUse`；同会话下一个工具结果、新的 prompt | 解除等待（权限解除靠推断） |
| `agentStop` | **无法区分“本轮结束”和“附属任务仍在运行”** |
| `notification`：`agent_completed`、`shell_completed`、`agent_idle` | 附属任务结束，但没有 ID，无法计数 |
| `errorOccurred`（`recoverable: false`） | 异常 |
| `sessionEnd` | 保持主状态，退役该会话 |
| 前台会话切换（侧栏、`/resume` 切到活动会话） | **没有事件** |
