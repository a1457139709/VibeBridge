import ts from '@typescript/typescript6';
import { lineOf, linesByFile, listTests, programOf, reportLines } from './source-files.mjs';

const textQuery = /^(?:get|query|find)(?:All)?ByText$/;
const labelQuery = /^(?:get|query|find)(?:All)?By(?:LabelText|PlaceholderText|AltText|Title|DisplayValue)$/;
const roleQuery = /^(?:get|query|find)(?:All)?ByRole$/;

function wordingLines(checker, tree) {
  const declarationsOf = identifier => {
    const symbol =
      ts.isShorthandPropertyAssignment(identifier.parent) && identifier.parent.name === identifier
        ? checker.getShorthandAssignmentValueSymbol(identifier.parent)
        : checker.getSymbolAtLocation(identifier);
    return (symbol?.declarations ?? []).filter(declaration => declaration.getSourceFile() === tree);
  };

  const returnsFixedText = (fn, seen) => {
    if (!fn.body) return false;
    if (!ts.isBlock(fn.body)) return fixedText(fn.body, seen);
    let found = false;
    const visit = node => {
      if (found || ts.isFunctionLike(node)) return;
      if (ts.isReturnStatement(node) && fixedText(node.expression, seen)) found = true;
      else ts.forEachChild(node, visit);
    };
    ts.forEachChild(fn.body, visit);
    return found;
  };

  const boundTo = (identifier, seen, read) =>
    declarationsOf(identifier).some(declaration => {
      if (seen.has(declaration)) return false;
      const next = new Set(seen).add(declaration);
      if (ts.isVariableDeclaration(declaration) && declaration.initializer) return read(declaration.initializer, next);
      if (ts.isFunctionDeclaration(declaration)) return read(declaration, next);
      return false;
    });

  const callReturnsFixedText = (call, seen) =>
    ts.isIdentifier(call.expression) &&
    boundTo(call.expression, seen, (bound, next) => {
      const fn = ts.isParenthesizedExpression(bound) ? bound.expression : bound;
      return (
        (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || ts.isFunctionDeclaration(fn)) &&
        returnsFixedText(fn, next)
      );
    });

  function fixedText(node, seen = new Set()) {
    if (!node) return false;
    if (ts.isStringLiteralLike(node) || ts.isRegularExpressionLiteral(node)) return true;
    if (ts.isParenthesizedExpression(node)) return fixedText(node.expression, seen);
    if (ts.isConditionalExpression(node)) return fixedText(node.whenTrue, seen) || fixedText(node.whenFalse, seen);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken)
      return fixedText(node.left, seen) || fixedText(node.right, seen);
    if (ts.isTemplateExpression(node))
      return (
        node.head.text !== '' ||
        node.templateSpans.some(span => span.literal.text !== '' || fixedText(span.expression, seen))
      );
    if (ts.isIdentifier(node)) return boundTo(node, seen, fixedText);
    if (ts.isCallExpression(node)) return callReturnsFixedText(node, seen);
    return false;
  }

  const fixedName = options =>
    !!options &&
    ts.isObjectLiteralExpression(options) &&
    options.properties.some(property => {
      if (ts.isShorthandPropertyAssignment(property)) return property.name.text === 'name' && fixedText(property.name);
      return (
        ts.isPropertyAssignment(property) &&
        ts.isIdentifier(property.name) &&
        property.name.text === 'name' &&
        fixedText(property.initializer)
      );
    });

  const wordingQuery = node => {
    if (!ts.isCallExpression(node)) return false;
    const callee = ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression;
    if (!ts.isIdentifier(callee)) return false;
    const [first, options] = node.arguments;
    if (textQuery.test(callee.text)) return true;
    if (labelQuery.test(callee.text)) return fixedText(first);
    if (roleQuery.test(callee.text)) return fixedName(options);
    return false;
  };

  const lines = [];
  const visit = node => {
    if (wordingQuery(node)) lines.push(lineOf(tree, node.getStart(tree)));
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return lines;
}

async function findWordingQueries() {
  const files = await listTests(/\.tsx?$/);
  const program = programOf(files);
  const checker = program.getTypeChecker();
  return linesByFile(
    files.flatMap(file => {
      const tree = program.getSourceFile(file);
      if (!tree) throw new Error(`${file} could not be parsed`);
      return wordingLines(checker, tree).map(line => [file, line]);
    }),
  );
}

try {
  reportLines({
    found: await findWordingQueries(),
    counted: 'wording queries',
    explanation: listed => `Tests confirm behaviour, not wording:\n${listed}

A test that copies rendered text breaks when the wording changes and still passes when the wrong message shows.
- Locate an element by role, with its accessible name from the locale: getByRole('button', { name: t('save') }),
  where t is imported from tests/components/support/localization.ts.
- Find a message shown next to a control through the control's description:
  getByRole('textbox', { name: t('projectName'), description: t('nameRequired') }).
- Assert which message is shown, and with which values, as t(id, values), one message at a time.
- A name that combines values comes from a locale message, or is matched by a predicate on the fixture value.
- An element with no honest role is read structurally with selectElement, scoped narrowly.
Where the behaviour allows it, assert structured values instead: return values, Workbench state, call arguments.`,
  });
} catch (error) {
  console.error(`Test wording check failed: ${error.message}`);
  process.exitCode = 1;
}
