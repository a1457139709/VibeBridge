import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createGhRunner, type GhEnvironment } from '../main';
import { createGithubForge } from './memory-gh';

async function testDirectory(context: TestContext, scope: string) {
  await mkdir('work', { recursive: true });
  const directory = await mkdtemp(resolve('work', `${scope}-`));
  context.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

const ghEnvironment: GhEnvironment = {
  GH_HOST: 'ghe.example.com',
  GH_PROMPT_DISABLED: '1',
  GH_NO_UPDATE_NOTIFIER: '1',
};

test('a gh the given PATH does not lead to fails the read as not installed', async context => {
  const empty = await testDirectory(context, 'gh-missing');
  const forge = createGithubForge(createGhRunner({ PATH: empty }));
  assert.deepEqual(await forge.fetchRepositoryChoices('github.com', null), {
    ok: false,
    error: { kind: 'notInstalled' },
  });
});

test('gh runs from the given PATH with the given environment, its host, and its arguments', async context => {
  const bin = join(await testDirectory(context, 'gh-echo'), 'bin');
  await mkdir(bin);
  const program = join(bin, 'gh');
  await writeFile(
    program,
    '#!/bin/sh\nprintf \'%s|%s|%s|%s|%s\' "$MARKER" "$GH_HOST" "$GH_PROMPT_DISABLED" "$GH_NO_UPDATE_NOTIFIER" "$*"\necho refused >&2\nexit 3\n',
  );
  await chmod(program, 0o755);
  const runner = createGhRunner({ PATH: bin, MARKER: 'given' });
  assert.deepEqual(await runner.runGhProcess(['api', 'user'], ghEnvironment), {
    kind: 'exited',
    code: 3,
    stdout: 'given|ghe.example.com|1|1|api user',
    stderr: 'refused\n',
  });
});
