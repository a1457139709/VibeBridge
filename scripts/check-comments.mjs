import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import ts from '@typescript/typescript6';
import { holdToBaseline } from './ratchet.mjs';
import { lineOf, linesByFile, listSources, parseSource } from './source-files.mjs';

const roots = ['app', 'scripts', 'tests'];
const source = /\.(?:[cm]?[jt]s|[jt]sx|css)$/;
const directive = /^\/[/*]\s*(?:@ts-expect-error|prettier-ignore)\b/;
const baselineFile = join('scripts', 'comment-baseline.json');

function scriptCommentLines(file, text) {
  const tree = parseSource(file, text);
  const starts = new Set();
  const collect = ranges => {
    for (const range of ranges ?? []) starts.add(range.pos);
  };
  const visit = node => {
    collect(ts.getLeadingCommentRanges(text, node.getFullStart()));
    collect(ts.getTrailingCommentRanges(text, node.getEnd()));
    for (const child of node.getChildren(tree)) visit(child);
  };
  visit(tree);
  return [...starts]
    .filter(start => !text.startsWith('#!', start) && !directive.test(text.slice(start)))
    .map(start => lineOf(tree, start));
}

function styleCommentLines(text) {
  const lines = [];
  let line = 1;
  let quote = null;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '\n') line++;
    if (quote) {
      if (character === '\\') index++;
      else if (character === quote) quote = null;
    } else if (character === '"' || character === "'") quote = character;
    else if (text.startsWith('/*', index)) {
      if (!directive.test(text.slice(index))) lines.push(line);
      const end = text.indexOf('*/', index + 2);
      const stop = end < 0 ? text.length : end + 2;
      for (let skip = index; skip < stop; skip++) if (text[skip] === '\n') line++;
      index = stop - 1;
    }
  }
  return lines;
}

async function findComments() {
  const topLevel = (await readdir('.', { withFileTypes: true }))
    .filter(entry => entry.isFile() && source.test(entry.name))
    .map(entry => entry.name);
  const files = [...topLevel, ...(await listSources(roots, source))].sort();
  const found = [];
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    const lines = file.endsWith('.css') ? styleCommentLines(text) : scriptCommentLines(file, text);
    found.push(...lines.map(line => [file, line]));
  }
  return linesByFile(found);
}

try {
  await holdToBaseline({
    baselineFile,
    found: await findComments(),
    counted: 'comments',
    updateCommand: 'check:comments',
    explanation: added => `Source code carries no comments (docs/adr/0010-code-carries-no-comments.md):\n${added}

Delete a comment that repeats the code or describes code that is gone. For one that excuses a shortcut, file an issue
to fix the shortcut. Move a decision the code cannot show into docs/adr/ or docs/. Run /delete-comment for the process.`,
  });
} catch (error) {
  console.error(`Comment check failed: ${error.message}`);
  process.exitCode = 1;
}
