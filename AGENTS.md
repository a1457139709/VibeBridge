## Agent skills

### Coding standards

Before writing, changing, or reviewing code or tests, read `CODING_STANDARDS.md`.

### Packages

Packages are deep modules: see [app/packages/README.md](./app/packages/README.md) before adding or importing one.

### Prototypes

Prototypes live on `prototype/*` branches. The prototype is the authority on visible UI and interaction. Frontend code may start from its components and styles, wired to the data interfaces the spec defines; record each deviation a real constraint forces (such as paging a long list) in the spec or ticket. Derive backend behavior, state ownership, data models, and lifecycle rules from the spec, issue resolutions, and ADRs.

### Issue tracker

Issues and specs are tracked in GitHub Issues. Before ticket operations, read `docs/agents/issue-tracker.md`.

### Pull requests

Before opening a PR or updating a PR body, also read `docs/agents/pr-complexity.md` and write its complexity report. It is separate from, and additional to, any PR skill in use.

### Triage labels

The five triage roles use their default label names. Before triage, read `docs/agents/triage-labels.md`.

### Domain docs

Single-context domain docs. Before exploring the codebase, read `docs/agents/domain.md`.

### Packages

Packages are deep modules: see [app/packages/README.md](./app/packages/README.md) before adding or importing one.
