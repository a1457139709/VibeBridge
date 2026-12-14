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

## Functions

### Deep functions

A function earns its name by hiding more than it shows.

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

A failure is a discriminated union: `kind` names it, fields carry its data. Where it is shown, a mapping function turns it into a `MessageReference`; the view renders `translate(reference)`, the main process throws `envelope(reference)`.

### Failures across processes

A failure the caller branches on is returned as the union; a thrown error carries the `message()` envelope.

### Logging

A runtime error may be printed with `console.error` to help locate it; VibeBridge uses no logging library.

## Types

### Process boundaries

Data crossing a process boundary is parsed once, by the receiver, with the shared schema, into domain types. The exception is the renderer, which does not check replies and events from the main process (ADR 0012).

### Value sets

A fixed set the program uses at runtime, to validate data or list its values, is a `z.enum` schema. A set that exists only in types is a string-literal union.

## Tests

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

Assertions use **state verification** on structured values: a return value, the `Workbench`'s state, the arguments a main-process call received.

### Presentation Model

Logic that decides what a view shows is a **Presentation Model**: a pure function beside the view, tested directly. The component is a **Humble Object** that only renders its result.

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
