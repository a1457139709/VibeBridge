const { buildPanelTypeRecord, panelTypeDefinitions } = require('./load-app-module.cjs')(
  'app/packages/panel-types/index.ts',
);
const { t, named } = require('./localization.cjs');

const panelCounts = assigned => buildPanelTypeRecord(type => assigned[type] ?? 0);
const choosePanelTypeExpression = type =>
  `[...document.querySelector(${named('dialog', t('addPanel'))}).querySelectorAll('button')]
    .find(button => button.textContent.endsWith(${JSON.stringify(panelTypeDefinitions[type].name)})).click()`;
module.exports = { buildPanelTypeRecord, panelCounts, choosePanelTypeExpression };
