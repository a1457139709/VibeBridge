import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeMessage, toNestedMessage } from '#packages/localization/messages';
import {
  panelTypeDefinitions,
  panelTypes,
  type PanelType,
  type StatusReportingType,
} from '#packages/panel-types/index';
import type { RunState } from '#packages/runs/domain';
import { buildDefaultSettingsByWorkflow, dispatchMethodOptions, listDispatchCommands, workflows } from '../domain';

type DispatchMethod = (typeof dispatchMethodOptions)[number]['method'];

const buildPanel = (id: string, type: PanelType, state: RunState = 'running') => ({
  id,
  type,
  run: { state, title: `Session on ${id}` },
});
type OpenPanel = ReturnType<typeof buildPanel>;

const buildSettingsWithMethod = (commandId: string, method: DispatchMethod) => {
  const settings = buildDefaultSettingsByWorkflow();
  settings.matt.commands[commandId] = { method };
  return settings;
};
const listCommands = ({
  settingsByWorkflow = buildDefaultSettingsByWorkflow(),
  panels = [],
  invertMethod = false,
}: {
  settingsByWorkflow?: ReturnType<typeof buildDefaultSettingsByWorkflow>;
  panels?: OpenPanel[];
  invertMethod?: boolean;
}) => listDispatchCommands({ settingsByWorkflow, panels, issueNumber: 7, invertMethod });
type ListedCommand = ReturnType<typeof listCommands>[number];

const findCommand = (commands: ListedCommand[], skill: string) => {
  const command = commands.find(item => item.skill === skill);
  assert.ok(command, `${skill} is listed`);
  return command;
};

const implementTextByType = {
  claude: '/implement …#7',
  codex: '$implement …#7',
  pi: '/skill:implement …#7',
  opencode: '@implement …#7',
  copilot: '/implement …#7',
  antigravity: '/implement …#7',
} as const satisfies Record<StatusReportingType, string>;

const newPanelTypes = findCommand(listCommands({}), 'implement').options.map(option => option.panelType);
const methodMessages = { submit: 'methodSubmit', fill: 'methodFill' } as const;
const unsupportedDispatches = ['copilot new fill', 'antigravity new fill'];

const dispatchCases = dispatchMethodOptions.flatMap(({ method }) =>
  newPanelTypes.flatMap(panelType => {
    const panel = buildPanel('open', panelType);
    return [
      {
        name: `${panelType} new ${method}`,
        method,
        panelType,
        panels: [],
        dispatchPanel: { kind: 'new', panelType },
      },
      {
        name: `${panelType} existing ${method}`,
        method,
        panelType,
        panels: [panel],
        dispatchPanel: { kind: 'existing', panelId: panel.id },
      },
    ];
  }),
);
const findImplementOption = ({ method, panelType, panels }: (typeof dispatchCases)[number]) => {
  const { options } = findCommand(
    listCommands({ settingsByWorkflow: buildSettingsWithMethod('implement', method), panels }),
    'implement',
  );
  const option = options.find(item => item.panelType === panelType && item.panel === panels[0]);
  assert.ok(option, 'the panel is an option');
  return option;
};

test('the options of a command are a new panel of each Agent type, then the panels that can receive a dispatch in the order given', () => {
  const panels = [
    buildPanel('running-pi', 'pi'),
    buildPanel('shell', 'terminal'),
    buildPanel('stopped-codex', 'codex', 'stopped'),
    buildPanel('failed-codex', 'codex', 'failed'),
    buildPanel('starting-claude', 'claude', 'starting'),
  ];
  assert.deepEqual(
    findCommand(listCommands({ panels }), 'implement').options.map(option => [option.panelType, option.panel?.id]),
    [
      ...panelTypes.filter(type => Object.hasOwn(implementTextByType, type)).map(type => [type, undefined]),
      ['pi', 'running-pi'],
      ['claude', 'starting-claude'],
    ],
  );
});

test('a panel without a run is no option', () => {
  const [command] = listDispatchCommands({
    settingsByWorkflow: buildDefaultSettingsByWorkflow(),
    panels: [{ id: 'idle', type: 'claude' }],
    issueNumber: 7,
    invertMethod: false,
  });
  assert.deepEqual(
    command.options.filter(option => option.panel),
    [],
  );
});

test('the option of an existing panel carries the very panel it was given', () => {
  const panel = buildPanel('running-claude', 'claude');
  const [option] = findCommand(listCommands({ panels: [panel] }), 'implement').options.filter(item => item.panel);
  assert.equal(option.panel, panel);
  assert.equal(option.panel?.run.title, 'Session on running-claude');
});

test('every option whose Agent type supports the dispatch method carries the request to send and previews the skill call of that Agent type', () => {
  const supportedCases = dispatchCases.filter(({ name }) => !unsupportedDispatches.includes(name));
  assert.ok(supportedCases.length > 0);
  for (const dispatchCase of supportedCases) {
    const option = findImplementOption(dispatchCase);
    assert.ok(option.kind === 'available', dispatchCase.name);
    assert.deepEqual(
      [option.request, option.preview],
      [
        {
          issue: { number: 7 },
          workflowId: 'matt',
          commandId: 'implement',
          dispatchPanel: dispatchCase.dispatchPanel,
          invertMethod: false,
        },
        implementTextByType[dispatchCase.panelType],
      ],
      dispatchCase.name,
    );
  }
});

