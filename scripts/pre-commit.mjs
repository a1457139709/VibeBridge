import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

const gate = 'check:staged-size';
const checks = [
  'check:format',
  'check:source-paths',
  'check:source-shape',
  'check:test-waits',
  'check:test-wording',
  'check:forge-neutral-components',
  'check:empty-catch-callbacks',
  'check:empty-object-literals',
  'check:conditional-spreads',
  'check:comments',
  'check:lint',
  'typecheck',
];

const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
const env = { ...process.env, PATH: [join(process.cwd(), 'node_modules', '.bin'), process.env.PATH].join(delimiter) };

function runCheck(name) {
  return new Promise(resolve => {
    const child = spawn(scripts[name], { shell: true, env });
    let output = '';
    child.stdout.on('data', chunk => (output += chunk));
    child.stderr.on('data', chunk => (output += chunk));
    child.on('close', code => resolve({ name, code, output }));
  });
}

function reportFailures(results) {
  const failures = results.filter(result => result.code !== 0);
  for (const { name, output } of failures) console.error(`\n✖ npm run ${name}\n${output.trimEnd()}`);
  return failures.length > 0;
}

if (reportFailures([await runCheck(gate)]) || reportFailures(await Promise.all(checks.map(runCheck)))) {
  process.exitCode = 1;
}
