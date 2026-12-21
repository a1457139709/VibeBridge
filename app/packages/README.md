# 包

代码按功能分成**深模块包**，进程只是包的入口文件。`npm run lint:boundaries`（`check:static` 的一部分）用 dependency-cruiser 检查 `app/` 和 `tests/` 是否守住下面的规则。规则、分层表和进程入口的登记都在仓库根的 `.dependency-cruiser.cjs`：它按 setup-ts-deep-modules 的模板写成，前五条规则和模板同名，其余规则放在模板留给分层的位置之后。每条规则的 `comment` 写着理由和修法，报错时随规则名一起打印。dependency-cruiser 18.9 读不了 TypeScript 7.0，`scripts/typescript6-for-dependency-cruiser.mjs` 在检查时把它换成 TypeScript 6；dependency-cruiser 支持 TypeScript 7.1 后删掉这个文件。

## 包的形状

```
app/packages/<name>/
  contract.ts    跨进程的 schema 和类型（任何进程都能用：不用 node:*、DOM、React）
  main.ts        只在主进程用
  renderer.tsx   只在渲染进程用
  lib/           实现，包外不可见
  tests/         测试和测试辅助文件，只经入口；只有测试能 import
```

- 包根目录上的文件都是**入口**，可以有多个（例如 persistence 的存储 worker、terminal 的终端宿主、agent-status 的各状态上报器）。任何子目录对包外不可见。
- 不用 barrel 文件。入口可以只导出 `lib/` 里的少数几项，但不能把一整棵子目录原样重新导出。
- 包平铺在 `app/packages/` 下，不嵌套。
- 渲染进程组合根（`index.tsx`）按固定顺序加载的样式表放在包根上（例如 workspace 的 `*.css`、agent-status 的 `processing-status.css`）：样式的层叠取决于加载顺序，由组合根统一排定。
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

这张表与 `.dependency-cruiser.cjs` 里的 `packageLayers` 是同一份内容，改一处就改另一处。某个依赖必须向上时，先在 #585 里记下原因再改分层表，不在代码里绕过规则。

## 组合根

组合根不是包，放在 `app/packages/` 之外，把各包拼起来：

- **主进程**（`app/main/`）：electron 入口 `electron.ts`、`preload.ts`、`workbench.ts`。
- **`app/desktop-api.ts`**：把各包 contract 里的请求表拼成一张总表，推出 `DesktopAPI`，并声明 `window.workbench` 的全局类型。包从自己的请求表用 kit 的 `RequestTable`、`ClientOf` 推出自己的客户端类型。
- **`app/snapshot.ts`**：只有这里定义 `Snapshot`、`ProjectView`、`PanelView`、`WorkbenchEvent` 这些汇总类型。
- **渲染进程**（`app/renderer/`）：`index.html`、`index.tsx`、`Workbench.tsx`、`main-process.ts`（取快照、订阅事件）、`HoverHints.tsx`、`style.css`。

汇总类型只留在组合根。包在自己的 contract 里只声明它用到的字段，组合根拼出的值靠结构类型直接传进去，不做转换。功能包不 import settings 包，由组合根把它们需要的设置片段传进去。

## 规则

每条规则都是 error。报错列出规则名、依赖路径和规则的 `comment`。

