import { spawnSync } from 'node:child_process';
import { groupLinesByFile, reportLines } from './source-files.mjs';

const maxParamsRule = 'eslint(max-params)';

function runOxlint() {
  const run = spawnSync('oxlint', ['--format', 'json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (run.error) throw run.error;
  try {
    return JSON.parse(run.stdout).diagnostics;
  } catch {
    throw new Error(`oxlint did not report JSON:\n${run.stdout}${run.stderr}`);
  }
}

const formatPosition = diagnostic => {
  const span = diagnostic.labels[0]?.span;
  return span ? `${diagnostic.filename}:${span.line}:${span.column}` : diagnostic.filename;
};

try {
  const diagnostics = runOxlint();
  const others = diagnostics.filter(diagnostic => diagnostic.code !== maxParamsRule);
  for (const diagnostic of others)
    console.error(`${formatPosition(diagnostic)}: ${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}`);
  if (others.some(diagnostic => diagnostic.severity === 'error')) process.exitCode = 1;

  const found = groupLinesByFile(
    diagnostics
      .filter(diagnostic => diagnostic.code === maxParamsRule)
      .map(diagnostic => [diagnostic.filename, diagnostic.labels[0]?.span.line]),
  );
  reportLines({
    found,
    counted: 'functions with more than three parameters',
    explanation: listed => `A function takes at most three parameters:\n${listed}

Past three, a call site is read by position rather than by name, and two swapped arguments of the same type still
compile. Pass the values as one object named for what they describe, and destructure it in the signature:
move({ from, to, distance }) rather than move(from, to, distance, animate).`,
  });
} catch (error) {
  console.error(`Lint check failed: ${error.message}`);
  process.exitCode = 1;
}
