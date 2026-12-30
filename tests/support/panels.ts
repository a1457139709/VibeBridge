import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { Database } from '#packages/persistence/index';
import { DefaultLayout } from '#shared/model';
import type { Run } from '#shared/run';
import type { PanelType } from '#shared/panel-types';
import { buildDefaultSettings } from '#shared/settings/settings';
import { ignoreCleanupFailure } from '#shared/caught-error';
import { panelsFormat } from '../../app/main/panels/panel-storage';
import { Panels } from '../../app/main/panels/panels';
import { buildSaveProjectStatement, projectsFormat } from '../../app/main/projects/project-storage';
import { RunSupervision } from '../../app/main/runs/run-supervision';
import { requireValue } from '../../app/renderer/common/required';
import { testDirectory } from './directory';
import { createFakeTerminals } from './fake-terminal';

export async function createPanelsFixture(context: TestContext) {
  const dataDirectory = await testDirectory(context, 'panels-interface');
  const database = await Database.open(join(dataDirectory, 'projects.sqlite'), [projectsFormat, panelsFormat]);
  context.after(() => database.close());
  const projects = ['project', 'other-project'].map(id => ({ id, name: `Name of ${id}`, directory: `/${id}` }));
  const [project, otherProject] = projects;
  await database.write(projects.map(buildSaveProjectStatement));
  const { launchCommands } = buildDefaultSettings();
  let defaultLayout: DefaultLayout = DefaultLayout.row;
  let stopPrevious = async () => {};
  context.after(() => stopPrevious());

  const openPanels = async () => {
    await stopPrevious();
    const terminals = createFakeTerminals();
    const exitedRuns: Run[] = [];
    let changeCount = 0;
    const supervision = new RunSupervision(
      dataDirectory,
      {
        onRunsChanged: () => {},
        onTerminalEvent: () => {},
        onFailure: () => {},
        onRunExited: run => exitedRuns.push(run),
      },
      terminals,
    );
    stopPrevious = () => ignoreCleanupFailure(supervision.shutdown());
    const panels = new Panels({
      database,
      supervision,
      readLaunchCommands: () => launchCommands,
      readDefaultLayout: () => defaultLayout,
      requireProjectDirectory: projectId =>
        requireValue(
          projects.find(({ id }) => id === projectId),
          projectId,
        ).directory,
      onChanged: () => changeCount++,
    });
    await panels.restorePanels(projects);
    return { panels, terminal: terminals.latest(), exitedRuns, countChanges: () => changeCount };
  };

  return {
    database,
    project,
    otherProject,
    launchCommands,
    openPanels,
    setDefaultLayout(layout: DefaultLayout) {
      defaultLayout = layout;
    },
    async createResidentPanels(panels: Panels, types: PanelType[], projectId = project.id) {
      const creation = panels.prepareCreation(projectId, types);
      await database.write(creation.statements);
      creation.applyToMemory();
      return panels.buildPanelsView(projectId).residentPanels;
    },
    refuseSaves: () =>
      database.write([
        {
          sql: "CREATE TRIGGER refuse_saves BEFORE INSERT ON panel_layouts BEGIN SELECT RAISE(ABORT, 'save refused'); END",
          parameters: [],
        },
      ]),
  };
}

export async function openPanelsWithResidents(context: TestContext, types: PanelType[]) {
  const fixture = await createPanelsFixture(context);
  const opened = await fixture.openPanels();
  await fixture.createResidentPanels(opened.panels, types);
  const launches = await opened.panels.startCreatedPanels(fixture.project.id);
  return { ...fixture, ...opened, launches, view: () => opened.panels.buildPanelsView(fixture.project.id) };
}
