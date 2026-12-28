import { mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Workbench, type WorkbenchDependencies } from '../../app/main/workbench';
import type { WorkbenchEvent } from '../../app/shared/model';
import { panelTypes } from '../../app/shared/panel-types';
import { testNode } from './test-node';
import { panelCounts } from './panel-counts';

export async function until(check: () => boolean, timeout = 7000) {
  const deadline = Date.now() + timeout;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the Workbench');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
export const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export async function interactiveWorkbench(scope: string, dependencies: Partial<WorkbenchDependencies> = {}) {
  const directory = await mkdtemp(resolve(`work/${scope}-`));
  const workbench = await Workbench.open(directory, dependencies);
  const events: WorkbenchEvent[] = [];
  workbench.subscribe(event => events.push(event));
  const settings = workbench.buildSnapshot().settings;
  for (const agent of panelTypes)
    settings.launchCommands[agent] = {
      command: testNode,
      args: [resolve('tests/fixtures/interactive.cjs')],
    };
  await workbench.settings.save(settings);
  return {
    directory,
    workbench,
    events,
    output: (id: string) =>
      events
        .filter(e => e.kind === 'output' && e.runId === id)
        .map(e => (e.kind === 'output' ? e.data : ''))
        .join(''),
    create: (name: string, path = directory, panelCount = 1) =>
      workbench.createProject({
        name,
        directory: path,
        panelCount,
        panelCountsByType: panelCounts({ codex: panelCount }),
      }),
    close: async () => {
      await workbench.quit();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
