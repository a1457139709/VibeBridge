import { join } from 'node:path';
import ts from '@typescript/typescript6';
import { holdToBaseline } from './ratchet.mjs';
import { lineOf, linesByFile, listTests, readSource } from './source-files.mjs';

const baselineFile = join('scripts', 'test-branch-baseline.json');

const unwrapped = node => (ts.isParenthesizedExpression(node) ? unwrapped(node.expression) : node);

const isTestCall = node => {
  if (!ts.isCallExpression(node)) return false;
  const callee = ts.isPropertyAccessExpression(node.expression) ? node.expression.expression : node.expression;
  return ts.isIdentifier(callee) && callee.text === 'test';
};

const comparesWithStringLiteral = condition => {
  const node = unwrapped(condition);
  if (!ts.isBinaryExpression(node)) return false;
  const operator = node.operatorToken.kind;
  if (operator !== ts.SyntaxKind.EqualsEqualsEqualsToken && operator !== ts.SyntaxKind.ExclamationEqualsEqualsToken)
    return false;
  return [node.left, node.right].some(side => ts.isStringLiteralLike(unwrapped(side)));
};

const isStringLiteralBranch = node =>
  (ts.isIfStatement(node) && comparesWithStringLiteral(node.expression)) ||
  (ts.isConditionalExpression(node) && comparesWithStringLiteral(node.condition));

function branchLines(source) {
  const lines = [];
  const visit = (node, inTest) => {
    if (inTest && isStringLiteralBranch(node)) lines.push(lineOf(source, node.getStart(source)));
    const callback = isTestCall(node) ? node.arguments.find(argument => ts.isFunctionLike(argument)) : undefined;
    ts.forEachChild(node, child => visit(child, inTest || child === callback));
  };
  visit(source, false);
  return lines;
}

async function findBranches() {
  const files = await listTests(/\.tsx?$/);
  const sources = await Promise.all(files.map(readSource));
  return linesByFile(sources.flatMap(source => branchLines(source).map(line => [source.fileName, line])));
}

try {
  await holdToBaseline({
    baselineFile,
    found: await findBranches(),
    counted: 'string-literal branches',
    updateCommand: 'check:test-branches',
    explanation: added => `A test body has no branches (CODING_STANDARDS.md, Tests):\n${added}

Each case of a table-driven test carries the data and setup it needs, or becomes its own test.`,
  });
} catch (error) {
  console.error(`Test branch check failed: ${error.message}`);
  process.exitCode = 1;
}
