import test from 'node:test';
import assert from 'node:assert/strict';
import { DefaultLayout } from '#shared/model';
import { createPanelsFixture } from './support/panels';

const insertPanels = {
  sql: "INSERT INTO panels VALUES ('panel-b', 'project', 'claude', 1), ('panel-a', 'project', 'codex', 0)",
  parameters: [],
};
const layout = { axis: 'row', ratio: 0.5, first: { panel: 'panel-a' }, second: { panel: 'panel-b' } };

test('panels stored without a layout take the current default layout, which is saved only with the next change', async context => {
  const f = await createPanelsFixture(context);
  await f.database.write([insertPanels]);
  const inRow = await f.openPanels();
  assert.deepEqual(inRow.panels.buildPanelsView(f.project.id), {
    residentPanels: [
      { id: 'panel-a', type: 'codex' },
      { id: 'panel-b', type: 'claude' },
    ],
    ephemeralPanels: [],
    layout,
  });
  f.setDefaultLayout(DefaultLayout.column);
  const inColumn = await f.openPanels();
  const columnView = inColumn.panels.buildPanelsView(f.project.id);
  assert.deepEqual(columnView.layout, { ...layout, axis: 'column' });
  await inColumn.panels.saveLayout(f.project.id, columnView.layout);
  f.setDefaultLayout(DefaultLayout.row);
  const reopened = await f.openPanels();
  assert.deepEqual(reopened.panels.buildPanelsView(f.project.id), columnView);
});

for (const [behavior, stored] of [
  ['is not JSON', '{"axis":'],
  ['has an invalid structure', JSON.stringify({ ...layout, ratio: 1 })],
  ['does not place every stored panel', JSON.stringify(layout.first)],
  ['places a panel that is not stored', JSON.stringify({ ...layout, first: { panel: 'panel-gone' } })],
  ['places no panel', 'null'],
  ['has keys outside the layout format', JSON.stringify({ ...layout, weight: 1 })],
])
  test(`a stored layout that ${behavior} is reported with its project and field, and stays as stored`, async context => {
    const f = await createPanelsFixture(context);
    await f.database.write([
      insertPanels,
      { sql: 'INSERT INTO panel_layouts VALUES (?,?)', parameters: [f.project.id, stored] },
    ]);
    await assert.rejects(f.openPanels(), (error: Error) => {
      assert.match(error.message, /projectDataInvalid/);
      for (const detail of [f.database.file, 'panel_layouts.layout', f.project.id, f.project.name])
        assert.ok(error.message.includes(detail), `${detail} in ${error.message}`);
      return true;
    });
    assert.deepEqual(await f.database.read('SELECT layout FROM panel_layouts'), [{ layout: stored }]);
  });