1. **从包外只经入口**（`entrypoint-boundary-from-app`）：包外的文件（组合根、根目录的 `tests/`）只能 import 某个包根目录上的文件。理由：子目录是实现，改名、拆文件、挪位置不应牵动包外。修法：从入口 import；调用方真正需要的东西不在入口上，就把它加到入口。
2. **包之间只经入口**（`entrypoint-boundary-across-packages`）：一个包的文件互相 import 不受限制，但只能经入口 import 别的包，测试文件由下一条管。理由和修法同上。
3. **测试只经入口**（`tests-through-entrypoints`）：`<pkg>/tests/` 里的文件只能 import 各包的入口、本包 `tests/` 里的测试辅助文件和根目录 `tests/fixtures/` 里的共用替身，不能 import 任何包子目录里的实现，本包的也不行。理由：重构实现不用改测试，测试测的就是调用方能用到的东西。修法：经入口测；入口测不到时，说明入口缺了调用方需要的东西，补入口而不是开后门。
4. **`tests/` 只给测试用**（`tests-folder-is-private`）：包的 `tests/` 只能被测试 import，包自己的实现、别的包和根目录的 `tests/` 都不行。理由：测试替身不能混进产品代码，也不能成为别人依赖的接口。修法：根目录测试和包测试共用的替身放在根目录 `tests/fixtures/`（例如 GitHub 替身 `fake-github.cjs`）。
5. **无环**（`no-circular`）：文件之间不能有环。理由：环里的文件谁也不能单独理解、测试或挪走，加载顺序还决定哪个 import 还是 `undefined`。修法：把两边共用的东西移到两边都 import 的文件，或者把值传进去。
6. **包之间分层**：
   - `package-layers`：包只能 import 层号更小的包。理由：依赖只有一个方向，改一个包只影响它上面的包。修法：把两边都要的东西移到更低层的包，或由上层把它传进来。
   - `package-in-layer-table`：`app/packages/` 下不在分层表里的包，它的每个文件都报错（import 别的文件、被别的文件 import 或孤立的都算）。理由：不在表里的包不受 `package-layers` 约束。修法：把包放进分层表。
   - `composition-root`：包不能 import `app/packages/` 之外的 `app/` 文件。理由：组合根装着把所有功能连在一起的汇总类型，包 import 它就等于依赖所有功能。修法：在包的 contract 里只声明用到的字段，由组合根把值传进来。
7. **进程边界按可达性检查**：
   - `renderer-process`：从渲染进程入口（各包的 `renderer.tsx`、渲染进程组合根）能到达的文件不能引用 `node:*`、Electron、`node-pty`，也不能到达任何包的 `main.ts`。理由：渲染进程跑在没有 Node 的窗口里，这样的 import 会让打包或运行失败。修法：经 `window.workbench` 请求主进程，或把渲染进程需要的部分移进 `contract.ts`。
   - `main-process`：从主进程入口（各包的 `main.ts`、主进程组合根）和独立进程入口到达不了 React 和 DOM 相关的库。理由：这些进程跑在 Node 里，界面代码会被打包进去，DOM 库没有窗口就会失败。修法：从对方的 `contract.ts` 而不是 `renderer.tsx` import，视图用的类型放在视图旁边。
   - `contract-any-process`：从 `contract.ts` 只能到达 zod、别的 `contract.ts`、kit 的入口，以及 localization 的 `messages.ts`、`localization.ts` 和它们读的文案目录（`lib/locales/`）；连本包的 `lib/` 也不行。kit 按规定一个工具一个入口、没有 contract，文案目录集中在 localization 包，这两处是规则里点名放行的、在任何进程都能加载的代码。理由：contract 在每个进程里都要能加载。修法：contract 只放 zod schema、类型和作用在它们上面的函数，就写在 contract 里；用到进程的代码移到对应进程的入口。
   - 独立进程入口（存储 worker、终端宿主、各状态上报器）在 `.dependency-cruiser.cjs` 的 `standaloneEntries` 里单独登记：它们受 `main-process` 约束，又不会被当作渲染进程入口或 contract。
   - 这三条按可达性检查，dependency-cruiser 的可达性规则只能按路径匹配，所以 npm 包和 Node 内置模块用路径写：npm 包匹配 `node_modules/<名字>/`（检查找不到包时匹配裸包名），内置模块匹配 `node:*` 和 Node 的内置模块名。

## 运行

```sh
npm run lint:boundaries
```

`npm run check:static` 和提交钩子都会跑它。

## 新增一个包

1. 在 `.dependency-cruiser.cjs` 的 `packageLayers` 和上面的分层表里，把包放进它的层。
2. 建 `app/packages/<name>/`，按需要写 `contract.ts`、`main.ts`、`renderer.tsx`，实现放 `lib/`。包有独立进程的启动文件时，把它登记进 `standaloneEntries`。
3. 测试放 `tests/`：`*.test.ts` 由 `npm test` 运行，`*.test.tsx` 由 `npm run test:components` 运行，测试运行脚本自动找到它们。组件测试运行在 `tests/components/support/dom.ts` 提供的 DOM 里，测试文件不用 import 它。
4. 把旧位置的文件一并移走，不留重新导出旧路径的兼容文件。
