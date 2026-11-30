import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

test('installed pre-commit blocks oversized staged files before working-tree checks, runs every other check on the working tree, and leaves the index untouched', async () => {
  await mkdir('work/commit-gate', { recursive: true });
  const directory = await mkdtemp(resolve('work/commit-gate/repo-'));
  const env = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    HUSKY: '1',
    npm_config_cache: `${directory}/npm-cache`,
  };
  const run = (command: string, args: string[], extra = {}) =>
    spawnSync(command, args, { cwd: directory, env: { ...env, ...extra }, encoding: 'utf8', timeout: 30000 });
  const git = (...args: string[]) => {
    const result = run('git', args);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  try {
    git('init', '-q');
    git('config', 'user.name', 'Gate test');
    git('config', 'user.email', 'gate@example.invalid');
    await writeFile(`${directory}/sample.txt`, 'initial');
    git('add', 'sample.txt');
    git('commit', '-qm', 'Initial');
    const originalHead = git('rev-parse', 'HEAD');
    const { scripts } = JSON.parse(await readFile('package.json', 'utf8'));
    await writeFile(`${directory}/package.json`, JSON.stringify({ private: true, type: 'module', scripts }));
    await mkdir(`${directory}/.husky`);
    await copyFile('.husky/pre-commit', `${directory}/.husky/pre-commit`);
    await mkdir(`${directory}/scripts`);
    await mkdir(`${directory}/node_modules/.bin`, { recursive: true });
    await copyFile('scripts/check-staged-file-size.mjs', `${directory}/scripts/check-staged-file-size.mjs`);
    await copyFile('scripts/pre-commit.mjs', `${directory}/scripts/pre-commit.mjs`);
    await copyFile('scripts/use-main-checkout-hooks.mjs', `${directory}/scripts/use-main-checkout-hooks.mjs`);
    await symlink(resolve('node_modules/husky/bin.mjs'), `${directory}/node_modules/.bin/husky`);
    const check = (stage: string) => `import { appendFileSync, readFileSync } from 'node:fs';
appendFileSync('checks.jsonl', JSON.stringify({ stage: '${stage}', input: readFileSync('sample.txt', 'utf8') }) + '\\n');
if (process.env.FAIL_CHECK === '${stage}') { console.error('FAILED:${stage}'); process.exit(1); }`;
    const stages = [
      'format',
      'source-paths',
      'source-shape',
      'test-waits',
      'test-wording',
      'forge-neutral-components',
      'empty-catch-callbacks',
      'empty-object-literals',
      'conditional-spreads',
      'comments',
      'lint',
      'typecheck',
    ];
    for (const stage of stages) await writeFile(`${directory}/scripts/check-${stage}.mjs`, check(stage));
    for (const [tool, stage] of [
      ['oxfmt', 'format'],
      ['oxlint', 'lint'],
    ]) {
      await writeFile(`${directory}/node_modules/.bin/${tool}`, `#!/bin/sh\nexec node scripts/check-${stage}.mjs\n`);
      await chmod(`${directory}/node_modules/.bin/${tool}`, 0o755);
    }
    await mkdir(`${directory}/node_modules/typescript/bin`, { recursive: true });
    await writeFile(
      `${directory}/node_modules/typescript/bin/tsc`,
      "import('../../../scripts/check-typecheck.mjs');\n",
    );
    const installed = run('npm', ['run', 'prepare']);
    assert.equal(installed.status, 0, installed.stderr);
    assert.equal(git('config', '--get', 'core.hooksPath'), join(await realpath(directory), '.husky', '_'));
    await writeFile(`${directory}/sample.txt`, 'x'.repeat(20001));
    git('add', 'sample.txt');
    await writeFile(`${directory}/sample.txt`, 'small unstaged replacement');
    const oversizedIndex = git('diff', '--cached'),
      oversizedWorktree = git('diff');
    await writeFile(`${directory}/checks.jsonl`, '');
    const oversized = run('git', ['commit', '-m', 'Oversized staged file']);
    assert.notEqual(oversized.status, 0);
    assert.match(oversized.stdout + oversized.stderr, /5000\.25 tokens \(20001 bytes\)/);
    assert.equal(
      await readFile(`${directory}/checks.jsonl`, 'utf8'),
      '',
      'Size failures stop before any working-tree checks',
    );
    assert.equal(git('rev-parse', 'HEAD'), originalHead);
    assert.equal(git('diff', '--cached'), oversizedIndex);
    assert.equal(git('diff'), oversizedWorktree);
    await writeFile(`${directory}/sample.txt`, 'staged');
    git('add', 'sample.txt');
    await writeFile(`${directory}/sample.txt`, 'working tree');
    const staged = git('diff', '--cached'),
      unstaged = git('diff');
    const ranStages = async () =>
      (await readFile(`${directory}/checks.jsonl`, 'utf8'))
        .trim()
        .split('\n')
        .map(line => JSON.parse(line))
        .sort((a, b) => a.stage.localeCompare(b.stage));
    const everyStage = stages
      .map(stage => ({ stage, input: 'working tree' }))
      .sort((a, b) => a.stage.localeCompare(b.stage));
    for (const stage of stages) {
      await writeFile(`${directory}/checks.jsonl`, '');
      const result = run('git', ['commit', '-m', `Fails ${stage}`], { FAIL_CHECK: stage });
      assert.notEqual(result.status, 0);
      assert.match(result.stdout + result.stderr, new RegExp(`FAILED:${stage}`));
      assert.equal(git('rev-parse', 'HEAD'), originalHead);
      assert.equal(git('diff', '--cached'), staged);
      assert.equal(git('diff'), unstaged);
      assert.deepEqual(await ranStages(), everyStage);
    }
    await writeFile(`${directory}/checks.jsonl`, '');
    const committed = run('git', ['commit', '-m', 'All checks pass']);
    assert.equal(committed.status, 0, committed.stdout + committed.stderr);
    assert.deepEqual(await ranStages(), everyStage);
    assert.equal(git('show', 'HEAD:sample.txt'), 'staged');
    assert.equal(await readFile(`${directory}/sample.txt`, 'utf8'), 'working tree');
    assert.equal(git('diff'), unstaged);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
