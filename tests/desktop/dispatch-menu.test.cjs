const assert = require('node:assert/strict');

const drawnWhole = selector => `(() => {
  const element = document.querySelector(${JSON.stringify(selector)});
  if (!element) return false;
  const box = element.getBoundingClientRect(), inset = 10;
  return [[box.left + inset, box.top + inset], [box.right - inset, box.top + inset], [box.left + inset, box.bottom - inset], [box.right - inset, box.bottom - inset]]
    .every(([x, y]) => x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight && element.contains(document.elementFromPoint(x, y)));
})()`;
const highlighted = `[...document.querySelectorAll('.dispatch-panels [role=menuitem]')]
  .flatMap((item, index) => getComputedStyle(item).backgroundColor === 'rgba(0, 0, 0, 0)' ? []
    : [[index, [...item.querySelector('.agent-mark').classList].find(name => name !== 'agent-mark')]])`;
const typeMarkSetSize = 13;
const { t, named } = require('./support/localization.cjs');
const loadAppModule = require('./support/load-app-module.cjs');
const { panelTypeDefinitions } = loadAppModule('app/packages/panel-types/index.ts');
const { buildDefaultSettingsByWorkflow, listDispatchCommands } = loadAppModule('app/packages/dispatch/domain.ts');
const [firstCommand] = listDispatchCommands({
  settingsByWorkflow: buildDefaultSettingsByWorkflow(),
  panels: [],
  issueNumber: 7,
  invertMethod: false,
});
const dispatchableTypes = firstCommand.options.filter(option => !option.panel).map(option => option.panelType);

