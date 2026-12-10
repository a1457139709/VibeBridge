# GitHub Copilot status integration

Decided in [接入 GitHub Copilot CLI，并支持按类型关掉填入到新面板](https://github.com/a1457139709/VibeBridge/issues/461), from [调研：GitHub Copilot CLI 能支持哪些工作台功能](https://github.com/a1457139709/VibeBridge/issues/451) and the real runs in [#456](https://github.com/a1457139709/VibeBridge/issues/456). Copilot CLI is closed source, so every mapping follows GitHub's documentation and Copilot's changelog, pinned to a commit:

- Hooks reference ([hooks-reference.md at github/docs `4f48d8d`](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1)).
- Plugin reference ([cli-plugin-reference.md at github/docs `4f48d8d`](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/copilot-cli-reference/cli-plugin-reference.md?plain=1)).
- Command reference ([cli-command-reference.md at github/docs `4f48d8d`](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/copilot-cli-reference/cli-command-reference.md?plain=1)).
- CHANGELOG ([changelog.md at tag `v1.0.123`](https://github.com/github/copilot-cli/blob/8f47fe1216a6f02e723640e04d9ac2c4bdd8acd1/changelog.md?plain=1); its newest entry is 1.0.122).

"Observed" below means seen in the #456 runs with Copilot CLI 1.0.123 and a BYOK model, through a probe plugin loaded with `--plugin-dir`. Everything else is taken from the sources and untested against a real Copilot.

## Injection

Each launch creates an owner-only (0700) temporary directory under the Workbench data directory holding a plugin of exactly two files, each mode 0600: `plugin.json` in the legacy format with only `name: "vibebridge-status"` ([PLUGIN L184-L190](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/copilot-cli-reference/cli-plugin-reference.md?plain=1#L184-L190)), and `hooks.json` with `version: 1` ([PLUGIN L397](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/copilot-cli-reference/cli-plugin-reference.md?plain=1#L397)). Workbench adds `--plugin-dir <directory>` ([CMD L754](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/copilot-cli-reference/cli-command-reference.md?plain=1#L754)) before the first `--` of the configured arguments, or last when there is none; the user's own `--plugin-dir` arguments stay. A `--plugin-dir` mount has no persisted activation ([PLUGIN L32](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/copilot-cli-reference/cli-plugin-reference.md?plain=1#L32)), so it lasts for that run only. Loading such a plugin and receiving its hooks was observed. The user's `~/.copilot`, the repository's `.github/hooks` and `.github/copilot/settings*.json` are neither read nor changed.

Exit or launch failure removes the directory, and Workbench shutdown awaits that cleanup. If the plugin cannot be written, Workbench launches the original command, observed as Error, as for Claude Code and Codex. Managed `allowManagedHooksOnly` blocks hooks from user-enabled plugins ([HOOKS L64-L75](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L64-L75)), and `disableAllHooks` skips them ([HOOKS L927-L936](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L927-L936)); no event then arrives and the panel stays at Error with a usable terminal. Workbench does not detect these settings. Hooks from `--plugin-dir` plugins also run in folders that are not trusted ([CHANGELOG L216](https://github.com/github/copilot-cli/blob/8f47fe1216a6f02e723640e04d9ac2c4bdd8acd1/changelog.md?plain=1#L216), 1.0.119).

`hooks.json` registers one command hook for each of `sessionStart`, `sessionEnd`, `userPromptSubmitted`, `postToolUse`, `postToolUseFailure`, `notification`, `agentStop` and `errorOccurred`, under their camelCase names, so payload fields are camelCase ([HOOKS L313-L326](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L313-L326); observed, with `notification_type` the one snake_case field). Each handler uses the documented `bash` key with `timeoutSec: 3` ([HOOKS L126-L185](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L126-L185)). The #456 probe used the `exec` and `args` form instead, so the `bash` form has not run against a real Copilot. A failed or timed-out hook is logged and skipped for every registered event ([HOOKS L914-L925](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L914-L925)).

Three hooks are deliberately not registered:

- `preToolUse`: a command `preToolUse` hook that crashes or exits non-zero denies the tool call ([HOOKS L516](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L516)), so a reporter failure would change Copilot's behaviour.
- `permissionRequest`: it decides permissions ([HOOKS L301](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L301)).
- `subagentStart` and `subagentStop`: sub-agent events are recognised by `parentAgentId` instead.

## Status Reporter

The bundled Status Reporter `copilot-reporter.cjs` runs briefly for each hook using Electron in Node mode and shares the command-hook transport with Claude Code. Copilot's camelCase payloads do not name their event, so each hook command passes the event name as the reporter's argument. The reporter forwards `sessionId`, `source`, `notification_type` and `errorContext` when present, whether `parentAgentId` is present, and, for a payload with `prompt`, whether the prompt starts with `<system_notification>`. Prompt text, tool input and output, messages and transcripts stay in Copilot. It writes nothing to standard output, so it never returns `additionalContext` or a decision, and it exits successfully even when reporting fails. Oversized or malformed hook input becomes observation loss.

## Current session

One Copilot process can run several sessions, and switching the foreground session has no hook ([CMD L623, L656](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/copilot-cli-reference/cli-command-reference.md?plain=1#L623)). Background sessions keep sending their hooks, each with its own `sessionId` (observed). The current session therefore follows the most recent:

- `sessionStart`; or
- user-typed `userPromptSubmitted`: without `parentAgentId`, and with a prompt that does not start with `<system_notification>`.

A user can type only into the foreground session, so the first message after switching back to a running session carries that session's ID; that switch itself sends no `sessionStart` (both observed with `/resume`). Every other event of a session other than the current one is discarded, as is every event carrying `parentAgentId` ([HOOKS L320-L326](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L320-L326)): sub-agents send `userPromptSubmitted` and `agentStop` under their own session IDs with `parentAgentId` (observed). An event without a session ID is Error.

`sessionStart` arrives only when a session's first message is submitted, not at startup, `/clear` or `/fork` (observed). The first launch reports `source: "new"` and a fork `source: "resume"` (observed); `startup` is documented ([HOOKS L328-L351](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L328-L351)) but was not seen. `/clear` sends the old session's `sessionEnd` with `reason: "user_exit"` at once ([HOOKS L367-L372](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L367-L372); observed); a background session's `sessionEnd` arrives only when the CLI exits (observed).

The current session's `sessionEnd` retires it: the panel keeps its state and the session ID it reports, and later events of that session are discarded until a `sessionStart` or a user-typed prompt of that session follows it again. Unlike the other Agent Types, the reported session ID stays after its session ends ([processing-status.md](processing-status.md#current-session)).

## Interpretation

| Native event (current session, main agent) | Projection | Source | Observed |
| --- | --- | --- | --- |
| `sessionStart` (`new`, `resume`, `startup`) | Ready | [HOOKS L328-L351](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L328-L351) | `new`, `resume` |
| User-typed `userPromptSubmitted` | Busy, following its session | [HOOKS L395-L432](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L395-L432) | Yes |
| `userPromptSubmitted` whose prompt starts with `<system_notification>` | Busy: a finished background shell or sub-agent woke the main agent; the session is not followed | [HOOKS L395-L432](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L395-L432); the prefix is undocumented | Yes |
| `postToolUse`, `postToolUseFailure` | Busy, ending a wait for input | [HOOKS L520-L583](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L520-L583) | Yes |
| `notification`: `permission_prompt`, `elicitation_dialog` | Needs input | [HOOKS L842-L884](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L842-L884) | Yes |
| `notification`: any other type (`shell_completed`, `agent_completed`, `agent_idle`, …) | Keep | [HOOKS L842-L884](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L842-L884) | `shell_completed`, `agent_idle` |
| `agentStop` | Done, meaning the main agent ended this turn; background work is not counted | [HOOKS L298, L584-L611](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L584-L611) | Yes |
| `errorOccurred` | Error; the next event of the session sets the state again | [HOOKS L685-L720](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L685-L720) | `model_call` |
| `sessionEnd` | Keep, retiring its session | [HOOKS L367-L393](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L367-L393) | Yes |
| Events with `parentAgentId`; events of another session | Discarded | [HOOKS L320-L326](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L320-L326) | Yes |
| Unrecognised event; event without a session ID; reported observation loss | Error | — | — |

`permission_prompt` carries no tool or request ID ([HOOKS L851-L861](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/hooks-reference.md?plain=1#L851-L861)), so Workbench keeps no record of waits: the next tool event, user prompt, `agentStop` or `errorOccurred` of the session replaces Needs input with its own state. Writing files and shell commands that are not read-only prompt for permission; `ask_user` raises `elicitation_dialog` (observed).

`errorOccurred` fires once for every retry of a model call, with `recoverable: true` every time, including the last; after giving up, or after an error that is not retried such as a 400, the turn ends with no `agentStop` and no other hook (observed). Retrying and failing cannot be told apart, so `recoverable` is ignored: the panel shows Error at once and returns to Busy or Done when a tool event or `agentStop` shows the retry succeeded. A model error before the session's first message (`No model is selected`) raises no `errorOccurred` (observed).

## Title and dispatch

The title comes from the terminal title, formatted as the session title with a `GitHub Copilot` suffix ([CHANGELOG L3866](https://github.com/github/copilot-cli/blob/8f47fe1216a6f02e723640e04d9ac2c4bdd8acd1/changelog.md?plain=1#L3866), 1.0.66). The observed form is `<session title> - GitHub Copilot`, the separator being U+0020 U+002D U+0020, and plain `GitHub Copilot` before a session has a title; a fork's title ends with ` (fork)`, and the title does not change while busy. `title(raw)` trims the title and strips the ` - GitHub Copilot` suffix; an empty remainder, plain `GitHub Copilot` or any title without the suffix means no title. ` (fork)` is kept. With a BYOK model the session title is the first message; with GitHub-provided models it is untested. `COPILOT_DISABLE_TERMINAL_TITLE` turns titles off ([CHANGELOG L4811](https://github.com/github/copilot-cli/blob/8f47fe1216a6f02e723640e04d9ac2c4bdd8acd1/changelog.md?plain=1#L4811)).

Dispatch writes `/${skill} ${args}` in one piece, as for Claude Code ([CMD L1357-L1367](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/copilot-cli-reference/cli-command-reference.md?plain=1#L1357-L1367)). The skill expands and `$ARGUMENTS` receives the arguments as written (observed). Positional arguments passed to skills are preserved since 1.0.115 ([CHANGELOG L579](https://github.com/github/copilot-cli/blob/8f47fe1216a6f02e723640e04d9ac2c4bdd8acd1/changelog.md?plain=1#L579)), the minimum version the capability description names.

| Delivery | Support |
| --- | --- |
| Fill or submit to an existing panel | Supported: the text is written into the terminal |
| Submit to a new panel | Supported: launched with `-i <text>` before the first `--` of the configured arguments, or last when there is none ([CMD L732](https://github.com/github/docs/blob/4f48d8d1f0fc9323ae11b88bac6a459ec057b55b/content/copilot/reference/copilot-cli-reference/cli-command-reference.md?plain=1#L732)); Copilot rejects an instruction given as a positional argument with `Invalid command format` |
| Fill into a new panel | Not supported |

Filling a new panel waits for the panel's first Ready, but Copilot sends no event before the first submission, so the fill would never be pasted. The dispatch menu greys out "New · GitHub Copilot" while the effective delivery, after ⌥ inversion, is Fill, and the main process refuses such a dispatch without adding a panel, with the message that GitHub Copilot cannot fill into a new panel and that the user should submit instead or dispatch to an existing panel. The dispatch record takes the first session ID, which arrives with the first submitted message's `sessionStart`.

## Known limits

- A new panel shows Error until its first submission: nothing arrives at startup, and `sessionStart` waits for the first message. After `/clear` or `/fork` the panel keeps the old session's state until the next message.
- Denying a permission, pressing Esc on a permission prompt and pressing Esc while running send no hook (observed). The panel stays at Needs input or Busy respectively until the next message.
- Done does not count background work. A finished background task wakes the main agent, and the panel returns to Busy.
- While Copilot retries a model call, the panel briefly shows Error.
- Copilot approves read-only shell commands (`ls`, `cat`, `echo`, `sleep`) without a permission prompt or notification (observed). This is Copilot's behaviour, not a missed report.
- Permission requests in a background session are not shown: their `permission_prompt` carries the background session's ID and is discarded (observed).
- Switching sessions from the sidebar is untested, as are session titles with GitHub-provided models.
- Fill into a new panel is not supported, since Copilot sends no event before the first submission.
- Managed `allowManagedHooksOnly` or `disableAllHooks` leaves the panel at Error.
- The `bash` hook form with `timeoutSec: 3` has not run against a real Copilot.

Requirements and evidence: [#461](https://github.com/a1457139709/VibeBridge/issues/461) and its tickets [#476](https://github.com/a1457139709/VibeBridge/issues/476), [#477](https://github.com/a1457139709/VibeBridge/issues/477), [#478](https://github.com/a1457139709/VibeBridge/issues/478), [#479](https://github.com/a1457139709/VibeBridge/issues/479), [#480](https://github.com/a1457139709/VibeBridge/issues/480) and [#481](https://github.com/a1457139709/VibeBridge/issues/481); real-run evidence in [#456](https://github.com/a1457139709/VibeBridge/issues/456).
