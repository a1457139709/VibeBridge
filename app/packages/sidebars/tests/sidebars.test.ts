import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Database } from '#packages/persistence/index';
import { testDirectory } from '#test-support/directory';
import { Sidebars, sidebarPreferencesFormat } from '../index';
import { Sidebar } from '../domain';

async function openDatabase(context: TestContext) {
  const file = join(await testDirectory(context, 'sidebars'), 'projects.sqlite');
  const database = await Database.open(file, [sidebarPreferencesFormat]);
  context.after(() => database.close());
  return database;
}

test('the forge sidebar starts closed, and its open state and width are restored on reopening', async context => {
  const database = await openDatabase(context);
  const sidebars = await Sidebars.open(database);
  assert.deepEqual(sidebars.currentPreferences.forgeSidebar, { visible: false, width: 380 });
  await sidebars.savePreferences(Sidebar.forgeSidebar, { visible: true, width: 420 });
  const expectedPreferences = {
    navigation: { visible: true, width: 212 },
    forgeSidebar: { visible: true, width: 420 },
  };
  assert.deepEqual(sidebars.currentPreferences, expectedPreferences, 'project navigation keeps its own preferences');
  assert.deepEqual((await Sidebars.open(database)).currentPreferences, expectedPreferences);
});

for (const { sidebar, minWidth, failure } of [
  { sidebar: Sidebar.navigation, minWidth: 168, failure: /navigationInvalid/ },
  { sidebar: Sidebar.forgeSidebar, minWidth: 300, failure: /forgeSidebarInvalid/ },
]) {
  test(`the ${sidebar} width is at least ${minWidth}px with no upper bound, and invalid preferences keep the saved ones`, async context => {
    const sidebars = await Sidebars.open(await openDatabase(context));
    await sidebars.savePreferences(sidebar, { visible: true, width: 10000 });
    assert.deepEqual(sidebars.currentPreferences[sidebar], { visible: true, width: 10000 });
    await sidebars.savePreferences(sidebar, { visible: false, width: 0 });
    assert.deepEqual(sidebars.currentPreferences[sidebar], { visible: false, width: minWidth });
    await assert.rejects(sidebars.savePreferences(sidebar, { visible: true, width: NaN }), failure);
    assert.deepEqual(sidebars.currentPreferences[sidebar], { visible: false, width: minWidth });
  });
}

test('unreadable stored forge sidebar preferences fail opening and stay as stored', async context => {
  const database = await openDatabase(context);
  await (await Sidebars.open(database)).savePreferences(Sidebar.forgeSidebar, { visible: true, width: 400 });
  const unreadablePreferences = '{"visible":"yes","width":400}';
  await database.write([{ sql: 'UPDATE forge_sidebar SET preferences=?', parameters: [unreadablePreferences] }]);
  await assert.rejects(Sidebars.open(database), /forge_sidebar/);
  const [row] = await database.read('SELECT preferences FROM forge_sidebar');
  assert.equal(row.preferences, unreadablePreferences);
});
