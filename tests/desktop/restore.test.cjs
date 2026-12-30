const assert = require('node:assert/strict');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const { runsOf, storedProjects } = require('./support/panel-views.cjs');
const { panelCounts } = require('./support/panel-types.cjs');

async function renderedLayout(evaluate, project) {
  return evaluate(`(() => {
    const canvas = document.querySelector('.canvas').getBoundingClientRect();
    return ${JSON.stringify(project.residentPanels)}.map(panel => {
      const box = document.querySelector('[data-panel-id="' + panel.id + '"]').getBoundingClientRect();
      return [panel.id, ...[(box.x - canvas.x) / canvas.width, (box.y - canvas.y) / canvas.height,
        box.width / canvas.width, box.height / canvas.height].map(value => Math.round(value * 1000) / 1000)];
    });
  })()`);
}

module.exports = {
  async run(context) {
    const { evaluate, until, click, directory } = context;
    const created = await require('./support/project.cjs')(context, 'Saved project', { Codex: 1, pi: 1 });
    const project = created.projects[0];
    const tray = await evaluate(`window.workbench.addPanel(${JSON.stringify(project.id)}, 'claude')`);
    await until(
      () => evaluate(`!!document.querySelector('.panel-tray [data-tray-panel-id="${tray.panel.id}"]')`),
      `tray card for panel ${tray.panel.id} drawn`,
    );
    const configured = (await evaluate('window.workbench.fetchSnapshot()')).projects[0];
    const [a, b] = configured.residentPanels.map(panel => panel.id);
    const layout = { axis: 'row', ratio: 0.35, first: { panel: b }, second: { panel: a } };
    await evaluate(`window.workbench.saveLayout(${JSON.stringify(project.id)}, ${JSON.stringify(layout)})`);
    const otherDirectory = `${directory}/other`;
    await mkdir(otherDirectory);
    await evaluate(
      `window.workbench.createProject(${JSON.stringify({ name: 'Other project', directory: otherDirectory, panelCount: 1, panelCountsByType: panelCounts({ claude: 1 }) })})`,
    );
    await click('Saved project');
    await until(
      () => evaluate(`document.querySelectorAll('.canvas [data-panel-id]').length === 2`),
      'Saved project draws its two resident panels',
    );
    const expected = [
      [a, 0.35, 0, 0.65, 1],
      [b, 0, 0, 0.35, 1],
    ];
    await until(
      async () => JSON.stringify(await renderedLayout(evaluate, configured)) === JSON.stringify(expected),
      'Saved project draws its non-default layout',
    );
    const snapshot = await evaluate('window.workbench.fetchSnapshot()');
    await writeFile(`${directory}/expected.json`, JSON.stringify({ snapshot, geometry: expected }));
    console.log('Saved two projects, distinct Agent panel configurations, a non-default layout and a tray panel.');
  },
  async reopen({ evaluate, until, directory }) {
    const { snapshot: saved, geometry } = JSON.parse(await readFile(`${directory}/expected.json`, 'utf8'));
    const active = saved.projects.find(project => project.id === saved.activeProjectId);
    await until(
      async () =>
        runsOf(await evaluate('window.workbench.fetchSnapshot()')).filter(run => run.state === 'running').length ===
        active.residentPanels.length,
      'reopened active project has a running run for every panel',
    );
    const reopened = await evaluate('window.workbench.fetchSnapshot()');
    assert.equal(reopened.activeProjectId, saved.activeProjectId);
    assert.deepEqual(storedProjects(reopened), storedProjects(saved));
    assert.deepEqual(
      runsOf(reopened),
      runsOf({ projects: reopened.projects.filter(project => project.id === active.id) }),
      'only the active project has runs',
    );
    assert.ok(runsOf(reopened).every(run => !runsOf(saved).some(old => old.id === run.id)));
    await until(
      async () => JSON.stringify(await renderedLayout(evaluate, active)) === JSON.stringify(geometry),
      'reopened project draws the saved layout',
    );
    assert.equal(
      await evaluate('document.querySelector(".project-link[aria-current=page]").getAttribute("aria-label")'),
      'Saved project',
    );
    assert.ok(
      await evaluate('!!document.querySelector(".workspace-toolbar .project-summary")'),
      'the reopened workspace shows its project summary',
    );
    assert.deepEqual(
      reopened.projects.map(item => item.ephemeralPanels),
      reopened.projects.map(() => []),
    );
    assert.equal(await evaluate('document.querySelectorAll(".panel-tray .tray-card").length'), 0);
    console.log(
      'Reopening restored project/panel configuration and visible layout with fresh runs, not resumed sessions, and an empty tray.',
    );
  },
};
