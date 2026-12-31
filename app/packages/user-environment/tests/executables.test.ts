import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { testDirectory } from '#test-support/directory';
import { findExecutable } from '../index';

test('an executable is the first runnable file of that name on the path', async context => {
  const directory = await testDirectory(context, 'executables');
  const folders = ['missing', 'folder', 'unrunnable', 'runnable'].map(name => join(directory, name));
  const [, folder, unrunnable, runnable] = folders;
  await mkdir(join(folder, 'agent'), { recursive: true });
  await mkdir(unrunnable);
  await writeFile(join(unrunnable, 'agent'), '', { mode: 0o644 });
  await mkdir(runnable);
  await writeFile(join(runnable, 'agent'), '', { mode: 0o755 });

  const environment = { PATH: folders.join(':') };

  assert.equal(await findExecutable('agent', environment), join(runnable, 'agent'));
  assert.equal(await findExecutable(join(runnable, 'agent'), {}), join(runnable, 'agent'));
  assert.equal(await findExecutable('other', environment), undefined);
  assert.equal(await findExecutable('./agent', environment), undefined);
});
