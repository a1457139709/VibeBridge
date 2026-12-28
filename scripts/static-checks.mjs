import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

export const staticChecks = [
  'check:format',
  'check:source-paths',
  'check:import-paths',
  'check:source-shape',
  'check:test-waits',
  'check:test-wording',
  'check:test-branches',
  'check:forge-neutral-components',
  'check:empty-catch-callbacks',
  'check:empty-object-literals',
  'check:conditional-spreads',
  'check:value-literals',
  'check:comments',
  'check:lint',
  'lint:boundaries',
  'typecheck',
];

function runCheck(name) {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  const env = { ...process.env, PATH: [join(process.cwd(), 'node_modules', '.bin'), process.env.PATH].join(delimiter) };
  return new Promise(resolve => {
    const child = spawn(scripts[name], { shell: true, env });
    let output = '';
    child.stdout.on('data', chunk => (output += chunk));
    child.stderr.on('data', chunk => (output += chunk));
    child.on('close', code => resolve({ name, code, output }));
  });
}

export async function runChecksAndReportFailures(names) {
  const results = await Promise.all(names.map(runCheck));
  const failures = results.filter(result => result.code !== 0);
  for (const { name, output } of failures) console.error(`\n✖ npm run ${name}\n${output.trimEnd()}`);
  return failures.length > 0;
}
