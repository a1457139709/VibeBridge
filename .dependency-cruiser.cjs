const { builtinModules } = require('node:module');

const PACKAGES_ROOT = 'app/packages';

const R = PACKAGES_ROOT;
const PACKAGE_INTERNALS = `^${R}/[^/]+/[^/]+/`;

const packageLayers = [
  ['kit'],
  ['localization'],
  ['ui', 'persistence', 'terminal'],
  ['panel-types', 'layout', 'shortcuts', 'appearance', 'sidebars'],
  ['agent-status', 'forge'],
  ['runs'],
  ['dispatch'],
  ['workspace'],
  ['projects'],
  ['forge-sidebar'],
  ['settings'],
];

const anyOf = paths => `^(?:${paths.join('|')})$`;
const npmPackages = names => `(?:^|(?:^|/)node_modules/)(?:${names.join('|')})(?:/|$)`;
const nodeBuiltins = `^(?:node:.+|${builtinModules.join('|')})$`;
const mainEntries = [`${R}/[^/]+/main\\.ts`, 'app/main/electron\\.ts', 'app/main/preload\\.ts'];
const rendererEntries = [`${R}/[^/]+/renderer\\.tsx`, 'app/renderer/index\\.tsx'];
const standaloneEntries = [
  `${R}/persistence/worker\\.ts`,
  `${R}/terminal/host\\.ts`,
  `${R}/agent-status/[a-z]+-reporter\\.ts`,
];
const contractReach = [
  `${R}/[^/]+/contract\\.ts`,
  `${R}/kit/[^/]+\\.ts`,
  `${R}/localization/(?:messages|localization)\\.ts`,
  `${R}/localization/lib/locales/[^/]+\\.ts`,
];
const rendererLibraries = ['react', 'react-dom', '@primer/octicons-react', '@xterm/[^/]+', 'dompurify', 'mermaid'];
const unlayeredPackage = `^${R}/(?!(?:${packageLayers.flat().join('|')})/)[^/]+/`;

const packageLayerRules = packageLayers.flatMap((layer, index) =>
  layer.flatMap(name => {
    const sameOrHigher = packageLayers
      .slice(index)
      .flat()
      .filter(other => other !== name);
    if (!sameOrHigher.length) return [];
    return [
      {
        name: 'package-layers',
        comment:
          'Packages depend downwards only, in the order of the layer table in app/packages/README.md, so a change reaches only the packages above it. Move what both need into a lower package, or let the higher package pass it in.',
        severity: 'error',
        from: { path: `^${R}/${name}/` },
        to: { path: `^${R}/(?:${sameOrHigher.join('|')})/` },
      },
    ];
  }),
);

const missingFromLayerTable = {
  name: 'package-in-layer-table',
  comment:
    'Every package has a layer in packageLayers here and in app/packages/README.md: a package outside the table goes unchecked by package-layers.',
  severity: 'error',
};

module.exports = {
  forbidden: [
    {
      name: 'entrypoint-boundary-from-app',
      comment:
        "App/root code may import a package's entry points (its root files), but nothing inside its subfolders. Import from a root file, adding to it what callers really need.",
      severity: 'error',
      from: { pathNot: `^${R}/` },
      to: { path: PACKAGE_INTERNALS },
    },
    {
      name: 'entrypoint-boundary-across-packages',
      comment:
        "A package's own files import each other freely, but may reach OTHER packages only through their entry points, never their internals.",
      severity: 'error',
      from: { path: `^${R}/([^/]+)/`, pathNot: `^${R}/[^/]+/tests/` },
      to: {
        path: PACKAGE_INTERNALS,
        pathNot: `^${R}/$1/`,
      },
    },
    {
      name: 'tests-through-entrypoints',
      comment:
        "A package's tests exercise it through its entry points like everyone else: they may import any package's entry points and their own tests/ fixtures, but never any package's internals, not even their own. When a behaviour is out of reach, the entry point lacks something its callers need.",
      severity: 'error',
      from: { path: `^${R}/([^/]+)/tests/` },
      to: {
        path: PACKAGE_INTERNALS,
        pathNot: `^${R}/$1/tests/`,
      },
    },
    {
      name: 'tests-folder-is-private',
      comment:
        "A package's tests/ folder is reachable only from tests: nothing else may import fixtures. Fixtures shared with the root tests/ live in tests/fixtures/.",
      severity: 'error',
      from: { pathNot: `^${R}/[^/]+/tests/` },
      to: { path: `^${R}/[^/]+/tests/` },
    },
    {
      name: 'no-circular',
      comment:
        'No dependency cycles: no file in a cycle can be understood, tested or moved alone. Move what both sides share into a file both import, or pass the value in.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },

    ...packageLayerRules,
    { ...missingFromLayerTable, from: { path: unlayeredPackage }, to: {} },
    { ...missingFromLayerTable, from: {}, to: { path: unlayeredPackage } },
    { ...missingFromLayerTable, from: { orphan: true, path: unlayeredPackage }, to: {} },
    {
      name: 'composition-root',
      comment:
        'A package may not import app/ files outside app/packages: those are the composition roots, holding the types that join every feature. Declare the fields the package uses in its contract.ts and let the composition root pass them in.',
      severity: 'error',
      from: { path: `^${R}/` },
      to: { path: '^app/', pathNot: `^${R}/` },
    },
    {
      name: 'renderer-process',
      comment:
        "A renderer entry may not reach Node, Electron, node-pty or a package's main.ts: the renderer runs in a window without Node. Ask the main process through window.workbench, or move what the renderer needs into a contract.ts.",
      severity: 'error',
      from: { path: anyOf(rendererEntries) },
      to: { reachable: true, path: [nodeBuiltins, npmPackages(['electron', 'node-pty']), anyOf(mainEntries)] },
    },
    {
      name: 'main-process',
      comment:
        "A main-process or standalone-process entry may not reach React or a DOM library: those processes run in Node. Import the other package's contract.ts rather than its renderer.tsx.",
      severity: 'error',
      from: { path: anyOf([...mainEntries, ...standaloneEntries]) },
      to: { reachable: true, path: npmPackages(rendererLibraries) },
    },
    {
      name: 'contract-any-process',
      comment:
        'A contract.ts may reach only zod, other contracts, kit entry points and the localization messages and catalogs, the files known to load in every process. Keep zod schemas, plain types and the functions on them in the contract itself.',
      severity: 'error',
      from: { path: anyOf([`${R}/[^/]+/contract\\.ts`]) },
      to: { reachable: true, pathNot: [npmPackages(['zod']), anyOf(contractReach)] },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json'],
    },
  },
};
