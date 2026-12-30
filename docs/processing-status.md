# Processing status integration

`ProcessingStatus`, exported by the [deep module](../app/packages/README.md) `app/packages/agent-status/`, owns, in the main process, report association, CLI event interpretation and the processing state observed for each launch. Run Supervision decides when that state is displayed: only while the run is running. The terminal host remains the authority for process lifecycle. Status is never derived from terminal input, output, titles, liveness or silence.

The states themselves are a separate entry point, `processing-state.ts`, because the renderer shows them and cannot load `index.ts`, which needs Node.

## Lifecycle and publication

Workbench prepares reporting credentials for every launch and passes them to the terminal host in the launch environment. Reports may arrive during startup; their facts are retained but are not visible or counted until the host reports the run as running. A running instance without a reliable fact projects Error. Failed launches have no processing state and keep the existing launch feedback.

The host's stopping fact revokes report acceptance. Exit removes observations and membership. Main-process shutdown closes the reporting listener, discards all credentials and observations, and awaits adapter resource cleanup.

Every accepted visible transition publishes through the existing Workbench snapshot subscription. Each panel in `snapshot.projects[].panels` (resident panels) and `snapshot.projects[].tray` (tray panels) is a panel view carrying its current run and, while that run is running, its `status`: the observed state, or Error without a reliable observation. Panels without a running run have no `status`. Frontends read status from the same panel views everywhere, including background projects; the project summary in the workspace toolbar groups the current project's resident panels, then its tray panels, by `status` into Ready, Busy, Needs input, Done and Error in that order, so counts and members come from one projection. Frontends do not deduplicate by session or interpret events.

## Current session

Each interpreter also reports the ID of the session its run is on now, following `/clear`, `/resume` and forks; it is undefined before the first session and after the current one ends. An Error leaves it unchanged. `ProcessingStatus` keeps it with the run's observation, so it disappears when the observation is released. Every session change publishes a snapshot.

Run Supervision answers one query from it: the live run that is on a session now, or none. `Panels` uses that run to locate the session, giving the project and panel the run belongs to. Dispatch records store only session IDs and find a panel through `Panels` ([ADR 0003](adr/0003-dispatch-records-point-to-sessions.md)). A run's first session can also be waited on: the wait gives the session ID at once if the run is on a session, otherwise on the first report of one, and gives no session if the run ends first or cannot be waited on. A dispatch to a panel without a session waits this way: it is recorded on the session, or dropped unpersisted when there is none. Input can likewise be sent on a run's first ready report (directly if it has reported ready before, whatever it shows now): it is never sent if the run ends first, and is refused if the run can no longer report ready. A dispatch that fills a new panel sends its command this way, and fails without leaving a dispatch when refused. Session IDs only locate panels; they are never used to resume a session.

## Reports

Each Agent Type's Status Reporter runs inside the CLI process and sends reports to a listener on loopback in the main process. The launch environment carries `VIBEBRIDGE_STATUS_CONTEXT`, a JSON object with `url`, `runId`, `agent` and a random per-launch `token`. The token is a launch-local capability: it is never persisted or exposed through DesktopAPI. Launch environments drop every inherited `VIBEBRIDGE_` variable, so a Workbench started inside another Workbench's terminal never hands that Workbench's context to its own runs; a launch that cannot be safely extended carries no context at all.

A report is one POST of a JSON object of at most 64 KiB:

```json
{
  "runId": "the launch run ID",
  "agent": "codex",
  "token": "the launch token",
  "payload": { "hook_event_name": "UserPromptSubmit", "session_id": "..." }
}
```

A report whose run, token or agent does not match an accepting launch is rejected with 403; a payload that is not an object is rejected with 400. Status Reporters treat only 204 as delivered. An accepted payload goes to the run's interpreter.

The payload format belongs to each Agent Type: its Status Reporter and interpreter live together in `app/packages/agent-status/lib/<agent>/` and ship in the same build. The one shared payload is `{ "observation": "lost" }`, sent when a Status Reporter cannot forward a fact. It projects Error; the next reliable fact establishes a state again.

