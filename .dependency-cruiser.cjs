const { builtinModules } = require('node:module');

const PACKAGES_ROOT = 'app/packages';

const R = PACKAGES_ROOT;
const PACKAGE_INTERNALS = `^${R}/[^/]+/[^/]+/`;
const NODE_BUILTINS = `^(node:)?(${builtinModules.map(name => name.replace(/^node:/, '')).join('|')})$`;

module.exports = {
  forbidden: [
    {
      name: 'entrypoint-boundary-from-app',
      comment:
        "App/root code may import a package's entry points (its root files), but nothing inside its subfolders.",
      severity: 'error',
      from: { pathNot: `^${R}/` },
      to: { path: PACKAGE_INTERNALS },
    },
    {
      name: 'entrypoint-boundary-across-packages',
      comment:
        'A package reaches OTHER packages only through their entry points, never their internals.',
      severity: 'error',
      from: { path: `^${R}/([^/]+)/`, pathNot: `^${R}/[^/]+/tests/` },
      to: { path: PACKAGE_INTERNALS, pathNot: `^${R}/$1/` },
    },
    {
      name: 'lib-below-entrypoints',
      comment:
        "A package's entry points sit on top of its lib/: they import from it, never the reverse, and type imports count. Define what lib/ needs in a lib/ file and export it by name from the entry point.",
      severity: 'error',
      from: { path: `^${R}/([^/]+)/(?!tests/)[^/]+/` },
      to: { path: `^${R}/$1/[^/]+$` },
    },
    {
      name: 'tests-through-entrypoints',
      comment:
        "A package's tests exercise it through its entry points like everyone else: they may import any package's entry points and their own tests/ fixtures, but never any package's internals, not even their own.",
      severity: 'error',
      from: { path: `^${R}/([^/]+)/tests/` },
      to: { path: PACKAGE_INTERNALS, pathNot: `^${R}/$1/tests/` },
    },
    {
      name: 'tests-folder-is-private',
      comment: "A package's tests/ folder is reachable only from tests: nothing else may import fixtures.",
      severity: 'error',
      from: { pathNot: `^${R}/[^/]+/tests/` },
      to: { path: `^${R}/[^/]+/tests/` },
    },
    {
      name: 'renderer-without-node',
      comment:
        'The renderer runs in a page without Node: nothing it imports, directly or through other files, may reach a Node built-in, electron or node-pty. Move what the renderer needs to a file that does not need them.',
      severity: 'error',
      from: { path: '^app/renderer/' },
      to: { path: [NODE_BUILTINS, '(^|/)node_modules/(electron|node-pty)/'], reachable: true },
    },
    {
      name: 'no-circular',
      comment: 'No dependency cycles, not even ones of type imports.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
    },
  },
};
