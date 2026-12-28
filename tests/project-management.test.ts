import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Workbench } from '../app/main/workbench';
import type { Project } from '../app/shared/model';
import { runsOf, storedProjects } from './support/panel-views';
import { alive, interactiveWorkbench, until } from './support/interactive-workbench';
import { firstCapture, pidOf } from './support/expected';
import { panelCounts } from './support/panel-counts';
import {
  createFakeTerminals,
  drainQueueBySavingNavigation,
  openFakeTerminalWorkbenchAt,
} from './support/fake-terminal';
import { encodeMessage, encodeReference } from '../app/shared/messages';

const fixture = () => interactiveWorkbench('project-management');
async function fakeTerminalFixture() {
  const terminals = createFakeTerminals();
  const f = await interactiveWorkbench('project-management', { createTerminal: terminals.createTerminal });
  return { ...f, terminal: terminals.latest() };
}

test('editing a name or the same real directory preserves panels, layout and the live run', async () => {
  const f = await fakeTerminalFixture();
  try {
    const { project } = await f.create('Original');
    const before = f.workbench.buildSnapshot();
    const link = join(f.directory, 'alias');
    await symlink(f.directory, link);
    const edited = await f.workbench.editProject(project.id, {
      edit: { name: ' Renamed ', directory: link },
      restart: true,
    });
    assert.deepEqual(edited.project, { ...project, name: 'Renamed' });
    assert.deepEqual(edited.launches, []);
    assert.deepEqual(runsOf(f.workbench.buildSnapshot()), runsOf(before));
    await f.workbench.supervision.sendInput(runsOf(before)[0].id, 'rename-survives');
    assert.deepEqual(f.terminal.inputsOf(runsOf(before)[0].id), ['rename-survives']);
    await f.workbench.editProject(project.id, { edit: { name: 'Renamed', directory: link }, restart: false });
    assert.deepEqual(runsOf(f.workbench.buildSnapshot()), runsOf(before));
    for (const name of ['', '  ', 'line\nbreak', 'bad\u001bname']) {
      await assert.rejects(
        f.workbench.editProject(project.id, { edit: { name, directory: f.directory }, restart: false }),
        /nameRequired|nameControls/,
      );
    }
    const file = join(f.directory, 'file');
    await writeFile(file, 'keep');
    for (const directory of ['', file, join(f.directory, 'missing')]) {
      await assert.rejects(
        f.workbench.editProject(project.id, { edit: { name: 'Invalid', directory }, restart: false }),
        {
          message: encodeReference({ id: 'directoryInvalid' }),
        },
      );
    }
    const elsewhere = join(f.directory, 'elsewhere');
    await mkdir(elsewhere);
    await f.create('Other', elsewhere);
    await assert.rejects(
      f.workbench.editProject(project.id, { edit: { name: 'Invalid', directory: elsewhere }, restart: false }),
      {
        message: encodeReference({ id: 'duplicateEdit', values: { name: 'Other' } }),
      },
    );
    assert.equal(f.workbench.buildSnapshot().projects[0].name, 'Renamed');
  } finally {
    await f.close();
  }
});

