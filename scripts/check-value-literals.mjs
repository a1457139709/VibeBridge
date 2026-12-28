import { dirname, relative } from 'node:path';
import ts from '@typescript/typescript6';
import { isTestPath } from './source-files.mjs';

const failures = [];

function createProgramFromTsconfig() {
  const configFile = ts.readConfigFile('tsconfig.json', ts.sys.readFile);
  if (configFile.error) throw new Error(ts.flattenDiagnosticMessageText(configFile.error.messageText, '\n'));
  const config = ts.parseJsonConfigFileContent(configFile.config, ts.sys, process.cwd());
  return ts.createProgram(config.fileNames, config.options);
}

const listAppSources = program =>
  program.getSourceFiles().filter(source => {
    const path = relative(process.cwd(), source.fileName);
    return !source.isDeclarationFile && path.startsWith('app/') && !isTestPath(path);
  });

const findPackage = path => /^app\/packages\/([^/]+)\//.exec(relative(process.cwd(), path))?.[1];

function listImportsByPackage(checker, sources) {
  const importsByPackage = new Map();
  for (const source of sources) {
    const importer = findPackage(source.fileName);
    if (!importer) continue;
    const imports = importsByPackage.get(importer) ?? new Set([importer]);
    importsByPackage.set(importer, imports);
    for (const { moduleSpecifier } of source.statements.filter(ts.isImportDeclaration)) {
      const importedFile = checker.getSymbolAtLocation(moduleSpecifier)?.valueDeclaration?.getSourceFile();
      const importedPackage = importedFile && findPackage(importedFile.fileName);
      if (importedPackage) imports.add(importedPackage);
    }
  }
  return importsByPackage;
}

function listSetsBySource(checker, sources, valueSets) {
  const importsByPackage = listImportsByPackage(checker, sources);
  return new Map(
    sources.map(source => {
      const imports = importsByPackage.get(findPackage(source.fileName));
      const isReachable = owner => !imports || !owner || imports.has(owner);
      return [source, valueSets.filter(set => set.file !== source.fileName && isReachable(findPackage(set.file)))];
    }),
  );
}

const isZodEnumCall = node =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  node.expression.name.text === 'enum' &&
  ts.isIdentifier(node.expression.expression) &&
  node.expression.expression.text === 'z';

const toConstantName = schemaName => schemaName[0].toUpperCase() + schemaName.slice(1, -'Schema'.length);

function listEnumValues(checker, call) {
  const enumObject = checker.getTypeAtLocation(call).getProperty('enum');
  if (!enumObject) return [];
  return checker
    .getPropertiesOfType(checker.getTypeOfSymbol(enumObject))
    .map(property => checker.getTypeOfSymbol(property))
    .filter(type => type.isStringLiteral())
    .map(type => type.value);
}

const unwrapExpression = node =>
  ts.isParenthesizedExpression(node) || ts.isSatisfiesExpression(node) ? unwrapExpression(node.expression) : node;

const isStringConstArray = node =>
  ts.isAsExpression(node) &&
  ts.isConstTypeReference(node.type) &&
  ts.isArrayLiteralExpression(unwrapExpression(node.expression)) &&
  unwrapExpression(node.expression).elements.length > 0 &&
  unwrapExpression(node.expression).elements.every(ts.isStringLiteralLike);

const isStringConstObject = node =>
  ts.isAsExpression(node) &&
  ts.isConstTypeReference(node.type) &&
  ts.isObjectLiteralExpression(unwrapExpression(node.expression)) &&
  unwrapExpression(node.expression).properties.some(
    property => ts.isPropertyAssignment(property) && ts.isStringLiteralLike(property.initializer),
  );

const isOptionsOfSchema = node =>
  node !== undefined &&
  ts.isPropertyAccessExpression(node) &&
  node.name.text === 'options' &&
  ts.isIdentifier(node.expression) &&
  node.expression.text.endsWith('Schema');

function findSchemaDeclaration(call) {
  const declaration = call.parent;
  return ts.isVariableDeclaration(declaration) &&
    declaration.initializer === call &&
    ts.isIdentifier(declaration.name) &&
    declaration.name.text.endsWith('Schema') &&
    declaration.parent.flags & ts.NodeFlags.Const &&
    ts.isSourceFile(declaration.parent.parent.parent)
    ? declaration
    : undefined;
}

