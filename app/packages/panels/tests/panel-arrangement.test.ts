import test from 'node:test';
import assert from 'node:assert/strict';
import { DefaultLayout, type Layout } from '../layout';
import { panelLimit } from '../domain';
import { createPanelsFixture, openPanelsWithResidents } from './support/panels';

const listIds = (panels: { id: string }[]) => panels.map(panel => panel.id);

test('created panels take the default layout and are saved with it', async context => {
  const f = await createPanelsFixture(context);
  const { panels } = await f.openPanels();
  f.setDefaultLayout(DefaultLayout.column);
  const [first, second] = await f.createResidentPanels(panels, ['codex', 'claude']);
  const layout = { axis: 'column', ratio: 0.5, first: { panel: first.id }, second: { panel: second.id } };
  assert.deepEqual([first.type, second.type], ['codex', 'claude']);
  assert.deepEqual(panels.buildPanelsView(f.project.id).layout, layout);
  f.setDefaultLayout(DefaultLayout.row);
  const reopened = await f.openPanels();
  assert.deepEqual(reopened.panels.buildPanelsView(f.project.id), {
    residentPanels: [first, second],
    ephemeralPanels: [],
    layout,
  });
});

test('added panels join the end of the tray without touching the layout or other runs, and do not return after reopening', async context => {
  const f = await openPanelsWithResidents(context, ['codex', 'claude']);
  const before = f.view();
  const first = await f.panels.addPanel(f.project.id, 'codex', 'initial instruction');
  const second = await f.panels.addPanel(f.project.id, 'terminal');
  const after = f.view();
  assert.deepEqual(after.residentPanels, before.residentPanels);
  assert.deepEqual(after.layout, before.layout);
  assert.deepEqual(
    after.ephemeralPanels.map(panel => [panel.id, panel.type, panel.run?.id]),
    [
      [first.panel.id, 'codex', first.launch.run.id],
      [second.panel.id, 'terminal', second.launch.run.id],
    ],
  );
  assert.equal(f.terminal.directoryOf(first.launch.run.id), f.project.directory);
  assert.ok(f.terminal.commandOf(first.launch.run.id).args.includes('initial instruction'));
  assert.ok(f.countChanges() >= 2);
  assert.equal(f.panels.findPanelView(f.project.id, first.panel.id)?.run?.id, first.launch.run.id);
  assert.equal(f.panels.findPanelView(f.otherProject.id, first.panel.id), undefined);

  const reopened = await f.openPanels();
  const restored = reopened.panels.buildPanelsView(f.project.id);
  assert.deepEqual(listIds(restored.residentPanels), listIds(before.residentPanels));
  assert.deepEqual([restored.layout, restored.ephemeralPanels], [before.layout, []]);
  assert.equal(reopened.panels.isPanelOpen(first.panel.id), false);
});

test('closing a panel stops its run and removes it; the remaining resident panels fill its space', async context => {
  const f = await openPanelsWithResidents(context, ['codex', 'codex']);
  const [left, right] = f.view().residentPanels;
  const added = await f.panels.addPanel(f.project.id, 'codex');
  await f.panels.closePanel(f.project.id, added.panel.id);
  assert.deepEqual(f.view().ephemeralPanels, []);
  assert.deepEqual(f.view().residentPanels, [left, right]);
  await f.panels.closePanel(f.project.id, left.id);
  assert.deepEqual(f.terminal.stops, [added.launch.run.id, left.run?.id]);
  assert.deepEqual([f.view().residentPanels, f.view().layout], [[right], { panel: right.id }]);
  await f.panels.closePanel(f.project.id, right.id);
  await assert.rejects(f.panels.closePanel(f.project.id, right.id), /panelMissing/);
  const { panels } = await f.openPanels();
  assert.deepEqual(panels.buildPanelsView(f.project.id), { residentPanels: [], ephemeralPanels: [], layout: null });
});