test('directory restart saves first, restarts in the new directory and preserves project layout while isolating another project', async () => {
  const f = await fakeTerminalFixture();
  try {
    const target = join(f.directory, 'target'),
      other = join(f.directory, 'other');
    await mkdir(target);
    await mkdir(other);
    const { project } = await f.create('Original', f.directory, 2);
    const { project: second } = await f.create('Other', other);
    const layout = {
      axis: 'row' as const,
      ratio: 0.31,
      first: { panel: project.residentPanels[1].id },
      second: { panel: project.residentPanels[0].id },
    };
    await f.workbench.saveLayout(project.id, layout);
    const before = runsOf(f.workbench.buildSnapshot()),
      oldRuns = before.filter(run => run.projectId === project.id);
    const result = await f.workbench.editProject(project.id, {
      edit: { name: 'New directory', directory: target },
      restart: true,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.launches.length, 2);
    assert.ok(result.launches.every(launch => launch.outcome === 'started'));
    assert.deepEqual(result.project, { ...project, name: 'New directory', directory: target, layout });
    assert.deepEqual(
      f.terminal.stops,
      oldRuns.map(run => run.id),
    );
    assert.deepEqual(
      runsOf(f.workbench.buildSnapshot()).filter(run => run.projectId === second.id),
      before.filter(run => run.projectId === second.id),
    );
    const restarted = result.launches.map(launch => launch.run);
    assert.ok(restarted.every(run => !oldRuns.some(old => old.id === run.id)));
    assert.deepEqual(
      restarted.map(run => f.terminal.directoryOf(run.id)),
      [target, target],
    );
    assert.deepEqual(storedProjects(f.workbench.buildSnapshot()).find(item => item.id === project.id)?.layout, layout);
    f.terminal.emitEvent({ kind: 'exit', runId: restarted[0].id });
    await drainQueueBySavingNavigation(f.workbench);
    assert.equal(f.workbench.buildSnapshot().projects.find(item => item.id === project.id)?.residentPanels.length, 1);
  } finally {
    await f.close();
  }
});

test('directory restart ends the old runs and their descendants', async () => {
  const f = await fixture();
  try {
    const target = join(f.directory, 'target');
    await mkdir(target);
    const { project } = await f.create('Original', f.directory, 2);
    const oldRuns = runsOf(f.workbench.buildSnapshot());
    await until(() => oldRuns.every(run => f.output(run.id).includes('READY:')));
    await f.workbench.supervision.sendInput(oldRuns[0].id, 'child');
    await until(() => /CHILD:(\d+)/.test(f.output(oldRuns[0].id)));
    const child = Number(firstCapture(f.output(oldRuns[0].id), /CHILD:(\d+)/));
    await f.workbench.editProject(project.id, {
      edit: { name: 'New directory', directory: target },
      restart: true,
    });
    assert.ok([...oldRuns.map(pidOf), child].every(pid => !alive(pid)));
  } finally {
    await f.close();
  }
});

test('changing directory without restart keeps the original run and uses the saved directory for later panels and visits', async () => {
  const f = await fakeTerminalFixture();
  try {
    const target = join(f.directory, 'target'),
      other = join(f.directory, 'other');
    await mkdir(target);
    await mkdir(other);
    const { project } = await f.create('Original');
    const old = runsOf(f.workbench.buildSnapshot())[0];
    const { project: second } = await f.create('Other', other);
    await assert.rejects(
      f.workbench.editProject(project.id, { edit: { name: 'Duplicate', directory: other }, restart: false }),
      /Other/,
    );
    const result = await f.workbench.editProject(project.id, {
      edit: { name: 'Moved', directory: target },
      restart: false,
    });
    assert.deepEqual(result.launches, []);
    await f.workbench.activateProject(project.id);
    await f.workbench.activateProject(second.id);
    await f.workbench.activateProject(project.id);
    assert.deepEqual(
      runsOf(f.workbench.buildSnapshot()).find(run => run.id === old.id),
      old,
    );
    assert.equal(f.terminal.directoryOf(old.id), f.directory);
    assert.deepEqual(f.terminal.stops, []);
    const added = await f.workbench.addPanel(project.id, 'codex');
    assert.equal(f.terminal.directoryOf(added.launch.run.id), target);
    assert.deepEqual(
      f.workbench
        .buildSnapshot()
        .projects.find(item => item.id === project.id)
        ?.ephemeralPanels.map(panel => panel.id),
      [added.panel.id],
    );
    await f.workbench.quit();
    const terminals = createFakeTerminals();
    const reopened = await Workbench.open(f.directory, { createTerminal: terminals.createTerminal });
    try {
      const before = reopened.buildSnapshot().projects.find(item => item.id === project.id);
      assert.ok(before);
      const saved = await reopened.editProject(project.id, {
        edit: { name: 'Unvisited', directory: f.directory },
        restart: true,
      });
      assert.deepEqual(saved.launches, []);
      assert.deepEqual(runsOf(reopened.buildSnapshot()), []);
      assert.deepEqual(saved.project.residentPanels, before.residentPanels);
      await reopened.activateProject(project.id);
      const runs = runsOf(reopened.buildSnapshot());
      assert.equal(runs.length, 1, 'only the resident panel returns after reopening');
      assert.equal(terminals.latest().directoryOf(runs[0].id), f.directory);
    } finally {
      await reopened.quit();
    }
  } finally {
    await f.close();
  }
});

test('deletion stops only the target project, preserves files, persists removal and chooses its next then previous neighbour', async () => {
  const f = await fakeTerminalFixture();
  try {
    const paths = ['first', 'middle', 'last'].map(name => join(f.directory, name));
    await Promise.all(paths.map(path => mkdir(path)));
    await writeFile(join(paths[1], 'cli-history'), 'retained history');
    const projects: Project[] = [];
    for (let i = 0; i < paths.length; i++)
      projects.push((await f.create(['First', 'Middle', 'Last'][i], paths[i])).project);
    await f.workbench.activateProject(projects[1].id);
    const before = runsOf(f.workbench.buildSnapshot());
    const target = before.find(run => run.projectId === projects[1].id);
    assert.ok(target);
    await f.workbench.deleteProject(projects[1].id);
    assert.deepEqual(f.terminal.stops, [target.id]);
    assert.equal(f.workbench.buildSnapshot().activeProjectId, projects[2].id);
    assert.deepEqual(storedProjects(f.workbench.buildSnapshot()), [projects[0], projects[2]]);
    assert.deepEqual(
      runsOf(f.workbench.buildSnapshot()),
      before.filter(run => run.projectId !== projects[1].id),
    );
    assert.equal(await readFile(join(paths[1], 'cli-history'), 'utf8'), 'retained history');
    await f.workbench.deleteProject(projects[2].id);
    assert.equal(f.workbench.buildSnapshot().activeProjectId, projects[0].id);
    await f.workbench.deleteProject(projects[0].id);
    assert.equal(f.workbench.buildSnapshot().activeProjectId, null);
    await f.workbench.quit();
    const reopened = await openFakeTerminalWorkbenchAt(f.directory);
    try {
      assert.deepEqual(storedProjects(reopened.buildSnapshot()), []);
      const fresh = await reopened.createProject({
        name: 'Fresh',
        directory: paths[1],
        panelCount: 2,
        panelCountsByType: panelCounts({ codex: 2 }),
      });
      assert.notEqual(fresh.project.id, projects[1].id);
      assert.equal(fresh.project.residentPanels.length, 2);
    } finally {
      await reopened.quit();
    }
  } finally {
    await f.close();
  }
});

test("deletion ends the target project's run and the processes it orphaned", async () => {
  const f = await fixture();
  try {
    const { project } = await f.create('Doomed');
    const [target] = runsOf(f.workbench.buildSnapshot());
    await until(() => f.output(target.id).includes('READY:'));
    await f.workbench.supervision.sendInput(target.id, 'orphan');
    await until(() => /ORPHAN:(\d+)/.test(f.output(target.id)));
    const orphan = Number(firstCapture(f.output(target.id), /ORPHAN:(\d+)/));
    await f.workbench.deleteProject(project.id);
    assert.equal(alive(pidOf(target)), false);
    assert.equal(alive(orphan), false);
  } finally {
    await f.close();
  }
});

test('restart reports each failed launch without falling back and a zero-panel project stays empty', async () => {
  const f = await fakeTerminalFixture();
  try {
    const target = join(f.directory, 'target');
    await mkdir(target);
    const settings = f.workbench.buildSnapshot().settings;
    const { project } = await f.workbench.createProject({
      name: 'Mixed',
      directory: f.directory,
      panelCount: 2,
      panelCountsByType: panelCounts({ codex: 1, claude: 1 }),
    });
    settings.launchCommands.codex.command = '/vibebridge-test/missing-agent';
    f.terminal.missingCommands.add(settings.launchCommands.codex.command);
    await f.workbench.settings.save(settings);
    const result = await f.workbench.editProject(project.id, {
      edit: { name: 'Mixed moved', directory: target },
      restart: true,
    });
    assert.deepEqual(
      result.launches.map(launch => launch.outcome),
      ['started', 'failed'],
    );
    assert.deepEqual(
      result.launches.map(launch => launch.run.panelId),
      project.residentPanels.map(panel => panel.id),
    );
    assert.equal(f.workbench.buildSnapshot().projects[0].directory, target);
    assert.equal(f.terminal.directoryOf(result.launches[0].run.id), target);
    for (const panel of project.residentPanels) await f.workbench.closePanel(project.id, panel.id);
    const empty = await f.workbench.editProject(project.id, {
      edit: { name: 'Empty', directory: f.directory },
      restart: true,
    });
    assert.deepEqual(empty.project.residentPanels, []);
    assert.equal(empty.project.layout, null);
    assert.deepEqual(empty.launches, []);
  } finally {
    await f.close();
  }
});

test('failed saves do not mutate names or stop runs and failed deletion keeps all workbench records', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const f = await fakeTerminalFixture();
  let database: InstanceType<typeof DatabaseSync> | undefined;
  try {
    const target = join(f.directory, 'target');
    await mkdir(target);
    const { project } = await f.create('Keep');
    const run = runsOf(f.workbench.buildSnapshot())[0];
    database = new DatabaseSync(join(f.directory, 'projects.sqlite'));
    database.exec('BEGIN IMMEDIATE');
    const unchanged = await f.workbench.editProject(project.id, {
      edit: { name: project.name, directory: project.directory },
      restart: false,
    });
    assert.deepEqual(unchanged.project, project);
    await assert.rejects(
      f.workbench.editProject(project.id, { edit: { name: 'Unsaved', directory: target }, restart: true }),
      /projectStorageFailed/,
    );
    assert.deepEqual(storedProjects(f.workbench.buildSnapshot()), [project]);
    assert.deepEqual(runsOf(f.workbench.buildSnapshot()), [run]);
    await assert.rejects(f.workbench.deleteProject(project.id), /projectStorageFailed/);
    assert.deepEqual(storedProjects(f.workbench.buildSnapshot()), [project]);
    assert.equal(f.workbench.buildSnapshot().activeProjectId, project.id);
    assert.equal(runsOf(f.workbench.buildSnapshot())[0].state, 'stopped');
    assert.deepEqual(f.terminal.stops, [run.id]);
    database.exec('ROLLBACK');
    database.close();
    database = undefined;
    await f.workbench.quit();
    const reopened = await openFakeTerminalWorkbenchAt(f.directory);
    try {
      assert.deepEqual(storedProjects(reopened.buildSnapshot()), [project]);
      assert.equal(reopened.buildSnapshot().activeProjectId, project.id);
    } finally {
      await reopened.quit();
    }
  } finally {
    if (database) {
      database.exec('ROLLBACK');
      database.close();
    }
    await f.close();
  }
});

