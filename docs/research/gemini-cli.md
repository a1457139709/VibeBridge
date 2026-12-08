# 调研：Gemini CLI 能支持哪些工作台功能

对应 [#452](https://github.com/a1457139709/VibeBridge/issues/452)，上级地图 [#434](https://github.com/a1457139709/VibeBridge/issues/434)。术语以 `plans/GLOSSARY.md` 为准。

**依据版本**：Gemini CLI `v0.72.1`（2026-12-07 发布的最新稳定版，commit `dd310c7b1f60504c2e0776a1775379747937b52d`）。源码和文档链接都固定在这个 tag 上；geminicli.com 的文档来自仓库的 `docs/` 目录。

**标注**：「有来源支持」指官方文档或源码直接写明；「推断」指从源码控制流推出，没有文档承诺；「未查到」指官方资料里没有找到。所有结论都没有经过真实运行确认。

## 结论

**达不到处理状态门槛。** 就绪、处理中、等待输入和会话 ID 都有官方事件，但「本轮结束」拼不出来。Gemini CLI 有后台 shell 命令（属于附属任务），可是没有任何 hook 报告 `AfterAgent` 时它们是否还在运行，也不报告它们何时结束。按 #434 的决定，不做降级，所以不给它做状态上报。此外：没有错误事件；拒绝权限和按 Esc 后没有可区分的事件；运行中 `/resume` 不触发会话事件；hook 只在受信任目录里运行。

派发可以做，写法是 `/<skill名> 参数`。会话标题拿不到。Gemini CLI 已经转为面向企业版，个人用户迁到了 Antigravity CLI（见第 7 节）。

## 1. 处理状态

Gemini CLI 的官方事件机制是 `settings.json` 里的命令 hook，一共有 11 个事件（[hooks/index.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/docs/hooks/index.md#L36-L50)，[types.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/hooks/types.ts#L43-L55)）。每次输入都带 `session_id`、`transcript_path`、`cwd`、`hook_event_name` 和 `timestamp`（[reference.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/docs/hooks/reference.md#L49-L61)），**没有** prompt ID、工具调用 ID 或子 Agent 标识。

- **就绪**：`SessionStart`，`source` 取 `startup`、`resume` 或 `clear`（[reference.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/docs/hooks/reference.md#L245-L258)）。交互模式下在配置初始化后触发（[AppContainer.tsx](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/cli/src/ui/AppContainer.tsx#L617-L622)）。**有来源支持**
- **处理中**：用户提交 prompt 后触发 `BeforeAgent`（[reference.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/docs/hooks/reference.md#L145-L161)）。同一个 prompt 的工具续轮按 prompt ID 去重，不会重复触发（[client.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/core/client.ts#L172-L201)）。`BeforeTool` 和 `AfterTool` 也能当作处理中的事实。**有来源支持**
- **等待输入（开始）**：`Notification`，`notification_type: "ToolPermission"`，这是唯一的通知类型（[reference.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/docs/hooks/reference.md#L272-L285)）。它在工具进入等待确认之前触发（[confirmation.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/scheduler/confirmation.ts#L156-L175)）。**有来源支持**。模型用 `ask_user` 工具提问时也走这个确认流程，确认类型为 `ask_user`（[ask-user.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/tools/ask-user.ts#L159-L170)）；交互模式下没有规则匹配时默认要求确认（[policy-engine.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/policy/policy-engine.ts#L333-L335)），所以提问也会触发 `Notification`。**推断**
- **等待输入（解除）**：没有「已回答」事件。**推断**
  - 用户批准后工具执行，触发带相同 `tool_name` 和 `tool_input` 的 `AfterTool`（[scheduler.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/scheduler/scheduler.ts#L666-L815)），只能靠它推断等待已解除。`Notification` 的 `details` 里只有 `type`、`title` 和命令或文件摘要，没有调用 ID（[hookSystem.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/hooks/hookSystem.ts#L88-L149)），所以只能按工具名和参数配对。
  - 用户拒绝时整批工具被取消，界面显示 “Request cancelled.”，**不触发任何 hook**（[useGeminiStream.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/cli/src/ui/hooks/useGeminiStream.ts#L2303-L2337)）。面板会一直停在等待输入，直到下一次 `BeforeAgent`。
- **本轮结束**：`AfterAgent` 在最终回复生成后触发一次（[reference.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/docs/hooks/reference.md#L163-L185)），而且只在最外层调用、没有待执行工具时触发（[client.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/core/client.ts#L229-L260)）。**有来源支持**。但它不告诉我们附属任务的情况，**拼不出来**：
  - `run_shell_command` 的 `is_background` 参数会把命令放到后台（[shell.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/docs/tools/shell.md#L19-L20)）。用户也能把正在运行的命令移到后台，这时工具结果只是一段文字 “Command moved to background (PID …)”（[shell.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/tools/shell.ts#L1152-L1153)）。
  - 后台命令结束时默认什么都不做（`tools.shell.backgroundCompletionBehavior` 默认 `silent`，[settingsSchema.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/cli/src/config/settingsSchema.ts#L1630-L1643)），没有 hook 报告结束。`AfterAgent` 的输入里也没有类似 Claude `background_tasks` 的字段。`BeforeTool` 里的 `is_background` 只能说明「启动了」，手动移入后台的命令只能靠解析输出文字，而且两种情况都拿不到结束时间。**有来源支持**（官方事件里没有这些信息）
  - 子 Agent 以工具调用的形式同步执行，主 Agent 等它返回（[local-invocation.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/agents/local-invocation.ts#L282)），所以不算附属任务。**推断**。但子 Agent 内部的工具调用也会触发 `BeforeTool` 和 `Notification`，`session_id` 相同，也没有子 Agent 标识（[agent-scheduler.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/agents/agent-scheduler.ts#L50-L80)，[hookEventHandler.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/hooks/hookEventHandler.ts#L371-L385)）。**有来源支持**
- **异常**：11 个事件里**没有错误事件**。**有来源支持**。模型流出错时，`processTurn` 照常返回，随后仍会触发 `AfterAgent`（[client.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/core/client.ts#L883-L903)，[client.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/core/client.ts#L1009-L1025)）。按 Esc 时 `Turn.run` 产出 `UserCancelled` 后正常返回（[turn.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/core/turn.ts#L293-L298)），`AfterAgent` 之前也没有检查是否中止。所以出错和取消很可能都表现为一次普通的 `AfterAgent`。**推断**

终端标题会随状态变化（◇ Ready、✋ Action Required、✦ Working），但按 `docs/processing-status.md`，处理状态不从终端标题推导。

## 2. 会话

- **会话 ID**：每个 hook 的输入里有 `session_id`，hook 环境里有 `GEMINI_SESSION_ID`（[hooks/index.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/docs/hooks/index.md#L136-L143)）。`--resume` 沿用原会话的 ID，`--session-id` 可以指定新 ID（[gemini.tsx](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/cli/src/gemini.tsx#L413-L431)）。**有来源支持**
- **`/clear`（别名 `/new`）**：先用旧 ID 触发 `SessionEnd(clear)`，换成新的 UUID 后再触发 `SessionStart(clear)`（[clearCommand.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/cli/src/ui/commands/clearCommand.ts#L28-L63)），可以认出新会话。**有来源支持**
- **启动时恢复（`gemini --resume`）**：触发 `SessionStart(resume)`，带的是被恢复会话的 ID。**有来源支持**
- **运行中 `/resume`（会话浏览器）**：只调用 `config.setSessionId(旧 ID)` 并载入历史，**不触发 `SessionStart` 或 `SessionEnd`**（[useSessionBrowser.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/cli/src/ui/hooks/useSessionBrowser.ts#L56-L95)；整个仓库只有三处调用 `fireSessionStartEvent`）。要等下一个 hook 带着新的 `session_id` 到达，才能认出会话变了。**推断**
- **`/resume resume <tag>`（检查点）**：把历史载入当前会话，会话 ID 不变（[chatCommand.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/cli/src/ui/commands/chatCommand.ts#L161-L240)）。**推断**

## 3. 会话标题

**拿不到。** CLI 用 OSC 0 写终端标题（[AppContainer.tsx](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/cli/src/ui/AppContainer.tsx#L2470-L2488)），内容是状态图标加目录名（或环境变量 `CLI_TITLE`）；关掉 `ui.dynamicWindowTitle` 时是固定的 “Gemini CLI (目录名)”；打开 `ui.showStatusInTitle` 时显示模型当前的思考主题（[windowTitle.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/cli/src/utils/windowTitle.ts#L33-L110)）。Gemini 生成的会话摘要只显示在 `/resume` 浏览器里，不写进标题。所以 `title(raw)` 应该始终返回 `undefined`，界面显示「未命名任务」。**有来源支持**

## 4. 派发

**可以，写法是 `/<skill名> <参数>`。** 每个启用的 skill 都会注册成同名斜杠命令（名字里的空白换成 `-`）。执行时先调用 `activate_skill`，再把参数作为 prompt 提交；没有参数时提交 `Use the skill <名>`（[SkillCommandLoader.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/cli/src/services/SkillCommandLoader.ts#L36-L55)）。`skills.enabled` 默认是 `true`。**有来源支持**，但只有源码写明，官方文档只列了 `/skills list|enable|disable|…` 这些管理命令（[skills.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/docs/cli/skills.md#L86-L97)）。

- skill 名和内置命令重名时，skill 会被改名，加上来源前缀（[SlashCommandResolver.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/cli/src/services/SlashCommandResolver.ts#L82-L194)）。按 ADR 0017，派发不检查目标。**有来源支持**
- 激活 skill 时可能弹出一次确认（[skills.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/docs/cli/skills.md#L22-L27)）。**有来源支持**
- 对应的定义写法：`writeSkillInvocation: (skill, args) => `/${skill} ${args}``，和 Claude 一样。多行粘贴会不会被当成提交，没有查到官方说明。**未查到**

## 5. 注入

**没有专门的启动参数**，能用的只有设置文件的路径覆盖：

- **`GEMINI_CLI_SYSTEM_DEFAULTS_PATH`**（官方文档写明，[configuration.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/docs/reference/configuration.md#L35-L43)）：把「系统默认设置」这一层指向工作台生成的临时文件。这一层优先级最低（[settings.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/cli/src/config/settings.ts#L265-L291)），而 `hooks.*` 下各事件数组的合并策略是 `CONCAT`（[settingsSchema.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/cli/src/config/settingsSchema.ts#L2613-L2700)），所以新加的 hook 和用户、项目、系统层的 hook 并存。只影响工作台启动的这个进程，不改用户文件。代价是它会替换机器上已有的 `system-defaults.json`，需要先把原文件读出来合并进临时文件，类似 Claude 的 `--settings` 做法。变量和合并策略：**有来源支持**；整体方案：**推断**
- 不能用的方式：
  - `GEMINI_CLI_SYSTEM_SETTINGS_PATH` 是最高优先级的管理员覆盖层，换掉它会绕过企业策略。
  - `--extensions` 只能从已安装的扩展里选（[config.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/cli/src/config/config.ts#L397-L404)），而安装或 `link` 扩展都要写用户目录。
  - `GEMINI_CLI_HOME` 会换掉整个用户配置和登录状态（[configuration.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/docs/reference/configuration.md#L2696-L2703)）。

  **有来源支持**

**只在受信任目录生效。** 合并后设置里的 hook（包括系统层的）只在 `isTrustedFolder()` 为真时注册；扩展的 hook 不受这个限制（[hookRegistry.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/hooks/hookRegistry.ts#L171-L198)）。代码里 `security.folderTrust.enabled` 默认是 `true`（[settingsSchema.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/cli/src/config/settingsSchema.ts#L1925-L1940)），但文档写的是「默认关闭」（[trusted-folders.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/docs/cli/trusted-folders.md#L8-L10)），两者不一致，以代码为准。`GEMINI_CLI_TRUST_WORKSPACE=true` 或 `--skip-trust` 能强制信任（[trust.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/utils/trust.ts#L47-L60)），但会改变 CLI 的安全行为，不能用。所以在不受信任的目录里没有上报，面板显示「异常」。**有来源支持**。运行中通过信任对话框信任目录后，hook 会不会重新加载：**未查到**。用户也可以用 `hooksConfig.enabled: false` 或 `/hooks disable-all` 关掉全部 hook。**有来源支持**

**凭据传递。** hook 进程继承 CLI 的环境变量。`security.environmentVariableRedaction.enabled` 默认为 `false`；开启它或在 GitHub Actions 里运行时，名字含 `TOKEN`、`KEY` 等的变量会被去掉（[environmentSanitization.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/services/environmentSanitization.ts#L13-L22)，[hookRunner.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/hooks/hookRunner.ts#L347-L356)）。`VIBEBRIDGE_STATUS_CONTEXT` 不受影响。另外 hook 配置有一个文档里没写的 `env` 字段，设置里的字符串也支持 `$VAR` 展开，可以用来显式传入这个变量。**有来源支持**

## 6. 约束

- **只观察、不加上下文、不注册工具**：都能做到。命令 hook 本身不能注册工具；不输出 `additionalContext` 就不会加上下文。上报器以 0 退出，stdout 和 stderr 都保持为空：stdout 为空时 CLI 会改为解析 stderr（[hookRunner.ts](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/packages/core/src/hooks/hookRunner.ts#L455-L470)）。**有来源支持**
- **不改行为**：能做到，但必须小心。退出码 2 会拦截工具或本轮、触发重试；其他非 0 退出码会在终端显示警告；非 JSON 输出会被当作 `systemMessage` 显示（[hooks/index.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/docs/hooks/index.md#L57-L79)）。所以任何失败都要以 0 退出。**有来源支持**
- **上报失败不影响终端**：基本能做到。除 `SessionEnd` 和 `PreCompress` 外，CLI 会同步等待 hook 执行完，默认超时 60 秒（[reference.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/docs/hooks/reference.md#L41)），所以请求要有上限，`timeout` 也要设短。hook 运行期间界面会显示 “Executing Hook”（`hooksConfig.notifications` 默认为 `true`），这是可见的变化，但不影响操作。**有来源支持**

## 7. 其他

- **版本**：稳定版 `v0.72.1`，另有 `v0.73.0-preview.*` 和每日 nightly；npm 包名 `@google/gemini-cli`。**有来源支持**
- **许可证**：Apache-2.0（[LICENSE](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/LICENSE)）。**有来源支持**
- **Antigravity CLI（README 的说法已核实）**：README 写明 Gemini CLI 现在面向 Gemini Code Assist Standard/Enterprise 和 Google Cloud 上的 Code Assist for GitHub；免费个人用户和 Google AI Pro/Ultra 用户已于 2026-06-18 迁到 Antigravity CLI（`agy`）；它也「没有针对 Gemini 4+ 调优」（[README.md](https://github.com/google-gemini/gemini-cli/blob/v0.72.1/README.md#L10-L24)）。README 链接的 [Google 官方公告](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/)（2026-05-19，博客无法固定版本）说：企业授权用户不受影响，会继续获得新模型和更新；付费 API 和 Vertex 密钥仍然可用；Antigravity CLI 继承了 Skills、Hooks、Subagents 和 Extensions（改名为 plugins），但上线时功能没有完全对齐。公告没有给出 Gemini CLI 的停止支持日期。**有来源支持**
  - 影响：Gemini CLI 仍在频繁发版，但用户已经缩小到企业用户和付费 API 用户，Google 的投入转向了 Antigravity CLI。如果想支持 Google 的 Agent CLI，Antigravity CLI 更值得单独调研，本文没有覆盖它。**推断**
