# Coding Standards

## Current design only

The code describes the **current design**: the one set by the latest spec, issue resolutions, and ADRs. When a change replaces a design, the old design leaves the codebase in the same change. History lives in issues, PRs, and git.

### Code

- Replace the old implementation outright. Update every caller to the new interface in the same change.
- Each behaviour has one code path: the current one. Names, layering, and module boundaries follow the current design, even when that means renaming or moving existing code.
- Remove anything that exists only for the old design: compatibility shims, alias exports, deprecated paths, dual reads or writes, fallback branches for inputs the current design no longer produces.

### Persisted data

- Stored formats (`settings.json`, `projects.sqlite`, …) are read in their current format only. When a format changes, the store drops the old-format data when it opens (a table, or a key in `settings.json`), keeps everything the change does not touch, and converts nothing. The PR names what users lose.
- A format stores what the current design needs. A later change drops and starts over, so a field waits for the design that uses it.
- These two rules hold while VibeBridge has no users whose data must survive an upgrade; revisit them before it does.
- How a file treats invalid content is decided per file, in its ADR or issue resolution. A file that cannot be read at all is reported clearly and left untouched.

### When decisions conflict

Specs, issue resolutions, ADRs, and these standards record decisions made at the time, and any of them may be revised. The latest decision wins. When a change contradicts an earlier document, update or remove that document in the same change, and name the conflict in the PR instead of silently following either side.

### Comments and docs

Source code carries no comments: names and structure say what code does, and a decision the code cannot show goes into `docs/adr/`.

An ADR records one decision: what was decided, why, and the options rejected, in domain terms. File paths, function and API names, constants, and the behaviour of external tools stay out of it; the code and its tests carry those, and a test double pins down how an external program behaves. A fact the code and tests already show is deleted, not moved into a document. `npm run check:comments` enforces it against a baseline that only shrinks; `/delete-comment` is the process for what the baseline still holds. The reasoning is in `docs/adr/0010-code-carries-no-comments.md`.

README and `docs/` state what the current design is and why. Phrasings such as "formerly", "previously", "now", "no longer", or "kept for old callers" belong in the PR, not the repository.

### Scope

These rules apply to every change. Old design found outside the change under review becomes its own issue rather than growing the current change.

## Functions

A function takes at most three parameters. Beyond that, its values travel as one object named for what they describe, so each call site reads them by name. `npm run check:lint` enforces it with oxlint's `max-params`, holding existing functions to `scripts/max-params-baseline.json`, a baseline that only shrinks.

A function earns its name by hiding more than it shows: calling it is simpler than reading its body. A module-local function (an unexported function or a private method) whose body is a single call or `new` expression of at most 100 characters, optionally awaited, and which is referenced only as a direct call, at most twice, is written inline where it is used. `npm run check:source-shape` enforces it, holding existing functions to `scripts/shallow-function-baseline.json`; a type guard is exempt, since inlining it loses the narrowing.

## Failure handling

A caught error goes to one of three places: it is rethrown, it is reported to the user, or the code falls back as designed. A designed fallback points to the spec, ADR, or issue resolution that sets it.

- A `catch` handles the cases it recognises and rethrows the rest.
- When callers act differently depending on why something failed, the failures stay distinct. When every caller does the same thing whatever the cause, the lower layer may fold them into one result: inspecting a directory treats every path it cannot read as an invalid path.
- A `??` fallback is for a value the design lets be absent. A value that should exist and is missing raises an error.
- Errors are not logged: VibeBridge has no logging or diagnostics yet.
- Lint exceptions are listed per file in the lint configuration or a shrinking baseline, never as inline disable directives (`docs/adr/0010-code-carries-no-comments.md`).

How a failure is shaped and carried across processes is under **Assertions** in **Tests**.

## Types

- Data crossing a process boundary is parsed once, by the receiver, with the shared schema, into domain types (`docs/adr/0012-each-process-boundary-checks-what-it-receives.md`).
- A fixed set the program uses at runtime, to validate data it receives or to list its values, is defined once, as a `z.enum` bound to a top-level `const` named `<name>Schema`. Its type is `z.infer` of that schema, and its values are exported as the schema's `.enum` under the type's name: `export const DispatchMethod = dispatchMethodSchema.enum`. Outside that module a value is written `DispatchMethod.fill`, never as a string literal. Three derived forms are allowed: a schema whose values are the keys of a registry, `panelTypeSchema = z.enum(panelTypes)` with `panelTypes` taken from `Object.keys(panelTypeDefinitions)`; a schema that extends another set, `z.enum(['auto', ...axisSchema.options])`; and a field that needs its own error, `z.enum(dispatchMethodSchema.options, { error })`. A module does not export a string array `as const`; it lists a set with `<name>Schema.options`. Two places keep literals because the compiler already checks them: the keys of a mapping checked as `Record<DispatchMethod, …>`, and the `kind` tags of a discriminated union, such as `DispatchPanel`'s `'new'` and `'existing'`.
- A set that exists only in types is a string-literal union, `type Side = 'top' | 'bottom' | 'left' | 'right'`, and its values are written as literals; the compiler checks them. A wider union that includes a runtime set, such as `ProcessingState`, is such a set.
- `npm run check:value-literals` enforces both under `app/`. It reports a `z.enum` whose schema is used only as a type and through its constants; a literal whose expected type is exactly one set's values; and an `as const` array, or the values of an `as const` mapping, that list exactly one set's values.
- A token used only to compare identity has a type of its own, not `{}` or `object`.
- A property whose value may be unknown is written plainly, `{ cleanup }`, and declared `T | undefined`: required when every object passes it, `name?: T | undefined` when some leave it out. `npm run check:conditional-spreads` rejects spreading it in conditionally.