const isExported = statement =>
  statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false;

function exportsTypeAndValues(source, schemaName) {
  const name = toConstantName(schemaName);
  const exported = source.statements.filter(isExported);
  const type = exported.some(statement => ts.isTypeAliasDeclaration(statement) && statement.name.text === name);
  const values = exported.some(
    statement =>
      ts.isVariableStatement(statement) &&
      statement.declarationList.flags & ts.NodeFlags.Const &&
      statement.declarationList.declarations.some(
        declaration =>
          ts.isIdentifier(declaration.name) &&
          declaration.name.text === name &&
          declaration.initializer?.getText(source) === `${schemaName}.enum`,
      ),
  );
  return type && values;
}

function hasRestatedValues(checker, argument) {
  if (!argument || !ts.isIdentifier(argument)) return false;
  const declaration = checker.getSymbolAtLocation(argument)?.valueDeclaration;
  return Boolean(
    declaration &&
    ts.isVariableDeclaration(declaration) &&
    declaration.initializer &&
    isStringConstArray(unwrapExpression(declaration.initializer)),
  );
}

function findDefinitionProblem(checker, call) {
  const declaration = findSchemaDeclaration(call);
  if (isOptionsOfSchema(call.arguments[0])) {
    return call.arguments.length > 1
      ? undefined
      : `pass ${call.arguments[0].expression.text} itself; z.enum of its options is for a field with its own error`;
  }
  if (!declaration) return 'bind it to a top-level const named <name>Schema';
  const name = toConstantName(declaration.name.text);
  if (!exportsTypeAndValues(call.getSourceFile(), declaration.name.text)) {
    return `export type ${name} = z.infer<typeof ${declaration.name.text}> and export const ${name} = ${declaration.name.text}.enum`;
  }
  if (hasRestatedValues(checker, call.arguments[0]))
    return `write the values in z.enum, not in ${call.arguments[0].text}`;
  return undefined;
}

