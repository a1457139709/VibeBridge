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

To start a package, copy `example/` and rename its test file: unit test file names are unique across the repo. Packages are flat: a package never contains another package.

## Rules

**Entry points only.** Code outside a package imports only the files at the package's root, as `#packages/<name>/<entry>`. Everything in a subfolder is private, whatever the subfolder is called, and type imports count.

**Entry points on top.** Imports inside a package point one way: entry points import from `lib/`, and `lib/` files import each other. A type, schema or constant that `lib/` uses is defined in a `lib/` file, and the entry point exports it by name, as `dispatch/domain.ts` does. Type imports count.

**Tests use the entry points.** Files in `tests/` import any package's entry points and their own fixtures, never a package's internals, not even their own. Only package tests may import from a `tests/` folder; a helper that tests outside packages also need lives in the root `tests/support/`. `npm test` runs every `tests/*.test.ts` here; component tests (`*.test.tsx`) run only from the root `tests/components/`.

**No cycles.** No dependency cycles, inside packages or anywhere else in `app`, `scripts` and `tests`. Type imports count: a type two files both need goes in a file below them when both mean the same thing by it; otherwise each declares its own.

**No Node in the renderer.** Nothing `app/renderer` imports, directly or through other files, reaches a Node built-in, `electron` or `node-pty`. Type imports count. When the renderer needs part of a package whose `index.ts` needs Node, that part is an entry point of its own, like `dispatch/domain.ts`.

## No barrel files

An entry point exports by name only what callers use; it does not re-export a subtree. When callers need separate things, add another small entry point at the root instead of growing one index. An export only the package's own files or tests use does not belong in an entry point.

## Checking

```sh
npm run lint:boundaries
```

It runs dependency-cruiser with `.dependency-cruiser.cjs`, and is part of `npm run check:static`. Rules on which packages may depend on which go in that file's `forbidden` list.
