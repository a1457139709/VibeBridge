const { panelTypeRecord } = require('./shared-module.cjs')('app/shared/panel-types.ts');

const panelCounts = assigned => panelTypeRecord(type => assigned[type] ?? 0);
module.exports = { panelTypeRecord, panelCounts };
