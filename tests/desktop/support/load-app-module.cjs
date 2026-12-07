const { buildSync } = require('esbuild');
const { resolve } = require('node:path');
const { runInThisContext } = require('node:vm');

module.exports = path => {
  const [bundle] = buildSync({
    entryPoints: [resolve(__dirname, '../../..', path)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
  }).outputFiles;
  const loadedModule = { exports: {} };
  runInThisContext(`(function (module, exports, require) {${bundle.text}\n})`)(
    loadedModule,
    loadedModule.exports,
    require,
  );
  return loadedModule.exports;
};
