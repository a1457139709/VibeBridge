# VibeBridge

macOS 本地多项目 Agent CLI 工作台。在一个窗口中管理多个项目，每个项目通过真实 PTY + xterm.js 终端并行运行 `codex`、`claude`、`pi`、`opencode`、`copilot`、`agy`，项目、面板布局与设置由 SQLite 持久化，重开即恢复。

## 功能特性

- **多项目工作台**：一键切换项目，关闭重开后恢复上次项目与面板布局。
- **常驻与临时面板**：工作区新增的面板进入布局区域下方的临时面板托盘并直接以临时放大打开，点卡片或收起按钮在打开与收起之间切换，重开应用时不恢复；项目导航在每个项目的常驻面板下用默认收起的「临时 · N」分组列出临时面板，收起时显示需要关注的状态。把卡片或临时面板的标题栏拖进布局区域，它就成为常驻面板；把常驻面板的标题栏拖进托盘，它就成为临时面板；转换不重启运行实例。
- **动态面板**：每项目最多十个面板（常驻与临时合计）；项目创建时的常驻面板按自动 / 横向 / 纵向平铺，拖动分隔线调整比例，拖动标题栏切开其他面板的一侧、交换位置或占满布局区域的一整侧，临时放大单个面板。
- **真实终端**：node-pty + xterm.js，每个终端保留 5000 行滚动缓冲，带背压控制；输入直达选中 CLI，不经过 shell。
- **统一设置**：界面语言（English / 简体中文）、Agent 命令与参数、主题（跟随系统 / 深色 / 浅色）、默认布局、全局快捷键；各分类独立草稿和手动保存，离开设置时可整体提交，失败保留全部草稿；快捷键冲突检测；设置冲突在启动时强制前往对应设置修正。
- **退出与故障清理**：退出前确认并结束全部受管运行及子进程；主进程或终端进程故障时由存活方清理并记录故障信息。
- **本地打包**：一键生成可双击打开的 `VibeBridge.app`。

## 支持的 Agent CLI

| Agent CLI      | 处理状态                                                                                                                                                                                                 | 会话标题                                                         | 提交到新面板 | 填入到新面板                                   | 派发到已有面板         | 最低版本                            | 状态说明                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------ | ---------------------------------------------- | ---------------------- | ----------------------------------- | -------------------------------------------------- |
| Claude Code    | 部分支持：等待输入覆盖提问、权限请求和 Elicitation，不覆盖自由文本提问；本轮结束计入附属任务                                                                                                             | 支持                                                             | 支持         | 支持                                           | 支持                   | 依据 2.1.316                        | [Claude Code 状态说明](docs/claude-status.md)      |
| Codex          | 部分支持：等待输入覆盖权限请求和结构化提问，不覆盖 Default 模式下的自由文本提问；本轮结束不计附属任务                                                                                                    | 支持                                                             | 支持         | 支持                                           | 支持                   | 依据 0.164.0                        | [Codex 状态说明](docs/codex-status.md)             |
| pi             | 部分支持：等待输入只覆盖扩展的阻塞式 UI；本轮结束不计扩展留下的后台工作                                                                                                                                  | 支持                                                             | 支持         | 支持                                           | 支持                   | 依据 v1.4.0                         | [pi 状态说明](docs/pi-status.md)                   |
| OpenCode       | 部分支持：只反映当前显示的会话，其他标签页（包括等待批准的）不显示；附属任务里的后台命令依赖 Experimental 的 Job 接口                                                                                    | 部分支持：超过 40 个字会被截断，关掉 `terminal.title` 后没有标题 | 支持         | 支持                                           | 支持：skill 由模型加载 | v2（依据 v2.4.6）                   | [OpenCode 状态说明](docs/opencode-status.md)       |
| GitHub Copilot | 部分支持：本轮结束不计后台任务；等待输入覆盖权限请求和提问                                                                                                                                               | 支持                                                             | 支持         | 不支持：Copilot 在第一次提交前不发任何事件     | 支持                   | 1.0.115（skill 参数；依据 1.0.123） | [GitHub Copilot 状态说明](docs/copilot-status.md)  |
| Antigravity    | 部分支持：本轮结束计入后台任务；等待输入只覆盖 `ask_question`，不包括权限确认和产物审查（如 `/plan`）；要先运行 `npm run install:antigravity-plugin`，把插件放进全局插件目录 `~/.gemini/config/plugins/` | 不支持                                                           | 支持         | 不支持：Antigravity 在第一次提交前不发任何事件 | 支持                   | 按最新版支持（依据 1.5.27）         | [Antigravity 状态说明](docs/antigravity-status.md) |

## 环境要求

- macOS
- Node.js 22.22.2+（22.x）、24.15+（24.x）或 26+，与组件测试依赖要求一致
- 操作真实 Agent 时需安装并登录对应的 `codex`、`claude`、`pi`、`opencode`、`copilot` 或 `agy`；自动测试只使用可控 CLI

## 安装与运行

```sh
npm ci                             # 同时通过 prepare 安装 Husky pre-commit 钩子
npx --no-install install-electron   # 下载锁定的 Electron 运行时二进制
npm run rebuild:terminal            # 重建原生 PTY 模块
npm run prepare:runtime             # 运行时预检
npm run dev                         # 构建并启动应用
```

