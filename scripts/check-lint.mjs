import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { holdToBaseline } from './ratchet.mjs';

const ratcheted = 'eslint(max-params)';
const baselineFile = join('scripts', 'max-params-baseline.json');

function lint() {
  const run = spawnSync('oxlint', ['--format', 'json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (run.error) throw run.error;
  try {
    return JSON.parse(run.stdout).diagnostics;
  } catch {
    throw new Error(`oxlint did not report JSON:\n${run.stdout}${run.stderr}`);
  }
}

const position = diagnostic => {
  const span = diagnostic.labels[0]?.span;
  return span ? `${diagnostic.filename}:${span.line}:${span.column}` : diagnostic.filename;
};

try {
  const diagnostics = lint();
  const others = diagnostics.filter(diagnostic => diagnostic.code !== ratcheted);
  for (const diagnostic of others)
    console.error(`${position(diagnostic)}: ${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}`);
  if (others.some(diagnostic => diagnostic.severity === 'error')) process.exitCode = 1;

  const found = new Map();
  for (const diagnostic of diagnostics.filter(diagnostic => diagnostic.code === ratcheted)) {
    const lines = found.get(diagnostic.filename) ?? [];
    lines.push(diagnostic.labels[0]?.span.line);
    found.set(diagnostic.filename, lines);
  }
  await holdToBaseline({
    baselineFile,
    found,
    counted: 'functions with more than three parameters',
    updateCommand: 'check:lint',
    explanation: added => `A function takes at most three parameters (CODING_STANDARDS.md, Functions):\n${added}

Pass the values as one object named for what they describe.`,
  });
} catch (error) {
  console.error(`Lint check failed: ${error.message}`);
  process.exitCode = 1;
}
