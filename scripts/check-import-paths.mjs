import { readFile } from 'node:fs/promises';
import { posix } from 'node:path';
import ts from '@typescript/typescript6';
import { listSources } from './source-files.mjs';

const toArea = path => /^app\/(?:packages\/)?[^/]+/.exec(path)?.[0] ?? path.split('/')[0];

async function readAliases() {
  const { imports } = JSON.parse(await readFile('package.json', 'utf8'));
  return Object.entries(imports).map(([pattern, target]) => ({
    prefix: pattern.replace(/\*$/, ''),
    directory: target.replace(/^\.\//, '').replace(/\*\.ts$/, ''),
  }));
}

function toAliasImport(path, aliases) {
  const alias = aliases.find(({ directory }) => path.startsWith(directory));
  if (!alias) return undefined;
  const isPackageFolder = /^app\/packages\/[^/]+$/.test(path);
  return `${alias.prefix}${path.slice(alias.directory.length)}${isPackageFolder ? '/index' : ''}`;
}

function toRelativeImport(file, path) {
  const relative = posix.relative(posix.dirname(file), path);
  return relative.startsWith('.') ? relative : `./${relative}`;
}

function findExpectedImport(file, specifier, aliases) {
  if (specifier.startsWith('.')) {
    if (/\.(?:[cm]?js|json|css)$/.test(specifier)) return undefined;
    const path = posix.join(posix.dirname(file), specifier);
    return toArea(path) === toArea(file) ? undefined : toAliasImport(path, aliases);
  }
  const alias = aliases.find(({ prefix }) => specifier.startsWith(prefix));
  if (!alias) return undefined;
  const path = alias.directory + specifier.slice(alias.prefix.length);
  return toArea(path) === toArea(file) ? toRelativeImport(file, path) : undefined;
}

try {
  const aliases = await readAliases();
  const failures = [];
  for (const file of await listSources(['app', 'tests'], /\.tsx?$/)) {
    const text = await readFile(file, 'utf8');
    for (const { fileName: specifier, pos } of ts.preProcessFile(text, true, true).importedFiles) {
      const expected = findExpectedImport(file, specifier, aliases);
      if (expected) failures.push(`${file}:${text.slice(0, pos).split('\n').length}: ${specifier} → ${expected}`);
    }
  }
  if (failures.length) {
    console.error(`An import into another area uses that area's # alias:\n${failures.join('\n')}

A chain of ../ hides which area an import reaches and breaks when the file moves. The aliases are the "imports" of
package.json. Within its own area (one folder of app, one package, or tests) a file imports by relative path, so a
# always marks a boundary.`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Import path check failed: ${error.message}`);
  process.exitCode = 1;
}
