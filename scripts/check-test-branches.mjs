import { join } from 'node:path';
import ts from '@typescript/typescript6';
import { ratchetBaseline } from './ratchet.mjs';
import { toLineNumber, groupLinesByFile, listTests, readSource } from './source-files.mjs';

const baselineFile = join('scripts', 'test-branch-baseline.json');

const unwrapParentheses = node => (ts.isParenthesizedExpression(node) ? unwrapParentheses(node.expression) : node);

const isTestCallback = node => {
  const call = node.parent;
  if (!ts.isCallExpression(call) || !call.arguments.includes(node)) return false;
  const callee = ts.isPropertyAccessExpression(call.expression) ? call.expression.expression : call.expression;
  return ts.isIdentifier(callee) && callee.text === 'test';
};

const isModuleExports = node =>
  ts.isPropertyAccessExpression(node) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === 'module' &&
  node.name.text === 'exports';

const isDesktopRun = node => {
  if (
    !node.name ||
    !ts.isIdentifier(node.name) ||
    node.name.text !== 'run' ||
    !ts.isObjectLiteralExpression(node.parent)
  )
    return false;
  let assigned = node.parent;
  while (ts.isParenthesizedExpression(assigned.parent)) assigned = assigned.parent;
  const assignment = assigned.parent;
  return (
    ts.isBinaryExpression(assignment) &&
    assignment.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    assignment.right === assigned &&
    isModuleExports(assignment.left)
  );
};

const isTestBody = node => ts.isFunctionLike(node) && (isTestCallback(node) || isDesktopRun(node));

const isStringLiteralComparison = node => {
  if (!ts.isBinaryExpression(node)) return false;
  const operator = node.operatorToken.kind;
  if (operator !== ts.SyntaxKind.EqualsEqualsEqualsToken && operator !== ts.SyntaxKind.ExclamationEqualsEqualsToken)
    return false;
  return [node.left, node.right].some(side => ts.isStringLiteralLike(unwrapParentheses(side)));
};

const comparesWithStringLiteral = condition =>
  isStringLiteralComparison(condition) || !!ts.forEachChild(condition, comparesWithStringLiteral);

const isStringLiteralBranch = node =>
  (ts.isIfStatement(node) && comparesWithStringLiteral(node.expression)) ||
  (ts.isConditionalExpression(node) && comparesWithStringLiteral(node.condition));

function findBranchLines(source) {
  const lines = [];
  const visit = (node, inTest) => {
    if (inTest && isStringLiteralBranch(node)) lines.push(toLineNumber(source, node.getStart(source)));
    ts.forEachChild(node, child => visit(child, inTest || isTestBody(child)));
  };
  visit(source, false);
  return lines;
}

async function findBranches() {
  const files = await listTests(/\.(?:[cm]?[jt]s|[jt]sx)$/);
  const sources = await Promise.all(files.map(readSource));
  return groupLinesByFile(sources.flatMap(source => findBranchLines(source).map(line => [source.fileName, line])));
}

try {
  await ratchetBaseline({
    baselineFile,
    found: await findBranches(),
    counted: 'string-literal branches',
    updateCommand: 'check:test-branches',
    explanation: added => `A test body has no branches:\n${added}

A branch makes one test check different things for different cases, and a case that takes the wrong branch passes
unnoticed. Each case of a table-driven test carries the data and setup it needs, or becomes its own test.
This check finds an if or a conditional expression that compares with a string literal, inside a test(...) callback
or a desktop test's exported run.`,
  });
} catch (error) {
  console.error(`Test branch check failed: ${error.message}`);
  process.exitCode = 1;
}