test('a terminal stop timeout reports a saved edit and leaves panel records intact, including late controlled exit', async () => {
  const f = await fakeTerminalFixture();
  try {
    const target = join(f.directory, 'target');
    await mkdir(target);
    const { project } = await f.create('Stop failure');
    const run = runsOf(f.workbench.buildSnapshot())[0];
    f.terminal.stopAnswer = 'none';
    const result = await f.workbench.editProject(project.id, {
      edit: { name: 'Saved with stop failure', directory: target },
      restart: true,
    });
    assert.ok(result.error);
    assert.match(result.error, /projectRestartFailed.*terminalTimeout/);
    assert.deepEqual(result.launches, []);
    assert.equal(result.project.directory, target);
    assert.deepEqual(storedProjects(f.workbench.buildSnapshot())[0].residentPanels, project.residentPanels);
    assert.equal(runsOf(f.workbench.buildSnapshot())[0]?.state, 'running');
    f.terminal.emitEvent({ kind: 'exit', runId: run.id });
    assert.equal(runsOf(f.workbench.buildSnapshot())[0]?.state, 'stopped');
    assert.deepEqual(storedProjects(f.workbench.buildSnapshot())[0].residentPanels, project.residentPanels);
  } finally {
    await f.close();
  }
});

test('deletion after a terminal manager failure does not claim cleanup succeeded or remove project records', async () => {
  const f = await fakeTerminalFixture();
  try {
    const { project } = await f.create('Keep after failure');
    f.terminal.crash(encodeMessage('terminalHostExited', { reason: 'SIGKILL' }));
    assert.equal(runsOf(f.workbench.buildSnapshot())[0]?.state, 'stopped');
    await assert.rejects(f.workbench.deleteProject(project.id), /projectDeleteFailed.*terminalHostExited/);
    assert.deepEqual(storedProjects(f.workbench.buildSnapshot()), [project]);
  } finally {
    await f.close();
  }
});

