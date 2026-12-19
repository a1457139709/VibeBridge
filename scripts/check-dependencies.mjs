import { readdir } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { dependencyRules, packageLayers, ruleExplanations } from './dependency-rules.mjs';

registerHooks({
  resolve: (specifier, context, nextResolve) =>
    nextResolve(specifier.replace(/^typescript(?=$|\/)/, '@typescript/typescript6'), context),
});
const { cruise } = await import('dependency-cruiser');

async function findViolations() {
  const { output } = await cruise(['app'], {
    validate: true,
    ruleSet: { forbidden: dependencyRules.map(rule => ({ severity: 'error', ...rule })) },
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: { extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json'] },
  });
  return output.summary.violations;
}

const toPath = violation => {
  const steps = violation.cycle ?? violation.via ?? [{ name: violation.to }];
  return [violation.from, ...steps.map(step => step.name)];
};

const formatViolation = violation => `${violation.rule.name}: ${toPath(violation).join(' → ')}`;

function reportViolations(violations) {
  const rules = [...new Set(violations.map(violation => violation.rule.name))];
  console.error(`Dependencies break the package rules in app/packages/README.md:
${violations.map(formatViolation).join('\n')}

${rules.map(rule => ruleExplanations[rule]).join('\n\n')}`);
  process.exitCode = 1;
}

async function findUnlayeredPackages() {
  const entries = await readdir('app/packages', { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const layered = packageLayers.flat();
  return entries.filter(entry => entry.isDirectory() && !layered.includes(entry.name)).map(entry => entry.name);
}

function reportUnlayeredPackages(names) {
  console.error(`${names.map(name => `app/packages/${name} is not in the layer table`).join('\n')}

The layer table in scripts/dependency-rules.mjs decides which packages a package may import, so a package outside it
goes unchecked. Add the package to its layer there and in app/packages/README.md.`);
  process.exitCode = 1;
}

try {
  const unlayered = await findUnlayeredPackages();
  if (unlayered.length) reportUnlayeredPackages(unlayered);
  const violations = await findViolations();
  if (violations.length) reportViolations(violations);
} catch (error) {
  console.error(`Dependency check failed: ${error.message}`);
  process.exitCode = 1;
}
