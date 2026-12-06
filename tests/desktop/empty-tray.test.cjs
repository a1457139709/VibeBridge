const assert = require('node:assert/strict');
const { panelViews } = require('./support/panel-views.cjs');
const dragging = require('./support/dragging.cjs');
const { t, named } = require('./support/localization.cjs');

module.exports = {
  async run(context) {
    const { evaluate, until } = context;
    const { rect, center, geometry, press, hover, release } = dragging(context);
    const created = await require('./support/project.cjs')(context, 'Empty tray', { Codex: 2 });
    const [a, b] = created.projects[0].residentPanels.map(panel => panel.id);
    const project = async () => (await evaluate('window.workbench.fetchSnapshot()')).projects[0];
    await until(
      async () => panelViews({ projects: [await project()] }).every(panel => panel.run?.state === 'running'),
      'every Empty tray run running',
    );
    const runs = Object.fromEntries(panelViews({ projects: [await project()] }).map(panel => [panel.id, panel.run.id]));
    const tray = async () => (await project()).ephemeralPanels.map(panel => panel.id);
    const settle = async (expectedTray, layout) => {
      await until(
        async () => JSON.stringify(await tray()) === JSON.stringify(expectedTray),
        `tray holds ${JSON.stringify(expectedTray)}`,
      );
      await until(
        async () => JSON.stringify(await geometry(Object.keys(layout))) === JSON.stringify(layout),
        `panel geometry settles at ${JSON.stringify(layout)}`,
      );
      assert.deepEqual(
        Object.fromEntries(panelViews({ projects: [await project()] }).map(panel => [panel.id, panel.run.id])),
        runs,
      );
    };
    const border = (selector, side) =>
      evaluate(`(() => { const style = getComputedStyle(document.querySelector(${JSON.stringify(selector)}));
      return style.border${side}Width + ' ' + style.border${side}Style; })()`);
    const trayShown = () =>
      evaluate('getComputedStyle(document.querySelector(".panel-tray")).visibility === "visible"');
    const thumbnailWidth = () =>
      evaluate(`document.querySelector(${named('[role=group]', t('layoutThumbnail'))})?.getBoundingClientRect().width`);
    const thumbnailSqueezed = () =>
      evaluate(`(() => { const thumbnail = document.querySelector(${named('[role=group]', t('layoutThumbnail'))});
      return thumbnail.getBoundingClientRect().width < parseFloat(thumbnail.style.width) - 0.5; })()`);
    const workspace = await rect('.workspace');
    await settle([], { [a]: [0, 0, 0.5, 1], [b]: [0.5, 0, 0.5, 1] });

    assert.equal(
      await border('.workspace-toolbar', 'Bottom'),
      '1px solid',
      'a line separates the toolbar from the layout area',
    );
    assert.equal(await trayShown(), true, 'an empty tray stays shown while the project has resident panels');
    assert.ok((await thumbnailWidth()) > 0, 'the layout thumbnail is shown');
    const strip = await rect('.panel-tray');
    assert.ok((await rect('.canvas')).bottom <= strip.top, 'the empty tray sits below the layout area');
    assert.equal(Math.round(strip.bottom), Math.round(workspace.bottom));
    assert.equal(await border('.workspace-dock', 'Top'), '1px solid', 'a line separates the tray from the layout area');

    await press(`[data-panel-id="${a}"] .panel-header`);
    const canvas = await rect('.canvas');
    await hover(
      { x: Math.round(canvas.left + canvas.width / 4), y: Math.round(strip.top - 8) },
      t('fillPreview', { panelType: 'Codex', side: t('sideBottom') }),
    );
    const point = center(strip);
    await hover(point, t('trayPreview', { panelType: 'Codex' }));

    context.window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await until(
      () => evaluate('!document.querySelector(".canvas").classList.contains("dragging")'),
      'Esc ended the drag',
    );
    context.window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    release(point);
    await settle([], { [a]: [0, 0, 0.5, 1], [b]: [0.5, 0, 0.5, 1] });

    await press(`[data-panel-id="${a}"] .panel-header`);
    await hover(point, t('trayPreview', { panelType: 'Codex' }));
    release(point);
    await settle([a], { [b]: [0, 0, 1, 1] });
    assert.equal(await trayShown(), true, 'a tray holding a panel stays shown');
    assert.ok(
      (await rect('.canvas')).bottom <= (await rect('.panel-tray')).top,
      'a tray holding a panel sits below the layout area',
    );

    const projectId = JSON.stringify(created.projects[0].id);
    for (let card = 0; card < 8; card++) await evaluate(`window.workbench.addPanel(${projectId}, 'codex')`);
    await until(async () => (await tray()).length === 9, 'the tray holds as many cards as the panel limit allows');
    await until(
      () =>
        evaluate(
          `document.querySelectorAll(${JSON.stringify(`section[aria-label=${JSON.stringify(t('panelTray'))}] button`)}).length === 9`,
        ),
      'the tray draws every card',
    );
    assert.equal(await thumbnailSqueezed(), false, 'the thumbnail keeps its size beside a full tray');
    for (const id of (await tray()).slice(1))
      await evaluate(`window.workbench.closePanel(${projectId}, ${JSON.stringify(id)})`);
    await until(async () => (await tray()).length === 1, 'the extra cards closed');

    await evaluate(
      `document.querySelector(${named(`[data-panel-id="${b}"] .panel-actions button`, t('moveToTray'))}).click()`,
    );
    await until(
      async () => JSON.stringify(await tray()) === JSON.stringify([a, b]),
      'move-to-tray action put both panels in the tray',
    );
    assert.equal((await project()).layout, null);
    assert.deepEqual(
      Object.fromEntries(panelViews({ projects: [await project()] }).map(panel => [panel.id, panel.run.id])),
      runs,
    );
    assert.equal(
      await evaluate('document.querySelector(".tray-card[aria-pressed=true]")'),
      null,
      'the moved panel is not open',
    );
    console.log(
      'The empty tray stayed shown below the layout area beside the layout thumbnail, which stayed visible beside a full' +
        ' tray; lines separated the toolbar, layout area and tray; the move-to-tray action matched the drop and kept every run.',
    );
  },
};