test('a terminal manager that is killed stops its runs and takes their processes with it', async () => {
  const f = await fixture();
  try {
    await f.create('Host killed');
    const run = runsOf(f.workbench.buildSnapshot())[0];
    await until(() => f.output(run.id).includes('READY:'));
    await f.workbench.supervision.sendInput(run.id, 'host');
    await until(() => /HOST:(\d+)/.test(f.output(run.id)));
    const host = Number(firstCapture(f.output(run.id), /HOST:(\d+)/));
    process.kill(host, 'SIGKILL');
    await until(() => runsOf(f.workbench.buildSnapshot())[0]?.state === 'stopped');
    await until(() => !alive(pidOf(run)));
  } finally {
    await f.close().catch(async () => {
      await rm(f.directory, { recursive: true, force: true });
    });
  }
});

test('a start response timeout returns an explicit per-panel uncertain result while retaining the saved directory', async () => {
  const f = await fakeTerminalFixture();
  try {
    const target = join(f.directory, 'target');
    await mkdir(target);
    const { project } = await f.create('Start timeout');
    const old = runsOf(f.workbench.buildSnapshot())[0];
    f.terminal.answer = 'none';
    const result = await f.workbench.editProject(project.id, {
      edit: { name: 'Saved before start timeout', directory: target },
      restart: true,
    });
    assert.equal(result.project.directory, target);
    assert.equal(result.launches.length, 1);
    const [launch] = result.launches;
    assert.equal(launch.outcome, 'unconfirmed');
    assert.match(launch.outcome === 'unconfirmed' ? launch.reason : '', /launchUnconfirmed.*terminalTimeout/);
    f.terminal.stopAnswer = 'none';
    await assert.rejects(f.workbench.deleteProject(project.id), /projectDeleteFailed.*terminalTimeout/);
    assert.deepEqual(storedProjects(f.workbench.buildSnapshot())[0].residentPanels, project.residentPanels);
    const { id, panelId, projectId } = launch.run;
    f.terminal.emitEvent({ kind: 'started', run: { id, panelId, projectId, state: 'running', pid: 2 } });
    f.terminal.emitEvent({ kind: 'exit', runId: id });
    assert.deepEqual(
      runsOf(f.workbench.buildSnapshot()).map(run => [run.id === old.id, run.state]),
      [[false, 'stopped']],
    );
    assert.deepEqual(storedProjects(f.workbench.buildSnapshot())[0].residentPanels, project.residentPanels);
  } finally {
    await f.close();
  }
});