function checkDefinitions(checker, sources) {
  const valueSets = [];
  for (const source of sources) {
    const visit = node => {
      if (isZodEnumCall(node)) {
        const declaration = findSchemaDeclaration(node);
        const problem = findDefinitionProblem(checker, node);
        if (problem)
          failures.push({
            rule: 'z.enum definitions',
            ...toPosition(source, node),
            text: `${node.getText(source)} → ${problem}`,
          });
        if (!isOptionsOfSchema(node.arguments[0])) {
          const at = toPosition(source, node);
          valueSets.push({
            file: source.fileName,
            named: Boolean(declaration),
            declaration,
            schema: declaration?.name.text,
            constant: declaration
              ? value => `${toConstantName(declaration.name.text)}.${value}`
              : () => `the named constant of the z.enum at ${at.file}:${at.line}`,
            values: new Set(listEnumValues(checker, node)),
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return valueSets.sort((a, b) => Number(b.named) - Number(a.named));
}

const isEqualityOperator = kind =>
  [
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
  ].includes(kind);

function isDiscriminant(checker, objectType, name) {
  const union = objectType && checker.getNonNullableType(objectType);
  return Boolean(
    union?.isUnion() &&
    union.types.every(member => {
      const property = member.getProperty(name);
      return property && checker.getTypeOfSymbol(property).isStringLiteral();
    }),
  );
}

const findComparedType = (checker, expression) =>
  ts.isPropertyAccessExpression(expression) &&
  isDiscriminant(checker, checker.getTypeAtLocation(expression.expression), expression.name.text)
    ? undefined
    : resolveDeclaredType(checker, expression);

function resolveDeclaredType(checker, expression) {
  const symbol = checker.getSymbolAtLocation(expression);
  return symbol && !(symbol.flags & ts.SymbolFlags.Alias)
    ? checker.getTypeOfSymbol(symbol)
    : checker.getTypeAtLocation(expression);
}

function findReferenceType(checker, literal) {
  const parent = literal.parent;
  if (ts.isBinaryExpression(parent) && isEqualityOperator(parent.operatorToken.kind)) {
    return findComparedType(checker, parent.left === literal ? parent.right : parent.left);
  }
  if (ts.isCaseClause(parent)) return findComparedType(checker, parent.parent.parent.expression);
  if (ts.isLiteralTypeNode(parent) || isKey(literal)) return undefined;
  return checker.getContextualType(literal);
}

const isKey = literal =>
  (ts.isPropertyAssignment(literal.parent) && literal.parent.name === literal) ||
  ts.isComputedPropertyName(literal.parent) ||
  (ts.isElementAccessExpression(literal.parent) && literal.parent.argumentExpression === literal);

function listStringMembers(type) {
  const members = type.isUnion() ? type.types : [type];
  return new Set(members.filter(member => member.isStringLiteral()).map(member => member.value));
}

function findMatchingValueSet(valueSets, literal, type) {
  const members = listStringMembers(type);
  return valueSets.find(
    set =>
      set.values.has(literal.text) &&
      set.values.size === members.size &&
      [...set.values].every(value => members.has(value)),
  );
}

function toPosition(source, node) {
  const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
  return { file: relative(process.cwd(), source.fileName), line: line + 1, column: character + 1 };
}

function checkLiterals(checker, setsBySource) {
  for (const [source, valueSets] of setsBySource) {
    const visit = node => {
      if (ts.isStringLiteralLike(node)) {
        const type = findReferenceType(checker, node);
        const set = type && findMatchingValueSet(valueSets, node, type);
        if (set) {
          failures.push({
            rule: 'value literals',
            ...toPosition(source, node),
            text: `${node.getText(source)} → ${set.constant(node.text)}`,
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
}

function findListedSetReplacement(valueSets, array) {
  const values = unwrapExpression(array.expression).elements.map(element => element.text);
  const set = valueSets.find(
    set => set.schema && set.values.size === values.length && values.every(value => set.values.has(value)),
  );
  if (!set) return undefined;
  return values.every((value, index) => [...set.values][index] === value)
    ? `${set.schema}.options`
    : `[${values.map(set.constant).join(', ')}]`;
}

function findMappedValueSet(valueSets, object) {
  const literals = unwrapExpression(object.expression)
    .properties.filter(property => ts.isPropertyAssignment(property) && ts.isStringLiteralLike(property.initializer))
    .map(property => property.initializer.text);
  const values = new Set(literals);
  return valueSets.find(
    set => set.schema && set.values.size === values.size && [...set.values].every(value => values.has(value)),
  );
}

function checkMappedSets(setsBySource) {
  for (const [source, valueSets] of setsBySource) {
    const visit = node => {
      const set = isStringConstObject(node) && findMappedValueSet(valueSets, node);
      if (set) {
        failures.push({
          rule: 'value literals',
          ...toPosition(source, node),
          text: `${unwrapExpression(node.expression).getText(source)} → values ${[...set.values].map(set.constant).join(', ')}`,
        });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
}

const isBindingOnly = identifier =>
  (ts.isVariableDeclaration(identifier.parent) && identifier.parent.name === identifier) ||
  ts.isTypeQueryNode(identifier.parent) ||
  ts.isImportSpecifier(identifier.parent) ||
  ts.isImportClause(identifier.parent) ||
  ts.isExportSpecifier(identifier.parent) ||
  (ts.isPropertyAccessExpression(identifier.parent) &&
    identifier.parent.expression === identifier &&
    identifier.parent.name.text === 'enum');

function resolveSymbol(checker, identifier) {
  const symbol = checker.getSymbolAtLocation(identifier);
  return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

function checkTypeOnlySets(checker, sources, valueSets) {
  const used = new Set();
  for (const source of sources) {
    const visit = node => {
      if (ts.isIdentifier(node) && node.text.endsWith('Schema') && !isBindingOnly(node))
        used.add(resolveSymbol(checker, node));
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  for (const set of valueSets) {
    if (set.declaration && !used.has(checker.getSymbolAtLocation(set.declaration.name))) {
      failures.push({
        rule: 'type-only sets',
        ...toPosition(set.declaration.getSourceFile(), set.declaration),
        text: `${set.schema} → type ${toConstantName(set.schema)} = ${[...set.values].map(value => `'${value}'`).join(' | ')}`,
      });
    }
  }
}

function checkListedSets(setsBySource) {
  for (const [source, valueSets] of setsBySource) {
    const visit = node => {
      const listed = isStringConstArray(node) && findListedSetReplacement(valueSets, node);
      if (listed) {
        failures.push({
          rule: 'value literals',
          ...toPosition(source, node),
          text: `${unwrapExpression(node.expression).getText(source)} → ${listed}`,
        });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
}

function checkExportedArrays(checker, sources) {
  for (const source of sources) {
    const module = checker.getSymbolAtLocation(source);
    for (const exported of module ? checker.getExportsOfModule(module) : []) {
      const declaration = exported.valueDeclaration;
      if (
        declaration?.getSourceFile() === source &&
        ts.isVariableDeclaration(declaration) &&
        declaration.initializer &&
        isStringConstArray(unwrapExpression(declaration.initializer))
      ) {
        failures.push({
          rule: 'string arrays',
          ...toPosition(source, declaration),
          text: `${declaration.name.getText(source)} → a z.enum <name>Schema listed with .options`,
        });
      }
    }
  }
}

const rules = [
  {
    rule: 'z.enum definitions',
    reason:
      'A fixed set the program validates or lists at runtime is a z.enum bound to a top-level const named <name>Schema, whose module exports its type and values under one name:',
    fix: `Write export const dispatchMethodSchema = z.enum(['submit', 'fill']), export type DispatchMethod = z.infer<typeof dispatchMethodSchema> and export const DispatchMethod = dispatchMethodSchema.enum.
Three derived forms are allowed: a schema over the keys of a registry, panelTypeSchema = z.enum(panelTypes) with
panelTypes = Object.keys(panelTypeDefinitions); a schema that extends another set, z.enum(['auto', ...axisSchema.options]);
and a field that needs its own error, z.enum(dispatchMethodSchema.options, { error }).`,
  },
  {
    rule: 'value literals',
    reason:
      'A value of a fixed set is written through its named constant outside the module that defines it; a package answers only for its own sets, those of packages it imports, and those outside app/packages:',
    fix: `Import the constant and write DispatchMethod.fill. Keys of a Record<DispatchMethod, …> mapping and kind tags of a discriminated union keep their literals.`,
  },
  {
    rule: 'type-only sets',
    reason:
      'A z.enum is for a set the program validates or lists at runtime; this one is only used as a type and through its constants:',
    fix: "Write it as a string-literal union, type Side = 'top' | 'bottom', and write its values as literals.",
  },
  {
    rule: 'string arrays',
    reason: 'A module does not export a string array as const; a fixed set is a z.enum:',
    fix: 'Define dispatchMethodSchema = z.enum([…]) and list its values with dispatchMethodSchema.options.',
  },
];

function reportFailures() {
  const sections = rules
    .map(({ rule, reason, fix }) => ({ reason, fix, lines: failures.filter(failure => failure.rule === rule) }))
    .filter(section => section.lines.length)
    .map(
      ({ reason, fix, lines }) =>
        `${reason}\n${lines.map(failure => `${failure.file}:${failure.line}:${failure.column}: ${failure.text}`).join('\n')}\n${fix}`,
    );
  const counts = new Map();
  for (const failure of failures) {
    const key = `${failure.rule} in ${dirname(failure.file)}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const summary = rules.flatMap(({ rule }) =>
    [...counts]
      .filter(([key]) => key.startsWith(`${rule} in `))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, count]) => `${key}: ${count}`),
  );
  console.error(`${sections.join('\n\n')}

Violations by rule and directory:
${summary.join('\n')}
total: ${failures.length}`);
}

try {
  const program = createProgramFromTsconfig();
  const checker = program.getTypeChecker();
  const sources = listAppSources(program);
  const valueSets = checkDefinitions(checker, sources);
  checkTypeOnlySets(checker, sources, valueSets);
  const setsBySource = listSetsBySource(checker, sources, valueSets);
  checkLiterals(checker, setsBySource);
  checkListedSets(setsBySource);
  checkMappedSets(setsBySource);
  checkExportedArrays(checker, sources);
  if (failures.length) {
    reportFailures();
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Value literal check failed: ${error.message}`);
  process.exitCode = 1;
}
