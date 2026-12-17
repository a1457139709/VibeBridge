import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import ts from '@typescript/typescript6';

const fixedWait = /new Promise\(\s*\(?\s*[A-Za-z_$][\w$]*\s*\)?\s*=>\s*\{?\s*(?:setTimeout|requestAnimationFrame)\(/;
const failures = [];
const isInsideUntil = node => {
  for (let scope = node.parent; scope; scope = scope.parent) {
    if (!ts.isFunctionLike(scope)) continue;
    const name =
      scope.name ??
      (ts.isVariableDeclaration(scope.parent) || ts.isPropertyAssignment(scope.parent) ? scope.parent.name : undefined);
    if (name && ts.isIdentifier(name) && name.text === 'until') return true;
  }
  return false;
};

async function checkTestWaits(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (file !== join('tests', 'fixtures')) await checkTestWaits(file);
    } else if (entry.isFile() && /\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry.name)) {
      const source = ts.createSourceFile(file, await readFile(file, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = node => {
        const candidate = ts.isNewExpression(node) || ts.isStringLiteralLike(node) || ts.isTemplateExpression(node);
        if (candidate && !isInsideUntil(node) && fixedWait.test(node.getText(source))) {
          const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
          failures.push(`${file}:${line + 1}:${character + 1}`);
          return;
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
}

try {
  await checkTestWaits('tests');
  if (failures.length) {
    console.error(`Tests wait on state, not on a fixed time or a fixed number of frames:\n${failures.join('\n')}

A fixed wait passes or fails with the speed of the machine. Wait level-triggered: poll with until() for the state the
behaviour settles in, so a state reached before the wait began still passes. To show that something does not happen,
write a unit test that controls input and time.`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Test wait check failed: ${error.message}`);
  process.exitCode = 1;
}