test('placing a tray panel into the layout and moving a resident panel to the tray keep their runs', async context => {
  const f = await openPanelsWithResidents(context, ['codex', 'codex']);
  const [left, right] = f.view().residentPanels;
  const { panel, launch } = await f.panels.addPanel(f.project.id, 'codex');
  const placed: Layout = {
    axis: 'row',
    ratio: 0.5,
    first: { panel: left.id },
    second: { axis: 'column', ratio: 0.5, first: { panel: right.id }, second: { panel: panel.id } },
  };
  await f.panels.placePanelInLayout(f.project.id, { panelId: panel.id, layout: placed });
  const placedView = f.view();
  assert.deepEqual([placedView.layout, placedView.ephemeralPanels], [placed, []]);
  assert.deepEqual(
    placedView.residentPanels.map(resident => [resident.id, resident.run?.id]),
    [
      [left.id, left.run?.id],
      [right.id, right.run?.id],
      [panel.id, launch.run.id],
    ],
  );

  await f.panels.movePanelToTray(f.project.id, left.id);
  const movedView = f.view();
  assert.deepEqual(movedView.layout, {
    axis: 'column',
    ratio: 0.5,
    first: { panel: right.id },
    second: { panel: panel.id },
  });
  assert.deepEqual(movedView.ephemeralPanels, [left]);
  assert.deepEqual(f.terminal.stops, []);
  assert.equal(f.terminal.starts.length, 3);

  const { panels } = await f.openPanels();
  const restored = panels.buildPanelsView(f.project.id);
  assert.deepEqual(listIds(restored.residentPanels), [right.id, panel.id]);
  assert.deepEqual([restored.layout, restored.ephemeralPanels], [movedView.layout, []]);
});

test('placing into the layout rejects a wrong target layout without changing anything, and a swap moves the replaced panel to the tray', async context => {
  const f = await openPanelsWithResidents(context, ['codex', 'codex']);
  const [left, right] = f.view().residentPanels;
  const { panel: first } = await f.panels.addPanel(f.project.id, 'codex');
  const { panel: second } = await f.panels.addPanel(f.project.id, 'codex');
  const before = f.view();
  const buildRow = (firstId: string, secondId: string): Layout => ({
    axis: 'row',
    ratio: 0.5,
    first: { panel: firstId },
    second: { panel: secondId },
  });
  for (const layout of [
    buildRow(left.id, right.id),
    buildRow(first.id, second.id),
    { panel: first.id },
    buildRow(first.id, left.id),
  ])
    await assert.rejects(f.panels.placePanelInLayout(f.project.id, { panelId: first.id, layout }), /layoutMismatch/);
  await assert.rejects(
    f.panels.placePanelInLayout(f.project.id, { panelId: left.id, layout: buildRow(left.id, right.id) }),
    /panelMissing/,
  );
  await assert.rejects(f.panels.movePanelToTray(f.project.id, first.id), /panelMissing/);
  assert.deepEqual(f.view(), before);

  const swapped = buildRow(first.id, right.id);
  await f.panels.placePanelInLayout(f.project.id, { panelId: first.id, layout: swapped });
  assert.deepEqual(f.view().layout, swapped);
  assert.deepEqual(listIds(f.view().residentPanels), [right.id, first.id]);
  assert.deepEqual(listIds(f.view().ephemeralPanels), [second.id, left.id]);
  const { panels } = await f.openPanels();
  assert.deepEqual(panels.buildPanelsView(f.project.id).layout, swapped);
});

test('a saved layout returns after reopening, and a layout that does not place exactly the resident panels is refused', async context => {
  const f = await openPanelsWithResidents(context, ['codex', 'claude']);
  const [first, second] = f.view().residentPanels;
  const layout: Layout = { axis: 'column', ratio: 0.7, first: { panel: second.id }, second: { panel: first.id } };
  await f.panels.saveLayout(f.project.id, layout);
  for (const mismatched of [null, { panel: first.id }, { ...layout, first: { panel: first.id } }])
    await assert.rejects(f.panels.saveLayout(f.project.id, mismatched), /layoutMismatch/);
  await assert.rejects(f.panels.saveLayout(f.project.id, { ...layout, ratio: 1 }), /layoutInvalid/);
  assert.deepEqual(f.view().layout, layout);
  const { panels } = await f.openPanels();
  assert.deepEqual(panels.buildPanelsView(f.project.id).layout, layout);
});

