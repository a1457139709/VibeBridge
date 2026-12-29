# Complexity report

What a PR's design does to the cost of the **next change**, judged as a whole on four dimensions. It is a self-contained section of the PR body, `## Complexity`, written the same way whatever else the body holds.

The report states facts about the diff as it stands. Deciding what to do about them is the reviewer's; writing the report changes no code.

## What to look for

Read the whole diff against the base branch and compare before and after on each dimension. The terms are from *A Philosophy of Software Design*, plus orthogonality from *The Pragmatic Programmer*.

- **Orthogonality**: two things are orthogonal when either can change without the other. Which decisions does the PR tie together or separate? Is a fact now kept in more places, or fewer?
- **Change amplification**: one decision takes edits in many places. Take the most likely next change in this area: which places must it edit, before and after?
- **Cognitive load**: what a reader must know to change the code correctly. What must a caller or editor now know, and what can they forget?
- **Unknown unknowns**: something the next change must know, with nothing to say so. If a later change broke an assumption by mistake, would a type error, a static check, or a failing test warn its author? Judge by what the tests assert, since a title can promise more. An experiment goes in a throwaway copy, never in the PR.

## Format

````markdown
## Complexity

<what the PR does to complexity overall, and its main cost>

### Orthogonality: <better | worse | mixed | no change>

<the dimension weighed as a whole>

```diff
<sketch>
```

### Change amplification: <better | worse | mixed | no change>

### Cognitive load: <better | worse | mixed | no change>

### Unknown unknowns: <better | worse | mixed | no change>
````

- The opening ties the four together: one design decision often moves several dimensions, so name that decision and what it trades.
- All four dimensions appear, in this order. Each is one judgement, not a list: gains and costs are weighed in the same paragraph, and only the ones that decide the verdict are named.
- Judge what this PR changes. A problem that was already there counts only if the PR makes it better or worse.
- `no change` states the fact that supports it, without a sketch.
- State costs at their full size, in the same plain tone as the rest, without reasons for accepting them.
- What could not be settled is written as "not determined", with what is missing.

### Sketches

A reviewer who does not know the code sees the point from the sketch, without opening Files changed.

- One sketch per dimension, at most 10 lines, showing the gain and the cost together when the verdict is `mixed`.
- Start with the file path and use `...` for what is left out. Code is copied from the PR's head, or from the base for removed lines.
- Mark the lines that matter with `←` and a few words.
- Use a `diff` block: `-` for the base, `+` for the head. When the point lies between files or calls, draw an import tree or a call tree in the same way.

## Example

For #657, which looks up a run's processing state by its run ID alone:

````markdown
## Complexity

Asking by run ID alone makes the lookup simpler for callers. The cost moves inside `ProcessingStatus`, which now relies on its own copy of the running state and on observations that may be incomplete.

### Orthogonality: mixed

The caller is separated from the panel type. In exchange, the shown status now depends on `Observation.running` staying in step with `Run.state`.

```diff
 app/main/runs/processing-status.ts
-  findProcessingState(run: Run, panelType: PanelType) {
-    if (... || run.state !== RunState.running) return undefined;
+  findProcessingState(runId: string) {               ← panel type gone
+    if (!observation?.running) return undefined;     ← copy of Run.state
```

### Change amplification: no change

Adding a panel type edits neither `findProcessingState` nor its caller, before or after.

### Cognitive load: mixed

Callers need to know only the run ID. Whoever edits `ProcessingStatus` must now remember that an observation can lack an interpreter.

```diff
 app/main/runs/run-supervision.ts
-  this.processingStatus.findProcessingState(run, panel.type);
+  this.processingStatus.findProcessingState(run.id);     ← less to pass
 app/main/runs/processing-status.ts
-  interpreter: StatusInterpreter;
+  interpreter?: StatusInterpreter;                       ← may be missing
```

### Unknown unknowns: worse

When `createInterpreter` throws, a dispatch to that panel used to be refused. It is now sent without a record, and no test would warn someone who relies on the record.

```diff
 dispatch to a panel whose createInterpreter threw
-  refused
+  sent, with no dispatch record     ← no test
```
````
