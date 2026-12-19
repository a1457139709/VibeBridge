import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  dispatchableTypes,
  dispatchMethodSchema,
  panelTypeDefinitions,
  DispatchMethod,
  DispatchableType,
} from '../../panel-types/contract';
import { encodeMessage, encodeReference, toNestedMessage } from '../../localization/messages';
import { buildDefaultSettingsByWorkflow, dispatchPanelSchema, type DispatchPanelKind } from '../contract';
import { createDispatching, issueUrl, runOf, settingsWith, type DispatchChoice } from './support/dispatching';
import type { SettingsByWorkflow } from '../contract';

const pasted = (text: string) => `\x1b[200~${text}\x1b[201~`;

const implementTextByType = {
  claude: `/implement ${issueUrl}`,
  codex: `$implement ${issueUrl}`,
  pi: `/skill:implement ${issueUrl}`,
  opencode: `@implement ${issueUrl}`,
  copilot: `/implement ${issueUrl}`,
  antigravity: `/implement ${issueUrl}`,
} as const satisfies Record<DispatchableType, string>;

interface Delivered {
  launches: [DispatchableType, string | undefined][];
  inputs: string[];
  inputsOnFirstReady: string[];
}
const deliveredByKindAndMethod = {
  new: {
    submit: (panelType, text) => ({ launches: [[panelType, text]], inputs: [], inputsOnFirstReady: [] }),
    fill: (panelType, text) => ({ launches: [[panelType, undefined]], inputs: [], inputsOnFirstReady: [pasted(text)] }),
  },
  existing: {
    submit: (_, text) => ({ launches: [], inputs: [pasted(text), '\r'], inputsOnFirstReady: [] }),
    fill: (_, text) => ({ launches: [], inputs: [pasted(text)], inputsOnFirstReady: [] }),
  },
} as const satisfies Record<
  DispatchPanelKind,
  Record<DispatchMethod, (panelType: DispatchableType, text: string) => Delivered>
>;

async function dispatchAndDeliver(context: TestContext, settings: SettingsByWorkflow, choice: DispatchChoice) {
  const dispatching = await createDispatching(context, settings);
  const { method } = await dispatching.dispatch(choice);
  const run = runOf(choice.panelKind, choice.panelType);
  const inputCountBeforeFirstReady = dispatching.inputs.length;
  dispatching.reportFirstReady();
  const inputsToRun = dispatching.inputs.filter(([runId]) => runId === run).map(([, data]) => data);
  const delivered: Delivered = {
    launches: dispatching.launches,
    inputs: inputsToRun.slice(0, inputCountBeforeFirstReady),
    inputsOnFirstReady: inputsToRun.slice(inputCountBeforeFirstReady),
  };
  return { method, delivered };
}

const panelKinds: DispatchPanelKind[] = dispatchPanelSchema.options.map(option => option.shape.kind.value);
const declaredMethods = (panelType: DispatchableType, panelKind: DispatchPanelKind): readonly DispatchMethod[] =>
  panelTypeDefinitions[panelType].dispatch.methods[panelKind];
const dispatchCases = dispatchableTypes.flatMap(panelType =>
  panelKinds.flatMap(panelKind => dispatchMethodSchema.options.map(method => ({ panelType, panelKind, method }))),
);
const declaredCases = dispatchCases.filter(({ panelType, panelKind, method }) =>
  declaredMethods(panelType, panelKind).includes(method),
);
const undeclaredCases = dispatchCases.filter(
  ({ panelType, panelKind, method }) => !declaredMethods(panelType, panelKind).includes(method),
);
const panelKindMessages = { new: 'dispatchToNewPanel', existing: 'dispatchToExistingPanel' } as const;
const methodMessages = { submit: 'methodSubmit', fill: 'methodFill' } as const;
const unavailableCommand = { message: encodeReference({ id: 'dispatchCommandUnavailable' }) };

test('every dispatch method a dispatchable type declares for a dispatch panel gives the skill call of that Agent type, delivered as that panel and method need', async context => {
  assert.ok(declaredCases.length > 0);
  for (const { panelType, panelKind, method } of declaredCases)
    assert.deepEqual(
      await dispatchAndDeliver(context, settingsWith('implement', method), { panelType, panelKind }),
      { method, delivered: deliveredByKindAndMethod[panelKind][method](panelType, implementTextByType[panelType]) },
      `${panelType} ${panelKind} ${method}`,
    );
});

test('every dispatch method a dispatchable type leaves undeclared for a dispatch panel is unavailable, naming the type, the method and the panel kind', async context => {
  assert.ok(undeclaredCases.length > 0);
  for (const { panelType, panelKind, method } of undeclaredCases) {
    const dispatching = await createDispatching(context, settingsWith('implement', method));
    await assert.rejects(
      dispatching.dispatch({ panelType, panelKind }),
      {
        message: encodeReference({
          id: 'dispatchMethodUnsupported',
          values: {
            panelType: panelTypeDefinitions[panelType].name,
            method: toNestedMessage(encodeMessage(methodMessages[method])),
            target: toNestedMessage(encodeMessage(panelKindMessages[panelKind])),
          },
        }),
      },
      `${panelType} ${panelKind} ${method}`,
    );
  }
});

test("inverting a dispatch uses the other method than the command's configured one", async context => {
  const settings = settingsWith('to-spec', DispatchMethod.fill);
  const inverted = (commandId: string) =>
    dispatchAndDeliver(context, settings, {
      panelType: DispatchableType.claude,
      panelKind: 'existing',
      commandId,
      invertMethod: true,
    });
  assert.deepEqual(await inverted('implement'), {
    method: DispatchMethod.fill,
    delivered: { launches: [], inputs: [pasted(`/implement ${issueUrl}`)], inputsOnFirstReady: [] },
  });
  assert.deepEqual(await inverted('to-spec'), {
    method: DispatchMethod.submit,
    delivered: { launches: [], inputs: [pasted(`/to-spec ${issueUrl}`), '\r'], inputsOnFirstReady: [] },
  });
});

test("a command's argument template is filled with the issue URL", async context => {
  assert.deepEqual(
    await dispatchAndDeliver(context, buildDefaultSettingsByWorkflow(), {
      panelType: DispatchableType.claude,
      panelKind: 'existing',
      commandId: 'triage',
    }),
    {
      method: DispatchMethod.submit,
      delivered: { launches: [], inputs: [pasted(`/triage look at ${issueUrl}`), '\r'], inputsOnFirstReady: [] },
    },
  );
});

test('a command that does not exist, or whose workflow is off, is unavailable', async context => {
  const off = buildDefaultSettingsByWorkflow();
  off.matt.enabled = false;
  const dispatching = await createDispatching(context, buildDefaultSettingsByWorkflow());
  await assert.rejects(
    dispatching.dispatch({ panelType: DispatchableType.claude, panelKind: 'existing', commandId: 'no-such-command' }),
    unavailableCommand,
  );
  await assert.rejects(
    dispatching.dispatch({ panelType: DispatchableType.claude, panelKind: 'existing', workflowId: 'no-such-workflow' }),
    unavailableCommand,
  );
  const dispatchingWithWorkflowOff = await createDispatching(context, off);
  await assert.rejects(
    dispatchingWithWorkflowOff.dispatch({ panelType: DispatchableType.claude, panelKind: 'existing' }),
    unavailableCommand,
  );
});