test('the panel limit counts resident and tray panels of one project together', async context => {
  const f = await openPanelsWithResidents(context, ['pi', 'pi']);
  for (let count = 2; count < panelLimit; count++) await f.panels.addPanel(f.project.id, 'pi');
  await assert.rejects(f.panels.addPanel(f.project.id, 'codex'), /panelLimit/);
  await f.panels.addPanel(f.otherProject.id, 'codex');
  await f.panels.closePanel(f.project.id, f.view().residentPanels[0].id);
  const additions = await Promise.allSettled([
    f.panels.addPanel(f.project.id, 'pi'),
    f.panels.addPanel(f.project.id, 'pi'),
  ]);
  assert.deepEqual(
    additions.map(addition => addition.status),
    ['fulfilled', 'rejected'],
  );
  assert.deepEqual([f.view().residentPanels.length, f.view().ephemeralPanels.length], [1, panelLimit - 1]);
});

type OpenedPanels = Awaited<ReturnType<typeof openPanelsWithResidents>>;
const buildReversedLayout = ({ view }: OpenedPanels): Layout => {
  const [first, second] = view().residentPanels;
  return { axis: 'column', ratio: 0.3, first: { panel: second.id }, second: { panel: first.id } };
};
for (const [change, attemptChange] of [
  ['closing a resident panel', f => f.panels.closePanel(f.project.id, f.view().residentPanels[0].id)],
  ['moving a resident panel to the tray', f => f.panels.movePanelToTray(f.project.id, f.view().residentPanels[0].id)],
  ['saving a layout', f => f.panels.saveLayout(f.project.id, buildReversedLayout(f))],
  [
    'placing a tray panel into the layout',
    f => {
      const [resident] = f.view().residentPanels;
      const [{ id: panelId }] = f.view().ephemeralPanels;
      const first = { panel: resident.id };
      const second = {
        axis: 'row',
        ratio: 0.5,
        first: { panel: panelId },
        second: { panel: f.view().residentPanels[1].id },
      } as const;
      return f.panels.placePanelInLayout(f.project.id, { panelId, layout: { axis: 'row', ratio: 0.5, first, second } });
    },
  ],
] satisfies [string, (f: OpenedPanels) => Promise<void>][])
  test(`${change} changes no panel and no layout when it cannot be written`, async context => {
    const f = await openPanelsWithResidents(context, ['codex', 'claude']);
    await f.panels.addPanel(f.project.id, 'pi');
    const listPanels = (panels = f.panels) => {
      const { residentPanels, ephemeralPanels, layout } = panels.buildPanelsView(f.project.id);
      return { residentPanelIds: listIds(residentPanels), ephemeralPanelIds: listIds(ephemeralPanels), layout };
    };
    const before = listPanels();
    await f.refuseSaves();
    await assert.rejects(attemptChange(f), /projectStorageFailed.*save refused/);
    assert.deepEqual(listPanels(), before);
    const reopened = await f.openPanels();
    assert.deepEqual(listPanels(reopened.panels), { ...before, ephemeralPanelIds: [] });
  });

test("deleting a project's panels takes effect only once applied, and leaves other projects' panels", async context => {
  const f = await openPanelsWithResidents(context, ['codex']);
  const { panel } = await f.panels.addPanel(f.project.id, 'pi');
  const otherResidents = await f.createResidentPanels(f.panels, ['claude'], f.otherProject.id);
  const before = f.view();
  assert.deepEqual(await f.panels.stopProjectPanels(f.project.id), []);
  assert.equal(f.terminal.stops.length, 2);
  const deletion = f.panels.prepareDeletion(f.project.id);
  assert.deepEqual(listIds(f.view().residentPanels), listIds(before.residentPanels));
  assert.equal(f.panels.isPanelOpen(panel.id), true);
  await f.database.write(deletion.statements);
  deletion.applyToMemory();
  assert.equal(f.panels.isPanelOpen(panel.id), false);
  assert.throws(() => f.view(), /projectMissing/);
  const reopened = await f.openPanels();
  assert.deepEqual(reopened.panels.buildPanelsView(f.project.id).residentPanels, []);
  assert.deepEqual(reopened.panels.buildPanelsView(f.otherProject.id).residentPanels, otherResidents);
});
