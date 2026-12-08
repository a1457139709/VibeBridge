# 调研：OpenCode 能支持哪些工作台功能

对应 [#450](https://github.com/a1457139709/VibeBridge/issues/450)，上级地图 [#434](https://github.com/a1457139709/VibeBridge/issues/434)。

## 依据

- 版本：OpenCode **v2.4.6**（2026-12-08 发布，仓库 `anomalyco/opencode`，原 `sst/opencode` 已重定向），tag 对应提交 [`9f37636`](https://github.com/anomalyco/opencode/commit/9f37636147b5426080bb14cac524cca7ca71f116)。
- 下文所有链接都固定在 `v2.4.6` tag。官方文档取自同一仓库 `services/site/src/docs/content/` 下的文档源文件（即 opencode.ai 文档站的内容），源码取自 `packages/`。
- 标签：**有来源支持** = 官方文档或官方源码直接写明；**推断** = 由源码行为推出、文档没有明说，或需要实际运行确认；**未查到** = 没有找到第一手依据。
- 所有结论都没有经过真实运行确认（ADR 0005：用替身按官方 schema 和源码模拟）。

## 先说结构：OpenCode 2 和初步调研的前提不同

初步调研的说法（服务端插件 + `OPENCODE_CONFIG_CONTENT`）基于 OpenCode 1 的结构。v2 有三点改变了答案：

1. **默认连接一个共享的后台服务。** `opencode` 默认“发现或启动当前用户唯一的共享后台服务”，所有本地客户端都连它，服务拥有会话、配置、权限和工具执行；`--standalone` 才是私有服务（[cli/index.mdx L47-68](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/cli/index.mdx#L47-L68)）。**有来源支持。**
   - 所以在 TUI 进程环境里设 `OPENCODE_CONFIG_CONTENT` 到不了已经在运行的共享服务；只有 `--standalone` 时子服务进程才继承环境（[standalone.ts L17-31](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/cli/src/services/standalone.ts#L17-L31) `extendEnv: true`）。**有来源支持。**
2. **插件分成服务端、TUI、GUI 三部分。** TUI 部分（`./tui`）在终端界面进程里运行（[build/plugins/index.mdx L44-49](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/build/plugins/index.mdx#L44-L49)）。只有 TUI 部分的插件写在 `cli.json` 里，“连接远程服务时仍然生效”（[cli/plugins.mdx L6-26](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/cli/plugins.mdx#L6-L26)）。**有来源支持。**
3. **TUI 插件能拿到“当前显示的是哪个会话”。** TUI 插件 API 有 `ui.router.current()`，返回 `{ type: "home" }`、`{ type: "session", sessionID }` 或插件页（[build/plugins/cli.mdx L462-476](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/build/plugins/cli.mdx#L462-L476)；类型 [context.ts L147-155](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/plugin/src/tui/context.ts#L147-L155)）。实现直接返回 TUI 的路由状态（[api.tsx L256-258](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/plugin/api.tsx#L256-L258)）。**有来源支持。**

因此**状态上报器应做成 TUI 插件**，用 `OPENCODE_CLI_CONFIG_CONTENT` 只对这次启动加载。下文按此回答。

## 处理状态

TUI 插件用 `context.data.on(type, handler)` 订阅单类事件，或 `context.data.listen` 订阅全部服务端事件（[build/plugins/cli.mdx L61-75](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/build/plugins/cli.mdx#L61-L75)）。TUI 连的是共享服务，事件覆盖服务上**所有**会话，上报器必须按当前显示的会话过滤。**有来源支持。**

事件定义：

- 执行生命周期 `session.execution.started / succeeded / failed / interrupted`，`interrupted.reason` 为 `user | shutdown | superseded | inactivity`，都是持久事件（[session-event.ts L244-263](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/schema/src/session-event.ts#L244-L263)）。服务端每个“忙碌期”发一次 started 和一次终结事件（[execution.ts L155-200](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/core/src/session/execution.ts#L155-L200)）。
- 权限 `permission.asked`（带 `id`、`sessionID`）/ `permission.replied`（`requestID`、`reply: once|always|reject`）（[permission.ts L45-54](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/schema/src/permission.ts#L45-L54)）。
- 表单（question 工具等向用户提问）`form.created / form.replied / form.cancelled`（[form.ts L173-175](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/schema/src/form.ts#L173-L175)）。
- 后台任务 `experimental.job.updated`，`kind` 为 `shell | subagent | image | video | codemode`，**标明是实验性的、可能不兼容地改变**（[job.ts L8-79](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/schema/src/job.ts#L8-L79)）。
- `session.status`（idle/retry/busy）在 schema 里仍有定义，但在 v2.4.6 的 `packages/core` 和 `packages/server` 里**没找到发布它的代码**；`session.idle` 已标注 deprecated，不应作为依据。**推断**。

TUI 插件还能读 TUI 自己维护的会话数据：`data.session.status(id)`（`idle | running`，由 execution 事件维护）、`data.session.root / family`、`data.session.permission.list`、`data.session.form.list`、`data.job.list(sessionID)`（“会话及其下级会话的运行中后台任务。Experimental.”）（[context.ts L70-117](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/plugin/src/tui/context.ts#L70-L117)）。**有来源支持。**

逐项：

- **就绪 — 有来源支持。** 路由为 `home`（`/new`、`/clear` 后、刚启动时）没有会话，相当于就绪；路由切到一个 `data.session.status(id) === "idle"` 的会话（从 `/sessions` 恢复、切标签页）也是就绪。`session.execution.interrupted` 且 `reason: "user"`（Esc 中断）回到就绪是**推断**（按 pi 的处理方式）。
- **处理中 — 有来源支持。** `session.execution.started`；或切到一个 `status === "running"` 的会话。重试期间仍在同一次执行里（`session.retry.scheduled`），保持处理中。
- **等待输入 — 有来源支持。** `permission.asked` 和 `form.created`。官方内置的 `opencode.notifications` TUI 插件就用这两个事件发“需要输入”提醒（[notifications.ts L57-70](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/feature-plugins/system/notifications.ts#L57-L70)）。会话页显示的权限请求和表单包括**根会话及其全部下级会话**（[routes/session/index.tsx L220-243](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/routes/session/index.tsx#L220-L243)），所以子 agent 的请求也算当前面板在等输入（**推断**，依据是 TUI 显示行为）。
  - **何时解除 — 有来源支持（部分推断）。** `permission.replied`（按 `requestID` 匹配）、`form.replied` / `form.cancelled`（按 `id` 匹配）。服务关闭时，未决权限会补发 `reply: "reject"` 的 `permission.replied`（[core/permission.ts L202-214](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/core/src/permission.ts#L202-L214)）；但执行被中断时，等待中的权限只从内存里删掉、**不发** `permission.replied`（[L355-375](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/core/src/permission.ts#L355-L375)），所以还要在该会话的执行终结事件（interrupted/failed/succeeded）时清掉它的未决等待（**推断**）。TUI 设置 `session.permissions: "autoaccept"` 时权限会被自动批准（[cli/config.mdx L127-160](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/cli/config.mdx#L127-L160)），会看到 asked 紧跟 replied。
- **本轮结束 — 有来源支持，其中后台 shell 部分只能靠实验性接口。**
  - 主会话的 `session.execution.succeeded` 不等后台任务：执行结束时只结算本轮，后台任务完成后通过收件箱再次唤醒父会话，开启新的执行（[execution.ts L84-110、L170-200](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/core/src/session/execution.ts#L84-L110)；“A child's own background shell counts even after the child reported… its notice wakes the child again”，[background.ts L26-34](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/core/src/session/background.ts#L26-L34)）。
  - 能拼出来：**根会话 `session.execution.succeeded` + 没有正在运行的下级会话 + 没有运行中的后台任务** → 本轮结束。前两项用稳定 API：官方 `opencode.notifications` 插件正是这样判断“完成”的——`succeeded` 时若根会话有 `status === "running"` 的直接子会话就不算完（[notifications.ts L21-32、L72-77](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/feature-plugins/system/notifications.ts#L21-L32)）。子 agent 是 `parentID` 指向父会话的子会话（[session-event.ts L38-57](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/schema/src/session-event.ts#L38-L57)）。
  - 但官方插件特意**不算**后台 shell（“否则开着 dev server 的会话永远不会响”）。工作台的“附属任务”包括后台命令，这部分只能用 `data.job.list(rootID)` / `experimental.job.updated` 判断，两者都标为 **Experimental**。后台子 agent 也有对应的 `subagent` 任务。
  - 任务完成唤醒父会话时会先到 `session.execution.started`，回到处理中。
- **异常 — 有来源支持。** `session.execution.failed`（带 `error`）。`interrupted` 的 `shutdown / inactivity / superseded` 如何投射需要定义：`shutdown` 时服务保留执行声明，下次启动继续（[execution.ts L170-180](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/core/src/session/execution.ts#L170-L180)），工作台可按异常处理（**推断**）。工具单次失败不结束执行。

## 会话

- **会话 ID — 有来源支持。** 形如 `ses_…`（[session-id.ts L5-11](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/schema/src/session-id.ts#L5-L11)）。当前显示的会话 ID 来自 `ui.router.current()` 的 `sessionID`；若用户点进了子 agent 会话，用 `data.session.root(id)` 归到根会话（[build/plugins/cli.mdx L77-90](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/build/plugins/cli.mdx#L77-L90)）。
- **`/clear`、`/new` — 有来源支持。** 两者都把路由导航到 `home`，`/clear` 另外关闭当前标签（[app.tsx L799-852](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/app.tsx#L799-L852)）。此时没有会话 ID；第一次提交提示词时才创建会话并切到该会话路由。
- **恢复 — 有来源支持。** `/sessions`（Ctrl+X L）、`Ctrl+O`、标签页切换都改变路由（[cli/tui.mdx L83-89](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/cli/tui.mdx#L83-L89)）；启动参数 `--continue` / `--session <id>`。
- **怎样感知路由变化 — 推断。** 文档没标 `router.current()` 为响应式（`tabs.list()`、`model.current()` 标了）。实现上路由是 Solid store（[route.tsx L28-35](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/context/route.tsx#L28-L35)），所以在 Solid 计算里读取应当能追踪；稳妥做法是同时在每次收到事件时重读 `router.current()`。
- **限制 — 推断。** v2 TUI 默认开启会话标签页，一个 TUI 里可以有多个根会话同时运行；工作台只能报告当前显示的那个，后台标签的运行不反映到面板。

## 会话标题

**有来源支持。** TUI 默认设置终端标题（`terminal.title` 默认 `true`，[cli/config.mdx L272-290](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/cli/config.mdx#L272-L290)）。规则（[app.tsx L659-686](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/app.tsx#L659-L686)）：

- `home` 路由或会话无标题/回退标题：`OpenCode`
- 会话路由：`OC | <标题>`，标题超过 40 个字符时截成 37 个字符加 `…`
- 插件页：`OC | <插件页名>`

`title(raw)` 可以去掉 `OC | ` 前缀，`OpenCode` 视为无标题。标题会被截断，完整标题只能从插件 API（`data.session.get(id).title`）拿到。用户可以关掉 `terminal.title`。具体是 OSC 0 还是 OSC 2 由 OpenTUI 的 `setTerminalTitle` 决定，本次没有核对 OpenTUI 源码（**未查到**）。

## 派发

- **斜杠命令 — 有来源支持。** 在输入框里键入 `/<name> <参数>` 回车即可调用自定义命令（`.opencode/commands/<name>.md`，`$ARGUMENTS` 替换参数，[commands.mdx L1-20](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/commands.mdx#L1-L20)）。提交时 TUI 识别以 `/` 开头、名字在命令列表中的文本（[prompt/index.tsx L1281-1298](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/component/prompt/index.tsx#L1281-L1298)）。
- **skill — 没有文本写法（推断 / 未查到）。** 文档只说模型通过 `skill` 工具加载，或 “loaded explicitly by ID”（[skills.mdx L22、L145](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/skills.mdx#L22)），没有给出用户在输入框里显式调用的文本语法。源码里显式附加 skill 的方式是：在 `@` 自动补全或 `/skills` 对话框里**选中**一项，生成结构化的 skill 附件（[autocomplete.tsx L436-446](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/component/prompt/autocomplete.tsx#L436-L446)）。纯文本 `@skill-id` 不会变成附件；而且补全菜单打开时回车会被补全吞掉、不提交（[prompt/index.tsx L1265](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/component/prompt/index.tsx#L1265)）。所以按 ADR 0017“只把文本送进输入框”，**无法可靠地派发 skill**；能派发的是斜杠命令。也可写成自然语言（如 `Use the <skill> skill: <args>`）让模型调用 `skill` 工具，**推断**。

## 注入

**方案：TUI 插件 + `OPENCODE_CLI_CONFIG_CONTENT`。**

- `OPENCODE_CLI_CONFIG_CONTENT` 用内联 JSON 应用 CLI 设置，合并在全局 `cli.json` 之上，变量存在期间内联设置优先（[cli/config.mdx L51-60](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/cli/config.mdx#L51-L60)；[cli config.ts L32-34、L64-66](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/cli/src/config/config.ts#L32-L34)）。只影响这一个 TUI 进程，不改任何文件。**有来源支持。**
- `cli.json` 的 `plugins` 接受本地目录的绝对路径（[cli/config.mdx L383-411](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/cli/config.mdx#L383-L411)，[cli/plugins.mdx L13-26](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/cli/plugins.mdx#L13-L26)）。本地插件目录没有 `package.json` 时按文件名找 `tui.ts/.tsx/.js`（[build/plugins/index.mdx L84-89](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/build/plugins/index.mdx#L84-L89)）。插件里 `import { Plugin } from "@opencode/plugin/tui"` 由 OpenCode 运行时解析，不需要依赖安装（[build/plugins/cli.mdx L21-22](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/build/plugins/cli.mdx#L21-L22)）。**有来源支持。**
- **要点：数组是替换而不是合并。** “Nested objects are merged, while arrays and scalar values from the environment replace global values”（同上 L59-60）。所以只写 `{"plugins":["/…/opencode-reporter"]}` 会**替换掉用户 `cli.json` 里的 `plugins`**（含用户的 CLI 插件和禁用指令），等于改变用户配置。工作台需要读取用户 `cli.json`（JSONC）里的 `plugins`、以及用户自己已有的 `OPENCODE_CLI_CONFIG_CONTENT`，把原有条目原样保留、在末尾追加上报器路径后再写入环境变量；读不了就按“无法安全扩展”退回原命令（与 Claude 的处理一致）。**推断。**
  - 服务端下发的插件（`opencode.json` 里配置的、带 TUI 部分的）和目录发现的插件与 `cli.json` 的 `plugins` 是分开汇总的（[plugin/context.tsx L305-325](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/plugin/context.tsx#L305-L325)），不受这个替换影响。**有来源支持。**
  - 变量存在期间，用户在这次运行中修改 `cli.json` 的 `plugins` 不会生效。TUI 设置对话框写回 `cli.json` 时只写改动的路径（[config.ts L83-108、L151-168](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/cli/src/config/config.ts#L83-L108)），不会把注入的 `plugins` 写进用户文件。**推断。**
- 上报器只在 TUI 进程里运行。工具和 shell 在共享服务里执行，不继承 TUI 的环境，所以 `VIBEBRIDGE_STATUS_CONTEXT` 不会泄漏到工具子进程。**推断**。
- 不需要 `--standalone`，也不用 `OPENCODE_CONFIG_CONTENT`。如果用户的启动命令带 `--server` 连远程服务，TUI 插件仍然生效（cli.json 插件“remain active when the CLI connects to a remote server”）。

## 约束

- **只用官方事件机制**：TUI 插件 API 是官方扩展机制，`data.on/listen` 是官方事件订阅。**有来源支持。**
- **只观察、只上报**：插件只需在 `setup` 里订阅事件、读 `router.current()` 和 `data.*`，返回清理函数（[build/plugins/cli.mdx L41-48](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/build/plugins/cli.mdx#L41-L48)）。**有来源支持。**
- **不加上下文、不注册工具**：TUI 插件根本没有注册工具或改提示词的接口（工具、钩子属于服务端部分，[build/plugins/index.mdx L44-47](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/build/plugins/index.mdx#L44-L47)）；上报器不注册命令、快捷键、插槽、路由。**有来源支持。**
- **不做决定、不改行为**：不调用 `form.reply/cancel`、不回复权限、不导航。**有来源支持**（只要不用这些 API）。
- **上报失败不影响终端**：插件 `setup` 抛错时 TUI 清理该插件的贡献并记录失败，其余插件和终端继续运行（[plugin/context.tsx L197-209](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/plugin/context.tsx#L197-L209)），但失败会被报告给用户（可见提示）。事件回调里的异常是否会传到 TUI 未查证，上报器必须自己吞掉所有异常、只异步 `fetch`。**推断。**

## 其他

- **当前版本 — 有来源支持：** v2.4.6（GitHub Release，2026-12-08）。v2 对 v1 有破坏性变化（[migrate-v1.mdx](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/migrate-v1.mdx)），v1 资料不适用。
- **许可证 — 有来源支持：** MIT（[LICENSE](https://github.com/anomalyco/opencode/blob/v2.4.6/LICENSE)）。

## 结论

OpenCode v2.4.6 **达到处理状态门槛**：就绪、处理中、等待输入（及解除）、本轮结束、会话 ID 都有官方来源，前提是上报器做成 TUI 插件而不是服务端插件。唯一的保留是：本轮结束里“后台 shell 仍在运行”只能用标为 Experimental 的 `data.job.list` / `experimental.job.updated` 判断（子 agent 部分有稳定 API，且与官方通知插件做法一致）。会话标题可从终端标题拿到（截断到 40 字符）。派发只能可靠地送斜杠命令，skill 没有可键入的文本写法。
