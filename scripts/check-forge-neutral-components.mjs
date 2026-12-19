import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';
import ts from '@typescript/typescript6';
import { toLiteralParts } from './source-files.mjs';

const githubText = /github|\bgh auth\b/i;
const failures = [];

const sourceFile = /\.(?:[cm]?[jt]s|[jt]sx)$/;

async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const files = [];
  for (const entry of entries) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(file)));
    else if (entry.isFile() && sourceFile.test(entry.name)) files.push(file);
  }
  return files;
}

async function listPackageComponentTests() {
  const packages = await readdir(join('app', 'packages'), { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const files = new Set();
  for (const entry of packages.filter(item => item.isDirectory())) {
    const tests = join('app', 'packages', entry.name, 'tests');
    const testFiles = await listFiles(tests);
    const pending = testFiles.filter(file => file.endsWith('.test.tsx'));
    while (pending.length) {
      const file = pending.pop();
      if (files.has(file)) continue;
      files.add(file);
      const source = await readFile(file, 'utf8');
      for (const [, specifier] of source.matchAll(/from '(\.[^']+)'/g)) {
        const target = normalize(join(dirname(file), specifier));
        pending.push(...testFiles.filter(candidate => candidate.replace(sourceFile, '') === target));
      }
    }
  }
  return [...files];
}

async function checkForgeNeutralComponents(files) {
  for (const file of files) {
    const source = ts.createSourceFile(file, await readFile(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = node => {
      const parts = ts.isJsxText(node) ? [node] : toLiteralParts(node);
      const githubName = ts.isIdentifier(node) && /github/i.test(node.text);
      if (githubName || parts.some(part => githubText.test(part.text))) {
        const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
        failures.push(`${file}:${line + 1}:${character + 1}: ${node.getText(source)}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
}

try {
  await checkForgeNeutralComponents([
    ...(await listFiles(join('tests', 'components'))),
    ...(await listPackageComponentTests()),
  ]);
  if (failures.length) {
    console.error(`Component tests use no GitHub values:\n${failures.join('\n')}

Components reach a forge only through the Forge interface, so their tests use a forge that is not GitHub; a GitHub
value would let a component that assumes GitHub pass. Use the test Forge from tests/components/support/forge.ts, or the package's own test Forge.`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Forge-neutral components check failed: ${error.message}`);
  process.exitCode = 1;
}