## Checks

A `check:*` script reports only what it matches exactly, so each report is a real violation. What needs judgement, such as whether a string that equals a set's value means that value, is left to review. A change that adds or changes a check's rules sweeps the files the check scans for code the rule is meant to cover but does not report, and fixes each one or names it in the PR as not covered.

## Tests

### Data

Each test creates the data it needs and cleans it up, so a clean checkout passes without artifacts left by earlier tasks. Fixtures are named by the behaviour they stand for.

A test that covers every member of a domain set (panel types, dispatchable types) iterates the program's own list, such as `panelTypes`, so adding a member adds no test.

### Branches

A test body has no branches. Each case of a table-driven test carries the data and setup it needs, or becomes its own test. `npm run check:test-branches` enforces it for an `if` or conditional expression whose condition contains a `===` or `!==` comparison with a string literal, inside a `test(...)` callback or a desktop test's exported `run`, holding existing tests to `scripts/test-branch-baseline.json`, a baseline that only shrinks.

### Assertions

A test confirms the program's **behaviour**: the state it ends in, the data it produces, the requests it sends. Wording is presentation and confirms nothing.

- Assert structured values: a pure function's return value, the `Workbench`'s state or `window.workbench.fetchSnapshot()`, the arguments a main-process call received.
- Logic that derives what a view shows (whether a change happened, whether saving is allowed, which problem applies) lives in a pure function beside the view, a **presentation model** that returns structured values; the component renders its result. Unit tests import it directly, from `app/renderer` as from `app/shared`. The pattern is `presentDirectoryField` in `app/renderer/projects/directory-field.ts`, shared by the edit project form and the setup guide.
- A failure is a discriminated union whose `kind` names it and whose fields carry its data. A mapping function turns it into a `MessageReference` (message id and values) where it is shown, so derived results carry the failure rather than translated text; the view shows it with `translate(reference)`, and the main process throws it with `envelope(reference)`. Across processes a failure the caller branches on is returned as such a union; a thrown error carries the `message()` envelope.
- Component tests confirm the wiring between view and program. They locate elements by role, with the accessible name from the locale: `{ name: t('localDirectory') }`, where `t` is `localize('en').t`, imported from `tests/components/support/localization.ts`. A message shown next to a control is found through the control's description: `{ name: t('projectName'), description: t('nameRequired') }`.
- When the behaviour is that the view shows something, the test asserts which message it shows and with which values, built with `t(id, values)`.
- Each message is asserted on its own, never as text concatenated from several messages, fixture values or layout glyphs (`·`, `＋`, `↗`). An accessible name that combines values comes from a locale message (`t('panelTitle', …)`) or is matched by a predicate on the fixture value (`name => name.startsWith(title)`).
- A notice, loading, empty, stale or failure text, heading, list item or labelled image carries its real role in the product (`status`, `alert`, `heading`, `img`, …), and a message that explains a control is linked to it with `aria-describedby`; tests find these by role or through `descriptionParts`, not by CSS class. These are real accessibility, never test-only attributes (`docs/adr/0005-tests-guarantee-behaviour-deterministically.md`).
- An element with no honest role — row metadata such as an issue number, a relative time or an author, a command preview, a graph node, a focus target — may be read structurally with `selectElement`, scoped as narrowly as possible. Its text is fixture data or a single message, compared whole.
- Localization tests confirm each language's structure, never its wording: for every language and every message id, the translation exists and uses exactly the placeholders of the English message, and an enveloped message's text equals that language's lookup of the same id. Adding a language adds no test; translation review owns the wording.

`npm run check:test-wording` enforces the locating rules against a per-file baseline that only shrinks. The reasoning is in `docs/adr/0009-tests-confirm-behaviour-not-wording.md`.

### Waits

A test waits on the **settled state** of the behaviour under test: the observable values it ends in, checked so that a state reached before the wait began still passes.

- Query the state the wait needs, e.g. send `size` to the CLI fixture and compare its reply with the terminal's current rows, rather than clearing the output and waiting for a fresh `SIZE:` line.
- Every assertion follows an `until` on its settled state. An assertion that something does not happen lives in a unit test, where the test controls input and time; tests hold no fixed waits of N milliseconds or N frames.
- Review each wait by asking whether it still passes when the event behind its state fired before the wait began, or never fires.

The layering and reasoning behind these rules are in `docs/adr/0005-tests-guarantee-behaviour-deterministically.md`.