module.exports = {
  async run(context) {
    await require('./support/gh-double.cjs')(context.directory, {
      account: 'octo',
      repositories: ['octo/desktop'],
      issues: [
        {
          number: 7,
          title: 'Dispatched issue',
          state: 'OPEN',
          createdAt: new Date().toISOString(),
          labels: [],
          bodyHTML: '<p>Body</p>',
        },
      ],
    });
    const snapshot = await require('./support/project.cjs')(context, 'Dispatch menu project', { Codex: 1 });
    const { window, evaluate, until, click } = context;
    const { rect, center } = require('./support/dragging.cjs')(context);
    const project = snapshot.projects[0];
    await evaluate(`(async () => window.workbench.bindRepository(${JSON.stringify(project.id)},
      (await window.workbench.fetchRepositoryChoices(${JSON.stringify(project.id)}, ${JSON.stringify(project.directory)}))
        .value.repositories.find(item => item.path === 'octo/desktop')))()`);
    await click(t('openForgeSidebar', { forge: project.forge.name }));
    await until(() => evaluate('!!document.querySelector(\'.forge-scroll [data-issue="7"]\')'), 'issue #7 row listed');
    const park = async () => {
      window.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
      await until(
        () =>
          evaluate(`(() => { const corner = document.elementFromPoint(1, 1);
        return !!corner && corner.matches(':hover') && !corner.closest('.dispatch-menu'); })()`),
        'pointer in the corner, off the dispatch menu',
      );
    };
    const point = async selector => {
      await park();
      window.webContents.sendInputEvent({ type: 'mouseMove', ...center(await rect(selector)) });
    };
    const key = keyCode => {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    };
    const openLastTargets = async (scope, place) => {
      await park();
      await evaluate(`document.querySelector('${scope} .dispatch-button').click()`);
      await until(
        () => evaluate('document.activeElement?.classList.contains("dispatch-menu")'),
        `dispatch menu open from the ${place}`,
      );
      const commandCount = await evaluate('document.querySelectorAll(".dispatch-menu > [role=menuitem]").length');
      for (let index = 1; index < commandCount; index++) key('Down');
      key('Left');
      await until(
        () =>
          evaluate(`document.querySelector('.dispatch-menu > [role=menuitem]:last-of-type').getAttribute('aria-expanded') === 'true'
            && !!document.querySelector('.dispatch-panels')`),
        `targets of the last command shown from the ${place}`,
      );
    };
    const targetCursor = () =>
      evaluate(
        '[...document.querySelectorAll(".dispatch-panels [role=menuitem]")].findIndex(item => item.classList.contains("cursor"))',
      );

    for (const [place, scope] of [
      ['row', '.forge-scroll'],
      ['detail', '.forge-detail'],
    ]) {
      if (place === 'detail') {
        await evaluate('document.querySelector(\'.forge-scroll [data-issue="7"] .forge-row-title\').click()');
        await until(
          () => evaluate('!!document.querySelector(".forge-detail .dispatch-button")'),
          'issue detail open with its Dispatch',
        );
      }
      for (const height of [null, 480]) {
        if (height) {
          window.setContentSize(1280, height);
          await until(
            () => evaluate(`document.documentElement.clientHeight === ${height}`),
            `window content is ${height}px high`,
          );
        } else {
          window.setContentSize(1280, 700);
          await until(() => evaluate('document.documentElement.clientWidth === 1280'), 'window content is 1280px wide');
        }
        await openLastTargets(scope, place);
        await until(
          () => evaluate(drawnWhole('.dispatch-menu')),
          `commands drawn whole from the ${place} in a ${height ? `${height}px` : 'tall'} window`,
        );
        await until(
          () => evaluate(drawnWhole('.dispatch-panels')),
          `targets drawn whole from the ${place} in a ${height ? `${height}px` : 'tall'} window`,
        );
        key('Escape');
        await until(() => evaluate('!document.querySelector(".dispatch-menu")'), 'dispatch menu closed');
      }
    }

    const resize = async height => {
      window.setContentSize(1280, height);
      await until(
        () => evaluate(`document.documentElement.clientHeight ${height > 480 ? '> 480' : `=== ${height}`}`),
        `window content is ${height > 480 ? 'taller than 480px' : `${height}px high`}`,
      );
    };
    const openTargets = () => openLastTargets('.forge-detail', 'detail');
    await resize(700);
    await openTargets();
    await until(async () => (await targetCursor()) === 0, 'the targets open with the cursor on the first target');
    key('Down');
    key('Down');
    await until(async () => (await targetCursor()) === 2, 'cursor moved down twice by key');
    await until(
      async () => JSON.stringify(await evaluate(highlighted)) === JSON.stringify([[2, 'pi']]),
      "only the cursor's target, a new pi panel, highlighted",
    );

    const colors = await evaluate(`[...document.querySelectorAll('.dispatch-panels [role=menuitem]')].slice(0, 3)
      .map(item => getComputedStyle(item.querySelector('.agent-mark')).color)`);
    const panelColor = await evaluate(
      'getComputedStyle(document.querySelector(".canvas .agent-title .agent-mark")).color',
    );
    assert.equal(new Set(colors).size, 3, `the three Agent types have their own colors: ${colors}`);
    assert.equal(colors[1], panelColor, "the new Codex target has the Codex panel's type color");

    const copilotRow = `document.querySelectorAll('.dispatch-panels [role=menuitem]')[${dispatchableTypes.indexOf('copilot')}]`;
    const copilotShown = () =>
      evaluate(`(() => {
        const row = ${copilotRow}, small = document.querySelector('.dispatch-panels [role=menuitem] small');
        return {
          cursor: row.classList.contains('cursor'),
          disabled: row.getAttribute('aria-disabled'),
          muted: getComputedStyle(row).color === getComputedStyle(small).color,
          markOpacity: getComputedStyle(row.querySelector('.agent-mark')).opacity,
          description: (row.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean)
            .map(id => document.getElementById(id).textContent),
        };
      })()`);
    const settledAs = async expected => JSON.stringify(await copilotShown()) === JSON.stringify(expected);
    const greyedUnderFill = async windowShape => {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Alt', modifiers: ['alt'] });
      await until(
        () => evaluate('!!document.querySelector(".dispatch-menu .dispatch-method.fill")'),
        'holding ⌥ shows Fill',
      );
      await point(`.dispatch-panels [role=menuitem]:nth-of-type(${dispatchableTypes.indexOf('copilot') + 1})`);
      await until(
        () =>
          settledAs({
            cursor: true,
            disabled: 'true',
            muted: true,
            markOpacity: '0.45',
            description: [
              t('dispatchMethodUnsupported', {
                panelType: panelTypeDefinitions.copilot.name,
                method: t('methodFill'),
                target: t('dispatchToNewPanel'),
              }),
              t('unavailablePanelHint'),
            ],
          }),
        `in ${windowShape}, the pointed new Copilot panel is greyed out under Fill, keeps the cursor, and the preview says why`,
      );
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Alt' });
      await until(
        () => settledAs({ cursor: true, disabled: null, muted: false, markOpacity: '1', description: [] }),
        `in ${windowShape}, releasing ⌥ makes the new Copilot panel available with the cursor still on it`,
      );
      key('Escape');
      await until(() => evaluate('!document.querySelector(".dispatch-menu")'), 'dispatch menu closed');
    };
    await greyedUnderFill('a tall window');
    await resize(480);
    await openTargets();
    await greyedUnderFill(
      'a 480px window, where the targets hang from the bottom edge and slide under the still pointer',
    );
    for (const panelType of dispatchableTypes)
      await evaluate(`window.workbench.dispatchIssue(${JSON.stringify(project.id)}, {
        issue: { number: 7 }, workflowId: 'matt', commandId: 'tdd',
        dispatchPanel: { kind: 'new', panelType: ${JSON.stringify(panelType)} }, invertMethod: false })`);
    const records = named('section', t('dispatchRecords', { count: dispatchableTypes.length }));
    await until(() => evaluate(`!!document.querySelector(${records})`), 'a dispatch record for each dispatchable type');
    await evaluate(`document.querySelector(${records}).querySelector('[aria-expanded=false]').click()`);
    const markNames = dispatchableTypes.map(type => panelTypeDefinitions[type].name);
    await until(
      async () =>
        JSON.stringify(
          await evaluate(`[...document.querySelector(${records}).querySelectorAll('li [role=img]')]
            .map(mark => mark.getAttribute('aria-label')).sort()`),
        ) === JSON.stringify(markNames.toSorted()),
      'every dispatch record listed with its type mark',
    );
    const typeMarkWidths = () =>
      evaluate(`[...document.querySelector(${records}).querySelectorAll('li [role=img] svg')]
        .map(svg => svg.getBoundingClientRect().width)`);
    const narrowerThanSetSize = widths => widths.filter(width => width < typeMarkSetSize);
    await until(
      async () => narrowerThanSetSize(await typeMarkWidths()).length === 0,
      'every SVG type mark in the dispatch records drawn at its set size',
    );
    assert.deepEqual(
      narrowerThanSetSize(await typeMarkWidths()),
      [],
      'no SVG type mark in the dispatch records is narrower than its set size',
    );
    console.log(
      "The dispatch menu drew whole from the row and the detail, highlighted only its cursor, and kept each Agent type's color; dispatch records drew each type mark at its set size; a new Copilot panel greyed out under Fill and kept the cursor while the targets slid under a still pointer.",
    );
  },
};
