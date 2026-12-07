const { panelTypeRecord, panelTypeDefinitions } = require('./shared-module.cjs')('app/shared/panel-types.ts');
const { t, named } = require('./localization.cjs');

const panelCounts = assigned => panelTypeRecord(type => assigned[type] ?? 0);
const choosePanelType = type =>
  `[...document.querySelector(${named('dialog', t('addPanel'))}).querySelectorAll('button')]
    .find(button => button.textContent.endsWith(${JSON.stringify(panelTypeDefinitions[type].name)})).click()`;
module.exports = { panelTypeRecord, panelCounts, choosePanelType };
