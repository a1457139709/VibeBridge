import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { runsOf } from './support/panel-views';
import { alive, interactiveWorkbench, until } from './support/interactive-workbench';
import { firstCapture, pidOf } from './support/expected';

const fixture = () => interactiveWorkbench('tray-panels');

test('directory restart restarts resident panels while tray panels keep their run in the original directory', async () => {
  const f = await fixture();
  try {
    const target = join(f.directory, 'target');
    await mkdir(target);
    const { project } = await f.create('Mixed', f.directory, 1);
    const resident = runsOf(f.workbench.buildSnapshot())[0];
    const added = await f.workbench.addPanel(project.id, 'codex');
    const tray = added.launch.run;
    await until(() => f.output(tray.id).includes('READY:'));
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
    assert.equal(alive(pidOf(resident)), false);
    const view = f.workbench.buildSnapshot().projects[0];
    assert.deepEqual(
      view.ephemeralPanels.map(panel => [panel.id, panel.run?.id, panel.run?.state]),
      [[added.panel.id, tray.id, 'running']],
    );
    await f.workbench.runs.sendInput(tray.id, 'cwd-report');
    await until(() => f.output(tray.id).includes(`CWD:${f.directory}`));
  } finally {
    await f.close();
  }
});

test('deleting a project and quitting the Workbench both end tray panel runs', async () => {
  const f = await fixture();
  try {
    const second = join(f.directory, 'second');
    await mkdir(second);
    const { project } = await f.create('Deleted');
    const deleted = (await f.workbench.addPanel(project.id, 'codex')).launch.run;
    const { project: kept } = await f.create('Kept', second);
    const quitting = (await f.workbench.addPanel(kept.id, 'codex')).launch.run;
    await until(() => [deleted, quitting].every(run => f.output(run.id).includes('READY:')));
    await f.workbench.runs.sendInput(deleted.id, 'orphan');
    await until(() => /ORPHAN:(\d+)/.test(f.output(deleted.id)));
    const orphan = Number(firstCapture(f.output(deleted.id), /ORPHAN:(\d+)/));
    await f.workbench.deleteProject(project.id);
    assert.equal(alive(pidOf(deleted)), false);
    assert.equal(alive(orphan), false);
    await assert.rejects(f.workbench.runs.sendInput(deleted.id, 'stale'), /runInvalid/);
    assert.deepEqual(
      f.workbench.buildSnapshot().projects.map(item => item.id),
      [kept.id],
    );
    await f.workbench.quit();
    assert.equal(alive(pidOf(quitting)), false);
  } finally {
    await f.close();
  }
});
