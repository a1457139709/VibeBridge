import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { staticChecks } from '../scripts/static-checks.mjs';

const recordingCheck = `import { writeFileSync } from 'node:fs';
const name = process.argv[2];
writeFileSync('ran/' + name.replace(':', '-'), name);
if ((process.env.FAIL_CHECKS ?? '').split(',').includes(name)) { console.error('FAILED:' + name); process.exit(1); }
`;

test('npm run check:static runs every static check and reports each one that fails by name', async () => {
  await mkdir('work/static-checks', { recursive: true });
  const directory = await mkdtemp(resolve('work/static-checks/repo-'));
  try {
    const { scripts } = JSON.parse(await readFile('package.json', 'utf8'));
    const fakeScripts = Object.fromEntries(staticChecks.map(name => [name, `node record-check.mjs ${name}`]));
    await writeFile(
      `${directory}/package.json`,
      JSON.stringify({
        private: true,
        type: 'module',
        scripts: { ...fakeScripts, 'check:static': scripts['check:static'] },
      }),
    );
    await writeFile(`${directory}/record-check.mjs`, recordingCheck);
    await mkdir(`${directory}/scripts`);
    await copyFile('scripts/static-checks.mjs', `${directory}/scripts/static-checks.mjs`);
    await copyFile('scripts/check-static.mjs', `${directory}/scripts/check-static.mjs`);
    const runChecks = async (failing: string[]) => {
      await rm(`${directory}/ran`, { recursive: true, force: true });
      await mkdir(`${directory}/ran`);
      const result = spawnSync('npm', ['run', 'check:static'], {
        cwd: directory,
        env: { ...process.env, FAIL_CHECKS: failing.join(','), npm_config_cache: `${directory}/npm-cache` },
        encoding: 'utf8',
        timeout: 60000,
      });
      const ran = await Promise.all(
        (await readdir(`${directory}/ran`)).map(file => readFile(`${directory}/ran/${file}`, 'utf8')),
      );
      return { status: result.status, output: result.stdout + result.stderr, ran: ran.sort() };
    };
    const everyCheck = [...staticChecks].sort();
    const failing = [staticChecks[0], staticChecks[staticChecks.length - 1]];

    const failed = await runChecks(failing);
    assert.notEqual(failed.status, 0);
    assert.deepEqual(failed.ran, everyCheck);
    const reported = [...failed.output.matchAll(/✖ npm run (\S+)/g)].map(([, name]) => name);
    assert.deepEqual(reported.sort(), [...failing].sort());
    for (const name of failing) assert.match(failed.output, new RegExp(`✖ npm run ${name}\\n[^]*FAILED:${name}`));

    const passed = await runChecks([]);
    assert.equal(passed.status, 0, passed.output);
    assert.deepEqual(passed.ran, everyCheck);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('npm run check:static runs every check and lint script except the staged-size gate the commit hook runs first', async () => {
  const { scripts } = JSON.parse(await readFile('package.json', 'utf8'));
  const checkScripts = Object.keys(scripts).filter(
    name => /^(?:check|lint):/.test(name) && !['check:static', 'check:staged-size'].includes(name),
  );

  assert.deepEqual([...staticChecks].filter(name => name !== 'typecheck').sort(), checkScripts.sort());
});
