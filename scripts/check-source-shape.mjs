import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import ts from '@typescript/typescript6';
import { holdToBaseline } from './ratchet.mjs';

const workbench = join('app', 'main', 'workbench.ts');
const shallowBaselineFile = join('scripts', 'shallow-function-baseline.json');
const shallowBodyLength = 100;
const shallowCalls = 2;
const failures = [];

const parse = async file =>
  ts.createSourceFile(
    file,
    await readFile(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

const fieldCall = node =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  ts.isPropertyAccessExpression(node.expression.expression) &&
  node.expression.expression.expression.kind === ts.SyntaxKind.ThisKeyword;

function findForwarders(source) {
  const found = [];
  const visit = node => {
    if (ts.isMethodDeclaration(node) && node.body?.statements.length === 1) {
      const [statement] = node.body.statements;
      const expression =
        ts.isReturnStatement(statement) || ts.isExpressionStatement(statement) ? statement.expression : undefined;
      let call = expression;
      while (call && ts.isAwaitExpression(call)) call = call.expression;
      if (call && fieldCall(call)) found.push({ node, target: call.expression.getText(source) });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

async function checkWorkbench() {
  const source = await parse(workbench);
  for (const { node, target } of findForwarders(source)) {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    failures.push(`${workbench}:${line + 1}: ${node.name.getText(source)} only forwards to ${target}`);
  }
}

async function listSources(directory) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter(entry => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map(entry => join(entry.parentPath, entry.name));
}

const exported = node => node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword);
const isPrivate = node => node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.PrivateKeyword);

function declaredFunctions(source) {
  const found = [];
  const visit = node => {
    if (ts.isVariableStatement(node) && !exported(node))
      for (const declaration of node.declarationList.declarations) {
        const { initializer } = declaration;
        if (
          ts.isIdentifier(declaration.name) &&
          initializer &&
          (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
        )
          found.push({ name: declaration.name, fn: initializer, method: false });
      }
    if (ts.isFunctionDeclaration(node) && node.name && !exported(node))
      found.push({ name: node.name, fn: node, method: false });
    if (ts.isMethodDeclaration(node) && isPrivate(node) && ts.isIdentifier(node.name))
      found.push({ name: node.name, fn: node, method: true });
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function returnedExpression(body) {
  if (!body) return undefined;
  if (!ts.isBlock(body)) return body;
  const [statement] = body.statements;
  return body.statements.length === 1 && ts.isReturnStatement(statement) ? statement.expression : undefined;
}

function wrappedCall(expression) {
  let inner = expression;
  while (inner && (ts.isParenthesizedExpression(inner) || ts.isAwaitExpression(inner))) inner = inner.expression;
  return inner && (ts.isCallExpression(inner) || ts.isNewExpression(inner));
}

function references(source, name) {
  const found = [];
  const visit = node => {
    if (ts.isIdentifier(node) && node !== name && node.text === name.text) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function calledDirectly(reference, method) {
  const callee = method ? reference.parent : reference;
  if (method && !(ts.isPropertyAccessExpression(callee) && callee.name === reference)) return false;
  return ts.isCallExpression(callee.parent) && callee.parent.expression === callee;
}

function findShallowFunctions(source) {
  const found = [];
  for (const { name, fn, method } of declaredFunctions(source)) {
    if (fn.type && ts.isTypePredicateNode(fn.type)) continue;
    const body = returnedExpression(fn.body);
    if (!wrappedCall(body) || body.getText(source).length > shallowBodyLength) continue;
    const uses = references(source, name);
    if (uses.length > shallowCalls || !uses.every(use => calledDirectly(use, method))) continue;
    found.push(source.getLineAndCharacterOfPosition(name.getStart(source)).line + 1);
  }
  return found;
}

async function checkShallowFunctions() {
  const found = new Map();
  for (const file of await listSources('app')) {
    const lines = findShallowFunctions(await parse(file));
    if (lines.length) found.set(file, lines);
  }
  await holdToBaseline({
    baselineFile: shallowBaselineFile,
    found,
    counted: 'shallow functions',
    updateCommand: 'check:source-shape',
    explanation: added => `A function hides more than it shows (CODING_STANDARDS.md, Functions):\n${added}

Each is a module-local function whose body is a single call under ${shallowBodyLength} characters, called directly at most
${shallowCalls} times. Write the call where it is used.`,
  });
}

try {
  await checkWorkbench();
  await checkShallowFunctions();
  if (failures.length) {
    console.error(`Source shape check failed:\n${failures.join('\n')}

Forwarding methods: callers call the feature module directly, as IPC calls workbench.runs;
Workbench keeps the methods that queue an operation or combine feature modules.`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Source shape check failed: ${error.message}`);
  process.exitCode = 1;
}
