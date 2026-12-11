import { readdir, readFile } from 'node:fs/promises';
import ts from '@typescript/typescript6';

const slashed = path => path.replaceAll('\\', '/');

async function listFiles(directory, pattern, skippedDirectories) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const files = [];
  for (const entry of entries) {
    const path = `${slashed(directory)}/${entry.name}`;
    if (entry.isDirectory() && !skippedDirectories.includes(entry.name))
      files.push(...(await listFiles(path, pattern, skippedDirectories)));
    else if (entry.isFile() && pattern.test(entry.name)) files.push(path);
  }
  return files;
}

export const listTests = async pattern => (await listFiles('tests', pattern, ['fixtures'])).sort();

export async function listSources(roots, pattern) {
  const listed = await Promise.all(roots.map(root => listFiles(root, pattern, ['node_modules', 'dist'])));
  return listed.flat().sort();
}

const scriptKind = file => (/\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

export const parseSource = (file, text) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));

export const readSource = async file => parseSource(file, await readFile(file, 'utf8'));

export const programOf = files =>
  ts.createProgram(files, { noResolve: true, noLib: true, types: [], jsx: ts.JsxEmit.Preserve });

export const lineOf = (tree, position) => tree.getLineAndCharacterOfPosition(position).line + 1;

export function reportLines({ found, counted, explanation }) {
  if (!found.size) return;
  const listed = [...found].map(([file, lines]) => `${file}: ${lines.length} ${counted} (lines ${lines.join(', ')})`);
  console.error(explanation(listed.join('\n')));
  process.exitCode = 1;
}

export function linesByFile(found) {
  const lines = new Map();
  for (const [file, line] of found) {
    const key = slashed(file);
    lines.set(key, [...(lines.get(key) ?? []), line]);
  }
  return lines;
}
