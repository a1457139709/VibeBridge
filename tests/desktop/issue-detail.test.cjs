const assert = require('node:assert/strict');
const { runsOf } = require('./support/panel-views.cjs');
const { t, named } = require('./support/localization.cjs');

const rect = (evaluate, selector) =>
  evaluate(`(() => { const box = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
  return box && { left: Math.round(box.left), right: Math.round(box.right), top: Math.round(box.top), bottom: Math.round(box.bottom) }; })()`);

module.exports = {
  async run(base) {
    await require('./support/gh-double.cjs')(base.directory, {
      account: 'octo',
      repositories: ['octo/desktop'],
      issues: [
        {
          number: 7,
          title: 'Desktop issue',
          state: 'OPEN',
          createdAt: new Date().toISOString(),
          labels: [],
          bodyHTML: '<p>Detail body</p>',
        },
      ],
    });
    const snapshot = await require('./support/project.cjs')(base, 'Detail project', { Codex: 1 });
    const context = await require('./support/terminal-waits.cjs')(base);
    const { evaluate, until, click, reportedSize } = context;
    const closeDetail = () =>
      evaluate(`document.querySelector(${named('.forge-detail-bar button', t('closeDetail'))}).click()`);
    const openIssue = () =>
      evaluate('document.querySelector(\'.forge-scroll [data-issue="7"] .forge-row-title\').click()');
    const project = snapshot.projects[0];
    const [run] = runsOf(snapshot);
    await evaluate(`(async () => window.workbench.bindRepository(${JSON.stringify(project.id)},
      (await window.workbench.fetchRepositoryChoices(${JSON.stringify(project.id)}, ${JSON.stringify(project.directory)}))
        .repositories.find(item => item.path === 'octo/desktop')))()`);
    await evaluate(`window.workbench.addPanel(${JSON.stringify(project.id)}, 'codex')`);
    await until(
      async () => !!(await evaluate('!!document.querySelector(".panel-tray .tray-card")')),
      'tray shows its panel',
    );
    assert.ok((await evaluate('window.workbench.saveSettings({ sidebarCoexistence: "overlay" })')).ok);
    const drawnRows = () => evaluate('document.querySelector(".canvas .xterm-rows").children.length');
    let initial;
    await until(
      async () => (initial = await reportedSize(run.id)).rows === (await drawnRows()),
      'run reports the rows the terminal shows',
    );
    await click(t('openForgeSidebar', { forge: project.forge.name }));
    await until(() => evaluate('!!document.querySelector(\'.forge-scroll [data-issue="7"]\')'), 'issue #7 row listed');
    await openIssue();
    await until(
      () => evaluate('document.querySelector(".forge-detail h2")?.textContent === "Desktop issue #7"'),
      'issue detail drawn',
    );
    const toolbar = await rect(evaluate, '.workspace-toolbar'),
      dock = await rect(evaluate, '.workspace-dock');
    const canvas = await rect(evaluate, '.canvas');

    const between = async () => {
      const box = await rect(evaluate, '.forge-detail');
      return box?.top === toolbar.bottom && box.bottom === dock.top;
    };
    await until(between, 'the detail sits between the workspace toolbar and the dock');
    const detail = await rect(evaluate, '.forge-detail');
    assert.ok(detail.left < canvas.right, 'the detail covers the layout area');
    assert.deepEqual(await rect(evaluate, '.canvas'), canvas, 'the layout area keeps its box');
    assert.equal(await evaluate('document.querySelectorAll(".forge-row").length'), 1, 'the list stays visible');
    await closeDetail();
    await until(async () => !(await rect(evaluate, '.forge-detail')), 'detail closed');

    assert.ok((await evaluate('window.workbench.saveSettings({ detailCoexistence: "squeeze" })')).ok);
    await openIssue();
    await until(async () => {
      const [area, detail] = [await rect(evaluate, '.canvas'), await rect(evaluate, '.forge-detail')];
      return !!area && !!detail && (area.right <= detail.left || area.right === area.left);
    }, 'squeezing detail ends the layout area at its left edge, or leaves it no width');
    await until(between, 'the squeezing detail also sits between the workspace toolbar and the dock');

    await evaluate(`window.workbench.saveSidebar('forgeSidebar', { visible: true, width: 300 })`);
    await until(async () => {
      const sidebar = await rect(evaluate, '.forge-sidebar');
      return sidebar.right - sidebar.left === 300;
    }, 'sidebar drawn 300px wide');
    const edge = await rect(evaluate, '.forge-detail-resize');
    const from = { x: Math.round((edge.left + edge.right) / 2), y: Math.round((edge.top + edge.bottom) / 2) };
    const held = { button: 'left', modifiers: ['leftbuttondown'] };
    base.window.webContents.sendInputEvent({ type: 'mouseDown', ...from, ...held, clickCount: 1 });
    base.window.webContents.sendInputEvent({ type: 'mouseMove', x: from.x + 1000, y: from.y, ...held });
    base.window.webContents.sendInputEvent({
      type: 'mouseUp',
      x: from.x + 1000,
      y: from.y,
      button: 'left',
      clickCount: 1,
    });
    await until(async () => {
      const [area, detail] = [await rect(evaluate, '.canvas'), await rect(evaluate, '.forge-detail')];
      return area.right > area.left && area.right <= detail.left;
    }, 'the narrowest squeezing detail ends the layout area, with width, at its left edge');
    await until(
      async () => (await reportedSize(run.id)).cols < initial.cols,
      'squeezing the layout area resizes the PTY to fewer columns',
    );
    await closeDetail();
    await until(
      async () => (await reportedSize(run.id)).cols >= initial.cols - 1,
      'closing the squeezing detail gives the PTY its columns back',
    );
    console.log(
      'An overlaying detail lay between the toolbar and tray over the layout area; a squeezing one ended it at its left edge or left it no width, and a narrower one left it width the PTY followed.',
    );
  },
};
