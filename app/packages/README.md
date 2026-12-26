# Packages

Each package here is a **deep module**: a lot of behaviour behind a small interface.

```text
app/packages/<name>/
  index.ts     an entry point (public); a package may have several
  lib/         implementation (private)
  tests/       tests and their fixtures (private)
```

To add a package, copy [`example/`](./example/) and rename it.

```ts
import { createForges } from '../packages/forge/forges';
```

## Rules

`npm run lint:boundaries` checks these rules, for type-only imports too. It runs as part of `npm run check:static`.

**Entry points only.** Import a package only through its entry points, the files at its root. Everything in a subfolder is private, whatever the subfolder is called.

**Freedom inside.** A package's own files import each other freely.

**Tests use the entry points.** Files in `tests/` import any package's entry points and their own fixtures, never a `lib/`, not even their own. Only package tests may import from a `tests/` folder; a helper that tests outside packages also need lives in the root `tests/support/`. `npm test` runs every `*.test.ts` here; component tests (`*.test.tsx`) run only from the root `tests/components/`.

**No cycles.** No dependency cycle exists at runtime.

## No barrels

Expose several small entry points, each named for what it offers, instead of re-exporting a whole subtree through one `index.ts`. Export only what code outside the package uses. When only a test needs a symbol, test through an entry point instead.

## Layering

Which package may depend on which is a separate concern with no rule yet. Add one to `forbidden` in `.dependency-cruiser.cjs` when a direction needs protecting.
