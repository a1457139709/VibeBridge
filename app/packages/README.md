# Packages

Each folder here is a **deep module**: a lot of behaviour behind a small interface.

```text
app/packages/
  <name>/
    index.ts     the main entry point, in every package: import it as `#packages/<name>/index`
    client.ts    another entry point: a package may have several, each named for what it offers
    lib/         definitions and implementation, hidden from outside
    tests/       tests and their fixtures, hidden from outside
```

To start a package, copy `example/` and rename its test file: unit test file names are unique across the repo.

## Rules

1. **Entry points only.** Code outside a package imports only its entry points, the files at its root.
2. **Entry points on top.** Entry points import from `lib/`, never the reverse: `lib/` holds the definitions, and entry points export them by name.
3. **Tests use the entry points.** Files in `tests/` import entry points and their own fixtures.
4. **No cycles.** Type imports count, here and in every rule.

Expose several small entry points instead of one barrel file that re-exports everything.

`npm run lint:boundaries` checks these rules and explains each failure.
