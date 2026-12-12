import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import ts from '@typescript/typescript6';

const issuePath = /(?:^|[\\/])issue[-_]\d+(?=$|[\\/._-])/i;
const failures = [];

async function checkSourcePaths(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) {
      await checkSourcePaths(file);
    } else if (entry.isFile() && /\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry.name)) {
      if (issuePath.test(file)) failures.push(`${file}: name files by their responsibility.`);
      const source = ts.createSourceFile(file, await readFile(file, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = node => {
        const parts = ts.isTemplateExpression(node)
          ? [node.head, ...node.templateSpans.map(span => span.literal)]
          : ts.isStringLiteralLike(node)
            ? [node]
            : [];
        if (parts.length && !/^[a-z][a-z\d+.-]*:\/\//i.test(parts[0].text)) {
          for (const part of parts) {
            if (!issuePath.test(part.text)) continue;
            const { line, character } = source.getLineAndCharacterOfPosition(part.getStart(source));
            failures.push(`${file}:${line + 1}:${character + 1}: ${JSON.stringify(part.text)}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
}

try {
  for (const directory of ['app', 'tests', 'scripts']) await checkSourcePaths(directory);
  if (failures.length) {
    console.error(
      `Source files and the local paths they name carry no issue numbers:\n${failures.join('\n')}

A name like issue-123 says nothing about what the file holds, and outlives the issue. Name a file or directory by
its responsibility, feature or scenario. An issue is referenced only by its URL.`,
    );
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Source path check failed: ${error.message}`);
  process.exitCode = 1;
}
