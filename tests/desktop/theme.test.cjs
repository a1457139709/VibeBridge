const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const { runsOf } = require('./support/panel-views.cjs');
const { t } = require('./support/localization.cjs');

const readAppearance = (evaluate, window) =>
  evaluate(`({
    page: document.documentElement.dataset.theme,
    terminal: getComputedStyle(document.querySelector('.canvas .xterm .xterm-scrollable-element')).backgroundColor,
  })`).then(rendered => ({ ...rendered, window: window.getBackgroundColor().toLowerCase() }));

module.exports = {
  async run(context) {
    const { window, evaluate, until, click } = context;
    const before = await require('./support/project.cjs')(context);
    const light = { page: 'light', terminal: 'rgb(255, 255, 255)', window: '#f5f5f5' };
    const dark = { page: 'dark', terminal: 'rgb(30, 30, 30)', window: '#141414' };
    assert.deepEqual(await readAppearance(evaluate, window), light);

    await click(t('settings'));
    await click(t('appearance'));
    await evaluate('document.querySelector("input[name=theme][value=dark]").click()');
    await click(t('save'));
    await until(
      async () => (await evaluate('window.workbench.fetchSnapshot()')).settings.theme === 'dark',
      'the dark theme is saved',
    );
    await until(
      async () => isDeepStrictEqual(await readAppearance(evaluate, window), dark),
      'the page, the terminal and the window switch to the dark theme',
    );
    assert.equal(await evaluate('!!document.querySelector(".settings-page [role=status]")'), false);
    assert.deepEqual(
      runsOf(await evaluate('window.workbench.fetchSnapshot()')).map(run => [run.id, run.pid]),
      runsOf(before).map(run => [run.id, run.pid]),
      'the terminal keeps running: the theme applied without a restart',
    );
    console.log(
      'Saving the theme from light to dark re-themed the page, the terminal and the window without a restart.',
    );
  },
};
