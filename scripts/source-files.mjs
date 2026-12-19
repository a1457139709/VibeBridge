import { readdir, readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import ts from '@typescript/typescript6';

const toForwardSlashes = path => path.replaceAll('\\', '/');

async function readEntries(directory) {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function listFiles(directory, pattern, skippedDirectories) {
  const files = [];
  for (const entry of await readEntries(directory)) {
    const path = `${toForwardSlashes(directory)}/${entry.name}`;
    if (entry.isDirectory() && !skippedDirectories.includes(entry.name))
      files.push(...(await listFiles(path, pattern, skippedDirectories)));
    else if (entry.isFile() && pattern.test(entry.name)) files.push(path);
  }
  return files;
}

async function listDirectFiles(directory, pattern) {
  return (await readEntries(directory))
    .filter(entry => entry.isFile() && pattern.test(entry.name))
    .map(entry => `${directory}/${entry.name}`)
    .sort();
}

const packageTest = /^app\/packages\/([^/]+)\/tests\/(.+)$/;

const listPackageTests = async pattern =>
  (await listSources(['app/packages'], pattern)).filter(
    file => packageTest.test(file) && !file.includes('/tests/fixtures/'),
  );

export const listTests = async pattern =>
  [...(await listFiles('tests', pattern, ['fixtures'])), ...(await listPackageTests(pattern))].sort();

export const listUnitTests = async () => [
  ...(await listDirectFiles('tests', /\.test\.ts$/)),
  ...(await listPackageTests(/\.test\.ts$/)),
];

export const listComponentTests = async () => [
  ...(await listDirectFiles('tests/components', /\.test\.tsx$/)),
  ...(await listPackageTests(/\.test\.tsx$/)),
];

export function toTestBundleName(file) {
  const [, packageName, path] = packageTest.exec(toForwardSlashes(file)) ?? [];
  const name = packageName ? `${packageName}/${path}` : basename(file);
  return name.replace(/\.tsx?$/, '').replaceAll('/', '.');
}

export async function listSources(roots, pattern) {
  const listed = await Promise.all(roots.map(root => listFiles(root, pattern, ['node_modules', 'dist'])));
  return listed.flat().sort();
}

const toScriptKind = file => (/\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

export const parseSource = (file, text) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, toScriptKind(file));

export const readSource = async file => parseSource(file, await readFile(file, 'utf8'));

export const createSyntaxProgram = files =>
  ts.createProgram(files, { noResolve: true, noLib: true, types: [], jsx: ts.JsxEmit.Preserve });

export function toLiteralParts(node) {
  if (ts.isTemplateExpression(node)) return [node.head, ...node.templateSpans.map(span => span.literal)];
  if (ts.isStringLiteralLike(node)) return [node];
  return [];
}

export const toLineNumber = (tree, position) => tree.getLineAndCharacterOfPosition(position).line + 1;

export function reportLines({ found, counted, explanation }) {
  if (!found.size) return;
  const listed = [...found].map(([file, lines]) => `${file}: ${lines.length} ${counted} (lines ${lines.join(', ')})`);
  console.error(explanation(listed.join('\n')));
  process.exitCode = 1;
}

export function groupLinesByFile(found) {
  const lines = new Map();
  for (const [file, line] of found) {
    const key = toForwardSlashes(file);
    lines.set(key, [...(lines.get(key) ?? []), line]);
  }
  return lines;
}
