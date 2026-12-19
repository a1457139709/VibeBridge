# 包

代码按功能分成**深模块包**，进程只是包的入口文件。`npm run check:dependencies`（`check:static` 的一部分）用 dependency-cruiser 检查下面的规则；规则、分层表和进程入口的登记都在 `scripts/dependency-rules.mjs`。

## 包的形状

```
app/packages/<name>/
  contract.ts    跨进程的 schema 和类型（任何进程都能用：不用 node:*、DOM、React）
  main.ts        只在主进程用
  renderer.tsx   只在渲染进程用
  lib/           实现，包外不可见
  tests/         测试，只经入口
```

- 包根目录上的文件都是**入口**，可以有多个（例如 persistence 的存储 worker、terminal 的终端宿主、agent-status 的各状态上报器）。任何子目录对包外不可见。
- 不用 barrel 文件。入口可以只导出 `lib/` 里的少数几项，但不能把一整棵子目录原样重新导出。
- 包平铺在 `app/packages/` 下，不嵌套。
- 渲染进程组合根（`index.tsx`）按固定顺序加载的样式表放在包根上（例如 workspace 的 `*.css`）：样式的层叠取决于加载顺序，由组合根统一排定。
- 只被一个包用的工具放在那个包的 `lib/`；与领域无关、被至少两个包用到的工具放在 `kit`（纯 TypeScript）或 `ui`（React 和 DOM），每个工具一个入口文件。

## 分层

包只能 import 层号更小的包，同层的包互相不能 import。

| 层  | 包                                                       |
| --- | -------------------------------------------------------- |
| 0   | kit                                                      |
| 1   | localization                                             |
| 2   | ui · persistence · terminal                              |
| 3   | panel-types · layout · shortcuts · appearance · sidebars |
| 4   | agent-status · forge                                     |
| 5   | runs                                                     |
| 6   | dispatch                                                 |
| 7   | workspace                                                |
| 8   | projects                                                 |
| 9   | forge-sidebar                                            |
| 10  | settings                                                 |

这张表与 `scripts/dependency-rules.mjs` 里的 `packageLayers` 是同一份内容，改一处就改另一处。某个依赖必须向上时，先在 #585 里记下原因再改分层表，不在代码里绕过规则。

## 组合根

组合根不是包，放在 `app/packages/` 之外，把各包拼起来：

- **主进程**：electron 入口、`preload`、`Workbench`。
- **`app/desktop-api.ts`**：把各包 contract 里的请求表拼成一张总表，推出 `DesktopAPI`，并声明 `window.workbench` 的全局类型。包从自己的请求表用 kit 的 `RequestTable`、`ClientOf` 推出自己的客户端类型。
- **`app/snapshot.ts`**：只有这里定义 `Snapshot`、`ProjectView`、`PanelView`、`WorkbenchEvent` 这些汇总类型。
- **渲染进程**：`index.tsx`、`Workbench.tsx`、`main-process`（取快照、订阅事件）、`HoverHints`。

汇总类型只留在组合根。包在自己的 contract 里只声明它用到的字段，组合根拼出的值靠结构类型直接传进去，不做转换。功能包不 import settings 包，由组合根把它们需要的设置片段传进去。

## 规则

每条规则都是 error。报错列出规则名和依赖路径，并说明理由和常见修法。

1. **入口边界**（`entry-boundary`）：包外的文件只能 import 某个包根目录上的文件。理由：`lib/` 是实现，改名、拆文件、挪位置不应牵动别的包。修法：从入口 import；调用方真正需要的东西不在入口上，就把它加到入口。
2. **包内自由**：同一个包里的文件可以互相 import，包内部怎么组织不受规则约束。这条没有对应的检查，它是入口边界的例外。
3. **测试只经入口**（`tests-through-entries`）：`<pkg>/tests/` 里的文件只能 import 各包的入口和本包 `tests/` 里的测试辅助文件，不能 import 本包的 `lib/`。理由：重构 `lib/` 不用改测试，测试测的就是调用方能用到的东西。修法：经入口测；入口测不到时，说明入口缺了调用方需要的东西，补入口而不是开后门。
4. **无环**（`no-cycle`）：文件之间不能有环。理由：环里的文件谁也不能单独理解、测试或挪走，加载顺序还决定哪个 import 还是 `undefined`。修法：把两边共用的东西移到两边都 import 的文件，或者把值传进去。
5. **进程边界按可达性检查**：
   - `renderer-process`：从渲染进程入口（各包的 `renderer.tsx`、渲染进程组合根）能到达的文件不能引用 `node:*`、Electron、`node-pty`，也不能到达任何包的 `main.ts`。理由：渲染进程跑在没有 Node 的窗口里，这样的 import 会让打包或运行失败。修法：经 `window.workbench` 请求主进程，或把渲染进程需要的部分移进 `contract.ts`。
   - `contract-any-process`：从 `contract.ts` 只能到达 zod、别的 contract 和不依赖进程的代码，不能到达 Node、zod 以外的第三方库或任何进程的入口。理由：contract 在每个进程里都要能加载。修法：contract 只放 zod schema 和类型，用到进程的代码移到对应进程的入口。
   - `main-process`：从主进程入口（各包的 `main.ts`、主进程组合根）和独立进程入口到达不了 React 和 DOM 相关的库。理由：这些进程跑在 Node 里，界面代码会被打包进去，DOM 库没有窗口就会失败。修法：从对方的 `contract.ts` 而不是 `renderer.tsx` import，视图用的类型放在视图旁边。
   - 独立进程入口（存储 worker、终端宿主、各状态上报器）在 `scripts/dependency-rules.mjs` 的 `standaloneEntries` 里单独登记：它们受 `main-process` 约束，又不会被当作渲染进程入口或 contract。
6. **包之间分层**：
   - `package-layers`：包只能 import 层号更小的包。理由：依赖只有一个方向，改一个包只影响它上面的包。修法：把两边都要的东西移到更低层的包，或由上层把它传进来。
   - `composition-root`：包不能 import `app/packages/` 之外的文件。理由：组合根装着把所有功能连在一起的汇总类型，包 import 它就等于依赖所有功能。修法：在包的 contract 里只声明用到的字段，由组合根把值传进来。

`app/packages/` 下的每个目录都必须在分层表里，否则检查报错。

## 基线

规则一开始就全部启用，现有违规记在 `scripts/dependency-known-violations.json`（dependency-cruiser 的 known-violations 格式）里，只降不升：

- 基线之外的违规报错。
- 基线里有已经不存在的违规时也报错，用 `npm run check:dependencies -- --update` 把它们删掉。
- `--update` 只删除，从不新增。

基线清零的那次改动删掉基线文件和读取它的代码。

## 新增一个包

1. 在 `scripts/dependency-rules.mjs` 的 `packageLayers` 和上面的分层表里，把包放进它的层。
2. 建 `app/packages/<name>/`，按需要写 `contract.ts`、`main.ts`、`renderer.tsx`，实现放 `lib/`。包有独立进程的启动文件时，把它登记进 `standaloneEntries`。
3. 测试放 `tests/`：`*.test.ts` 由 `npm test` 运行，`*.test.tsx` 由 `npm run test:components` 运行，测试运行脚本自动找到它们。组件测试运行在 `tests/components/support/dom.ts` 提供的 DOM 里，测试文件不用 import 它。
4. 把旧位置的文件一并移走，不留重新导出旧路径的兼容文件；修掉的违规用 `npm run check:dependencies -- --update` 从基线删掉。
