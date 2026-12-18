import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDispatchInstruction,
  listDispatchCommands,
  type DispatchTarget,
} from '../app/shared/dispatch-instruction';
import { buildDefaultSettingsByWorkflow, workflowsById } from '../app/shared/settings/workflows';
import { dispatchableTypes, panelTypeDefinitions, type DispatchableType } from '../app/shared/panel-types';
import { dispatchMethodSchema, type DispatchMethod } from '../app/shared/dispatch-method';
import { dispatchPanelSchema, type DispatchPanelKind } from '../app/shared/dispatch';
import { encodeMessage, toNestedMessage } from '../app/shared/messages';

const url = 'https://github.com/acme/app/issues/7';
const issue = { number: 7, title: 'Fix the {url} parser', url };

const settingsWith = (commandId: string, method: DispatchMethod) => {
  const settings = buildDefaultSettingsByWorkflow();
  settings.matt.commands[commandId] = { method };
  return settings;
};
const target = (overrides: Partial<DispatchTarget>): DispatchTarget => ({
  workflowId: 'matt',
  commandId: 'implement',
  panelType: 'claude',
  panelKind: 'existing',
  invertMethod: false,
  ...overrides,
});

const implementTextByType = {
  claude: `/implement ${url}`,
  codex: `$implement ${url}`,
  pi: `/skill:implement ${url}`,
  opencode: `@implement ${url}`,
  copilot: `/implement ${url}`,
  antigravity: `/implement ${url}`,
} as const satisfies Record<DispatchableType, string>;

const deliveryByKindAndMethod = {
  new: { submit: 'launchArgument', fill: 'pasteOnFirstReady' },
  existing: { submit: 'pasteThenEnter', fill: 'paste' },
} as const;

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

test('every dispatch method a dispatchable type declares for a dispatch panel gives the skill call of that Agent type, delivered as that panel and method need', () => {
  assert.ok(declaredCases.length > 0);
  for (const { panelType, panelKind, method } of declaredCases)
    assert.deepEqual(
      buildDispatchInstruction(settingsWith('implement', method), target({ panelType, panelKind }), issue),
      {
        kind: 'available',
        instruction: {
          skill: 'implement',
          text: implementTextByType[panelType],
          method,
          delivery: deliveryByKindAndMethod[panelKind][method],
        },
      },
      `${panelType} ${panelKind} ${method}`,
    );
});

test('every dispatch method a dispatchable type leaves undeclared for a dispatch panel is unavailable, naming the type, the method and the panel kind', () => {
  assert.ok(undeclaredCases.length > 0);
  for (const { panelType, panelKind, method } of undeclaredCases)
    assert.deepEqual(
      buildDispatchInstruction(settingsWith('implement', method), target({ panelType, panelKind }), issue),
      {
        kind: 'unavailable',
        reason: {
          id: 'dispatchMethodUnsupported',
          values: {
            panelType: panelTypeDefinitions[panelType].name,
            method: toNestedMessage(encodeMessage(methodMessages[method])),
            target: toNestedMessage(encodeMessage(panelKindMessages[panelKind])),
          },
        },
      },
      `${panelType} ${panelKind} ${method}`,
    );
});

test("inverting a dispatch uses the other method than the command's configured one", () => {
  const settings = settingsWith('to-spec', 'fill');
  const inverted = (commandId: string) =>
    buildDispatchInstruction(settings, target({ commandId, invertMethod: true }), issue);
  assert.deepEqual(inverted('implement'), {
    kind: 'available',
    instruction: { skill: 'implement', text: `/implement ${url}`, method: 'fill', delivery: 'paste' },
  });
  assert.deepEqual(inverted('to-spec'), {
    kind: 'available',
    instruction: { skill: 'to-spec', text: `/to-spec ${url}`, method: 'submit', delivery: 'pasteThenEnter' },
  });
});

test("a command's argument template is filled with the issue URL", () => {
  assert.deepEqual(buildDispatchInstruction(buildDefaultSettingsByWorkflow(), target({ commandId: 'triage' }), issue), {
    kind: 'available',
    instruction: { skill: 'triage', text: `/triage look at ${url}`, method: 'submit', delivery: 'pasteThenEnter' },
  });
});

test('a command that does not exist, or whose workflow is off, is unavailable', () => {
  const off = buildDefaultSettingsByWorkflow();
  off.matt.enabled = false;
  const unavailable = { kind: 'unavailable', reason: { id: 'dispatchCommandUnavailable' } };
  assert.deepEqual(
    buildDispatchInstruction(buildDefaultSettingsByWorkflow(), target({ commandId: 'no-such-command' }), issue),
    unavailable,
  );
  assert.deepEqual(
    buildDispatchInstruction(buildDefaultSettingsByWorkflow(), target({ workflowId: 'no-such-workflow' }), issue),
    unavailable,
  );
  assert.deepEqual(buildDispatchInstruction(off, target({}), issue), unavailable);
});

test('the dispatch commands are those of the enabled workflows in order, each with its configured method', () => {
  const commands = listDispatchCommands(settingsWith('to-spec', 'fill'));
  assert.deepEqual(
    commands.map(({ workflowId, command }) => [workflowId, command.id]),
    workflowsById.matt.commands.map(command => ['matt', command.id]),
  );
  assert.deepEqual(
    commands.slice(0, 3).map(({ command, method }) => [command.id, method]),
    [
      ['grill-with-docs', 'submit'],
      ['to-spec', 'fill'],
      ['to-tickets', 'submit'],
    ],
  );
});

test('inverted dispatch commands carry the other method than the configured one', () => {
  assert.deepEqual(
    listDispatchCommands(settingsWith('to-spec', 'fill'), true)
      .slice(0, 2)
      .map(({ command, method }) => [command.id, method]),
    [
      ['grill-with-docs', 'fill'],
      ['to-spec', 'submit'],
    ],
  );
});

test('a workflow that is off lists no dispatch commands', () => {
  const off = buildDefaultSettingsByWorkflow();
  off.matt.enabled = false;
  assert.deepEqual(listDispatchCommands(off), []);
});
