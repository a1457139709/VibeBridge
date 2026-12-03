import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { staticChecks } from '../scripts/static-checks.mjs';

const recordingCheck = `import { appendFileSync, readdirSync, writeFileSync } from 'node:fs';
const [name, total] = process.argv.slice(2);
writeFileSync('started/' + name.replace(':', '-'), '');
const deadline = Date.now() + 20000;
while (readdirSync('started').length < Number(total)) {
  if (Date.now() > deadline) { console.error('RAN ALONE:' + name); process.exit(1); }
}
appendFileSync('ran.txt', name + '\\n');
if ((process.env.FAIL_CHECKS ?? '').split(',').includes(name)) { console.error('FAILED:' + name); process.exit(1); }
`;

test('npm run check:static runs every static check side by side and reports each one that fails', async () => {
  await mkdir('work/static-checks', { recursive: true });
  const directory = await mkdtemp(resolve('work/static-checks/repo-'));
  try {
    const { scripts } = JSON.parse(await readFile('package.json', 'utf8'));
    const fakeScripts = Object.fromEntries(
      staticChecks.map(name => [name, `node record-check.mjs ${name} ${staticChecks.length}`]),
    );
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
      await rm(`${directory}/started`, { recursive: true, force: true });
      await mkdir(`${directory}/started`);
      await writeFile(`${directory}/ran.txt`, '');
      const result = spawnSync('npm', ['run', 'check:static'], {
        cwd: directory,
        env: { ...process.env, FAIL_CHECKS: failing.join(','), npm_config_cache: `${directory}/npm-cache` },
        encoding: 'utf8',
        timeout: 60000,
      });
      const ran = (await readFile(`${directory}/ran.txt`, 'utf8')).trim().split('\n').sort();
      return { status: result.status, output: result.stdout + result.stderr, ran };
    };
    const everyCheck = [...staticChecks].sort();
    const failing = [staticChecks[0], staticChecks[staticChecks.length - 1]];

    const failed = await runChecks(failing);
    assert.notEqual(failed.status, 0);
    assert.deepEqual(failed.ran, everyCheck);
    for (const name of failing) assert.match(failed.output, new RegExp(`✖ npm run ${name}\\n[^]*FAILED:${name}`));
    assert.doesNotMatch(failed.output, /RAN ALONE/);

    const passed = await runChecks([]);
    assert.equal(passed.status, 0, passed.output);
    assert.deepEqual(passed.ran, everyCheck);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
