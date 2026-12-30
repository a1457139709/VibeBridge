const assert = require('node:assert/strict');
const { createLocalization } = require('./localization.cjs');
const { listPanelRuns, statusOf } = require('./panel-views.cjs');

module.exports = ({ evaluate, until }) => {
  const label = (panelId, selector) =>
    `document.querySelector('[${selector}="${panelId}"] .processing-status')?.getAttribute('aria-label')`;
  return async function checkStatus(run, state, language = 'en') {
    await until(
      async () => statusOf(await evaluate('window.workbench.fetchSnapshot()'), run.id) === state,
      `run ${run.id} is ${state}`,
    );
    const { panelId } = listPanelRuns(await evaluate('window.workbench.fetchSnapshot()')).find(
      ({ id }) => id === run.id,
    );
    const shown = createLocalization(language).t(state);
    await until(
      () => evaluate(`${label(panelId, 'data-panel-id')} === ${JSON.stringify(shown)}`),
      `panel ${panelId} shows the ${state} status`,
    );
    assert.equal(await evaluate(label(panelId, 'data-locate-panel-id')), shown);
  };
};
