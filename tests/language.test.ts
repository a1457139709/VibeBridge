import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { Workbench } from '../app/main/workbench';
import { testDirectory } from './support/directory';

test('project storage startup failures retain the saved language for native error presentation', async context => {
  const directory = await testDirectory(context, 'language-startup-failure');
  await writeFile(`${directory}/settings.json`, JSON.stringify({ language: 'zh-CN', theme: 'dark' }));
  await writeFile(`${directory}/projects.sqlite`, 'not a SQLite database');
  await assert.rejects(Workbench.open(directory), error => {
    assert.ok(error instanceof Error);
    assert.equal(Reflect.get(error, 'language'), 'zh-CN');
    return true;
  });
});
