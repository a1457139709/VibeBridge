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
  const compiled = { exports: {} };
  runInThisContext(`(function (module, exports, require) {${bundle.text}\n})`)(compiled, compiled.exports, require);
  return compiled.exports;
};
