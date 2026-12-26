import { join } from 'node:path';
import ts from '@typescript/typescript6';
import { ratchetBaseline } from './ratchet.mjs';
import {
  toLineNumber,
  groupLinesByFile,
  isPackageTest,
  listSources,
  createSyntaxProgram,
  readSource,
} from './source-files.mjs';

const workbench = join('app', 'main', 'workbench.ts');
const shallowBaselineFile = join('scripts', 'shallow-function-baseline.json');
const maxShallowBodyLength = 100;
const maxShallowCalls = 2;
const failures = [];

const isFieldCall = node =>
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
      if (call && isFieldCall(call)) found.push({ node, target: call.expression.getText(source) });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

async function checkWorkbenchForwarders() {
  const source = await readSource(workbench);
  for (const { node, target } of findForwarders(source)) {
    const line = toLineNumber(source, node.getStart(source));
    failures.push(`${workbench}:${line}: ${node.name.getText(source)} only forwards to ${target}`);
  }
}

const isExported = node => node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword);
const isPrivate = node => node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.PrivateKeyword);

function findLocalFunctions(source) {
  const found = [];
  const visit = node => {
    if (ts.isVariableStatement(node) && !isExported(node))
      for (const declaration of node.declarationList.declarations) {
        const { initializer } = declaration;
        if (
          ts.isIdentifier(declaration.name) &&
          initializer &&
          (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
        )
          found.push({ name: declaration.name, fn: initializer, method: false });
      }
    if (ts.isFunctionDeclaration(node) && node.name && !isExported(node))
      found.push({ name: node.name, fn: node, method: false });
    if (ts.isMethodDeclaration(node) && isPrivate(node) && ts.isIdentifier(node.name))
      found.push({ name: node.name, fn: node, method: true });
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function findReturnedExpression(body) {
  if (!body) return undefined;
  if (!ts.isBlock(body)) return body;
  const [statement] = body.statements;
  return body.statements.length === 1 && ts.isReturnStatement(statement) ? statement.expression : undefined;
}

function isWrappedCall(expression) {
  let inner = expression;
  while (inner && (ts.isParenthesizedExpression(inner) || ts.isAwaitExpression(inner))) inner = inner.expression;
  return inner && (ts.isCallExpression(inner) || ts.isNewExpression(inner));
}

function findReferencedSymbol(checker, identifier) {
  const { parent } = identifier;
  if (ts.isShorthandPropertyAssignment(parent) && parent.name === identifier)
    return checker.getShorthandAssignmentValueSymbol(parent);
  if (ts.isExportSpecifier(parent)) return checker.getExportSpecifierLocalTargetSymbol(parent);
  return checker.getSymbolAtLocation(identifier);
}

function findReferences(checker, source, name) {
  const declared = checker.getSymbolAtLocation(name);
  const found = [];
  const visit = node => {
    if (
      ts.isIdentifier(node) &&
      node !== name &&
      node.text === name.text &&
      findReferencedSymbol(checker, node) === declared
    )
      found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function isCalledDirectly(reference, method) {
  const callee = method ? reference.parent : reference;
  if (method && !(ts.isPropertyAccessExpression(callee) && callee.name === reference)) return false;
  return ts.isCallExpression(callee.parent) && callee.parent.expression === callee;
}

function findShallowFunctions(checker, source) {
  const found = [];
  for (const { name, fn, method } of findLocalFunctions(source)) {
    if (fn.type && ts.isTypePredicateNode(fn.type)) continue;
    const body = findReturnedExpression(fn.body);
    if (!isWrappedCall(body) || body.getText(source).length > maxShallowBodyLength) continue;
    const uses = findReferences(checker, source, name);
    if (uses.length > maxShallowCalls || !uses.every(use => isCalledDirectly(use, method))) continue;
    found.push(toLineNumber(source, name.getStart(source)));
  }
  return found;
}

async function checkShallowFunctions() {
  const files = (await listSources(['app'], /\.tsx?$/)).filter(file => !isPackageTest(file));
  const program = createSyntaxProgram(files);
  const checker = program.getTypeChecker();
  const found = files.flatMap(file => {
    const source = program.getSourceFile(file);
    if (!source) throw new Error(`${file} could not be parsed`);
    return findShallowFunctions(checker, source).map(line => [file, line]);
  });
  await ratchetBaseline({
    baselineFile: shallowBaselineFile,
    found: groupLinesByFile(found),
    counted: 'shallow functions',
    updateCommand: 'check:source-shape',
    explanation: added => `A function hides more than it shows:\n${added}

Each is a module-local function (unexported, or a private method) whose body is a single call or new expression of at
most ${maxShallowBodyLength} characters, optionally awaited, called directly at most ${maxShallowCalls} times. Its call is as easy to read as its name,
so the name only adds a hop for the reader. Write the call where it is used. A type guard is exempt, since inlining it
loses the narrowing.`,
  });
}

try {
  await checkWorkbenchForwarders();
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
