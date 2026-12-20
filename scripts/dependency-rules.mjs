import { builtinModules } from 'node:module';

export const packageLayers = [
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

const layerRules = packageLayers.flatMap((layer, index) =>
  layer.flatMap(name => {
    const sameOrHigher = packageLayers
      .slice(index)
      .flat()
      .filter(other => other !== name);
    if (!sameOrHigher.length) return [];
    return [
      {
        name: 'package-layers',
        from: { path: `^app/packages/${name}/` },
        to: { path: `^app/packages/(?:${sameOrHigher.join('|')})/` },
      },
    ];
  }),
);

const anyOf = paths => `^(?:${paths.join('|')})$`;
const npmPackages = names => `(?:^|(?:^|/)node_modules/)(?:${names.join('|')})(?:/|$)`;
const nodeBuiltins = `^(?:node:.+|${builtinModules.join('|')})$`;
const mainEntries = ['app/packages/[^/]+/main\\.ts', 'app/main/electron\\.ts', 'app/main/preload\\.ts'];
const rendererEntries = ['app/packages/[^/]+/renderer\\.tsx', 'app/renderer/index\\.tsx'];
const standaloneEntries = [
  'app/packages/persistence/worker\\.ts',
  'app/packages/terminal/host\\.ts',
  'app/packages/agent-status/[a-z]+-reporter\\.ts',
];
const contractReach = [
  'app/packages/[^/]+/contract\\.ts',
  'app/packages/kit/[^/]+\\.ts',
  'app/packages/localization/(?:messages|localization)\\.ts',
  'app/packages/localization/lib/locales/[^/]+\\.ts',
];
const rendererLibraries = ['react', 'react-dom', '@primer/octicons-react', '@xterm/[^/]+', 'dompurify', 'mermaid'];

const inPackage = '^app/packages/([^/]+)/';
const insidePackage = '^app/packages/[^/]+/[^/]+/';

export const dependencyRules = [
  {
    name: 'entry-boundary',
    from: { pathNot: '^app/packages/' },
    to: { path: insidePackage },
  },
  {
    name: 'entry-boundary',
    from: { path: inPackage },
    to: { path: insidePackage, pathNot: '^app/packages/$1/' },
  },
  {
    name: 'tests-through-entries',
    from: { path: '^app/packages/([^/]+)/tests/' },
    to: { path: '^app/packages/$1/[^/]+/', pathNot: '^app/packages/$1/tests/' },
  },
  { name: 'no-cycle', from: {}, to: { circular: true } },
  {
    name: 'renderer-process',
    from: { path: anyOf(rendererEntries) },
    to: { reachable: true, path: [nodeBuiltins, npmPackages(['electron', 'node-pty']), anyOf(mainEntries)] },
  },
  {
    name: 'contract-any-process',
    from: { path: anyOf(['app/packages/[^/]+/contract\\.ts']) },
    to: { reachable: true, pathNot: [npmPackages(['zod']), anyOf(contractReach)] },
  },
  {
    name: 'main-process',
    from: { path: anyOf([...mainEntries, ...standaloneEntries]) },
    to: { reachable: true, path: npmPackages(rendererLibraries) },
  },
  ...layerRules,
  {
    name: 'composition-root',
    from: { path: '^app/packages/' },
    to: { path: '^app/', pathNot: '^app/packages/' },
  },
];

export const ruleExplanations = {
  'entry-boundary': `A file outside a package imports a file below the package's root.
A package's root files are its entries; everything below them is its implementation, so it can move and change
without touching another package. Import what you need from one of the package's root files, adding it to that
entry when a caller really needs it.`,
  'tests-through-entries': `A package's test imports the package's implementation.
Tests that go through the entries keep passing while the implementation below them is rearranged, and they test
what callers can reach. Import the package's root files and test helpers in its tests/; when the behaviour under
test is out of reach, the entry lacks something its callers need: add it to the entry.`,
  'no-cycle': `Files import each other in a cycle.
In a cycle no file can be understood, tested or moved without the others, and the order modules load in decides
which import is still undefined. Move what both sides share into a file both import, or pass the value in.`,
  'renderer-process': `A renderer entry reaches Node, Electron's main-process API, node-pty or a package's main.ts.
The renderer runs in a browser window without Node, so such an import breaks the renderer bundle or fails at
runtime. Ask the main process through window.workbench, or move the code the renderer needs into a contract.ts.`,
  'contract-any-process': `A contract.ts reaches a file other than zod, another contract.ts, a kit entry or the
localization messages and catalogs.
A contract holds the schemas and types every process shares, so it must load in the main process, the renderer and
the standalone processes alike; those files are the only ones known to load anywhere. Keep the contract to zod
schemas, plain types and the functions on them, written in the contract itself, and move the code that needs a
process into that process's entry.`,
  'main-process': `A main-process or standalone-process entry reaches React or a DOM library.
Those processes run in Node: the import puts interface code in their bundle, and a DOM library fails without a
window. Import from the package's contract.ts rather than its renderer.tsx, and keep view types beside the views.`,
  'package-layers': `A package imports a package in its own layer or a higher one.
Packages depend downwards only, in the order of the layer table in app/packages/README.md, so a change to a package
reaches only the packages above it and no two packages depend on each other. Move what both need down into a lower
package, or let the higher package pass it in.`,
  'composition-root': `A package imports a file outside app/packages.
Files outside the packages are the composition roots: they assemble the packages and hold the types that join every
feature, such as Snapshot and ProjectView. A package that imports them depends on every feature. Declare in the
package's contract.ts only the fields it uses, and let the composition root pass its values in.`,
};
