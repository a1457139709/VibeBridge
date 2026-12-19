const { readFileSync, writeFileSync } = require('node:fs');
const { answerGh } = require('../../app/packages/forge/tests/fixtures/fake-github.cjs');

const file = process.env.VIBEBRIDGE_GH_DOUBLE;
const state = JSON.parse(readFileSync(file, 'utf8'));
const asked = JSON.stringify(state);
const { code, stdout, stderr } = answerGh(state, process.argv.slice(2));
if (JSON.stringify(state) !== asked) writeFileSync(file, JSON.stringify(state));
process.stdout.write(stdout);
process.stderr.write(stderr);
process.exitCode = code;
