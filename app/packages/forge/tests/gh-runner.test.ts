import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RepositoryReference } from '../../../shared/forge/forge';
import { createForges } from '../index';
import { testDirectory } from '../../../../tests/support/directory';

const enterpriseRepository: RepositoryReference = {
  forgeId: 'github',
  host: 'ghe.example.com',
  id: '7001',
  path: 'octo/tools',
};

async function installGh(context: TestContext, script: string) {
  const bin = join(await testDirectory(context, 'gh-script'), 'bin');
  await mkdir(bin);
  const program = join(bin, 'gh');
  await writeFile(program, `#!/bin/sh\n${script}\n`);
  await chmod(program, 0o755);
  return bin;
}

test('a gh the given PATH does not lead to fails the read as not installed', async context => {
  const empty = await testDirectory(context, 'gh-missing');
  assert.deepEqual(await createForges({ PATH: empty }).github.fetchRepositoryChoices('github.com', null), {
    ok: false,
    error: { kind: 'notInstalled' },
  });
});

test('gh runs from the given PATH with the given environment, its host, and its arguments', async context => {
  const bin = await installGh(
    context,
    `[ "$1" = api ] && echo octo/tools && exit
printf '%s|%s|%s|%s|%s' "$MARKER" "$GH_HOST" "$GH_PROMPT_DISABLED" "$GH_NO_UPDATE_NOTIFIER" "$*"
echo warned >&2`,
  );
  const { github } = createForges({ PATH: bin, MARKER: 'given' });
  assert.deepEqual(await github.performDirectAction(enterpriseRepository, { kind: 'reopenIssue', number: 3 }), {
    ok: true,
    value: 'given|ghe.example.com|1|1|issue reopen 3 --repo octo/tools\nwarned',
  });
});

test('gh exiting with code 4 fails the read as logged out, with its error output as the detail', async context => {
  const bin = await installGh(context, 'echo refused >&2\nexit 4');
  assert.deepEqual(await createForges({ PATH: bin }).github.fetchListedRepository(enterpriseRepository), {
    ok: false,
    error: { kind: 'loggedOut', detail: 'refused' },
  });
});