`npm start` 只启动已有构建，不编译。原生模块准备失败时，先运行 `rebuild:terminal` 再运行 `prepare:runtime`。

## 打包

```sh
npm run package
```

生成 `outputs/VibeBridge.app`，包含 Electron、SQLite 和当前架构的原生 PTY；使用本地 ad hoc 签名，不包含公开分发、自动更新或公证。重新打包会替换该应用，请先退出它。

## 配置与数据

默认位于 `~/Library/Application Support/VibeBridge/`：

- `settings.json`：唯一的用户配置文件，退出后可手动修改，下次启动生效；文件不是合法 JSON 对象时明确报错，不会覆盖原文件。
- `projects.sqlite`：项目、面板、实际布局、上次项目、仓库绑定、侧边栏状态与派发记录；不保存终端输出或 CLI 会话。派发记录里的会话 ID 只用来找到正处在该会话上的面板，不用来恢复会话。
- `last-failure.json`：最近一次主进程／终端管理进程故障的时间与原因。

`VIBEBRIDGE_DATA_DIR` 可指定隔离的数据目录（供验收使用）；不要在多个应用实例间共用同一数据目录。

缺失或非法的配置项使用默认值，未知的键保留在文件中。各项默认值以 `app/packages/settings/contract.ts` 中的 `buildDefaultSettings` 为准。

设置存在冲突（如两个动作使用同一快捷键）时配置照常生效，启动后会要求在对应设置中修正。

在 General / 通用中选择界面语言，保存成功后立即生效并在重开后保留；默认 English，不跟随系统。语言资源随应用提供，可离线切换；CLI 输出、用户内容及真实会话标题保持原样。

主题仅在启动时解析。Agent 命令可以是 PATH 中的程序名或绝对路径，参数逐项填写（不解析 shell 命令、别名或函数）；应用读取登录 shell 的本机环境后通过 PTY 直接执行。

## 开发检查

```sh
npm run check                      # 运行本地无窗口检查
npm run format                     # 用 oxfmt 格式化 app、tests、scripts 下的源码
git config blame.ignoreRevsFile .git-blame-ignore-revs   # 让 git blame 跳过只改格式的提交
```

本地检查包含 Claude hooks 的模拟 CLI 测试，不会启动真实 Claude 或访问其服务。生产桌面测试在 GitHub Actions **Checks** 中运行，也可通过 **Run workflow** 手动触发。真实 Claude 验收由用户手动进行，详见 [Claude 测试入口](docs/claude-status.md#test-entry-points)。

## 代码结构

代码按功能分成包，进程只是包的入口文件；包的形状、分层和依赖规则见 [app/packages/README.md](app/packages/README.md)。包之外只有把各包拼起来的组合根：

```text
app/main/          主进程组合根：electron.ts（IPC）· preload.ts · workbench.ts
app/renderer/      渲染进程组合根：index.tsx · Workbench.tsx · main-process.ts · HoverHints.tsx
app/desktop-api.ts 各包请求表拼成的总表与 window.workbench 的类型
app/snapshot.ts    汇总类型：Snapshot · ProjectView · PanelView · WorkbenchEvent
app/packages/      按功能分的包（全部 18 个包和分层见 app/packages/README.md）
  persistence/     projects.sqlite（工作线程）
  terminal/        共用终端进程 · 终端进程客户端 · 会话标题 · 登录环境
  agent-status/    各 Agent 类型的状态上报 · 处理状态图标
  runs/            Agent 运行监管 · 处理状态
  forge/           Forge 接口与 GitHub adapter
  dispatch/        派发 · 派发记录 · 工作流
  workspace/       布局区域 · 面板交互 · 临时面板托盘 · 布局缩略图 · 项目汇总 · 终端视图
  projects/        项目存储 · 项目目录检查 · 常驻面板与临时面板 · 项目导航
  forge-sidebar/   Forge 侧边栏 · 仓库绑定
  settings/        settings.json 的读写与校验 · 设置页
```

- `app/main/workbench.ts`：只做跨功能模块的协调（操作队列、按 ID 找项目、项目的创建与删除等跨模块流程、快照），各功能的状态归它自己的模块，见 [ADR 0007](docs/adr/0007-workbench-only-coordinates.md)。
- `app/packages/terminal/host.ts`：全部项目共用的独立终端进程，持有 PTY 和权威运行事实。
- `app/packages/persistence/main.ts`：与功能无关的 `Database`，在工作线程中执行通用 SQL 与事务，避免阻塞主进程；各功能持有自己的存储格式，见 [ADR 0020](docs/adr/0020-each-feature-owns-its-storage-format.md)。
- `app/packages/settings/lib/settings-file.ts`：串行、完整临时写入后替换的配置保存。
- `app/packages/workspace/lib/terminals.ts`：xterm.js 实例及有界滚动缓冲，视图卸载不结束运行。
- `app/packages/workspace/lib/panel-interactions.ts`：面板布局交互入口，统一落点预览与交换预览、分隔线约束、取消与面板测量调度。

## 署名

`app/packages/panel-types/renderer.tsx` 里的 OpenAI Blossom 图标归 OpenAI 所有，几何形状取自官方 ChatGPT 资源 <https://cdn.oaistatic.com/assets/favicon-l4nq08hd.svg>，品牌说明见 <https://openai.com/brand/>。
