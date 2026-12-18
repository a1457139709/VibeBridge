const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const { answerGh } = require('./fake-github.cjs');

const file = process.env.VIBEBRIDGE_GH_DOUBLE;
const state = JSON.parse(readFileSync(file, 'utf8'));
const args = process.argv.slice(2);
const log = `${file}.calls`;
appendFileSync(log, `${JSON.stringify(args)}\n`);
if (state.answerOnceAsked) awaitAsked(state.answerOnceAsked);
const asked = JSON.stringify(state);
const { code, stdout, stderr } = answerGh(state, args);
if (JSON.stringify(state) !== asked) writeFileSync(file, JSON.stringify(state));
process.stdout.write(stdout);
process.stderr.write(stderr);
process.exitCode = code;

function awaitAsked(count) {
  const countAsked = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).length;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let polls = 0; countAsked() < count; polls++) {
    if (polls === 500) {
      process.stderr.write(`gh double: only ${countAsked()} of ${count} commands were asked at once\n`);
      process.exit(1);
    }
    Atomics.wait(pause, 0, 0, 10);
  }
}
