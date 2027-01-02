const { createLocalization } = require('./load-app-module.cjs')('app/packages/localization/index.ts');

const named = (selector, name) => JSON.stringify(`${selector}[aria-label=${JSON.stringify(name)}]`);
module.exports = { createLocalization, t: createLocalization('en').t, named };
