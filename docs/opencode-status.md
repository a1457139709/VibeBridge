# OpenCode status integration

> Design, not yet implemented. Decided in [接入哪些 Agent CLI，以及拿不到处理状态的 CLI 如何对待](https://github.com/a1457139709/VibeBridge/issues/453#issuecomment-7516167138) from [调研：OpenCode 能支持哪些工作台功能](https://github.com/a1457139709/VibeBridge/issues/450). Every mapping follows OpenCode's official documentation and source at [v2.4.6](https://github.com/anomalyco/opencode/tree/v2.4.6) and has not been confirmed by a real run. Rewrite this page to describe the shipped behavior when the Status Reporter lands.

OpenCode 2 runs a shared background service per user by default: every local client connects to it, and it owns sessions, permissions and tool execution ([cli/index.mdx L47-68](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/cli/index.mdx#L47-L68)). A server plugin would see every session of every client, and launch environment variables cannot reach a service that is already running. The Status Reporter is therefore a **TUI plugin**: it runs in the panel's own terminal client process, which knows which session that terminal shows.

Only OpenCode 2 is supported; the capability description names the minimum version. OpenCode 1 neither reads `cli.json` nor runs V2 plugins ([migrate-v1.mdx](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/migrate-v1.mdx)), so a V1 run never loads the reporter and stays at Error with a usable terminal. No version probe is made at launch.

## Injection

Workbench sets `OPENCODE_CLI_CONFIG_CONTENT` for the launch. OpenCode merges it over the global `cli.json` for that process only; nested objects merge, while arrays and scalars from the variable replace the file's values ([cli/config.mdx L51-60](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/cli/config.mdx#L51-L60)). `cli.json` has a single global copy and no project layer.

The variable sets only `plugins`; when the user has set `OPENCODE_CLI_CONFIG_CONTENT` themselves, its other keys are kept, since OpenCode merges the variable over `cli.json` key by key and replacing it whole would drop them. Because the array replaces the user's, Workbench reads the existing entries — from the user's own variable when it has a `plugins` key, otherwise from `cli.json` (JSONC) — keeps them in order, and appends the reporter's absolute directory last, after any disable directives such as `-*`. A missing `cli.json` counts as an empty list. If the existing configuration cannot be read or parsed, or the result exceeds a safe length, Workbench launches the original command, observed as Error, as for Claude Code and Codex. OpenCode silently ignores an unparsable variable ([config.ts L32-34](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/cli/src/config/config.ts#L32-L34)), so Workbench must write valid JSON. OpenCode resolves every relative plugin path, from the file or the variable, against the global config directory (`$OPENCODE_CONFIG_DIR`, else `$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode`, on macOS too) ([plugin/context.tsx L115](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/plugin/context.tsx#L115)), so existing entries are copied unchanged.

No files are written, `--standalone` is not added and `OPENCODE_CONFIG_CONTENT` is not used. CLI plugins stay active when the TUI connects to a remote service ([cli/plugins.mdx L6-26](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/cli/plugins.mdx#L6-L26)). While the variable is set, edits to `plugins` in `cli.json` take effect only after the panel restarts.

## Source and delivery

The plugin reads the launch capability from `VIBEBRIDGE_STATUS_CONTEXT`. Tools and shells run in the background service and do not inherit the TUI's environment. In `setup` it subscribes with `context.data.on` and reads `ui.router.current()` and `context.data.*` ([build/plugins/cli.mdx L41-90](https://github.com/anomalyco/opencode/blob/v2.4.6/services/site/src/docs/content/build/plugins/cli.mdx#L41-L90)). It registers no commands, keybindings, slots or routes, never replies to permissions or forms, and never navigates. TUI plugins have no interface for tools or prompts. A throwing `setup` disables only that plugin ([plugin/context.tsx L197-209](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/plugin/context.tsx#L197-L209)); callbacks must swallow their own errors and deliver asynchronously.

## Current session

The current session is the session route of `ui.router.current()` ([context.ts L147-155](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/plugin/src/tui/context.ts#L147-L155)), mapped to its root with `data.session.root(id)` when the user opens a sub-agent session. The `home` route — at startup and after `/new` or `/clear` — has no session, and neither does the placeholder session that `--continue` routes to until the last session is found ([app.tsx L401-409](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/app.tsx#L401-L409)), which OpenCode's own session tabs also treat as no session. Another plugin's page keeps the last session: it is a passing screen over the session the user returns to.

OpenCode publishes no route change event. The route is a Solid store that only the host's `solid-js` can track, and only in the Bun build, so the reporter re-reads the route and the current root session's status on every event and on a short poll instead. The poll also catches the status snapshot OpenCode fetches after connecting or reconnecting, since events missed while disconnected are not replayed; a status change that arrives with an event is reported by that event, so the poll never turns Done back into Ready.

Events cover every session on the shared service, so only the current root session and its descendants (`data.session.family`) affect the panel. A sub-agent's first events can arrive before OpenCode has loaded its session and added it to the root's family; the reporter then loads that session and its unknown ancestors itself and decides afterwards, keeping the order of what it reports. Forms not tied to a session (MCP elicitations, session `global`) are ignored. Session tabs, `/sessions` and `--session` change the current session; the panel then shows that session's state at once, and waits recorded for the previous session are forgotten. Other tabs are not reflected, including a background tab waiting for approval ([processing-status.md](processing-status.md#current-session)); returning to a session whose permission is still unanswered shows Busy until its next wait.

## Interpretation

Event schemas: [session-event.ts L244-263](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/schema/src/session-event.ts#L244-L263), [permission.ts L45-54](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/schema/src/permission.ts#L45-L54), [form.ts L173-175](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/schema/src/form.ts#L173-L175), [job.ts](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/schema/src/job.ts).

| Native fact (current root session and its descendants) | Projection |
| --- | --- |
| `home` route; switching to a session whose `data.session.status` is `idle` | Ready |
| `session.execution.started`; switching to a `running` session; retries within an execution | Busy unless an unresolved wait remains |
| `permission.asked`; `form.created` | Needs input |
| `permission.replied` (by `requestID`); `form.replied` / `form.cancelled` (by `id`) | Busy when all known waits have resolved |
| Root `session.execution.succeeded` with a running descendant session or a running job | Busy: a Spawned Task is still running |
| Root `session.execution.succeeded` with neither | Done, meaning this turn ended |
| `session.execution.interrupted`, `reason: "user"` | Ready, or Busy while a Spawned Task runs |
| `session.execution.interrupted`, `reason` `shutdown`, `superseded`, `inactivity` or unknown | Error |
| `session.execution.failed` | Error |
| Reported observation loss | Error |

A finished job wakes its session with a new execution, which starts with `session.execution.started` and is Busy ([execution.ts L84-110](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/core/src/session/execution.ts#L84-L110)). After `shutdown` the service keeps the execution and continues it on restart ([execution.ts L176-180](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/core/src/session/execution.ts#L176-L180)); the restarted execution's `started` returns the panel to Busy. v2.4.6 emits only `user` and `shutdown`; the other reasons are reserved in the schema.

Waits are kept by ID per session. An interrupted execution drops its pending permissions without publishing `permission.replied` ([core/permission.ts L368-372](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/core/src/permission.ts#L368-L372)), so any end of a session's execution (succeeded, failed or interrupted) also clears that session's remaining permission waits. This changes only the reporter's own record. Forms are cancelled with `form.cancelled` on interruption ([core/form.ts L160, L210](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/core/src/form.ts#L160)). With `session.permissions: "autoaccept"`, `permission.asked` is followed at once by `permission.replied`.

## Spawned Tasks

The main execution's `succeeded` does not wait for background work ([background.ts L26-34](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/core/src/session/background.ts#L26-L34)). A Spawned Task is either:

- a descendant session whose `data.session.status` is `running`, a stable interface that OpenCode's own notifications plugin uses the same way ([notifications.ts L21-32, L72-77](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/feature-plugins/system/notifications.ts#L21-L32)); or
- a job in `data.job.list(rootSessionID)` with `status: "running"`, kept current with `experimental.job.updated`. The list covers the session and every session below it ([context.ts L114-116](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/plugin/src/tui/context.ts#L114-L116)). Jobs are what the Agent started and what wakes the session on completion: background shells, sub-agents, image, video and Code Mode work.

The job interface is marked Experimental and may change incompatibly; it is used deliberately because its scope matches Spawned Task. If it is missing or its shape changes, jobs are not counted: Done can then arrive while a background shell runs, as with Codex. Treat that as a bug.

The shell interface (`data.shell.list`, `shell.created` / `shell.exited` / `shell.deleted`) is not used, though it is not experimental. Shells belong to a location, not a session; the link is only the creator's `metadata.sessionID`, which the Shell service never interprets ([schema/shell.ts L36-37](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/schema/src/shell.ts#L36-L37)). Shells that users run themselves in a session ([session/shell.ts L20-25](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/core/src/session/shell.ts#L20-L25)) and scheduled automations ([automation/shell.ts L70](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/core/src/automation/shell.ts#L70)) carry the same tag but are not Spawned Tasks; counting them would keep the panel Busy behind a user's own dev server. OpenCode itself uses shells only to list them in its composer ([tabs.ts L20-34](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/routes/session/composer/tabs.ts#L20-L34)). Using both interfaces would double the logic and test doubles and bring the scope problem back as a fallback.

## Title and dispatch

The title comes from the terminal title ([app.tsx L659-686](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/app.tsx#L659-L686)). `title(raw)` strips the `OC | ` prefix, and `OpenCode` means no title. Titles over 40 characters arrive cut to 37 plus `…`, and users can turn titles off with `terminal.title`.

Dispatch writes `@${skill} ${args}` in one piece. OpenCode sends it as plain text, and the model loads the skill with its `skill` tool. The capability description says the model, not the CLI, loads the skill. A structured skill attachment requires selecting the `@` completion item before typing arguments ([autocomplete.tsx L436-446](https://github.com/anomalyco/opencode/blob/v2.4.6/packages/tui/src/component/prompt/autocomplete.tsx#L436-L446)), which would change the dispatch interface and depend on input timing ([ADR 0017](adr/0017-dispatch-only-types-into-the-cli.md)). Slash invocation of skills was removed in v2.0.4 ([199aabe](https://github.com/anomalyco/opencode/commit/199aabe9e2)); `/skill args` likewise reaches the model as text. Observed with OpenCode 2.4.6 and one model.

## Known limits

- Only the current session is reported; other tabs, including one waiting for approval, are not.
- Spawned background work depends on the experimental job interface.
- The model, not OpenCode, decides whether a dispatched skill is loaded.
- Titles are cut to 40 characters, and are absent when `terminal.title` is off.
- An OpenCode 1 run, an unreadable plugin configuration or a plugin load failure stays at Error.
