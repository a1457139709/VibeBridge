import { readdir, readFile } from 'node:fs/promises';
import ts from '@typescript/typescript6';
import { toLineNumber, groupLinesByFile, listSources, parseSource, reportLines } from './source-files.mjs';

const roots = ['app', 'scripts', 'tests'];
const source = /\.(?:[cm]?[jt]s|[jt]sx|css)$/;
const directive = /^\/[/*]\s*(?:@ts-expect-error|prettier-ignore)\b/;

function findScriptCommentLines(file, text) {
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
    .map(start => toLineNumber(tree, start));
}

function findStyleCommentLines(text) {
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
    const lines = file.endsWith('.css') ? findStyleCommentLines(text) : findScriptCommentLines(file, text);
    found.push(...lines.map(line => [file, line]));
  }
  return groupLinesByFile(found);
}

try {
  reportLines({
    found: await findComments(),
    counted: 'comments',
    explanation: listed => `Source code carries no comments:\n${listed}

Names and structure say what code does; a comment drifts from the code it describes and no check notices.
- A comment that repeats the code, or describes code that is gone: delete it.
- A comment that explains what a block does: extract or rename until the code says it.
- A comment that excuses a shortcut: file an issue to fix the shortcut, and delete the comment.
- A decision the code cannot show: record it as an ADR in docs/adr/.
- A lint exception: list the file in an override of .oxlintrc.json, never as a disable directive.
Allowed: #! lines, @ts-expect-error and prettier-ignore directives.`,
  });
} catch (error) {
  console.error(`Comment check failed: ${error.message}`);
  process.exitCode = 1;
}
