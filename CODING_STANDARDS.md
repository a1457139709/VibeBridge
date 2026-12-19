# Coding Standards

Mechanical rules live in `npm run check:static`; each failure states its rule. This file holds the rules a reviewer judges.

## Current design only

The code describes the **current design**: the one set by the latest spec, issue resolutions, and ADRs. History lives in issues, PRs, and git.

### Replace outright

A change that replaces a design removes the old one and moves every caller to the new interface in the same change.

### One code path

Each behaviour has one code path. Names, layering, and module boundaries follow the current design, even when that means renaming or moving existing code.

### No compatibility layers

Remove anything that exists only for an old design: compatibility shims, alias exports, deprecated paths, dual reads or writes, fallbacks for inputs the current design no longer produces.

### Persisted formats

Stored formats (`settings.json`, `projects.sqlite`, …) are read in their current format only. When a format changes, the store drops the old-format data when it opens (a table, or a key in `settings.json`), keeps everything the change does not touch, and converts nothing. The PR names what users lose.

### Persisted fields

A format stores what the current design needs. A later change drops and starts over, so a field waits for the design that uses it.

## Names

A name says what its code does or holds, read at a call site without opening the definition. A reviewer reads each module-level function and each method a change adds or renames at one of its call sites, against each rule below. A name that fails is a finding, with the better name beside it. Types, fields, parameters, and locals are reported only when the name would mislead.

### Verb and object

A function leads with a verb for what it does and names what it acts on: `fetchIssuePage`, `runGh`, `fetchIssuesByNumber`. A noun names a value, not a function (`issuePage`, `byNumber`, `forgeError`); a bare verb leaves out its object (`run`). A pure function takes a verb too: the verb says how its value is derived (`toIssueSummary`, `formatRelativeTime`). A predicate reads as a question: `isOnlyMissingItems`, `hasNextPage`.

These verbs carry one meaning each, and that meaning takes this verb:

| Verb         | Means                                                                  | Example              |
| ------------ | ---------------------------------------------------------------------- | -------------------- |
| `fetch`      | a network request                                                      | `fetchIssuePage`     |
| `run`        | runs a process or command                                              | `runGh`              |
| `read`       | takes from a local source: a file, the environment, a process, the DOM | `readOriginUrl`      |
| `find`       | looks up an item that may be absent                                    | `findPanelPath`      |
| `to`         | converts one shape to another                                          | `toIssueSummary`     |
| `format`     | turns a value into display text                                        | `formatRelativeTime` |
| `build`      | assembles a plain value: a query, arguments, a schema                  | `buildSearchQuery`   |
| `create`     | makes an object with behaviour or a lifecycle                          | `createGithubForge`  |
| `is` / `has` | answers a yes-or-no question                                           | `isSameView`         |

An action outside the table takes the verb that names it exactly (`count`, `choose`, `summarize`, `prune`, `measure`).

### Smells

Each smell reads _symptom (examples)_ → _check_:

- **Stage Name**: named for a moment in a lifecycle (`shown`, `kept`, `loaded`, `before`) → true throughout its scope?
- **Occasion Name**: named for when it runs (`on`, `handle`, `lifecycle`, `stopping`) → says what happens? A callback field named `on` plus the event it answers (`onRunExited`) passes.
- **Hidden Effect**: the name says less than the body does (a `use` that reorders a cache, an `add` that evicts, a read that also counts and fetches labels) → would a caller miss a write, a request, or an event?
- **Implementation Name**: an interface name says how the module works, not what callers get (`processDeliveries` naming where queues are stored) → would the name survive a new implementation?
- **Off-Glossary Name**: a domain concept named apart from the glossary, or with one of its _Avoid_ words → does the glossary have a term for it? A concept the glossary lacks goes to the glossary first.
- **Private Vocabulary**: a word only the author's model gives meaning (`settled`, `Answered`, `declare`, `join`) → would a newcomer read it right?
- **Type Name**: names the shape, not the role (`text`, `data`, `result`, `request`) → strip the type: what's left?
- **Overloaded Name**: one name for two things in one scope, or two names hiding one unstated difference (`gh` / `ghOutput`, `forget` / `drop`) → same name, same thing? Different names, difference stated?
- **Comment Crutch**: works only with its comment → cover the comment: does it stand?
- **Borrowed Layer Word**: a lower layer speaks an upper layer's word (`ProcessingStatus` saying "dispatch") → does this layer own it?
- **Stale Name**: describes behaviour the code no longer has → does the body still do this? A change that changes behaviour renames in the same change.
- **Key Name**: named for the key it is filed under, not what it holds (a `StatusAdapter` called `claude` so `{ claude, codex }` reads short) → read away from the record: what is it?
- **Method Title**: a test title names the method or exact wording, not the behaviour, or promises what its assertions do not check → do the assertions confirm the behaviour the title states?

