import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { runsOf } from './support/panel-views';
import { alive, interactiveWorkbench, until } from './support/interactive-workbench';
import { firstCapture, pidOf } from './support/expected';
import { createFakeTerminals } from './support/fake-terminal';

async function fakeFixture() {
  const terminals = createFakeTerminals();
  const f = await interactiveWorkbench('tray-panels', { createTerminal: terminals.createTerminal });
  return { ...f, terminal: terminals.latest() };
}

test('directory restart restarts resident panels while tray panels keep their run in the original directory', async () => {
  const f = await fakeFixture();
  try {
    const target = join(f.directory, 'target');
    await mkdir(target);
    const { project } = await f.create('Mixed', f.directory, 1);
    const resident = runsOf(f.workbench.buildSnapshot())[0];
    const added = await f.workbench.addPanel(project.id, 'codex');
    const tray = added.launch.run;
    const result = await f.workbench.editProject(project.id, {
      edit: { name: 'Mixed moved', directory: target },
      restart: true,
    });
    assert.equal(result.error, undefined);
    assert.deepEqual(
      result.launches.map(launch => launch.run.panelId),
      [project.residentPanels[0].id],
    );
    assert.notEqual(result.launches[0].run.id, resident.id);
    assert.equal(f.terminal.directoryOf(result.launches[0].run.id), target);
    assert.deepEqual(f.terminal.stops, [resident.id]);
    const view = f.workbench.buildSnapshot().projects[0];
    assert.deepEqual(
      view.ephemeralPanels.map(panel => [panel.id, panel.run?.id, panel.run?.state]),
      [[added.panel.id, tray.id, 'running']],
    );
    assert.equal(f.terminal.directoryOf(tray.id), f.directory);
  } finally {
    await f.close();
  }
});

test('deleting a project stops its tray panel runs and keeps the other projects', async () => {
  const f = await fakeFixture();
  try {
    const second = join(f.directory, 'second');
    await mkdir(second);
    const { project } = await f.create('Deleted');
    const deletedResident = runsOf(f.workbench.buildSnapshot())[0];
    const deleted = (await f.workbench.addPanel(project.id, 'codex')).launch.run;
    const { project: kept } = await f.create('Kept', second);
    await f.workbench.addPanel(kept.id, 'codex');
    await f.workbench.deleteProject(project.id);
    assert.deepEqual([...f.terminal.stops].sort(), [deletedResident.id, deleted.id].sort());
    assert.deepEqual(
      f.workbench.buildSnapshot().projects.map(item => item.id),
      [kept.id],
    );
  } finally {
    await f.close();
  }
});

test('deleting a project and quitting the Workbench both end tray panel processes and the processes they started', async () => {
  const f = await interactiveWorkbench('tray-panels');
  try {
    const second = join(f.directory, 'second');
    await mkdir(second);
    const { project } = await f.create('Deleted');
    const deleted = (await f.workbench.addPanel(project.id, 'codex')).launch.run;
    const { project: kept } = await f.create('Kept', second);
    const quitting = (await f.workbench.addPanel(kept.id, 'codex')).launch.run;
    await until(() => [deleted, quitting].every(run => f.output(run.id).includes('READY:')));
    await f.workbench.supervision.sendInput(deleted.id, 'orphan');
    await until(() => /ORPHAN:(\d+)/.test(f.output(deleted.id)));
    const orphan = Number(firstCapture(f.output(deleted.id), /ORPHAN:(\d+)/));
    await f.workbench.deleteProject(project.id);
    assert.equal(alive(pidOf(deleted)), false);
    assert.equal(alive(orphan), false);
    await assert.rejects(f.workbench.supervision.sendInput(deleted.id, 'stale'), /runInvalid/);
    await f.workbench.quit();
    assert.equal(alive(pidOf(quitting)), false);
  } finally {
    await f.close();
  }
});