## Agent Type adapters

Each Agent Type has one adapter under `app/packages/agent-status/lib/<agent>/`, implementing the `StatusAdapter` contract in `lib/adapter.ts`. `lib/status-adapters.ts` holds them in a closed table keyed by Agent Type, so CLI protocol differences stay inside this module. Callers and tests never see an adapter.

- `addStatusReporter` adds the Agent Type's Status Reporter to one launch, or, for Antigravity, whose reporter is a separately installed plugin, leaves the launch unchanged, and may return a cleanup for invocation resources. It never rewrites user files and throws when existing configuration cannot be safely extended; `ProcessingStatus` then launches the original command without reporting credentials, observed as Error.
- `createInterpreter` creates one interpreter per Agent Run. Its `interpretFact` receives authenticated main-run CLI facts, never observation reports, and returns a state, Keep for a known auxiliary fact, or Discard for an identifiable child, stale or duplicate fact. A fact it cannot classify is Error.
- After every Error, whether classified, reported as observation loss or caused by listener failure, `ProcessingStatus` calls `clearOutcomeState`. It discards outcome evidence such as pending waits, tools in progress and held stop reasons, and keeps session identity and duplicate records so stale facts stay discarded.

Hook-based Status Reporters run as one short-lived process per event, so their reports carry no shared order; an interpreter can discard only facts it identifies as stale or duplicate, and an unidentifiable late fact can still be misclassified. Plugin Status Reporters, pi's extension and OpenCode's TUI plugin, live as long as the CLI process and deliver each launch's reports in order. Status Reporters live beside their adapters as `<agent>/reporter.ts`, bundled as `<agent>-reporter.cjs`, `.mjs` or, for OpenCode, the plugin directory `opencode-reporter/`, and share the transport in `lib/reporter.ts`. The module's second entry point, `build-reporters.mjs`, builds every bundle for `scripts/build.mjs` and `scripts/test.mjs`.

To add an Agent Type:

1. Add `app/packages/agent-status/lib/<agent>/status.ts` and `reporter.ts`, the reporter's bundle in `build-reporters.mjs`, and the adapter's entry in `lib/status-adapters.ts` (TypeScript rejects a missing one).
2. Add its samples to `app/packages/agent-status/tests/agent-status-contract.test.ts` and pass the contract.
3. Test its interpretation rules by sending reports to `ProcessingStatus` in `app/packages/agent-status/tests/`, and its launch and Status Reporter with a CLI double in `tests/fixtures/<agent>-cli.cjs` inside a real PTY.
4. Document trust, preservation, identity and known limits in `docs/<agent>-status.md`.

## CLI interpretation

The mapping decisions are in [spec #89](https://github.com/a1457139709/VibeBridge/issues/89). Codex and Claude launches add native command hooks through session-only configuration flags, and their payloads name events with `hook_event_name`; pi adds an invocation-only official extension, and its payloads name events with `type`; OpenCode adds a TUI plugin through the launch environment's `OPENCODE_CLI_CONFIG_CONTENT`, leaving the command unchanged, and its payloads name events with `type`; GitHub Copilot adds a temporary plugin of native command hooks through `--plugin-dir`, and since its payloads do not name events, each hook command passes the event name to the Status Reporter as an argument; Antigravity has no way to load hooks for one launch, so its `addStatusReporter` leaves the command unchanged and a plugin of native command hooks, installed once into the global plugins directory by `npm run install:antigravity-plugin`, reports only from launches whose environment carries the reporting context, passing the event name as an argument as for GitHub Copilot. See [Codex status integration](codex-status.md), [Claude status integration](claude-status.md), [pi status integration](pi-status.md), [OpenCode status integration](opencode-status.md), [GitHub Copilot status integration](copilot-status.md) and [Antigravity status integration](antigravity-status.md). A CLI that does not report a reliable state remains usable with Error.
