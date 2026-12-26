import test from 'node:test';
import assert from 'node:assert/strict';
import type { Layout } from '../app/shared/model';
import { storedProjects } from './support/panel-views';
import { interactiveWorkbench } from './support/interactive-workbench';
import { createFakeTerminals, openFakeTerminalWorkbenchAt } from './support/fake-terminal';

async function fixture() {
  const terminals = createFakeTerminals();
  const f = await interactiveWorkbench('panel-conversion', { createTerminal: terminals.createTerminal });
  return { ...f, terminal: terminals.latest() };
}

test('placing a tray panel into the layout and moving a resident panel to the tray keep their runs', async () => {
  const f = await fixture();
  try {
    const { project } = await f.create('Conversion', f.directory, 2);
    const [left, right] = project.residentPanels;
    const added = await f.workbench.addPanel(project.id, 'codex');
    const run = added.launch.run;
    const layout: Layout = {
      axis: 'row',
      ratio: 0.5,
      first: { panel: left.id },
      second: { axis: 'column', ratio: 0.5, first: { panel: right.id }, second: { panel: added.panel.id } },
    };
    await f.workbench.placePanelInLayout(project.id, { panelId: added.panel.id, layout });
    let view = f.workbench.buildSnapshot().projects[0];
    assert.deepEqual(view.layout, layout);
    assert.deepEqual(view.ephemeralPanels, []);
    assert.equal(view.residentPanels.find(panel => panel.id === added.panel.id)?.run?.id, run.id);
    await f.workbench.supervision.sendInput(run.id, 'placed');
    assert.deepEqual(f.terminal.inputsOf(run.id), ['placed']);

    const resident = view.residentPanels.find(panel => panel.id === left.id);
    assert.ok(resident?.run);
    const residentRun = resident.run;
    await f.workbench.movePanelToTray(project.id, left.id);
    view = f.workbench.buildSnapshot().projects[0];
    assert.deepEqual(
      view.layout,
      { axis: 'column', ratio: 0.5, first: { panel: right.id }, second: { panel: added.panel.id } },
      'the remaining resident panels fill the space as when a panel closes',
    );
    assert.deepEqual(
      view.ephemeralPanels.map(panel => [panel.id, panel.run?.id]),
      [[left.id, residentRun.id]],
    );
    await f.workbench.supervision.sendInput(residentRun.id, 'moved');
    assert.deepEqual(f.terminal.inputsOf(residentRun.id), ['moved']);
    assert.deepEqual(f.terminal.stops, []);
  } finally {
    await f.close();
  }
});

test('placing into the layout rejects a wrong target layout without changing anything, and a swap moves the replaced panel to the tray', async () => {
  const f = await fixture();
  try {
    const { project } = await f.create('Swap', f.directory, 2);
    const [left, right] = project.residentPanels;
    const first = await f.workbench.addPanel(project.id, 'codex');
    const second = await f.workbench.addPanel(project.id, 'codex');
    const before = f.workbench.buildSnapshot();
    const wrong: Layout[] = [
      { axis: 'row', ratio: 0.5, first: { panel: left.id }, second: { panel: right.id } },
      { axis: 'row', ratio: 0.5, first: { panel: first.panel.id }, second: { panel: second.panel.id } },
      { panel: first.panel.id },
      { axis: 'row', ratio: 0.5, first: { panel: first.panel.id }, second: { panel: left.id } },
    ];
    for (const layout of wrong)
      await assert.rejects(
        f.workbench.placePanelInLayout(project.id, { panelId: first.panel.id, layout }),
        /layoutMismatch/,
      );
    await assert.rejects(
      f.workbench.placePanelInLayout(project.id, {
        panelId: left.id,
        layout: { axis: 'row', ratio: 0.5, first: { panel: left.id }, second: { panel: right.id } },
      }),
      /panelMissing/,
    );
    assert.deepEqual(f.workbench.buildSnapshot(), before);

    const swapped: Layout = { axis: 'row', ratio: 0.5, first: { panel: first.panel.id }, second: { panel: right.id } };
    await f.workbench.placePanelInLayout(project.id, { panelId: first.panel.id, layout: swapped });
    const view = f.workbench.buildSnapshot().projects[0];
    assert.deepEqual(view.layout, swapped);
    assert.deepEqual(view.residentPanels.map(panel => panel.id).sort(), [first.panel.id, right.id].sort());
    assert.deepEqual(
      view.ephemeralPanels.map(panel => panel.id),
      [second.panel.id, left.id],
      'the replaced panel joins the end of the tray',
    );
    await f.workbench.quit();
    const reopened = await openFakeTerminalWorkbenchAt(f.directory);
    try {
      assert.deepEqual(storedProjects(reopened.buildSnapshot())[0].layout, swapped);
    } finally {
      await reopened.quit();
    }
  } finally {
    await f.close();
  }
});

test('a resident panel moved to the tray does not return when the application reopens', async () => {
  const f = await fixture();
  try {
    const { project } = await f.create('Reopen', f.directory, 2);
    const [left, right] = project.residentPanels;
    await f.workbench.movePanelToTray(project.id, left.id);
    await f.workbench.quit();
    const reopened = await openFakeTerminalWorkbenchAt(f.directory);
    try {
      const restored = reopened.buildSnapshot().projects[0];
      assert.deepEqual(
        restored.residentPanels.map(panel => panel.id),
        [right.id],
      );
      assert.deepEqual(restored.layout, { panel: right.id });
      assert.deepEqual(restored.ephemeralPanels, []);
    } finally {
      await reopened.quit();
    }
  } finally {
    await f.close();
  }
});