test('new Copilot and Antigravity panels are the only options without Fill, each with a reason naming the type, the method and the panel kind', () => {
  const unavailableOptions = dispatchCases
    .map(dispatchCase => ({ name: dispatchCase.name, option: findImplementOption(dispatchCase) }))
    .filter(({ option }) => option.kind === 'unavailable')
    .map(({ name, option }) => [name, 'reason' in option && option.reason]);
  const buildFillReason = (panelType: PanelType) => ({
    id: 'dispatchMethodUnsupported',
    values: {
      panelType: panelTypeDefinitions[panelType].name,
      method: toNestedMessage(encodeMessage('methodFill')),
      target: toNestedMessage(encodeMessage('dispatchToNewPanel')),
    },
  });
  assert.deepEqual(unavailableOptions, [
    ['copilot new fill', buildFillReason('copilot')],
    ['antigravity new fill', buildFillReason('antigravity')],
  ]);
});

test("the preview fills a command's argument template with the shortened issue link", () => {
  const previews = findCommand(listCommands({}), 'triage').options.map(option => [
    option.panelType,
    'preview' in option && option.preview,
  ]);
  assert.deepEqual(Object.fromEntries(previews), {
    claude: '/triage look at …#7',
    codex: '$triage look at …#7',
    pi: '/skill:triage look at …#7',
    opencode: '@triage look at …#7',
    copilot: '/triage look at …#7',
    antigravity: '/triage look at …#7',
  } satisfies Record<StatusReportingType, string>);
});

test('the commands of the enabled workflows follow the catalogue, each with its workflow title and separator', () => {
  assert.deepEqual(
    listCommands({}).map(({ workflowName, skill, separatorBefore }) => [workflowName, skill, separatorBefore]),
    workflows.flatMap(workflow =>
      workflow.commands.map(command => [workflow.name, command.skill, command.skill === 'diagnosing-bugs']),
    ),
  );
});

test('a workflow that is off lists no commands', () => {
  const settingsByWorkflow = buildDefaultSettingsByWorkflow();
  settingsByWorkflow.matt.enabled = false;
  assert.deepEqual(listCommands({ settingsByWorkflow }), []);
});

test('each command shows its configured dispatch method, and the other one while inverted', () => {
  const settingsByWorkflow = buildSettingsWithMethod('to-spec', 'fill');
  const listMethods = (invertMethod: boolean) =>
    listCommands({ settingsByWorkflow, invertMethod })
      .slice(0, 2)
      .map(({ skill, method, methodLabel }) => [skill, method, methodLabel]);
  assert.deepEqual(listMethods(false), [
    ['grill-with-docs', 'submit', methodMessages.submit],
    ['to-spec', 'fill', methodMessages.fill],
  ]);
  assert.deepEqual(listMethods(true), [
    ['grill-with-docs', 'fill', methodMessages.fill],
    ['to-spec', 'submit', methodMessages.submit],
  ]);
});

test('inverting changes the availability and the request of an option', () => {
  const settingsByWorkflow = buildSettingsWithMethod('implement', 'fill');
  const findNewCopilotOption = (invertMethod: boolean) =>
    findCommand(listCommands({ settingsByWorkflow, invertMethod }), 'implement').options.find(
      option => option.panelType === 'copilot',
    );
  assert.equal(findNewCopilotOption(false)?.kind, 'unavailable');
  const inverted = findNewCopilotOption(true);
  assert.ok(inverted?.kind === 'available');
  assert.equal(inverted.request.invertMethod, true);
});

const listKeys = (commands: ListedCommand[]) =>
  commands.map(({ key, options }) => [key, options.map(option => option.key)] as const);

test("keys stay the same when the method is inverted or a panel's status or title changes", () => {
  const panel = buildPanel('panel', 'claude', 'starting');
  const originalKeys = listKeys(listCommands({ panels: [panel] }));
  assert.deepEqual(listKeys(listCommands({ panels: [panel], invertMethod: true })), originalKeys);
  const changedPanel = { ...panel, status: 'busy', run: { state: 'running' as const, title: 'Renamed' } };
  assert.deepEqual(listKeys(listCommands({ panels: [changedPanel] })), originalKeys);
});

test('every command has its own key, and so has every option of a command', () => {
  const panels = [buildPanel('first', 'claude'), buildPanel('second', 'claude')];
  const keys = listKeys(listCommands({ panels }));
  assert.equal(new Set(keys.map(([commandKey]) => commandKey)).size, keys.length);
  for (const [commandKey, optionKeys] of keys) assert.equal(new Set(optionKeys).size, optionKeys.length, commandKey);
});
