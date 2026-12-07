const startCollectingRunOutput = evaluate =>
  evaluate(`window.runOutput = {}; window.workbench.subscribe(event => {
    if (event.kind === 'output') window.runOutput[event.runId] = (window.runOutput[event.runId] ?? '') + event.data;
  }); void 0;`);
const runOutputExpression = runId => `(window.runOutput[${JSON.stringify(runId)}] ?? '')`;
module.exports = { startCollectingRunOutput, runOutputExpression };
