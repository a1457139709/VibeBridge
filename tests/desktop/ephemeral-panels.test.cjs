const assert = require('node:assert/strict');
const { runsOf } = require('./support/panel-views.cjs');
const { t, named } = require('./support/localization.cjs');
const { workspaceView, isSameView } = require('./support/workspace-view.cjs');

module.exports = {
  async run(context) {
    const { window, evaluate, until, click } = context;
    await evaluate(
      'window.output = {}; window.workbench.subscribe(event => { if (event.kind === "output") window.output[event.runId] = (window.output[event.runId] || "") + event.data; }); void 0;',
    );
    const created = await require('./support/project.cjs')(context, 'Ephemeral panels', { Codex: 2 });
    const project = created.projects[0];
    const residentRuns = runsOf(created);
    const layout = project.layout;
    const snapshot = () => evaluate('window.workbench.fetchSnapshot()');
    const tray = async () => (await snapshot()).projects[0].ephemeralPanels;
    const nativeKey = keyCode => {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    };
    const focusedPanel = () =>
      evaluate(
        `document.activeElement?.classList.contains('xterm-helper-textarea') ? document.activeElement.closest('[data-panel-id]')?.dataset.panelId : undefined`,
      );
    const view = () => workspaceView(evaluate);
    const viewIs = expected => async () => isSameView(await view(), expected);
    const layoutShown = { expanded: null, maximized: null };
    const pressed = () =>
      evaluate(
        '[...document.querySelectorAll(".panel-tray .tray-card")].map(card => [card.dataset.trayPanelId, card.getAttribute("aria-pressed")])',
      );
    const addThroughPicker = async (open, panelType) => {
      const before = (await tray()).length;
      await open();
      await until(
        () => evaluate('!!document.querySelector("dialog.panel-type-picker[open]")'),
        'panel type picker opened',
      );
      await until(
        () =>
          evaluate('document.activeElement === document.querySelector("dialog.panel-type-picker .panel-type-option")'),
        'panel type picker focused the first panel type',
      );
      await evaluate(`document.querySelector('dialog.panel-type-picker .panel-type-option.${panelType}').click()`);
      await until(
        async () =>
          (await tray()).length === before + 1 &&
          !(await evaluate('!!document.querySelector("dialog.panel-type-picker[open]")')),
        `${panelType} panel joined the tray and the panel type picker closed`,
      );
      return (await tray()).at(-1);
    };
    const typeInto = async (panel, text) => {
      await until(async () => (await focusedPanel()) === panel.id, `terminal of panel ${panel.id} focused`);
      for (const character of text) window.webContents.sendInputEvent({ type: 'char', keyCode: character });
      await until(
        () =>
          evaluate(
            `(window.output[${JSON.stringify(panel.run.id)}] || '').includes(${JSON.stringify(`INPUT:${text.at(-1)}`)})`,
          ),
        `run ${panel.run.id} echoed INPUT:${text.at(-1)}`,
      );
    };

    const first = await addThroughPicker(() => click(t('addPanel')), 'codex');
    assert.deepEqual((await snapshot()).projects[0].layout, layout);
    assert.deepEqual(
      (await snapshot()).projects[0].residentPanels.map(panel => panel.id),
      project.residentPanels.map(panel => panel.id),
    );
    await until(
      async () => JSON.stringify(await pressed()) === JSON.stringify([[first.id, 'true']]),
      'first tray card pressed alone',
    );
    await until(async () => (await focusedPanel()) === first.id, 'first tray panel focused');
    assert.deepEqual(await view(), { expanded: first.id, maximized: null });
    assert.equal(
      await evaluate('document.querySelectorAll(".canvas .xterm-rows").length'),
      3,
      'resident terminals stay mounted while a tray panel is expanded',
    );
    await typeInto(first, 'a');

    const second = await addThroughPicker(
      () =>
        evaluate(
          'document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "n", code: "KeyN", metaKey: true, bubbles: true }))',
        ),
      'pi',
    );
    await until(
      async () =>
        JSON.stringify(await pressed()) ===
        JSON.stringify([
          [first.id, 'false'],
          [second.id, 'true'],
        ]),
      'second tray card pressed, first released',
    );
    await until(async () => (await focusedPanel()) === second.id, 'second tray panel focused');
    await typeInto(second, 'b');
    assert.ok(!(await evaluate(`(window.output[${JSON.stringify(first.run.id)}] || '').includes('INPUT:b')`)));

    await evaluate(`window.output[${JSON.stringify(second.run.id)}] = ''; void 0`);
    nativeKey('Escape');
    await until(
      () => evaluate(`(window.output[${JSON.stringify(second.run.id)}] || '').includes('BYTES:1b')`),
      'Escape bytes reached the second tray panel',
    );

    await click(t('collapsePanel'));
    await until(
      async () =>
        JSON.stringify(await pressed()) ===
        JSON.stringify([
          [first.id, 'false'],
          [second.id, 'false'],
        ]),
      'both tray cards released after collapse',
    );
    await until(viewIs(layoutShown), 'the layout shown with nothing expanded or maximized after collapse');
    assert.equal(await evaluate('document.querySelectorAll(".canvas [data-panel-id]").length'), 2);
    await evaluate(`document.querySelector('[data-tray-panel-id="${first.id}"]').click()`);
    await until(async () => (await focusedPanel()) === first.id, 'first tray panel focused after its card click');
    await typeInto(first, 'c');
    await evaluate(`document.querySelector('[data-tray-panel-id="${first.id}"]').click()`);
    await until(
      viewIs(layoutShown),
      'the layout shown with nothing expanded or maximized after clicking the open card',
    );
    assert.deepEqual(await pressed(), [
      [first.id, 'false'],
      [second.id, 'false'],
    ]);
    const unchanged = await snapshot();
    assert.deepEqual(unchanged.projects[0].layout, layout);
    assert.deepEqual(
      runsOf(unchanged)
        .slice(0, 2)
        .map(run => run.id),
      residentRuns.map(run => run.id),
    );

    await evaluate(`document.querySelector('[data-tray-panel-id="${second.id}"]').click()`);
    await until(async () => (await focusedPanel()) === second.id, 'second tray panel focused after its card click');
    await evaluate(
      `document.querySelector(${named(`[data-panel-id="${second.id}"] button`, t('closePanel'))}).click()`,
    );
    await until(async () => (await tray()).length === 1, 'closed tray panel left the tray');
    await until(
      viewIs(layoutShown),
      'the layout shown with nothing expanded or maximized after closing the expanded tray panel',
    );
    assert.throws(() => process.kill(second.run.pid, 0));

    await evaluate(`document.querySelector('[data-tray-panel-id="${first.id}"]').click()`);
    await until(async () => (await focusedPanel()) === first.id, 'first tray panel focused before its Agent exits');
    await evaluate(`window.workbench.sendInput(${JSON.stringify(first.run.id)}, 'exit')`);
    await until(async () => (await tray()).length === 0, 'exited tray panel left the tray');
    await until(
      viewIs(layoutShown),
      'the layout shown with nothing expanded or maximized after the expanded tray panel exited',
    );
    assert.equal(await evaluate('document.querySelectorAll(".panel-tray .tray-card").length'), 0);
    assert.deepEqual((await snapshot()).projects[0].layout, layout);
    const residentIds = project.residentPanels.map(panel => panel.id);
    const shortcut = (code, key, shiftKey = false) =>
      evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown",
      { key: ${JSON.stringify(key)}, code: ${JSON.stringify(code)}, metaKey: true, shiftKey: ${shiftKey}, bubbles: true }))`);
    const third = await addThroughPicker(() => click(t('addPanel')), 'codex');

    await until(async () => (await focusedPanel()) === third.id, 'third tray panel focused');
    await evaluate(
      `document.querySelector(${named(`[data-panel-id="${third.id}"] button`, t('collapsePanel'))}).click()`,
    );
    await until(
      async () => JSON.stringify(await pressed()) === JSON.stringify([[third.id, 'false']]),
      'collapse released the expanded tray card',
    );
    await until(viewIs(layoutShown), 'the layout shown with nothing expanded or maximized after the collapse');
    await until(async () => residentIds.includes(await focusedPanel()), 'a resident panel focused after the collapse');
    const selectedResident = await focusedPanel();
    await shortcut('Enter', 'Enter');
    await until(
      viewIs({ expanded: null, maximized: selectedResident }),
      'maximize shortcut maximized the selected resident panel',
    );
    assert.equal(
      await focusedPanel(),
      selectedResident,
      'the maximize shortcut still maximizes the selected resident panel',
    );
    await shortcut('Enter', 'Enter');
    await until(viewIs(layoutShown), 'maximize shortcut restored the layout');

    await evaluate(`document.querySelector('[data-tray-panel-id="${third.id}"]').click()`);
    await until(
      async () => (await focusedPanel()) === third.id,
      'third tray panel focused before the next-panel shortcut',
    );
    await shortcut('BracketRight', ']');
    await until(
      async () => residentIds.includes(await focusedPanel()),
      'next-panel shortcut wrapped from the last tray panel to the first resident panel',
    );
    const firstResident = await focusedPanel();
    const lastResident = residentIds.find(id => id !== firstResident);
    await until(
      viewIs(layoutShown),
      'the layout shown with nothing expanded or maximized after the next-panel shortcut',
    );
    assert.deepEqual(await pressed(), [[third.id, 'false']]);
    await shortcut('BracketLeft', '[');
    await until(
      async () => (await focusedPanel()) === third.id,
      'previous-panel shortcut wrapped from the first resident panel to the tray panel',
    );
    assert.deepEqual(await pressed(), [[third.id, 'true']]);
    await shortcut('BracketLeft', '[');
    await until(
      async () => (await focusedPanel()) === lastResident,
      'previous-panel shortcut walked from the tray panel to the last resident panel',
    );
    await until(
      async () => JSON.stringify(await pressed()) === JSON.stringify([[third.id, 'false']]),
      'walking to a resident panel collapsed the tray panel',
    );
    assert.deepEqual(await view(), layoutShown, 'moving between resident panels does not maximize them');

    await evaluate(`document.querySelector('[data-tray-panel-id="${third.id}"]').click()`);
    await until(async () => (await focusedPanel()) === third.id, 'third tray panel focused before the close shortcut');
    await shortcut('KeyW', 'W', true);
    await until(async () => (await tray()).length === 0, 'close shortcut removed the third tray panel');
    await until(viewIs(layoutShown), 'the layout shown with nothing expanded or maximized after the close shortcut');
    assert.equal((await snapshot()).projects[0].residentPanels.length, 2);
    console.log(
      'New panels joined the tray and expanded with terminal focus, one at a time; the add shortcut matched the toolbar; Escape reached the terminal without collapsing; collapse and card clicks kept the layout and runs; closing and exiting left the tray; panel shortcuts walked one ring through the resident panels and the tray, expanding tray panels and collapsing them on the way back.',
    );
  },
};
