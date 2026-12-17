const { createLocalization } = require('./load-app-module.cjs')('app/shared/localization/localization.ts');

const named = (selector, name) => JSON.stringify(`${selector}[aria-label=${JSON.stringify(name)}]`);
module.exports = { createLocalization, t: createLocalization('en').t, named };
