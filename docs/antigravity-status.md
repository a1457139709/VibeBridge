# Antigravity status integration

Decided in [接入 Antigravity CLI（全局插件上报处理状态）](https://github.com/a1457139709/VibeBridge/issues/462), from [调研：Antigravity CLI 能支持哪些工作台功能](https://github.com/a1457139709/VibeBridge/issues/455), its [research notes](https://github.com/a1457139709/VibeBridge/blob/ed52262f06c2264c9db54c3ee12eee79b6fff7f0/docs/research/antigravity-cli.md) and the Antigravity stage conclusion in [#453](https://github.com/a1457139709/VibeBridge/issues/453). Antigravity CLI (`agy`) is closed source, so every mapping follows Google's documentation and the CLI changelog:

- CL ([CHANGELOG.md at tag `1.5.27`](https://github.com/google-antigravity/antigravity-cli/blob/d1e3e30a7cd0212dfbb4862e04d7e5148707c081/CHANGELOG.md?plain=1), commit `d1e3e30`). Line references below are to this file.
- HOOKS ([hooks.md](https://antigravity.google/docs/hooks.md)), BUILD ([build-plugins.md](https://antigravity.google/docs/build-plugins.md)), PLUGINS ([plugins.md](https://antigravity.google/docs/plugins.md)), CMD ([cli/reference.md](https://antigravity.google/docs/cli/reference.md)), TITLE ([cli/title.md](https://antigravity.google/docs/cli/title.md)) and SKILLS ([skills.md](https://antigravity.google/docs/skills.md)). The documentation site has no versions; line references are to the copies read on 2026-12-11, whose content hashes in the site's [learning index](https://antigravity.google/api/learning-index.json) are `c9b442c8a5d9d9a2`, `d69c49bdb78534e2`, `9364752cf31e2a33`, `90b3c148d1403233`, `3f61bf00b521d07b` and `684556a74f8a51aa` respectively. A different hash means the page has changed since.

"Observed" below means seen in the #453 and #455 runs with `agy` 1.5.27 in an isolated HOME, through a probe plugin in the global plugins directory. Everything else is taken from the sources and untested against a real Antigravity. Only the latest Antigravity is supported; a problem on an older version is fixed as a bug.

## Installation

Antigravity has no way to load hooks for a single run: hooks load only from the global `~/.gemini/config/hooks.json`, the workspace's `.agents/hooks.json` and installed plugins (HOOKS L25-L29), there is no launch flag like `--plugin-dir` (CMD L127-L154), and plugins live in the global `~/.gemini/config/plugins/` or the workspace's `.agents/plugins/` (PLUGINS L101-L106). The Status Reporter is therefore a plugin, `vibebridge-status-reporter`, installed once into the global plugins directory. Placing the folder there installs it, enabled by default, with no entry in `config.json` (PLUGINS L106; observed); it does not go through `agy plugin install`.

Before using Antigravity panels, build or package the app and run the installer from the repository:

```sh
npm run install:antigravity-plugin                               # reporter from this checkout's dist/ and Electron (run npm run build first)
npm run install:antigravity-plugin -- --app outputs/VibeBridge.app  # reporter from a packaged app
npm run install:antigravity-plugin -- --plugins <directory>         # another plugins directory
```

With `--app`, the Electron executable is `Contents/MacOS/Electron` and the reporter is in `Contents/Resources/app/dist/`: packaging copies `Electron.app` without renaming its executable. The installer checks that the Electron executable and `antigravity-reporter.cjs` exist, removes any existing `~/.gemini/config/plugins/vibebridge-status-reporter/` and writes three files into it:

- `plugin.json` with only `name: "vibebridge-status-reporter"`, a lowercase kebab-case name (BUILD L137).
- `hooks.json` with one hook group, `vibebridge-status-reporter` (BUILD L476).
- `report`, an executable shell script. When `VIBEBRIDGE_STATUS_CONTEXT` is in its environment and the absolute Electron path and reporter path written at install time both still exist, it runs that Electron in Node mode on that reporter, passing the event name. Either way it then prints its answer, `{"decision":"allow"}` for `PreToolUse` and `{}` for every other event, and exits 0, so the script alone gives Antigravity its answer.

The script holds absolute paths, so run the installer again after moving the app or the checkout. Nothing else is touched: other plugins, `~/.gemini/config/hooks.json`, `~/.gemini/config/config.json` and settings stay as they are. Workbench itself never reads, writes or checks the plugins directory: Antigravity's `installStatusReporter` returns the configured command unchanged, and the launch only carries `VIBEBRIDGE_STATUS_CONTEXT` like every other Agent Type. A plugin that is missing, disabled or points to a moved app sends no event, so the panel stays at Error with a usable terminal; a plugin pointing to a moved app still answers.

The plugin also runs in the Antigravity App, the Antigravity IDE and `agy` sessions started outside Workbench, which share the global plugins directory (HOOKS L3, L29; PLUGINS L106). Plugin hooks inherit the environment of `agy` (observed), and those sessions have no `VIBEBRIDGE_STATUS_CONTEXT`, so the script answers without starting Electron. The plugin appears in `/plugin`'s Installed tab and in the App's Customizations › Installed (PLUGINS L86-L92, L112).

### Disabling

Disable the plugin the official way, with `agy plugin disable vibebridge-status-reporter` or `/plugin` (PLUGINS L222). Antigravity keeps the disabled state in `~/.gemini/config/config.json` under `plugins.vibebridge-status-reporter.enabled`, apart from the plugin folder, and overwriting or deleting the folder keeps it (observed). Disabled plugins run no hooks ([CL L1432](https://github.com/google-antigravity/antigravity-cli/blob/d1e3e30a7cd0212dfbb4862e04d7e5148707c081/CHANGELOG.md?plain=1#L1432), 1.1.7). Workbench neither detects nor undoes this, and re-running the installer does not re-enable the plugin; Antigravity panels then show Error. To enable it again:

```sh
agy plugin enable vibebridge-status-reporter
```

`agy plugin uninstall` removes both the folder and the `config.json` entry (observed); running the installer afterwards installs it again, enabled.

## Hooks

`hooks.json` registers five events of the six Antigravity has (HOOKS L116-L127), each with a `./report <Event>` command and `timeout: 3`, because hooks run synchronously with a 30-second default (HOOKS L212; BUILD L240). Plugin hook commands run with the plugin folder as working directory (BUILD L478), and receive camelCase JSON on stdin (HOOKS L216):

- `SessionStart`, `PreInvocation` and `Stop` as flat handler arrays.
- `PreToolUse` with `matcher: "^ask_question$"`. It is the only hook that can hold up a tool call, so it matches only the tool Workbench reports. A matcher is a regular expression (HOOKS L129-L141), so it is anchored to match exactly that name.
- `PostToolUse` with `matcher: ""`, matching every tool (HOOKS L133).

`PostInvocation` is not registered: `PreInvocation` and `Stop` already mark the start and end of each model loop.

No hook injects steps, changes a tool call or continues a stop. Plugin hooks must exit 0 with a JSON object (BUILD L478). `PreToolUse` answers `{"decision":"allow"}`, which lets the call proceed and leaves it to the next hook or the default policy (HOOKS L308); `decision` is required, and a plugin `PreToolUse` hook answering `{}` denies the call with `tool call denied by pre-tool hook:` and an empty reason (observed with `agy` 1.5.29 in [#505](https://github.com/a1457139709/VibeBridge/issues/505)). The 1.5.25 fail-open on unrecognised decisions covers only user and workspace hooks ([CL L77](https://github.com/google-antigravity/antigravity-cli/blob/d1e3e30a7cd0212dfbb4862e04d7e5148707c081/CHANGELOG.md?plain=1#L77)). Every other hook answers `{}`: it is the documented answer for `PostToolUse` (HOOKS L369), `SessionStart` and `PreInvocation` outputs are optional, and a `Stop` answer other than `decision: "continue"` lets the agent stop (HOOKS L532).

## Status Reporter

The bundled Status Reporter `antigravity-reporter.cjs` runs briefly for each hook using Electron in Node mode and shares the command-hook transport with Claude Code and GitHub Copilot. It forwards the event name from its argument, `conversationId`, `rootConversationId`, `fullyIdle` and `terminationReason` when present, and `toolCall.id` and `toolCall.name`. Tool arguments, `lastUserInput`, `error`, transcript and artifact paths stay in Antigravity. It writes nothing to standard output and exits successfully even when reporting fails; the `report` script gives the answer. Oversized or malformed hook input becomes observation loss.

## Current session

Every hook carries `conversationId` (HOOKS L224); it is the session ID that dispatch records point to ([ADR 0003](adr/0003-dispatch-records-point-to-sessions.md)). The current session follows the most recent `SessionStart`, which fires once per conversation before its first model call (HOOKS L122, L243) and has no field telling start, resume or clear apart (HOOKS L245-L249). It arrives when the conversation's first message is submitted, not at launch, at the folder trust prompt or after `/clear` (observed).

Events of another conversation are discarded once a `SessionStart` has set the current session. Events before any `SessionStart` are followed, because upstream [#2413](https://github.com/google-antigravity/antigravity-cli/issues/2413) reports that `agy -i` loses the first `SessionStart` in about 32% of launches; 8 `-i` launches in #453 all delivered it. Until a `SessionStart` arrives the panel reports no session, so a dispatch record of such a launch gets none.

Hooks also run inside sub-agents and carry `rootConversationId` there ([CL L184](https://github.com/google-antigravity/antigravity-cli/blob/d1e3e30a7cd0212dfbb4862e04d7e5148707c081/CHANGELOG.md?plain=1#L184), 1.5.22); the Hooks page does not list the field. An event whose `rootConversationId` is present and differs from its `conversationId` is a sub-agent's and is discarded. Sub-agent events are untested.

## Interpretation

| Native event (current session, main agent) | Projection | Source | Observed |
| --- | --- | --- | --- |
| `SessionStart` | Keep, following its `conversationId`; a different conversation clears pending waits. No Ready: `PreInvocation` follows at once | HOOKS L122, L241-L249 | Timing |
| `SessionStart` without `conversationId` | Error | HOOKS L224 | — |
| `PreInvocation` | Busy, clearing pending waits | HOOKS L401-L411 | Yes |
| `PreToolUse` for `ask_question` | Needs input, remembering `toolCall.id` | HOOKS L199-L200, L289-L299 | Not recorded |
| `PreToolUse` for another tool or without `toolCall.id` | Error: the matcher admits only `ask_question` | HOOKS L129-L141 | — |
| `PostToolUse` | Ends the wait with the same `toolCall.id`; Needs input while another wait remains, otherwise Busy | HOOKS L298, L356-L369 | Not recorded for `ask_question` |
| `Stop` with `terminationReason: "ERROR"` | Error | HOOKS L522 | — |
| `Stop` with `fullyIdle: true` | Done, counting background commands and asynchronous tasks; clears pending waits | HOOKS L524 | Yes |
| `Stop` with `fullyIdle: false` | Busy; clears pending waits | HOOKS L524 | Yes |
| Sub-agent events; events of another conversation | Discarded | CL L184 | Other conversations: no |
| Unrecognised event; reported observation loss | Error | — | — |

A background command that is still running gives `Stop` with `fullyIdle: false`; when it finishes, Antigravity wakes the agent, which runs `PreInvocation` again and ends with `fullyIdle: true` (observed; [CL L239](https://github.com/google-antigravity/antigravity-cli/blob/d1e3e30a7cd0212dfbb4862e04d7e5148707c081/CHANGELOG.md?plain=1#L239), 1.5.19). Other termination reasons, such as `MAX_INVOCATIONS`, follow `fullyIdle`.

Needs input covers only `ask_question`, the multiple-choice tool (HOOKS L199-L200). Permission prompts and artifact review, such as an implementation plan under `/plan`, have no hook event, so the panel stays Busy while they wait.

## Title and dispatch

Antigravity has no session title Workbench can read: without a configured `title` command the CLI does not change the terminal title (TITLE L13), and hook input has no title field. `title(raw)` returns no title for every terminal title, and the panel shows Untitled task.

Dispatch writes `/${skill} ${args}` in one piece; every skill becomes a slash command of the same name (SKILLS L168, L184-L186). The skill expands and receives the arguments (observed).

| Dispatch method | Support |
| --- | --- |
| Fill or submit to an existing panel | Supported: the text is written into the terminal |
| Submit to a new panel | Supported: launched with `-i <text>` (CMD L140) before the first `--` of the configured arguments, or last when there is none; `agy` rejects an instruction given as a positional argument (observed) |
| Fill into a new panel | Not supported |

Filling a new panel waits for the panel's first Ready, but Antigravity sends no event before the first submission and its `SessionStart` does not show Ready (upstream [#2365](https://github.com/google-antigravity/antigravity-cli/issues/2365#issuecomment-7548932997)). The dispatch menu greys out "New · Antigravity" while the dispatch method is Fill, and the main process refuses such a dispatch without adding a panel. Dispatch does not need processing status: a panel at Error still accepts dispatch to an existing panel. The dispatch record takes the first session ID, which arrives with the first submitted message's `SessionStart`.

## Known limits

- The plugin must be installed with `npm run install:antigravity-plugin` before use, and installed again after the app or checkout moves. Without it, or while it is disabled, panels show Error.
- A new panel shows Error until its first submission: `SessionStart` arrives only with a conversation's first message, not at launch, at the trust prompt or after `/clear`. After `/clear` the panel keeps the old state and session until the next message.
- Esc or Ctrl+C interrupts with no hook at all and no `Stop`; the panel stays at Busy until the next message (observed; upstream [#1348](https://github.com/google-antigravity/antigravity-cli/issues/1348)). `USER_CANCELED` is documented (HOOKS L522) but was never received.
- Needs input covers only `ask_question`, not permission prompts or artifact review such as `/plan`.
- No session title.
- Upstream #2413 reports `-i` launches losing the first `SessionStart` about 32% of the time; not reproduced in 8 runs. Such a launch is still followed, but reports no session until a later `SessionStart`.
- `/resume` and `/fork` within a running `agy`, and launches with `--conversation`, are untested. If they send no `SessionStart`, the resumed conversation's events are discarded as another conversation's and the panel keeps its state.
- Fill into a new panel is not supported.

Untested against a real Antigravity:

- Whether long-running daemon tasks such as dev servers count against `fullyIdle`; OSC 7501 and ACP turns do not count them ([CL L417](https://github.com/google-antigravity/antigravity-cli/blob/d1e3e30a7cd0212dfbb4862e04d7e5148707c081/CHANGELOG.md?plain=1#L417), 1.5.10; [CL L309](https://github.com/google-antigravity/antigravity-cli/blob/d1e3e30a7cd0212dfbb4862e04d7e5148707c081/CHANGELOG.md?plain=1#L309), 1.5.15).
- Sub-agent events and `rootConversationId`.
- Whether denying a permission sends any event.
- Needs input and the return to Busy around a real `ask_question`, and the `timeout: 3` handlers.

Requirements and evidence: [#462](https://github.com/a1457139709/VibeBridge/issues/462) and its tickets [#487](https://github.com/a1457139709/VibeBridge/issues/487), [#488](https://github.com/a1457139709/VibeBridge/issues/488), [#489](https://github.com/a1457139709/VibeBridge/issues/489), [#490](https://github.com/a1457139709/VibeBridge/issues/490), [#491](https://github.com/a1457139709/VibeBridge/issues/491) and [#492](https://github.com/a1457139709/VibeBridge/issues/492); research and real runs in [#455](https://github.com/a1457139709/VibeBridge/issues/455) and [#453](https://github.com/a1457139709/VibeBridge/issues/453).