Names fixed by an external contract (stored columns, wire formats, third-party APIs) are exempt. When no honest name comes, the design is murky: report that instead of forcing a name.

## Functions

### Deep functions

A function earns its name by hiding more than it shows.

## Modules

Code is grouped by feature into **packages**; a process is an entry file of a package, not a directory. `app/packages/README.md` holds the layer table, the dependency rules `npm run check:dependencies` enforces, and the steps to add a package.

### Package shape

A package is `app/packages/<name>/`. Every file on its root is an **entry**: `contract.ts` for schemas and types any process loads, `main.ts` for the main process, `renderer.tsx` for the renderer, and the start files of standalone processes. `lib/` holds the implementation and is invisible outside the package; files inside one package import each other freely. `tests/` reaches the package only through entries.

### Composition roots

Composition roots sit outside `app/packages/` and join the packages. Only they define aggregate types (`Snapshot`, `ProjectView`, `PanelView`, `WorkbenchEvent`). A package's contract declares only the fields it uses, and the root passes its values in by structural typing, with no conversion. Feature packages do not import settings; the root hands each the slice of settings it needs.

### No barrels

An entry exports what its callers use. A file that only re-exports a whole subdirectory is a barrel and shows the internals instead of an interface.

### Flat packages

Packages sit side by side under `app/packages/` and never hold another package, so each file belongs to exactly one package.

### Where a utility goes

- Used by one package: that package's `lib/`.
- Named as a utility but standing for a domain concept (processing status, panel-type icons, project names, directory problems, sidebar preferences, region widths): the package that owns the concept.
- Free of domain and used by at least two packages: `kit` (plain TypeScript) or `ui` (React and DOM), one entry per utility. There is no `common` package.

## Failure handling

### Where a caught error goes

A caught error is rethrown, reported to the user, or handled by a fallback the design sets.

### Catch only what you recognise

A `catch` handles the cases it recognises and rethrows the rest.

### Distinct failures

Failures stay distinct when callers act differently on the cause. A lower layer folds them into one result only when every caller does the same thing whatever the cause.

### Absent values

`??` supplies a value the design lets be absent. A value that should exist and is missing raises an error.

### Failure shape

A failure is a discriminated union: `kind` names it, fields carry its data. Where it is shown, a mapping function turns it into a `MessageReference`; the view renders `translate(reference)`, the main process throws `encodeReference(reference)`.

### Failures across processes

A failure the caller branches on is returned as the union; a thrown error carries the `encodeMessage()` envelope.

### Logging

A runtime error may be printed with `console.error` to help locate it; VibeBridge uses no logging library.

## Types

### Process boundaries

Data crossing a process boundary is parsed once, by the receiver, with the shared schema, into domain types. The exception is the renderer, which does not check replies and events from the main process (ADR 0012).

### Value sets

A fixed set the program uses at runtime, to validate data or list its values, is a `z.enum` schema. A set that exists only in types is a string-literal union.

## Tests

### Entry points serve callers

A package's tests live in its `tests/` and import only package entries and their own test helpers. An entry exists for its callers, not for tests: when a test cannot reach a behaviour through the entries, the entry lacks something callers need, so the entry grows for those callers; internals are never exported for a test.

### Own data

Each test creates the data it needs and cleans it up, so a clean checkout passes.

### Fixture names

Fixtures are named by the behaviour they stand for.

### Domain sets

A test that covers every member of a domain set iterates the program's own list, such as `panelTypes`, so adding a member adds no test.

### No branches

A test body has no branches; each table case carries its own data and setup, or becomes its own test.

### Observable behaviour

A test confirms **observable behaviour**: the state the program ends in, the data it produces, the requests it sends. Wording is presentation and confirms nothing.

### State verification

Assertions use **state verification** on structured values: the state a package entry returns or the requests it sends, such as the arguments a main-process call received.

### Presentation Model

Logic that decides what a view shows is a **Presentation Model**: a pure function beside the view, inside its package. It is tested through the component that renders it, not directly. The component is a **Humble Object** that only renders its result.

### Accessibility as the seam

Component tests use the accessibility tree as their **seam**: they locate elements by role and accessible name, as a user perceives them. Shown text carries its real product role, and a message that explains a control is its accessible description. An element with no honest role is read structurally, scoped narrowly.

### Locale as single source of truth

The locale is the **single source of truth** for wording. A test names the message it expects by id and values, `t(id, values)`, one message at a time, and never copies the rendered text.

### Localization invariants

Localization tests check **invariants**, not wording: every language has every message id with exactly the English placeholders.

### Level-triggered waits

A test waits **level-triggered**: it polls with `until` for the **settled state** of the behaviour, so a state reached before the wait began still passes. Every assertion follows such a wait.

### Absence belongs in unit tests

An assertion that something does not happen lives in a unit test, where the test controls input and time.

### Reviewing a wait

A reviewer asks of each wait: does it pass if its event fired before the wait began, and fail cleanly if the event never fires?
